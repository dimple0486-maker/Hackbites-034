import { useQuery } from '@tanstack/react-query';

import { ApiError } from '@/api/errors';
import { api, cachedFetch, cacheKeys } from '@/api/operations';
import type {
  ChecklistItem,
  DefectCreate,
  DefectDetailOut,
  DefectOut,
  InspectionDetailOut,
  InspectionOut,
  InspectionStatus,
  InspectionSubmitIn,
} from '@/api/types';
import { apiCache, inspectionDrafts, localInspections, outbox, type OutboxRow } from '@/database/repositories';
import {
  effectiveInspectionStatus,
  mergeAnswers,
  type Answers,
  type InspectionGroup,
} from '@/domain/inspections';
import type { LocalInspection } from '@/services/actions';
import { useSession } from '@/store/session';
import { isInFlight, isProblem, useUnsynced } from './useOperations';

function useUserId() {
  return useSession((s) => s.userId);
}

const INSPECTION_EVENTS = new Set(['INSPECTION_STARTED', 'INSPECTION_SAVED', 'INSPECTION_COMPLETED']);
type InspectionEventType = 'INSPECTION_STARTED' | 'INSPECTION_SAVED' | 'INSPECTION_COMPLETED';

// --- checklists and options ----------------------------------------------------------------------

export function useChecklistTemplates() {
  const userId = useUserId();
  return useQuery({
    queryKey: ['ops', 'templates', userId],
    queryFn: () => cachedFetch(userId!, cacheKeys.templates, api.checklistTemplates),
    enabled: !!userId,
  });
}

export function useDefectOptions() {
  const userId = useUserId();
  return useQuery({
    queryKey: ['ops', 'defect-options', userId],
    queryFn: () => cachedFetch(userId!, cacheKeys.defectOptions, api.defectOptions),
    enabled: !!userId,
  });
}

// --- inspections -------------------------------------------------------------------------------

export function useInspections(group: InspectionGroup) {
  const userId = useUserId();
  return useQuery({
    queryKey: ['ops', 'insp', 'list', group, userId],
    queryFn: () => cachedFetch(userId!, cacheKeys.inspections(group), () => api.inspections(group)),
    enabled: !!userId,
  });
}

/** Inspections started on this device that the server has not confirmed yet. */
export function useLocalInspections() {
  const userId = useUserId();
  const unsynced = useUnsynced();
  const local = useQuery({
    queryKey: ['local', 'inspections', userId],
    queryFn: () => localInspections.list<LocalInspection>(userId!),
    enabled: !!userId,
  });
  const pendingStarts = new Map(
    (unsynced.data ?? []).filter((r) => r.event_type === 'INSPECTION_STARTED').map((r) => [r.id, r]),
  );
  return (local.data ?? [])
    .filter((l) => pendingStarts.has(l.id))
    .map((l) => ({ ...l, row: pendingStarts.get(l.id)! }));
}

type ServerSource =
  | { kind: 'server'; data: InspectionDetailOut; fetchedAt: string; fromCache: boolean }
  | { kind: 'summary'; data: InspectionOut; fetchedAt: string }
  | { kind: 'device'; data: LocalInspection; createdAt: string };

function useInspectionSource(id: string | undefined) {
  const userId = useUserId();
  return useQuery({
    queryKey: ['ops', 'insp', 'detail', id, userId],
    enabled: !!userId && !!id,
    queryFn: async (): Promise<ServerSource> => {
      try {
        const r = await cachedFetch(userId!, cacheKeys.inspection(id!), () => api.inspection(id!));
        return { kind: 'server', ...r };
      } catch (e) {
        const notThereYet = e instanceof ApiError && (e.isConnectivity || e.status === 404);
        if (!notThereYet) throw e;
        const local = await localInspections.get<LocalInspection>(id!);
        if (local) return { kind: 'device', data: local.data, createdAt: local.createdAt };
        if (e instanceof ApiError && e.isConnectivity) {
          for (const group of ['open', 'submitted', 'closed'] as const) {
            const saved = await apiCache.get<InspectionOut[]>(userId!, cacheKeys.inspections(group));
            const item = saved?.data.find((i) => i.id === id);
            if (saved && item) return { kind: 'summary', data: item, fetchedAt: saved.fetchedAt };
          }
        }
        throw e;
      }
    },
  });
}

export type InspectionView = {
  id: string;
  number: string | null; // null until the server has it
  status: InspectionStatus;
  serverStatus: InspectionStatus | null;
  serverVersion: number;
  templateName: string;
  templateVersion: number | null;
  items: ChecklistItem[] | null; // null when only the summary is on the device
  siteId: string;
  siteName: string;
  zoneName: string | null;
  instructions: string | null;
  dueAt: string | null;
  reviewNote: { note: string; by: string; action: string } | null;
  detail: InspectionDetailOut | null;
  /** Answers including unsaved edits on this device. */
  answers: Answers;
  /** Answers the server has or that are queued for it (no unsaved edits). */
  savedAnswers: Answers;
  hasDraft: boolean;
  draftUpdatedAt: string | null;
  inFlight: OutboxRow[];
  problems: OutboxRow[];
  source: 'server' | 'saved-copy' | 'summary' | 'device';
  fetchedAt: string | null;
};

/** Pure: combine what the server last sent, queued records and unsaved edits into what is shown. */
export function buildInspectionView(
  id: string,
  src: ServerSource,
  rows: OutboxRow[],
  draft: Answers | null,
  draftUpdatedAt: string | null = null,
): InspectionView {
  const mine = rows.filter((r) => r.entity_id === id && INSPECTION_EVENTS.has(r.event_type));
  const inFlight = mine.filter(isInFlight);
  const queuedResponses = inFlight
    .filter((r) => r.event_type !== 'INSPECTION_STARTED')
    .map((r) => (JSON.parse(r.payload) as InspectionSubmitIn).responses);
  const serverResponses = src.kind === 'server' ? src.data.responses : null;
  const savedAnswers = mergeAnswers(serverResponses, ...queuedResponses);
  const serverStatus = src.kind === 'device' ? null : src.data.status;

  const base = {
    id,
    serverStatus,
    status: effectiveInspectionStatus(serverStatus, inFlight.map((r) => r.event_type as InspectionEventType)),
    answers: mergeAnswers(savedAnswers, draft),
    savedAnswers,
    hasDraft: !!draft && Object.keys(draft).length > 0,
    draftUpdatedAt,
    inFlight,
    problems: mine.filter(isProblem),
  };

  if (src.kind === 'device') {
    const l = src.data;
    return {
      ...base,
      number: null,
      serverVersion: 1, // the version a newly started inspection has on the server
      templateName: l.template.name,
      templateVersion: l.template.current?.version ?? null,
      items: l.template.current?.items ?? [],
      siteId: l.site.id,
      siteName: l.site.name,
      zoneName: l.zone?.name ?? null,
      instructions: null,
      dueAt: null,
      reviewNote: null,
      detail: null,
      source: 'device',
      fetchedAt: null,
    };
  }
  const d = src.data;
  const review = d.latest_review;
  return {
    ...base,
    number: d.number,
    serverVersion: d.version,
    templateName: d.template.name,
    templateVersion: d.template.current?.version ?? null,
    items: src.kind === 'server' ? (d.template.current?.items ?? []) : (d.template.current?.items ?? null),
    siteId: d.site.id,
    siteName: d.site.name,
    zoneName: d.zone?.name ?? null,
    instructions: d.instructions,
    dueAt: d.due_at,
    reviewNote: review?.note ? { note: review.note, by: review.actor.full_name, action: review.action } : null,
    detail: src.kind === 'server' ? src.data : null,
    source: src.kind === 'summary' ? 'summary' : src.fromCache ? 'saved-copy' : 'server',
    fetchedAt: src.fetchedAt,
  };
}

export function useInspection(id: string | undefined) {
  const source = useInspectionSource(id);
  const unsynced = useUnsynced();
  const draft = useQuery({
    queryKey: ['local', 'draft', id],
    queryFn: () => inspectionDrafts.get<Answers>(id!),
    enabled: !!id,
  });
  const view =
    source.data && id
      ? buildInspectionView(id, source.data, unsynced.data ?? [], draft.data?.data ?? null, draft.data?.updatedAt ?? null)
      : null;
  return {
    view,
    error: source.error,
    isLoading: source.isLoading || draft.isLoading,
    refetch: () => Promise.all([source.refetch(), unsynced.refetch(), draft.refetch()]),
  };
}

// --- defects -----------------------------------------------------------------------------------

export function useMyDefects() {
  const userId = useUserId();
  return useQuery({
    queryKey: ['ops', 'defects', 'mine', userId],
    queryFn: () => cachedFetch(userId!, cacheKeys.myDefects, api.myDefects),
    enabled: !!userId,
  });
}

/** Defect reports saved on this device that the server has not confirmed. */
export function localDefectReports(rows: OutboxRow[]): { row: OutboxRow; payload: DefectCreate }[] {
  return rows
    .filter((r) => r.event_type === 'DEFECT_REPORTED')
    .map((row) => ({ row, payload: JSON.parse(row.payload) as DefectCreate }));
}

export type DefectSource =
  | { kind: 'server'; data: DefectDetailOut; fetchedAt: string; fromCache: boolean }
  | { kind: 'summary'; data: DefectOut; fetchedAt: string }
  | { kind: 'device'; payload: DefectCreate; row: OutboxRow };

export function useDefect(id: string | undefined) {
  const userId = useUserId();
  return useQuery({
    queryKey: ['ops', 'defects', 'detail', id, userId],
    enabled: !!userId && !!id,
    queryFn: async (): Promise<DefectSource> => {
      try {
        const r = await cachedFetch(userId!, cacheKeys.defect(id!), () => api.defect(id!));
        return { kind: 'server', ...r };
      } catch (e) {
        if (!(e instanceof ApiError) || !(e.isConnectivity || e.status === 404)) throw e;
        const row = await outbox.get(id!);
        if (row && row.event_type === 'DEFECT_REPORTED' && row.sync_status !== 'SYNCED') {
          return { kind: 'device', row, payload: JSON.parse(row.payload) as DefectCreate };
        }
        if (e.isConnectivity) {
          const saved = await apiCache.get<DefectOut[]>(userId!, cacheKeys.myDefects);
          const item = saved?.data.find((d) => d.id === id);
          if (saved && item) return { kind: 'summary', data: item, fetchedAt: saved.fetchedAt };
        }
        throw e;
      }
    },
  });
}
