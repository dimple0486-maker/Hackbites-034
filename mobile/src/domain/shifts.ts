/**
 * Shift state as the worker should see it: the server's last confirmed shift, with shift events
 * saved on this device but not yet confirmed applied on top.
 */
import type { ShiftOut, ShiftStatus } from '@/api/types';
import type { Tone } from '@/theme';

export type ShiftOutboxType = 'SHIFT_CHECK_IN' | 'SHIFT_BREAK_STARTED' | 'SHIFT_BREAK_ENDED' | 'SHIFT_CHECK_OUT';

/** What the device knows about a queued shift event (from the outbox row). */
export type QueuedShiftEvent = {
  type: ShiftOutboxType;
  shiftId: string;
  siteId: string | null;
  recordedAt: string;
};

export type EffectiveShift = {
  id: string;
  status: Exclude<ShiftStatus, 'ENDED'>;
  siteId: string | null;
  siteName: string | null; // null when the check-in has not reached the server yet
  checkInAt: string;
  /** True when the current state includes events the server has not confirmed. */
  unconfirmed: boolean;
};

export function effectiveShift(
  server: ShiftOut | null,
  queued: QueuedShiftEvent[],
  siteName: (siteId: string) => string | null = () => null,
): EffectiveShift | null {
  let cur: EffectiveShift | null =
    server && server.status !== 'ENDED'
      ? {
          id: server.id,
          status: server.status,
          siteId: server.site.id,
          siteName: server.site.name,
          checkInAt: server.check_in_at,
          unconfirmed: false,
        }
      : null;

  for (const e of queued) {
    if (e.type === 'SHIFT_CHECK_IN') {
      if (cur && cur.id === e.shiftId) continue; // already confirmed by the server
      cur = {
        id: e.shiftId,
        status: 'ACTIVE',
        siteId: e.siteId,
        siteName: e.siteId ? siteName(e.siteId) : null,
        checkInAt: e.recordedAt,
        unconfirmed: true,
      };
      continue;
    }
    if (!cur || cur.id !== e.shiftId) continue;
    if (e.type === 'SHIFT_BREAK_STARTED') cur = { ...cur, status: 'ON_BREAK', unconfirmed: true };
    else if (e.type === 'SHIFT_BREAK_ENDED') cur = { ...cur, status: 'ACTIVE', unconfirmed: true };
    else cur = null; // checked out
  }
  return cur;
}

export const SHIFT_STATUS_VIEW: Record<ShiftStatus, { label: string; tone: Tone }> = {
  ACTIVE: { label: 'On shift', tone: 'success' },
  ON_BREAK: { label: 'On break', tone: 'warning' },
  ENDED: { label: 'Ended', tone: 'neutral' },
};

export const SHIFT_EVENT_LABELS: Record<string, string> = {
  CHECK_IN: 'Checked in',
  BREAK_START: 'Break started',
  BREAK_END: 'Break ended',
  CHECK_OUT: 'Checked out',
  SHIFT_CHECK_IN: 'Check-in',
  SHIFT_BREAK_STARTED: 'Break start',
  SHIFT_BREAK_ENDED: 'Break end',
  SHIFT_CHECK_OUT: 'Check-out',
};

/** Planned shifts a worker can check in against now: from an hour before the start until the end. */
export const PLAN_EARLY_MS = 60 * 60_000;

export function isPlanOpen(plannedStart: string, plannedEnd: string, now = Date.now()): boolean {
  return Date.parse(plannedStart) - PLAN_EARLY_MS <= now && now <= Date.parse(plannedEnd);
}

export function durationText(fromIso: string, toIso: string | null, now = Date.now()): string {
  const end = toIso ? Date.parse(toIso) : now;
  const mins = Math.max(0, Math.round((end - Date.parse(fromIso)) / 60_000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h} h ${m} min` : `${m} min`;
}
