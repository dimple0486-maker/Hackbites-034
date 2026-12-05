import { apiRequest } from '@/api/client';
import { ApiError } from '@/api/errors';
import { saveConfirmedShift, saveConfirmedWorkOrder } from '@/api/operations';
import { meta, outbox, type OutboxRow } from '@/database/repositories';
import { pruneDevice } from '@/services/housekeeping';
import {
  __resetSyncForTests,
  classifyError,
  retryDelayMs,
  syncNow,
  useSyncState,
} from '@/services/synchronization/syncEngine';
import { useSession } from '@/store/session';
import { networkError } from './helpers';

jest.mock('@/api/client', () => ({ apiRequest: jest.fn() }));
jest.mock('@/api/operations', () => ({
  saveConfirmedShift: jest.fn(),
  saveConfirmedWorkOrder: jest.fn(),
  saveConfirmedInspection: jest.fn(),
  saveConfirmedDefect: jest.fn(),
  saveConfirmedScan: jest.fn(),
  saveConfirmedEmergency: jest.fn(),
}));
jest.mock('@/services/photos', () => ({ uploadForm: jest.fn(async () => 'FORM') }));
jest.mock('@/services/housekeeping', () => ({ pruneDevice: jest.fn(async () => 0) }));
jest.mock('@/api/queryClient', () => ({ queryClient: { invalidateQueries: jest.fn() } }));
jest.mock('@/services/connectivity', () => ({ useConnectivity: { subscribe: jest.fn(() => () => undefined) } }));
jest.mock('@/database/repositories', () => ({
  outbox: {
    sendable: jest.fn(),
    markUploading: jest.fn(),
    markSynced: jest.fn(),
    markProblem: jest.fn(),
  },
  meta: { set: jest.fn() },
}));

const req = apiRequest as jest.Mock;
const ob = outbox as jest.Mocked<typeof outbox>;

function row(id: string, event_type: OutboxRow['event_type'], entity_id: string | null = 'e1'): OutboxRow {
  return {
    id,
    worker_id: 'u1',
    site_id: 's1',
    entity_id,
    event_type,
    payload: JSON.stringify({ event_id: id }),
    device_recorded_at: '2026-12-05T08:00:00Z',
    created_at: '2026-12-05T08:00:00Z',
    sync_status: 'PENDING',
    retry_count: 0,
    last_retry_at: null,
    error_details: null,
    server_acknowledged_at: null,
  };
}

const http = (status: number, code: string, message = 'msg', fields?: Record<string, string[]>) =>
  new ApiError({ kind: 'http', status, code, message, fields });

beforeEach(() => {
  jest.clearAllMocks();
  __resetSyncForTests();
  useSession.setState({ status: 'signedIn', userId: 'u1', verifiedOnline: true, signOutReason: null });
});

describe('classifyError', () => {
  it('retries and stops on connectivity, server errors and rate limits', () => {
    for (const e of [networkError(), http(503, 'HTTP_503'), http(429, 'RATE_LIMITED')]) {
      expect(classifyError(e)).toMatchObject({ status: 'RETRY_REQUIRED', stop: true });
    }
  });
  it('waits for the worker to sign in again instead of failing records', () => {
    expect(classifyError(http(401, 'SESSION_REVOKED'))).toMatchObject({ status: 'RETRY_REQUIRED', stop: true });
    expect(classifyError(http(403, 'PASSWORD_CHANGE_REQUIRED'))).toMatchObject({ status: 'RETRY_REQUIRED', stop: true });
  });
  it('marks server-side clashes for review, never as delivered', () => {
    expect(classifyError(http(409, 'CONFLICT'))).toMatchObject({ status: 'CONFLICT_REQUIRES_REVIEW', stop: false });
    expect(classifyError(http(409, 'EVENT_ID_CONFLICT'))).toMatchObject({ status: 'CONFLICT_REQUIRES_REVIEW' });
  });
  it('keeps refused records as failed with the server message', () => {
    const v = classifyError(http(400, 'VALIDATION_ERROR', 'Invalid.', { site_id: ['Not assigned.'] }));
    expect(v).toEqual({ status: 'FAILED', message: 'Invalid. Not assigned.', stop: false });
    expect(classifyError(http(409, 'SHIFT_ALREADY_OPEN', 'Already in'))).toMatchObject({ status: 'FAILED' });
  });
});

describe('retryDelayMs', () => {
  it('waits longer after each consecutive failure, up to 10 minutes', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 10].map(retryDelayMs)).toEqual([
      0, 30_000, 60_000, 120_000, 240_000, 480_000, 600_000, 600_000,
    ]);
  });
});

describe('syncNow', () => {
  it('uploads in order, marks each synced only after the server confirms, and records the sync time', async () => {
    ob.sendable.mockResolvedValue([row('a', 'SHIFT_CHECK_IN'), row('b', 'WORK_ORDER_STARTED', 'wo1')]);
    req.mockResolvedValueOnce({ shift: { id: 'a' } }).mockResolvedValueOnce({ work_order: { id: 'wo1' } });

    const r = await syncNow();

    expect(r).toEqual({ attempted: 2, synced: 2, stoppedEarly: false });
    expect(req.mock.calls[0]![0]).toBe('/shifts/events');
    expect(req.mock.calls[1]![0]).toBe('/work-orders/wo1/actions');
    expect(ob.markSynced.mock.calls.map((c) => c[0])).toEqual(['a', 'b']);
    expect(saveConfirmedShift).toHaveBeenCalledWith('u1', { id: 'a' });
    expect(saveConfirmedWorkOrder).toHaveBeenCalledWith('u1', { id: 'wo1' });
    expect(meta.set).toHaveBeenCalledWith('last_successful_sync_at', expect.any(String));
    expect(pruneDevice).toHaveBeenCalledWith('u1'); // tidy up only after a complete run
  });

  it('stops at the first connectivity failure so later records never overtake earlier ones', async () => {
    ob.sendable.mockResolvedValue([row('a', 'SHIFT_CHECK_IN'), row('b', 'SHIFT_CHECK_OUT')]);
    req.mockRejectedValueOnce(networkError());

    const r = await syncNow();

    expect(r).toEqual({ attempted: 1, synced: 0, stoppedEarly: true });
    expect(req).toHaveBeenCalledTimes(1);
    expect(ob.markSynced).not.toHaveBeenCalled();
    expect(ob.markProblem).toHaveBeenCalledWith('a', 'RETRY_REQUIRED', expect.any(String));
    expect(meta.set).not.toHaveBeenCalled();
    expect(pruneDevice).not.toHaveBeenCalled();
    expect(useSyncState.getState().lastProblem).toBeTruthy();
  });

  it('keeps going after a refused record, which stays on the device as failed', async () => {
    ob.sendable.mockResolvedValue([row('a', 'WORK_ORDER_UPDATED', 'wo1'), row('b', 'WORK_ORDER_UPDATED', 'wo2')]);
    req.mockRejectedValueOnce(http(409, 'CONFLICT', 'Changed meanwhile')).mockResolvedValueOnce({ work_order: {} });

    const r = await syncNow();

    expect(r.synced).toBe(1);
    expect(ob.markProblem).toHaveBeenCalledWith('a', 'CONFLICT_REQUIRES_REVIEW', 'Changed meanwhile');
    expect(ob.markSynced).toHaveBeenCalledWith('b');
  });

  it('uploads photos as multipart, then inspections, defects and checkpoint scans to their own endpoints', async () => {
    ob.sendable.mockResolvedValue([
      row('f1', 'FILE_UPLOADED', 'f1'),
      row('i0', 'INSPECTION_STARTED', 'ins1'),
      row('i1', 'INSPECTION_SAVED', 'ins1'),
      row('i2', 'INSPECTION_COMPLETED', 'ins1'),
      row('d1', 'DEFECT_REPORTED', 'd1'),
      row('c1', 'CHECKPOINT_SCANNED', 'cp1'),
    ]);
    req.mockResolvedValue({ inspection: { id: 'ins1' }, defect: { id: 'd1' }, file: {}, scan: { id: 'c1' } });
    const r = await syncNow();
    expect(r.synced).toBe(6);
    expect(req.mock.calls.map((c) => [c[0], (c[1] as { method: string }).method])).toEqual([
      ['/files', 'POST'],
      ['/inspections', 'POST'],
      ['/inspections/ins1/draft', 'PUT'],
      ['/inspections/ins1/submit', 'POST'],
      ['/defects', 'POST'],
      ['/positions/checkpoints', 'POST'],
    ]);
    expect((req.mock.calls[0]![1] as { body: unknown }).body).toBe('FORM');
  });

  it('marks a photo that is missing from the device as failed and carries on', async () => {
    const { uploadForm } = jest.requireMock('@/services/photos') as { uploadForm: jest.Mock };
    uploadForm.mockRejectedValueOnce(http(400, 'FILE_MISSING', 'This photo is no longer stored on this device.'));
    ob.sendable.mockResolvedValue([row('f1', 'FILE_UPLOADED', 'f1'), row('s1', 'SHIFT_CHECK_IN')]);
    req.mockResolvedValue({ shift: {} });
    await syncNow();
    expect(ob.markProblem).toHaveBeenCalledWith('f1', 'FAILED', expect.stringContaining('no longer stored'));
    expect(ob.markSynced).toHaveBeenCalledWith('s1');
  });

  it('sends an SOS and keeps the server copy', async () => {
    const { saveConfirmedEmergency } = jest.requireMock('@/api/operations') as { saveConfirmedEmergency: jest.Mock };
    ob.sendable.mockResolvedValue([row('sos1', 'SOS_TRIGGERED', 'sos1'), row('c1', 'SOS_CANCELLED', 'sos1')]);
    req.mockResolvedValue({ id: 'sos1', status: 'OPEN' });
    await syncNow();
    expect(req.mock.calls.map((c) => c[0])).toEqual(['/emergencies/sos', '/emergencies/sos1/cancel']);
    expect(saveConfirmedEmergency).toHaveBeenCalledTimes(2);
    expect(ob.markSynced).toHaveBeenCalledWith('sos1');
  });

  it('keeps an SOS waiting (never marked sent) when the server cannot be reached', async () => {
    ob.sendable.mockResolvedValue([row('sos1', 'SOS_TRIGGERED', 'sos1')]);
    req.mockRejectedValue(networkError());
    await syncNow();
    expect(ob.markSynced).not.toHaveBeenCalled();
    expect(ob.markProblem).toHaveBeenCalledWith('sos1', 'RETRY_REQUIRED', expect.any(String));
  });

  it('routes alert answers to their alert', async () => {
    ob.sendable.mockResolvedValue([row('r1', 'ALERT_RESPONDED', 'alert9')]);
    req.mockResolvedValue({});
    await syncNow();
    expect(req).toHaveBeenCalledWith('/safety/alerts/alert9/responses', expect.objectContaining({ method: 'POST' }));
  });

  it('does not upload records it cannot route', async () => {
    ob.sendable.mockResolvedValue([row('a', 'POSITION_UPDATED')]);
    await syncNow();
    expect(req).not.toHaveBeenCalled();
    expect(ob.markProblem).toHaveBeenCalledWith('a', 'FAILED', expect.stringContaining('cannot upload'));
  });

  it('runs once at a time', async () => {
    let release: () => void = () => undefined;
    ob.sendable.mockReturnValue(new Promise((r) => (release = () => r([]))));
    const p1 = syncNow();
    const p2 = syncNow();
    release();
    await Promise.all([p1, p2]);
    expect(ob.sendable).toHaveBeenCalledTimes(1);
  });

  it('does nothing when nobody is signed in', async () => {
    useSession.setState({ status: 'signedOut', userId: null });
    await syncNow();
    expect(ob.sendable).not.toHaveBeenCalled();
  });
});
