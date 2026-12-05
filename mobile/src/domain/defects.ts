import type { DefectStatus } from '@/api/types';
import type { Tone } from '@/theme';

export const DEFECT_STATUS_VIEW: Record<DefectStatus, { label: string; tone: Tone }> = {
  REPORTED: { label: 'Reported', tone: 'info' },
  ACKNOWLEDGED: { label: 'Acknowledged', tone: 'info' },
  ACTION_ASSIGNED: { label: 'Action assigned', tone: 'warning' },
  RESOLVED: { label: 'Resolved', tone: 'success' },
  CLOSED: { label: 'Closed', tone: 'neutral' },
  REJECTED: { label: 'Not accepted as a defect', tone: 'neutral' },
};

export const MAX_PHOTOS = 5;
export const TITLE_MAX = 200;
export const DESCRIPTION_MAX = 5000;

export type DefectDraftInput = {
  siteId: string | null;
  categoryId: string | null;
  severityId: string | null;
  title: string;
  description: string;
};

/** Field problems before a report can be saved. Empty when it is complete. */
export function defectProblems(d: DefectDraftInput): Partial<Record<keyof DefectDraftInput, string>> {
  const p: Partial<Record<keyof DefectDraftInput, string>> = {};
  if (!d.siteId) p.siteId = 'Choose the site';
  if (!d.categoryId) p.categoryId = 'Choose a category';
  if (!d.severityId) p.severityId = 'Choose a severity';
  if (!d.title.trim()) p.title = 'Give the defect a short title';
  else if (d.title.trim().length > TITLE_MAX) p.title = `At most ${TITLE_MAX} characters`;
  if (!d.description.trim()) p.description = 'Describe what you found';
  else if (d.description.trim().length > DESCRIPTION_MAX) p.description = `At most ${DESCRIPTION_MAX} characters`;
  return p;
}
