/**
 * Things the worker does that change records on the server. Each one is written to the outbox on
 * this device first, so it is never lost, and then uploaded when the server can be reached.
 * The UI must describe a queued action as saved on the device until the server confirms it.
 */
import { randomUUID } from 'expo-crypto';

import { queryClient } from '@/api/queryClient';
import type {
  AlertResponseIn,
  AlertResponseStatus,
  ChecklistTemplateOut,
  DefectCreate,
  EmergencyKind,
  InspectionCreate,
  InspectionSubmitIn,
  PositionIn,
  ShiftEventIn,
  ShiftEventType,
  SosCancelIn,
  SosIn,
  SosUpdateIn,
  WorkOrderActionIn,
} from '@/api/types';
import { inspectionDrafts, localFiles, localInspections, outbox, type EventType } from '@/database/repositories';
import { GPS_STALE_AFTER_MS, ageMs, type Fix } from '@/domain/geo';
import { toResponses, type Answers } from '@/domain/inspections';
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
  // Check-ins carry no position: the record says so explicitly instead of carrying a guess.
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

// --- photos ------------------------------------------------------------------------------------

/** Queue the upload of photos used by a record, before the record itself (the outbox keeps order). */
async function queuePhotos(workerId: string, siteId: string | null, fileIds: string[]): Promise<void> {
  for (const id of new Set(fileIds)) {
    const f = await localFiles.get(id);
    if (!f) continue; // already on the server (attached earlier and downloaded with the record)
    await outbox.enqueue(
      {
        id,
        workerId,
        siteId,
        entityId: id,
        eventType: 'FILE_UPLOADED',
        payload: { file_id: id },
        deviceRecordedAt: f.created_at,
      },
      { ifAbsent: true },
    );
  }
}

// --- inspections -------------------------------------------------------------------------------

/** What the device keeps about an inspection it started, to show it before the server has it. */
export type LocalInspection = {
  template: ChecklistTemplateOut;
  site: { id: string; code: string; name: string };
  zone: { id: string; code: string; name: string } | null;
  workOrderId: string | null;
};

export async function startInspection(local: LocalInspection): Promise<string> {
  const workerId = requireUser();
  if (!local.template.current) throw new Error('This checklist has no published version.');
  const id = randomUUID();
  const recordedAt = new Date().toISOString();
  const payload: InspectionCreate = {
    id,
    template_version_id: local.template.current.id,
    site_id: local.site.id,
    zone_id: local.zone?.id ?? null,
    work_order_id: local.workOrderId,
    device_recorded_at: recordedAt,
  };
  await localInspections.save(id, workerId, local);
  await outbox.enqueue({
    id,
    workerId,
    siteId: local.site.id,
    entityId: id,
    eventType: 'INSPECTION_STARTED',
    payload,
    deviceRecordedAt: recordedAt,
  });
  await afterSave();
  return id;
}

/** Keep answers on the device as they are entered (not yet in the outbox). */
export async function keepInspectionDraft(inspectionId: string, answers: Answers): Promise<void> {
  await inspectionDrafts.set(inspectionId, requireUser(), answers);
  await queryClient.invalidateQueries({ queryKey: ['local', 'draft', inspectionId] });
}

/** Put the answers into the outbox as a save, or as the final submission. */
export async function recordInspectionAnswers(opts: {
  inspectionId: string;
  siteId: string;
  baseVersion: number;
  answers: Answers;
  submit: boolean;
  note?: string | null;
}): Promise<string> {
  const workerId = requireUser();
  const responses = toResponses(opts.answers);
  await queuePhotos(workerId, opts.siteId, responses.flatMap((r) => r.file_ids ?? []));
  const eventId = randomUUID();
  const recordedAt = new Date().toISOString();
  const payload: InspectionSubmitIn = {
    event_id: eventId,
    base_version: opts.baseVersion,
    device_recorded_at: recordedAt,
    responses,
    ...(opts.submit ? { note: opts.note?.trim() || null } : {}),
  };
  await outbox.enqueue({
    id: eventId,
    workerId,
    siteId: opts.siteId,
    entityId: opts.inspectionId,
    eventType: opts.submit ? 'INSPECTION_COMPLETED' : 'INSPECTION_SAVED',
    payload,
    deviceRecordedAt: recordedAt,
  });
  await inspectionDrafts.clear(opts.inspectionId);
  await queryClient.invalidateQueries({ queryKey: ['local', 'draft', opts.inspectionId] });
  await afterSave();
  return eventId;
}

// --- defects -----------------------------------------------------------------------------------

export async function reportDefect(
  input: Omit<DefectCreate, 'id' | 'device_recorded_at' | 'position'>,
  position: PositionIn = { source: 'NONE' },
): Promise<string> {
  const workerId = requireUser();
  await queuePhotos(workerId, input.site_id, input.file_ids ?? []);
  const id = randomUUID();
  const recordedAt = new Date().toISOString();
  // The worker chooses whether to attach a position; without one the record says NONE instead of guessing.
  const payload: DefectCreate = { ...input, id, device_recorded_at: recordedAt, position };
  await outbox.enqueue({
    id,
    workerId,
    siteId: input.site_id,
    entityId: id,
    eventType: 'DEFECT_REPORTED',
    payload,
    deviceRecordedAt: recordedAt,
  });
  await afterSave();
  return id;
}

// --- records the server refused --------------------------------------------------------------------

/** Send a refused record again, in its original place in the queue. */
export async function retryRecord(id: string): Promise<void> {
  await outbox.retry(id, requireUser());
  await afterSave();
}

/** Remove a refused record from the queue at the worker's request. It is kept as history, never sent. */
export async function dismissRecord(id: string): Promise<void> {
  await outbox.dismiss(id, requireUser());
  await queryClient.invalidateQueries({ queryKey: ['local'] });
}

// --- safety --------------------------------------------------------------------------------------

/** The phone's last known position, described honestly: an old GPS reading is sent as LAST_KNOWN. */
export function positionFromFix(fix: Fix | null): PositionIn {
  if (!fix) return { source: 'NONE' };
  const source = fix.source === 'GPS' ? (ageMs(fix) > GPS_STALE_AFTER_MS ? 'LAST_KNOWN' : 'GPS') : fix.source;
  return {
    source,
    latitude: fix.latitude,
    longitude: fix.longitude,
    accuracy_m: fix.accuracyM,
    recorded_at: fix.recordedAt,
  };
}

/**
 * Raise an SOS. It is saved on the phone first (so it survives no signal, a crash or a flat battery
 * once restarted), then sent at once and retried every 15 seconds until the server confirms it.
 */
export async function raiseSos(opts: {
  kind: EmergencyKind;
  peopleCount: number;
  note?: string | null;
  siteId: string | null;
  shiftId: string | null;
  fix: Fix | null;
}): Promise<string> {
  const workerId = requireUser();
  const id = randomUUID();
  const recordedAt = new Date().toISOString();
  const payload: SosIn = {
    id,
    kind: opts.kind,
    people_count: opts.peopleCount,
    note: opts.note?.trim() || null,
    site_id: opts.siteId,
    shift_id: opts.shiftId,
    checkpoint_id: opts.fix?.source === 'CHECKPOINT' ? (opts.fix.checkpointId ?? null) : null,
    position: positionFromFix(opts.fix),
    device_recorded_at: recordedAt,
  };
  await outbox.enqueue({
    id,
    workerId,
    siteId: opts.siteId,
    entityId: id,
    eventType: 'SOS_TRIGGERED',
    payload,
    deviceRecordedAt: recordedAt,
  });
  await afterSave();
  return id;
}

export async function updateSos(emergencyId: string, update: { note?: string | null; peopleCount?: number | null }) {
  const workerId = requireUser();
  const eventId = randomUUID();
  const recordedAt = new Date().toISOString();
  const payload: SosUpdateIn = {
    event_id: eventId,
    note: update.note?.trim() || null,
    people_count: update.peopleCount ?? null,
    device_recorded_at: recordedAt,
  };
  await outbox.enqueue({
    id: eventId,
    workerId,
    siteId: null,
    entityId: emergencyId,
    eventType: 'SOS_UPDATED',
    payload,
    deviceRecordedAt: recordedAt,
  });
  await afterSave();
}

export async function cancelSos(emergencyId: string, note: string) {
  const workerId = requireUser();
  const eventId = randomUUID();
  const recordedAt = new Date().toISOString();
  const payload: SosCancelIn = { event_id: eventId, note: note.trim(), device_recorded_at: recordedAt };
  await outbox.enqueue({
    id: eventId,
    workerId,
    siteId: null,
    entityId: emergencyId,
    eventType: 'SOS_CANCELLED',
    payload,
    deviceRecordedAt: recordedAt,
  });
  await afterSave();
}

export async function answerAlert(alertId: string, status: AlertResponseStatus, fix: Fix | null, note?: string | null) {
  const workerId = requireUser();
  const id = randomUUID();
  const recordedAt = new Date().toISOString();
  const payload: AlertResponseIn = {
    id,
    status,
    note: note?.trim() || null,
    position: positionFromFix(fix),
    device_recorded_at: recordedAt,
  };
  await outbox.enqueue({
    id,
    workerId,
    siteId: null,
    entityId: alertId,
    eventType: 'ALERT_RESPONDED',
    payload,
    deviceRecordedAt: recordedAt,
  });
  await afterSave();
}
