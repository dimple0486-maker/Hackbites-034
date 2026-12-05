import { useQuery } from '@tanstack/react-query';

import { ApiError } from '@/api/errors';
import { api, cachedFetch, cacheKeys, type Cached } from '@/api/operations';
import type { WorkOrderDetailOut, WorkOrderOut } from '@/api/types';
import { apiCache, outbox, type OutboxRow } from '@/database/repositories';
import { effectiveShift, type QueuedShiftEvent, type ShiftOutboxType } from '@/domain/shifts';
import { effectiveStatus, type QueuedAction, type WorkOrderGroup } from '@/domain/workOrders';
import { useSession } from '@/store/session';
import { useWorkerProfile } from './useWorkerProfile';

/** Statuses that still count towards what the worker sees (the server may yet accept them). */
const IN_FLIGHT = new Set(['PENDING', 'UPLOADING', 'RETRY_REQUIRED']);
/** Statuses that need the worker's attention: the server did not accept them. */
const PROBLEM = new Set(['FAILED', 'CONFLICT_REQUIRES_REVIEW']);

export const isInFlight = (r: OutboxRow) => IN_FLIGHT.has(r.sync_status);
export const isProblem = (r: OutboxRow) => PROBLEM.has(r.sync_status);

function useUserId() {
  return useSession((s) => s.userId);
}

/** Records on this device that the server has not confirmed (oldest first). */
export function useUnsynced() {
  const userId = useUserId();
  return useQuery({
    queryKey: ['local', 'unsynced', userId],
    queryFn: () => outbox.unsynced(userId!),
    enabled: !!userId,
  });
}

export function useRecentRecords(limit = 50) {
  const userId = useUserId();
  return useQuery({
    queryKey: ['local', 'recent', userId, limit],
    queryFn: () => outbox.recent(userId!, limit),
    enabled: !!userId,
  });
}

// --- shifts ------------------------------------------------------------------------------------

export function toQueuedShiftEvent(r: OutboxRow): QueuedShiftEvent | null {
  if (!r.event_type.startsWith('SHIFT_') || !r.entity_id) return null;
  return {
    type: r.event_type as ShiftOutboxType,
    shiftId: r.entity_id,
    siteId: r.site_id,
    recordedAt: r.device_recorded_at,
  };
}

export function useCurrentShift() {
  const userId = useUserId();
  const { profile } = useWorkerProfile();
  const server = useQuery({
    queryKey: ['ops', 'shift', 'current', userId],
    queryFn: () => cachedFetch(userId!, cacheKeys.currentShift, api.currentShift),
    enabled: !!userId,
  });
  const unsynced = useUnsynced();
  const rows = (unsynced.data ?? []).filter((r) => r.event_type.startsWith('SHIFT_'));
  const queued = rows.filter(isInFlight).map(toQueuedShiftEvent).filter((e): e is QueuedShiftEvent => !!e);
  const siteName = (id: string) => profile?.sites.find((s) => s.id === id)?.name ?? null;

  const known = server.isSuccess || queued.length > 0;
  return {
    /** null = not on shift; undefined = not known (never downloaded and nothing saved on the device). */
    shift: known ? effectiveShift(server.data?.data.shift ?? null, queued, siteName) : undefined,
    server: server.data ?? null,
    serverError: server.error,
    queued,
    problems: rows.filter(isProblem),
    isLoading: server.isLoading || unsynced.isLoading,
    refetch: () => Promise.all([server.refetch(), unsynced.refetch()]),
  };
}

export function useShiftAssignments() {
  const userId = useUserId();
  return useQuery({
    queryKey: ['ops', 'shift', 'assignments', userId],
    queryFn: () => cachedFetch(userId!, cacheKeys.assignments, api.shiftAssignments),
    enabled: !!userId,
  });
}

export function useShiftHistory() {
  const userId = useUserId();
  return useQuery({
    queryKey: ['ops', 'shift', 'history', userId],
    queryFn: () => cachedFetch(userId!, cacheKeys.history, api.shiftHistory),
    enabled: !!userId,
  });
}

// --- work orders -------------------------------------------------------------------------------

export function queuedActionsFor(rows: OutboxRow[], workOrderId: string): QueuedAction[] {
  return rows
    .filter((r) => r.entity_id === workOrderId && r.event_type.startsWith('WORK_ORDER_') && isInFlight(r))
    .map((r) => JSON.parse(r.payload) as QueuedAction);
}

export function useWorkOrders(group: WorkOrderGroup) {
  const userId = useUserId();
  return useQuery({
    queryKey: ['ops', 'wo', 'list', group, userId],
    queryFn: () => cachedFetch(userId!, cacheKeys.workOrders(group), () => api.workOrders(group)),
    enabled: !!userId,
  });
}

export type WorkOrderView = Cached<WorkOrderDetailOut | WorkOrderOut> & {
  /** True when only the list entry is on the device: the history has not been downloaded. */
  partial: boolean;
};

export function useWorkOrder(id: string | undefined) {
  const userId = useUserId();
  return useQuery({
    queryKey: ['ops', 'wo', 'detail', id, userId],
    enabled: !!userId && !!id,
    queryFn: async (): Promise<WorkOrderView> => {
      try {
        return { ...(await cachedFetch(userId!, cacheKeys.workOrder(id!), () => api.workOrder(id!))), partial: false };
      } catch (e) {
        if (!(e instanceof ApiError) || !e.isConnectivity) throw e;
        // Offline and never opened before: fall back to the entry saved with a work-order list.
        for (const group of ['open', 'review', 'closed'] as const) {
          const saved = await apiCache.get<WorkOrderOut[]>(userId!, cacheKeys.workOrders(group));
          const item = saved?.data.find((w) => w.id === id);
          if (saved && item) return { data: item, fetchedAt: saved.fetchedAt, fromCache: true, partial: true };
        }
        throw e;
      }
    },
  });
}

/** The status to display for a work order, including actions saved on this device. */
export function effectiveStatusOf(wo: WorkOrderOut, rows: OutboxRow[]) {
  return effectiveStatus(wo.status, queuedActionsFor(rows, wo.id));
}

// --- notifications -----------------------------------------------------------------------------

export function useNotifications() {
  const userId = useUserId();
  return useQuery({
    queryKey: ['ops', 'notifications', userId],
    queryFn: () => cachedFetch(userId!, cacheKeys.notifications, api.notifications),
    enabled: !!userId,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
}
