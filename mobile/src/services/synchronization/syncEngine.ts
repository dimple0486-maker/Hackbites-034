/**
 * Uploads the outbox to the server, oldest first.
 *
 *  - Every record carries its own UUID, which the server uses as an idempotency key: sending the
 *    same record twice (for example after a timeout where the server did receive it) is harmless.
 *  - A record is marked SYNCED only after the server has confirmed it.
 *  - If the server cannot be reached, the run stops so later records never overtake earlier ones.
 *  - A record the server refuses is kept, marked FAILED with the server's own explanation.
 *  - A record that clashes with a change made on the server meanwhile is marked
 *    CONFLICT_REQUIRES_REVIEW; it is never silently overwritten or dropped.
 *  - SOS and answers to safety alerts are sent before anything else, and retried every 15 seconds
 *    (no back-off) until the server has them.
 */
import { AppState } from 'react-native';
import { create } from 'zustand';

import { apiRequest } from '@/api/client';
import { ApiError, CONNECTIVITY_MESSAGE } from '@/api/errors';
import {
  saveConfirmedDefect,
  saveConfirmedEmergency,
  saveConfirmedInspection,
  saveConfirmedScan,
  saveConfirmedShift,
  saveConfirmedWorkOrder,
} from '@/api/operations';
import { queryClient } from '@/api/queryClient';
import type {
  CheckpointScanResult,
  DefectResult,
  EmergencyOut,
  InspectionResult,
  ShiftEventResult,
  WorkOrderActionResult,
} from '@/api/types';
import { meta, outbox, type OutboxRow } from '@/database/repositories';
import { useConnectivity } from '@/services/connectivity';
import { pruneDevice } from '@/services/housekeeping';
import { uploadForm } from '@/services/photos';
import { useSession } from '@/store/session';

export type ProblemStatus = 'RETRY_REQUIRED' | 'FAILED' | 'CONFLICT_REQUIRES_REVIEW';
export type Verdict = { status: ProblemStatus; message: string; stop: boolean };

const CONFLICT_CODES = new Set(['CONFLICT', 'EVENT_ID_CONFLICT']);

/** Decide what happens to a record whose upload failed. Pure, so it can be tested on its own. */
export function classifyError(e: unknown): Verdict {
  if (!(e instanceof ApiError)) {
    return { status: 'RETRY_REQUIRED', message: 'The app hit an unexpected problem while uploading.', stop: true };
  }
  if (e.isConnectivity || e.kind === 'config') return { status: 'RETRY_REQUIRED', message: CONNECTIVITY_MESSAGE, stop: true };
  const status = e.status ?? 0;
  if (status >= 500 || status === 429) return { status: 'RETRY_REQUIRED', message: e.message, stop: true };
  // The session ended or needs a password change: nothing can be uploaded until the worker signs in.
  if (status === 401 || (status === 403 && e.code === 'PASSWORD_CHANGE_REQUIRED')) {
    return { status: 'RETRY_REQUIRED', message: e.message, stop: true };
  }
  if (status === 409 && CONFLICT_CODES.has(e.code)) {
    return { status: 'CONFLICT_REQUIRES_REVIEW', message: e.message, stop: false };
  }
  const fieldText = Object.values(e.fields).flat().join(' ');
  return { status: 'FAILED', message: fieldText ? `${e.message} ${fieldText}` : e.message, stop: false };
}

function needEntity(row: OutboxRow): string {
  if (!row.entity_id) {
    throw new ApiError({ kind: 'http', status: 400, code: 'BAD_RECORD', message: 'The record is incomplete.' });
  }
  return encodeURIComponent(row.entity_id);
}

async function send(row: OutboxRow, userId: string): Promise<void> {
  const body = JSON.parse(row.payload) as Record<string, unknown>;
  const post = <T>(path: string, method: 'POST' | 'PUT' = 'POST') => apiRequest<T>(path, { method, body });
  switch (row.event_type) {
    case 'SHIFT_CHECK_IN':
    case 'SHIFT_BREAK_STARTED':
    case 'SHIFT_BREAK_ENDED':
    case 'SHIFT_CHECK_OUT': {
      const res = await post<ShiftEventResult>('/shifts/events');
      await saveConfirmedShift(userId, res.shift);
      return;
    }
    case 'WORK_ORDER_STARTED':
    case 'WORK_ORDER_UPDATED': {
      const res = await post<WorkOrderActionResult>(`/work-orders/${needEntity(row)}/actions`);
      await saveConfirmedWorkOrder(userId, res.work_order);
      return;
    }
    case 'FILE_UPLOADED': {
      const form = await uploadForm(row.entity_id ?? row.id, row.device_recorded_at);
      await apiRequest('/files', { method: 'POST', body: form, timeoutMs: 60_000 });
      return;
    }
    case 'INSPECTION_STARTED':
    case 'INSPECTION_SAVED':
    case 'INSPECTION_COMPLETED': {
      const path =
        row.event_type === 'INSPECTION_STARTED'
          ? '/inspections'
          : `/inspections/${needEntity(row)}/${row.event_type === 'INSPECTION_SAVED' ? 'draft' : 'submit'}`;
      const res = await post<InspectionResult>(path, row.event_type === 'INSPECTION_SAVED' ? 'PUT' : 'POST');
      await saveConfirmedInspection(userId, res.inspection);
      return;
    }
    case 'DEFECT_REPORTED': {
      const res = await post<DefectResult>('/defects');
      await saveConfirmedDefect(userId, res.defect);
      return;
    }
    case 'CHECKPOINT_SCANNED': {
      const res = await post<CheckpointScanResult>('/positions/checkpoints');
      await saveConfirmedScan(userId, res.scan);
      return;
    }
    case 'SOS_TRIGGERED':
    case 'SOS_UPDATED':
    case 'SOS_CANCELLED': {
      const path =
        row.event_type === 'SOS_TRIGGERED'
          ? '/emergencies/sos'
          : `/emergencies/${needEntity(row)}/${row.event_type === 'SOS_UPDATED' ? 'updates' : 'cancel'}`;
      const res = await apiRequest<EmergencyOut>(path, { method: 'POST', body, timeoutMs: 15_000 });
      await saveConfirmedEmergency(userId, res);
      return;
    }
    case 'ALERT_RESPONDED': {
      await post(`/safety/alerts/${needEntity(row)}/responses`);
      return;
    }
    default:
      throw new ApiError({
        kind: 'http',
        status: 400,
        code: 'UNSUPPORTED_RECORD',
        message: 'This version of the app cannot upload this kind of record.',
      });
  }
}

// --- run state, shown in the sync centre --------------------------------------------------------

type SyncState = { running: boolean; lastRunAt: string | null; lastProblem: string | null };
export const useSyncState = create<SyncState>(() => ({ running: false, lastRunAt: null, lastProblem: null }));

export type SyncResult = { attempted: number; synced: number; stoppedEarly: boolean };

let inFlight: Promise<SyncResult> | null = null;

/** Upload everything waiting. Only one run at a time; extra calls join the running one. */
export function syncNow(): Promise<SyncResult> {
  if (!inFlight) {
    inFlight = run().finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

async function run(): Promise<SyncResult> {
  const { status, userId } = useSession.getState();
  const result: SyncResult = { attempted: 0, synced: 0, stoppedEarly: false };
  if (status !== 'signedIn' || !userId) return result;

  useSyncState.setState({ running: true });
  let problem: string | null = null;
  try {
    const rows = await outbox.sendable(userId);
    for (const row of rows) {
      result.attempted++;
      await outbox.markUploading(row.id);
      try {
        await send(row, userId);
        await outbox.markSynced(row.id);
        result.synced++;
      } catch (e) {
        const v = classifyError(e);
        await outbox.markProblem(row.id, v.status, v.message);
        if (v.status !== 'RETRY_REQUIRED') problem = v.message;
        if (v.stop) {
          problem = v.message;
          result.stoppedEarly = true;
          break;
        }
      }
    }
    if (result.attempted > 0 && !result.stoppedEarly) {
      await meta.set('last_successful_sync_at', new Date().toISOString());
    }
    retry.failures = result.stoppedEarly ? retry.failures + 1 : 0;
    retry.nextAt = Date.now() + (result.stoppedEarly ? retryDelayMs(retry.failures) : 0);
    if (!result.stoppedEarly) void pruneDevice(userId).catch(() => undefined);
  } finally {
    useSyncState.setState({ running: false, lastRunAt: new Date().toISOString(), lastProblem: problem });
    await queryClient.invalidateQueries({ queryKey: ['local'] });
    if (result.synced > 0) {
      await queryClient.invalidateQueries({ queryKey: ['ops'] });
    }
  }
  return result;
}

// --- automatic retries while the app is open ---------------------------------------------------

const retry = { failures: 0, nextAt: 0 };
const TICK_MS = 15_000;

/** Wait before retrying after consecutive failed runs: 30 s, 1, 2, 4, 8 min, then every 10 min. */
export function retryDelayMs(failures: number): number {
  if (failures <= 0) return 0;
  return Math.min(30_000 * 2 ** (failures - 1), 10 * 60_000);
}

async function tick(): Promise<void> {
  const { status, userId } = useSession.getState();
  if (status !== 'signedIn' || !userId || AppState.currentState !== 'active') return;
  // An unsent SOS is tried on every tick, whatever happened before.
  if ((await outbox.urgentCount(userId)) > 0) {
    void syncNow();
    return;
  }
  if (Date.now() < retry.nextAt) return;
  if (useConnectivity.getState().server === 'unreachable' && retry.failures === 0) return; // wait for the monitor
  if ((await outbox.sendableCount(userId)) > 0) void syncNow();
}

/**
 * Sync when the server becomes reachable, when the worker signs in, when the app comes to the
 * foreground, and every few seconds while records are waiting (backing off after failures).
 * While the worker is on shift, the shift safety service (services/shiftService.ts) also keeps sync
 * running with the app in the background. Returns an unsubscribe function.
 */
export function startSyncTriggers(): () => void {
  const timer = setInterval(() => void tick().catch(() => undefined), TICK_MS);
  const appSub = AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      retry.nextAt = 0; // the worker is looking: try now
      void tick().catch(() => undefined);
    }
  });
  const offConn = useConnectivity.subscribe((s, prev) => {
    if (s.server === 'reachable' && prev.server !== 'reachable') void syncNow();
  });
  const offSession = useSession.subscribe((s, prev) => {
    if (s.status === 'signedIn' && (prev.status !== 'signedIn' || s.verifiedOnline !== prev.verifiedOnline)) {
      void syncNow();
    }
  });
  return () => {
    clearInterval(timer);
    appSub.remove();
    offConn();
    offSession();
  };
}

/** For tests only. */
export function __resetSyncForTests(): void {
  inFlight = null;
  retry.failures = 0;
  retry.nextAt = 0;
  useSyncState.setState({ running: false, lastRunAt: null, lastProblem: null });
}
