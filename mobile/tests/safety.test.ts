import type { AlertOut, EmergencyOut } from '@/api/types';
import type { OutboxRow } from '@/database/repositories';
import { CONTACT_ALARM_MS, latestAnswer, selfCheck, sosViews, worstStatus, type SelfCheckInput } from '@/domain/safety';

function row(over: Partial<OutboxRow> & Pick<OutboxRow, 'id' | 'event_type'>): OutboxRow {
  return {
    worker_id: 'u1',
    site_id: 's1',
    entity_id: over.id,
    payload: JSON.stringify({ kind: 'TRAPPED', people_count: 3, device_recorded_at: '2026-12-05T08:00:00Z' }),
    device_recorded_at: '2026-12-05T08:00:00Z',
    created_at: '2026-12-05T08:00:00Z',
    sync_status: 'PENDING',
    retry_count: 0,
    last_retry_at: null,
    error_details: null,
    server_acknowledged_at: null,
    ...over,
  };
}

function server(over: Partial<EmergencyOut> = {}): EmergencyOut {
  return {
    id: 'sos1',
    number: 'SOS-000001',
    kind: 'TRAPPED',
    status: 'OPEN',
    people_count: 3,
    device_recorded_at: '2026-12-05T08:00:00Z',
    acknowledged_by: null,
    response_message: null,
    closed_by: null,
    closing_note: null,
    ...over,
  } as EmergencyOut;
}

describe('SOS delivery wording', () => {
  it('never calls an SOS delivered before the server has it', () => {
    for (const status of ['PENDING', 'UPLOADING', 'RETRY_REQUIRED'] as const) {
      const [v] = sosViews([row({ id: 'sos1', event_type: 'SOS_TRIGGERED', sync_status: status })], []);
      expect(v!.state).toBe('NOT_SENT');
      expect(v!.headline).toContain('NOT delivered');
      expect(v!.needsOtherMeans).toBe(true);
    }
  });

  it('says plainly when the server refused it', () => {
    const [v] = sosViews(
      [row({ id: 'sos1', event_type: 'SOS_TRIGGERED', sync_status: 'FAILED', error_details: 'Bad request' })],
      [],
    );
    expect(v).toMatchObject({ state: 'REFUSED', detail: 'Bad request', needsOtherMeans: true });
  });

  it('delivered without a reply still tells the worker to keep using the radio', () => {
    const [v] = sosViews([row({ id: 'sos1', event_type: 'SOS_TRIGGERED', sync_status: 'SYNCED' })], [server()]);
    expect(v).toMatchObject({ state: 'DELIVERED', needsOtherMeans: true });
  });

  it("shows the responder's reply once acknowledged, even if the local record was pruned", () => {
    const [v] = sosViews([], [server({ status: 'ACKNOWLEDGED', acknowledged_by: 'Asha', response_message: 'Team coming via B' })]);
    expect(v).toMatchObject({ state: 'ACKNOWLEDGED', detail: 'Team coming via B', needsOtherMeans: false });
    expect(v!.headline).toContain('Asha');
  });

  it('notes a withdrawal that has not been delivered yet', () => {
    const rows = [
      row({ id: 'sos1', event_type: 'SOS_TRIGGERED', sync_status: 'SYNCED' }),
      row({ id: 'c1', entity_id: 'sos1', event_type: 'SOS_CANCELLED', sync_status: 'PENDING' }),
    ];
    expect(sosViews(rows, [server()])[0]!.cancelPending).toBe(true);
  });
});

describe('alert answers', () => {
  const alert = { id: 'a1', my_response: null } as unknown as AlertOut;
  it('counts an unsent answer but marks it unconfirmed', () => {
    const rows = [
      row({
        id: 'r1',
        entity_id: 'a1',
        event_type: 'ALERT_RESPONDED',
        payload: JSON.stringify({ status: 'SAFE', device_recorded_at: '2026-12-05T09:00:00Z' }),
      }),
    ];
    expect(latestAnswer(alert, rows)).toEqual({ status: 'SAFE', at: '2026-12-05T09:00:00Z', confirmed: false });
  });
  it("uses the server's answer when it is newer", () => {
    const a = { ...alert, my_response: { status: 'NEED_HELP', device_recorded_at: '2026-12-05T10:00:00Z' } } as AlertOut;
    expect(latestAnswer(a, [])).toMatchObject({ status: 'NEED_HELP', confirmed: true });
  });
});

describe('phone self-check', () => {
  const now = Date.parse('2026-12-05T10:00:00Z');
  const base: SelfCheckInput = {
    now,
    onShift: true,
    lastContactAt: now - 60_000,
    networkConnected: true,
    batteryLevel: 0.8,
    charging: false,
    unsentSafety: 0,
    service: 'running',
  };

  it('is OK when in contact with a good battery', () => {
    expect(worstStatus(selfCheck(base))).toBe('ok');
  });
  it('raises the alarm on shift after 10 minutes without server contact', () => {
    const items = selfCheck({ ...base, lastContactAt: now - CONTACT_ALARM_MS - 1 });
    expect(items.find((i) => i.key === 'server')).toMatchObject({ status: 'alarm' });
    expect(worstStatus(selfCheck({ ...base, onShift: false, lastContactAt: null }))).toBe('warning');
  });
  it('alarms on a low battery that is not charging, but not while charging', () => {
    expect(selfCheck({ ...base, batteryLevel: 0.1 }).find((i) => i.key === 'battery')!.status).toBe('alarm');
    expect(selfCheck({ ...base, batteryLevel: 0.1, charging: true }).find((i) => i.key === 'battery')!.status).toBe('ok');
  });
  it('alarms while an SOS is still on the phone', () => {
    const item = selfCheck({ ...base, unsentSafety: 1 }).find((i) => i.key === 'safety_queue');
    expect(item).toMatchObject({ status: 'alarm' });
    expect(item!.title).toContain('NOT been delivered');
  });
  it('warns when the background service is not running during a shift', () => {
    expect(selfCheck({ ...base, service: 'unavailable' }).find((i) => i.key === 'service')!.status).toBe('warning');
  });
});
