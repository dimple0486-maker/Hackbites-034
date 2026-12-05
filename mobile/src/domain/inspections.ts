/**
 * Inspection answers and checks. The server makes the final decision; these rules decide what the
 * worker is asked for and show the effect of answers saved on the device but not yet confirmed.
 * An item without an answer stays unanswered: nothing is ever filled in by default.
 */
import type { ChecklistItem, InspectionStatus, ResponseIn, ResponseValue } from '@/api/types';
import type { Tone } from '@/theme';

export type Answer = { value: ResponseValue | null; note: string | null; file_ids: string[] };
export type Answers = Record<string, Answer>;

export const EDITABLE: InspectionStatus[] = ['ASSIGNED', 'IN_PROGRESS', 'RETURNED'];
export type InspectionGroup = 'open' | 'submitted' | 'closed';

export function isEditable(status: InspectionStatus): boolean {
  return EDITABLE.includes(status);
}

export const EMPTY_ANSWER: Answer = { value: null, note: null, file_ids: [] };

/** Server answers, then each queued save/submit in order, then unsaved local edits. */
export function mergeAnswers(...layers: (Answers | ResponseIn[] | undefined | null)[]): Answers {
  const out: Answers = {};
  for (const layer of layers) {
    if (!layer) continue;
    const entries: [string, Answer][] = Array.isArray(layer)
      ? layer.map((r) => [r.item_key, { value: r.value ?? null, note: r.note ?? null, file_ids: r.file_ids ?? [] }])
      : Object.entries(layer);
    for (const [key, a] of entries) {
      const prev = out[key];
      // Photos are evidence: once attached they are only ever added to, never dropped by a later save.
      const files = [...new Set([...(prev?.file_ids ?? []), ...a.file_ids])];
      out[key] = { value: a.value, note: a.note, file_ids: files };
    }
  }
  return out;
}

export function toResponses(answers: Answers): ResponseIn[] {
  return Object.entries(answers).map(([item_key, a]) => ({
    item_key,
    value: a.value,
    note: a.note?.trim() || null,
    file_ids: a.file_ids,
  }));
}

export type ItemProblem = { key: string; message: string };

/** What still blocks submission, item by item (same rules as the server). */
export function problemsBeforeSubmit(items: ChecklistItem[], answers: Answers): ItemProblem[] {
  const out: ItemProblem[] = [];
  for (const item of items) {
    const a = answers[item.key];
    if (!a || a.value === null) out.push({ key: item.key, message: 'Not answered yet' });
    else if (a.value === 'NOT_APPLICABLE' && item.allow_not_applicable === false)
      out.push({ key: item.key, message: '“Not applicable” is not allowed for this item' });
    else if (a.value === 'NON_COMPLIANT' && item.note_required_if_non_compliant !== false && !a.note?.trim())
      out.push({ key: item.key, message: 'Describe what was found' });
  }
  return out;
}

export function answeredCount(items: ChecklistItem[], answers: Answers): number {
  return items.filter((i) => answers[i.key]?.value != null).length;
}

/** Effective status, given queued actions that have not reached the server. */
export function effectiveInspectionStatus(
  serverStatus: InspectionStatus | null,
  queued: ('INSPECTION_STARTED' | 'INSPECTION_SAVED' | 'INSPECTION_COMPLETED')[],
): InspectionStatus {
  let s: InspectionStatus = serverStatus ?? 'IN_PROGRESS';
  for (const q of queued) {
    if (!isEditable(s)) continue;
    if (q === 'INSPECTION_SAVED' || q === 'INSPECTION_STARTED') s = 'IN_PROGRESS';
    else s = 'SUBMITTED';
  }
  return s;
}

export function groupOfInspection(status: InspectionStatus): InspectionGroup {
  return isEditable(status) ? 'open' : status === 'SUBMITTED' ? 'submitted' : 'closed';
}

export const INSPECTION_STATUS_VIEW: Record<InspectionStatus, { label: string; tone: Tone }> = {
  ASSIGNED: { label: 'Assigned', tone: 'info' },
  IN_PROGRESS: { label: 'In progress', tone: 'warning' },
  SUBMITTED: { label: 'Submitted', tone: 'info' },
  ACCEPTED: { label: 'Accepted', tone: 'success' },
  RETURNED: { label: 'Returned for corrections', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

export const VALUE_VIEW: Record<ResponseValue, { label: string; tone: Tone }> = {
  COMPLIANT: { label: 'Compliant', tone: 'success' },
  NON_COMPLIANT: { label: 'Non-compliant', tone: 'danger' },
  NOT_APPLICABLE: { label: 'Not applicable', tone: 'neutral' },
};

export const INSPECTION_ACTION_PAST: Record<string, string> = {
  assign: 'Assigned',
  start: 'Started',
  save: 'Progress saved',
  submit: 'Submitted',
  accept: 'Accepted',
  return: 'Returned for corrections',
  cancel: 'Cancelled',
};
