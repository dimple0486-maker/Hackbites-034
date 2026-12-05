/**
 * Shift, work-order and notification requests. Reads go through `cachedFetch`: the server's answer
 * is saved on the device, and when the server cannot be reached the saved copy is returned instead,
 * marked `fromCache` with the time the server sent it. Nothing is ever invented to fill a gap.
 */
import { apiCache } from '@/database/repositories';
import { groupOfInspection, type InspectionGroup } from '@/domain/inspections';
import { groupOf, type WorkOrderGroup } from '@/domain/workOrders';
import { apiRequest } from './client';
import { ApiError } from './errors';
import type {
  AlarmOut,
  AlertOut,
  CheckpointScanOut,
  ChecklistTemplateOut,
  CurrentShiftOut,
  DefectDetailOut,
  DefectOptions,
  DefectOut,
  EmergencyOut,
  HeartbeatIn,
  HeartbeatOut,
  InspectionDetailOut,
  InspectionOut,
  NotificationPage,
  ShiftAssignmentOut,
  SafetyConsole,
  ShiftOut,
  SiteMapBundle,
  SiteOut,
  SyncConflictOut,
  WorkerAdminOut,
  WorkOrderDetailOut,
  WorkOrderOut,
  WorkerCreate,
  WorkerCredentialsOut,
} from './types';

export type Cached<T> = { data: T; fetchedAt: string; fromCache: boolean };

/** Errors after which the saved copy is the right thing to show. */
function shouldUseSavedCopy(e: unknown): boolean {
  return e instanceof ApiError && (e.isConnectivity || (e.kind === 'http' && (e.status ?? 0) >= 500));
}

export async function cachedFetch<T>(userId: string, key: string, fetcher: () => Promise<T>): Promise<Cached<T>> {
  try {
    const data = await fetcher();
    const fetchedAt = new Date().toISOString();
    await apiCache.set(userId, key, data, fetchedAt);
    return { data, fetchedAt, fromCache: false };
  } catch (e) {
    if (shouldUseSavedCopy(e)) {
      const saved = await apiCache.get<T>(userId, key);
      if (saved) return { ...saved, fromCache: true };
    }
    throw e;
  }
}

export const cacheKeys = {
  currentShift: 'shift.current',
  assignments: 'shift.assignments',
  history: 'shift.history',
  workOrders: (group: WorkOrderGroup) => `wo.list.${group}`,
  workOrder: (id: string) => `wo.detail.${id}`,
  notifications: 'notifications',
  templates: 'checklist.templates',
  inspections: (group: InspectionGroup) => `insp.list.${group}`,
  inspection: (id: string) => `insp.detail.${id}`,
  defectOptions: 'defect.options',
  myDefects: 'defect.mine',
  defect: (id: string) => `defect.detail.${id}`,
  siteMap: (siteId: string) => `map.site.${siteId}`,
  myScans: 'positions.scans',
  myConflicts: 'sync.conflicts',
  myEmergencies: 'safety.sos.mine',
  myAlerts: 'safety.alerts',
  console: 'safety.console',
};

// --- requests ----------------------------------------------------------------------------------

export const api = {
  currentShift: () => apiRequest<CurrentShiftOut>('/shifts/current'),
  shiftAssignments: () => apiRequest<ShiftAssignmentOut[]>('/shifts/assignments'),
  shiftHistory: () => apiRequest<ShiftOut[]>('/shifts/history?limit=30'),
  workOrders: (group: WorkOrderGroup) => apiRequest<WorkOrderOut[]>(`/work-orders/assigned?group=${group}`),
  workOrder: (id: string) => apiRequest<WorkOrderDetailOut>(`/work-orders/${encodeURIComponent(id)}`),
  notifications: () => apiRequest<NotificationPage>('/worker/notifications?limit=50'),
  markNotificationRead: (id: string) =>
    apiRequest<void>(`/worker/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' }),
  markAllNotificationsRead: () => apiRequest<void>('/worker/notifications/read-all', { method: 'POST' }),
  checklistTemplates: () => apiRequest<ChecklistTemplateOut[]>('/checklist-templates'),
  inspections: (group: InspectionGroup) => apiRequest<InspectionOut[]>(`/inspections/assigned?group=${group}`),
  inspection: (id: string) => apiRequest<InspectionDetailOut>(`/inspections/${encodeURIComponent(id)}`),
  defectOptions: () => apiRequest<DefectOptions>('/defects/options'),
  myDefects: () => apiRequest<DefectOut[]>('/defects/my-reports?limit=50'),
  defect: (id: string) => apiRequest<DefectDetailOut>(`/defects/${encodeURIComponent(id)}`),
  siteMap: (siteId: string) => apiRequest<SiteMapBundle>(`/sites/${encodeURIComponent(siteId)}/map`),
  myScans: () => apiRequest<CheckpointScanOut[]>('/positions/checkpoint-scans?limit=20'),
  myConflicts: () => apiRequest<SyncConflictOut[]>('/sync/conflicts?limit=100'),
  // Safety
  myEmergencies: () => apiRequest<EmergencyOut[]>('/emergencies/mine?limit=20'),
  myAlerts: () => apiRequest<AlertOut[]>('/safety/alerts'),
  heartbeat: (body: HeartbeatIn) =>
    apiRequest<HeartbeatOut>('/safety/heartbeat', { method: 'POST', body, timeoutMs: 15_000 }),
  // Responders (supervisors, safety officers, administrators)
  safetyConsole: () => apiRequest<SafetyConsole>('/manage/safety-console', { timeoutMs: 15_000 }),
  respondToEmergency: (id: string, message: string) =>
    apiRequest<EmergencyOut>(`/manage/emergencies/${encodeURIComponent(id)}/respond`, {
      method: 'POST',
      body: { message },
    }),
  resolveEmergency: (id: string, note: string) =>
    apiRequest<EmergencyOut>(`/manage/emergencies/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      body: { note },
    }),
  acknowledgeAlarm: (id: string, note: string) =>
    apiRequest<AlarmOut>(`/manage/health-alarms/${encodeURIComponent(id)}/acknowledge`, {
      method: 'POST',
      body: { note },
    }),
  // Administrators
  adminSites: () => apiRequest<SiteOut[]>('/admin/sites'),
  createWorker: (body: WorkerCreate) =>
    apiRequest<WorkerCredentialsOut>('/admin/workers', { method: 'POST', body }),
  setWorkerSites: (id: string, siteIds: string[], primarySiteId: string | null) =>
    apiRequest<WorkerAdminOut>(`/admin/workers/${encodeURIComponent(id)}/sites`, {
      method: 'PUT',
      body: { site_ids: siteIds, primary_site_id: primarySiteId },
    }),
};

// --- keeping saved copies consistent after the server confirms a change ---------------------------

/** Save the shift the server returned, so the device shows confirmed state even if it goes offline now. */
export async function saveConfirmedShift(userId: string, shift: ShiftOut): Promise<void> {
  const fetchedAt = new Date().toISOString();
  const current: CurrentShiftOut = { shift: shift.status === 'ENDED' ? null : shift };
  await apiCache.set(userId, cacheKeys.currentShift, current, fetchedAt);
}

/** Save a work order the server returned, into its detail copy and the list copies. */
export async function saveConfirmedWorkOrder(userId: string, wo: WorkOrderDetailOut): Promise<void> {
  const fetchedAt = new Date().toISOString();
  await apiCache.set(userId, cacheKeys.workOrder(wo.id), wo, fetchedAt);
  const { events: _events, ...item } = wo;
  const target = groupOf(wo.status);
  for (const group of ['open', 'review', 'closed'] as const) {
    const key = cacheKeys.workOrders(group);
    const saved = await apiCache.get<WorkOrderOut[]>(userId, key);
    if (!saved) continue;
    const others = saved.data.filter((w) => w.id !== wo.id);
    const next = group === target ? [item, ...others] : others;
    // Keep the original fetch time: the rest of the list is no newer than it was.
    await apiCache.set(userId, key, next, saved.fetchedAt);
  }
}

/** Save an inspection the server returned into its detail copy and the list copies. */
export async function saveConfirmedInspection(userId: string, insp: InspectionDetailOut): Promise<void> {
  const fetchedAt = new Date().toISOString();
  await apiCache.set(userId, cacheKeys.inspection(insp.id), insp, fetchedAt);
  const { responses: _r, events: _e, defects: _d, ...item } = insp;
  const target = groupOfInspection(insp.status);
  for (const group of ['open', 'submitted', 'closed'] as const) {
    const key = cacheKeys.inspections(group);
    const saved = await apiCache.get<InspectionOut[]>(userId, key);
    if (!saved) continue;
    const others = saved.data.filter((i) => i.id !== insp.id);
    await apiCache.set(userId, key, group === target ? [item, ...others] : others, saved.fetchedAt);
  }
}

/** Save a defect the server returned into its detail copy and the "my reports" copy. */
export async function saveConfirmedDefect(userId: string, defect: DefectDetailOut): Promise<void> {
  const fetchedAt = new Date().toISOString();
  await apiCache.set(userId, cacheKeys.defect(defect.id), defect, fetchedAt);
  const { history: _h, ...item } = defect;
  const saved = await apiCache.get<DefectOut[]>(userId, cacheKeys.myDefects);
  if (saved) {
    await apiCache.set(userId, cacheKeys.myDefects, [item, ...saved.data.filter((d) => d.id !== defect.id)], saved.fetchedAt);
  }
}

/** Add a scan the server confirmed to the saved "my scans" copy. */
export async function saveConfirmedScan(userId: string, scan: CheckpointScanOut): Promise<void> {
  const saved = await apiCache.get<CheckpointScanOut[]>(userId, cacheKeys.myScans);
  const rest = (saved?.data ?? []).filter((s) => s.id !== scan.id);
  await apiCache.set(userId, cacheKeys.myScans, [scan, ...rest].slice(0, 20), saved?.fetchedAt ?? new Date().toISOString());
}

/** Keep the server's copy of an SOS the phone just delivered, so its state shows even if it goes offline now. */
export async function saveConfirmedEmergency(userId: string, e: EmergencyOut): Promise<void> {
  const saved = await apiCache.get<EmergencyOut[]>(userId, cacheKeys.myEmergencies);
  const rest = (saved?.data ?? []).filter((x) => x.id !== e.id);
  await apiCache.set(userId, cacheKeys.myEmergencies, [e, ...rest].slice(0, 20), saved?.fetchedAt ?? new Date().toISOString());
}
