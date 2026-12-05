/**
 * A client copy of the server's work-order rules, used only to decide which buttons to offer and
 * to show the effect of actions saved offline. The server remains the authority: anything it
 * rejects comes back as a failed record with the server's own message.
 */
import type { WorkOrderPriority, WorkOrderStatus } from '@/api/types';
import type { Tone } from '@/theme';

export type WorkerAction = 'acknowledge' | 'start' | 'hold' | 'resume' | 'submit' | 'note';
export type WorkOrderGroup = 'open' | 'review' | 'closed';

const TRANSITIONS: Record<WorkerAction, { from: WorkOrderStatus[]; to: WorkOrderStatus | null }> = {
  acknowledge: { from: ['ASSIGNED'], to: 'ACKNOWLEDGED' },
  start: { from: ['ASSIGNED', 'ACKNOWLEDGED', 'REJECTED'], to: 'IN_PROGRESS' },
  hold: { from: ['IN_PROGRESS'], to: 'ON_HOLD' },
  resume: { from: ['ON_HOLD'], to: 'IN_PROGRESS' },
  submit: { from: ['IN_PROGRESS'], to: 'SUBMITTED_FOR_REVIEW' },
  note: { from: ['ASSIGNED', 'ACKNOWLEDGED', 'IN_PROGRESS', 'ON_HOLD', 'REJECTED'], to: null },
};

export const NOTE_REQUIRED: ReadonlySet<WorkerAction> = new Set(['hold', 'note']);

export const GROUPS: Record<WorkOrderGroup, WorkOrderStatus[]> = {
  open: ['ASSIGNED', 'ACKNOWLEDGED', 'IN_PROGRESS', 'ON_HOLD', 'REJECTED'],
  review: ['SUBMITTED_FOR_REVIEW'],
  closed: ['APPROVED', 'COMPLETED', 'CANCELLED'],
};

export function groupOf(status: WorkOrderStatus): WorkOrderGroup {
  return GROUPS.review.includes(status) ? 'review' : GROUPS.closed.includes(status) ? 'closed' : 'open';
}

export function canDo(action: WorkerAction, status: WorkOrderStatus): boolean {
  return TRANSITIONS[action].from.includes(status);
}

/** The status after an action, or null if the action is not allowed from this status. */
export function applyAction(status: WorkOrderStatus, action: WorkerAction): WorkOrderStatus | null {
  const t = TRANSITIONS[action];
  if (!t.from.includes(status)) return null;
  return t.to ?? status;
}

/** Actions offered as buttons, in the order the worker would normally use them. */
export function availableActions(status: WorkOrderStatus): WorkerAction[] {
  const order: WorkerAction[] = ['acknowledge', 'start', 'resume', 'submit', 'hold', 'note'];
  return order.filter((a) => canDo(a, status));
}

export const ACTION_LABELS: Record<WorkerAction, string> = {
  acknowledge: 'Acknowledge',
  start: 'Start work',
  hold: 'Put on hold',
  resume: 'Resume work',
  submit: 'Submit for review',
  note: 'Add a note',
};

export const ACTION_PAST: Record<string, string> = {
  create: 'Created',
  acknowledge: 'Acknowledged',
  start: 'Started',
  hold: 'Put on hold',
  resume: 'Resumed',
  submit: 'Submitted for review',
  note: 'Note added',
  approve: 'Approved',
  reject: 'Returned for rework',
  complete: 'Completed',
  cancel: 'Cancelled',
  update: 'Details updated',
  reassign: 'Reassigned',
};

export const STATUS_VIEW: Record<WorkOrderStatus, { label: string; tone: Tone }> = {
  ASSIGNED: { label: 'Assigned', tone: 'info' },
  ACKNOWLEDGED: { label: 'Acknowledged', tone: 'info' },
  IN_PROGRESS: { label: 'In progress', tone: 'warning' },
  ON_HOLD: { label: 'On hold', tone: 'neutral' },
  SUBMITTED_FOR_REVIEW: { label: 'Submitted for review', tone: 'info' },
  APPROVED: { label: 'Approved', tone: 'success' },
  REJECTED: { label: 'Returned for rework', tone: 'danger' },
  COMPLETED: { label: 'Completed', tone: 'success' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

export const PRIORITY_VIEW: Record<WorkOrderPriority, { label: string; tone: Tone }> = {
  CRITICAL: { label: 'Critical', tone: 'danger' },
  HIGH: { label: 'High', tone: 'warning' },
  MEDIUM: { label: 'Medium', tone: 'info' },
  LOW: { label: 'Low', tone: 'neutral' },
};

/** A queued action as stored in the outbox payload. */
export type QueuedAction = { action: WorkerAction; note?: string | null };

/**
 * The status the worker should see: the last status the server confirmed, with actions that are
 * saved on this device but not yet confirmed applied on top (in the order they were made).
 */
export function effectiveStatus(serverStatus: WorkOrderStatus, queued: QueuedAction[]): WorkOrderStatus {
  let s = serverStatus;
  for (const q of queued) s = applyAction(s, q.action) ?? s;
  return s;
}

export function isOverdue(dueAt: string | null | undefined, status: WorkOrderStatus, now = Date.now()): boolean {
  return !!dueAt && groupOf(status) === 'open' && Date.parse(dueAt) < now;
}
