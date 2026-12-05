/**
 * Things the worker does that change records on the server. Each one is written to the outbox on
 * this device first, so it is never lost, and then uploaded when the server can be reached.
 * The UI must describe a queued action as saved on the device until the server confirms it.
 */
import { randomUUID } from 'expo-crypto';

import { queryClient } from '@/api/queryClient';
import type { ShiftEventIn, ShiftEventType, WorkOrderActionIn } from '@/api/types';
import { outbox, type EventType } from '@/database/repositories';
import type { WorkerAction } from '@/domain/workOrders';
import { syncNow } from '@/services/synchronization/syncEngine';
import { useSession } from '@/store/session';

function requireUser(): string {
  const { userId, status } = useSession.getState();
  if (!userId || status !== 'signedIn') throw new Error('Not signed in.');
  return userId;
}

async function afterSave(): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: ['local'] });
  void syncNow();
}

// --- shifts ------------------------------------------------------------------------------------

const SHIFT_OUTBOX_TYPE: Record<ShiftEventType, EventType> = {
  CHECK_IN: 'SHIFT_CHECK_IN',
  BREAK_START: 'SHIFT_BREAK_STARTED',
  BREAK_END: 'SHIFT_BREAK_ENDED',
  CHECK_OUT: 'SHIFT_CHECK_OUT',
};

async function recordShiftEvent(
  type: ShiftEventType,
  shiftId: string | null,
  siteId: string | null,
  extra: Partial<ShiftEventIn> = {},
): Promise<string> {
  const workerId = requireUser();
  const eventId = randomUUID();
  const recordedAt = new Date().toISOString();
  // This version has no positioning: the record says so explicitly instead of carrying a guess.
  const payload: ShiftEventIn = {
    event_id: eventId,
    type,
    device_recorded_at: recordedAt,
    ...(type === 'CHECK_IN' ? { site_id: siteId } : { shift_id: shiftId }),
    position: { source: 'NONE' },
    ...extra,
  };
  // A check-in's id becomes the shift's id, so later events can refer to it before it has synced.
  const entityId = type === 'CHECK_IN' ? eventId : shiftId;
  await outbox.enqueue({
    id: eventId,
    workerId,
    siteId,
    entityId,
    eventType: SHIFT_OUTBOX_TYPE[type],
    payload,
    deviceRecordedAt: recordedAt,
  });
  await afterSave();
  return eventId;
}

export const shiftActions = {
  checkIn: (siteId: string, shiftAssignmentId?: string | null) =>
    recordShiftEvent('CHECK_IN', null, siteId, shiftAssignmentId ? { shift_assignment_id: shiftAssignmentId } : {}),
  breakStart: (shiftId: string, siteId: string | null) => recordShiftEvent('BREAK_START', shiftId, siteId),
  breakEnd: (shiftId: string, siteId: string | null) => recordShiftEvent('BREAK_END', shiftId, siteId),
  checkOut: (shiftId: string, siteId: string | null) => recordShiftEvent('CHECK_OUT', shiftId, siteId),
};

// --- work orders -------------------------------------------------------------------------------

export async function recordWorkOrderAction(opts: {
  workOrderId: string;
  siteId: string;
  action: WorkerAction;
  /** The last version this device received from the server. */
  baseVersion: number;
  note?: string | null;
  safetyInstructionsAcknowledged?: boolean;
}): Promise<string> {
  const workerId = requireUser();
  const eventId = randomUUID();
  const recordedAt = new Date().toISOString();
  const note = opts.note?.trim() || null;
  const payload: WorkOrderActionIn = {
    event_id: eventId,
    action: opts.action,
    base_version: opts.baseVersion,
    device_recorded_at: recordedAt,
    note,
    safety_instructions_acknowledged: !!opts.safetyInstructionsAcknowledged,
  };
  await outbox.enqueue({
    id: eventId,
    workerId,
    siteId: opts.siteId,
    entityId: opts.workOrderId,
    eventType: opts.action === 'start' ? 'WORK_ORDER_STARTED' : 'WORK_ORDER_UPDATED',
    payload,
    deviceRecordedAt: recordedAt,
  });
  await afterSave();
  return eventId;
}
