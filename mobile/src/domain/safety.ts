/**
 * What the Safety screen tells the worker. The one rule above all others: an SOS is described as
 * delivered only when the server has confirmed it. Until then the worker is told plainly that nobody
 * has received it yet, and is pointed at the radio and the site emergency phone.
 */
import type { AlertOut, AlertResponseStatus, EmergencyKind, EmergencyOut } from '@/api/types';
import type { OutboxRow } from '@/database/repositories';
import type { Tone } from '@/theme';

export const EMERGENCY_KINDS: { value: EmergencyKind; label: string; detail: string }[] = [
  { value: 'TRAPPED', label: 'Trapped', detail: 'Cannot get out (tunnel, confined space, blocked exit)' },
  { value: 'INJURY', label: 'Injury', detail: 'Someone is hurt' },
  { value: 'FIRE_SMOKE', label: 'Fire or smoke', detail: '' },
  { value: 'GAS', label: 'Gas', detail: 'Gas alarm, smell or breathing problems' },
  { value: 'COLLAPSE', label: 'Collapse', detail: 'Roof fall, ground or structure collapse' },
  { value: 'OTHER', label: 'Other emergency', detail: '' },
];

export const KIND_LABEL: Record<EmergencyKind, string> = Object.fromEntries(
  EMERGENCY_KINDS.map((k) => [k.value, k.label]),
) as Record<EmergencyKind, string>;

// --- SOS delivery ----------------------------------------------------------------------------------

export type SosView = {
  id: string;
  kind: EmergencyKind;
  peopleCount: number;
  raisedAt: string; // phone time
  state: 'NOT_SENT' | 'REFUSED' | 'DELIVERED' | 'ACKNOWLEDGED' | 'RESOLVED' | 'CANCELLED';
  tone: Tone;
  headline: string;
  detail: string | null;
  server: EmergencyOut | null;
  /** A withdrawal saved on the phone but not yet confirmed by the server. */
  cancelPending: boolean;
  /** True while the worker should still be told to use other means as well. */
  needsOtherMeans: boolean;
};

type LocalSos = { kind: EmergencyKind; people_count?: number; device_recorded_at: string };

/**
 * Combine the SOS records saved on this phone with the server's copies. A server copy always wins
 * (it proves delivery); a local record alone is described by its upload state.
 */
export function sosViews(rows: OutboxRow[], server: EmergencyOut[]): SosView[] {
  const byId = new Map(server.map((e) => [e.id, e]));
  const raises = rows.filter((r) => r.event_type === 'SOS_TRIGGERED');
  const pendingCancel = new Set(
    rows
      .filter((r) => r.event_type === 'SOS_CANCELLED' && ['PENDING', 'UPLOADING', 'RETRY_REQUIRED'].includes(r.sync_status))
      .map((r) => r.entity_id),
  );
  const ids = new Set([...raises.map((r) => r.id), ...server.map((e) => e.id)]);
  const views: SosView[] = [];
  for (const id of ids) {
    const row = raises.find((r) => r.id === id) ?? null;
    const srv = byId.get(id) ?? null;
    const local = row ? (JSON.parse(row.payload) as LocalSos) : null;
    views.push(
      describe({
        id,
        kind: srv?.kind ?? local!.kind,
        peopleCount: srv?.people_count ?? local?.people_count ?? 1,
        raisedAt: srv?.device_recorded_at ?? local!.device_recorded_at,
        row,
        srv,
        cancelPending: pendingCancel.has(id),
      }),
    );
  }
  return views.sort((a, b) => b.raisedAt.localeCompare(a.raisedAt));
}

function describe(x: {
  id: string;
  kind: EmergencyKind;
  peopleCount: number;
  raisedAt: string;
  row: OutboxRow | null;
  srv: EmergencyOut | null;
  cancelPending: boolean;
}): SosView {
  const base = { id: x.id, kind: x.kind, peopleCount: x.peopleCount, raisedAt: x.raisedAt, server: x.srv, cancelPending: x.cancelPending };
  const s = x.srv;
  if (s) {
    if (s.status === 'RESOLVED')
      return { ...base, state: 'RESOLVED', tone: 'success', headline: `Closed by ${s.closed_by ?? 'a responder'}`, detail: s.closing_note, needsOtherMeans: false };
    if (s.status === 'CANCELLED')
      return { ...base, state: 'CANCELLED', tone: 'neutral', headline: 'You withdrew this SOS', detail: s.closing_note, needsOtherMeans: false };
    if (s.status === 'ACKNOWLEDGED')
      return {
        ...base,
        state: 'ACKNOWLEDGED',
        tone: 'success',
        headline: `Received by ${s.acknowledged_by ?? 'a responder'}`,
        detail: s.response_message,
        needsOtherMeans: false,
      };
    return {
      ...base,
      state: 'DELIVERED',
      tone: 'warning',
      headline: 'Delivered to the server. No responder has replied yet.',
      detail: 'Safety officers and your supervisor have been notified in the app. Keep trying your radio until someone replies.',
      needsOtherMeans: true,
    };
  }
  const row = x.row!;
  if (row.sync_status === 'SYNCED') {
    return {
      ...base,
      state: 'DELIVERED',
      tone: 'warning',
      headline: 'Delivered to the server. No responder has replied yet.',
      detail: 'Keep trying your radio until someone replies.',
      needsOtherMeans: true,
    };
  }
  if (row.sync_status === 'FAILED' || row.sync_status === 'CONFLICT_REQUIRES_REVIEW' || row.sync_status === 'DISMISSED') {
    return {
      ...base,
      state: 'REFUSED',
      tone: 'danger',
      headline: 'NOT delivered: the server did not accept this SOS',
      detail: row.error_details ?? 'No reason was given.',
      needsOtherMeans: true,
    };
  }
  return {
    ...base,
    state: 'NOT_SENT',
    tone: 'danger',
    headline: 'Saved on this phone. NOT delivered yet: nobody knows.',
    detail:
      row.sync_status === 'UPLOADING'
        ? 'Sending now…'
        : 'It will be sent the moment this phone reaches the server (tried every 15 seconds). Use your radio or the site emergency phone now.',
    needsOtherMeans: true,
  };
}

// --- safety alerts -----------------------------------------------------------------------------------

export type AlertAnswer = { status: AlertResponseStatus; at: string; confirmed: boolean };

/** The worker's latest answer to an alert: a saved-but-unsent one counts, and says so. */
export function latestAnswer(alert: AlertOut, rows: OutboxRow[]): AlertAnswer | null {
  const local = rows
    .filter((r) => r.event_type === 'ALERT_RESPONDED' && r.entity_id === alert.id && r.sync_status !== 'DISMISSED')
    .map((r) => {
      const p = JSON.parse(r.payload) as { status: AlertResponseStatus; device_recorded_at: string };
      return { status: p.status, at: p.device_recorded_at, confirmed: r.sync_status === 'SYNCED' };
    })
    .sort((a, b) => b.at.localeCompare(a.at))[0];
  const mine = alert.my_response;
  const server = mine ? { status: mine.status, at: mine.device_recorded_at, confirmed: true } : null;
  if (local && (!server || local.at > server.at)) return local;
  return server;
}

export const ANSWER_LABEL: Record<AlertResponseStatus, string> = {
  ACKNOWLEDGED: 'Seen',
  SAFE: 'I am safe',
  NEED_HELP: 'I need help',
};

// --- the 5-minute self-check -------------------------------------------------------------------------

/** No server contact for this long while on shift sounds the alarm on the phone. */
export const CONTACT_ALARM_MS = 10 * 60_000;
export const HEARTBEAT_INTERVAL_MS = 5 * 60_000;
export const LOW_BATTERY = 0.15;
export const BATTERY_WARNING = 0.25;

export type CheckStatus = 'ok' | 'warning' | 'alarm';
export type CheckItem = { key: string; status: CheckStatus; title: string; detail: string };

export type SelfCheckInput = {
  now: number;
  onShift: boolean;
  /** Last time the server confirmed a heartbeat or answered a health check. */
  lastContactAt: number | null;
  networkConnected: boolean | null;
  batteryLevel: number | null; // 0..1, null if the phone does not say
  charging: boolean | null;
  unsentSafety: number;
  service: 'running' | 'stopped' | 'unavailable';
};

function minutes(ms: number): string {
  const m = Math.round(ms / 60_000);
  return m < 90 ? `${m} min` : `${(m / 60).toFixed(1)} h`;
}

export function selfCheck(i: SelfCheckInput): CheckItem[] {
  const items: CheckItem[] = [];
  const silentFor = i.lastContactAt === null ? null : i.now - i.lastContactAt;

  if (i.unsentSafety > 0) {
    items.push({
      key: 'safety_queue',
      status: 'alarm',
      title: `${i.unsentSafety === 1 ? 'An SOS or safety answer has' : `${i.unsentSafety} SOS or safety answers have`} NOT been delivered`,
      detail: 'Nobody has received it yet. Use your radio or the site emergency phone, and move towards signal if you safely can.',
    });
  }

  if (silentFor === null || silentFor > CONTACT_ALARM_MS) {
    const since = silentFor === null ? 'has not reached the safety server yet' : `has not reached the safety server for ${minutes(silentFor)}`;
    items.push({
      key: 'server',
      status: i.onShift ? 'alarm' : 'warning',
      title: `This phone ${since}`,
      detail: i.onShift
        ? 'If you need help, nobody will learn it from this phone. Check in by radio. Your supervisors are alerted automatically when a phone on shift stays silent for about 11 minutes.'
        : 'Messages and records wait on the phone until it reaches the server.',
    });
  } else {
    items.push({ key: 'server', status: 'ok', title: 'In contact with the safety server', detail: `Last contact ${minutes(silentFor)} ago.` });
  }

  if (i.networkConnected === false) {
    items.push({ key: 'network', status: 'warning', title: 'No network on this phone', detail: 'No mobile signal or Wi-Fi here.' });
  }

  if (i.batteryLevel !== null) {
    const pct = `${Math.round(i.batteryLevel * 100)}%`;
    if (i.batteryLevel <= LOW_BATTERY && !i.charging) {
      items.push({
        key: 'battery',
        status: i.onShift ? 'alarm' : 'warning',
        title: `Battery low: ${pct}`,
        detail: 'When the phone switches off, it can no longer send an SOS or check in. Charge it or tell your supervisor.',
      });
    } else if (i.batteryLevel <= BATTERY_WARNING && !i.charging) {
      items.push({ key: 'battery', status: 'warning', title: `Battery ${pct}`, detail: 'Charge the phone soon.' });
    } else {
      items.push({ key: 'battery', status: 'ok', title: `Battery ${pct}${i.charging ? ', charging' : ''}`, detail: '' });
    }
  }

  if (i.onShift && i.service !== 'running') {
    items.push({
      key: 'service',
      status: 'warning',
      title: 'Checks stop when the app is closed',
      detail:
        i.service === 'unavailable'
          ? 'This build cannot keep the safety checks running in the background. Keep the app open during your shift.'
          : 'The background safety service is not running. Open the Safety tab to restart it.',
    });
  }
  return items;
}

export function worstStatus(items: CheckItem[]): CheckStatus {
  if (items.some((x) => x.status === 'alarm')) return 'alarm';
  if (items.some((x) => x.status === 'warning')) return 'warning';
  return 'ok';
}
