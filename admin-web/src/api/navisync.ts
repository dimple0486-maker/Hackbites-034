/**
 * Connection between NAVI-ADMIN and the NAVI-SYNC server (the same server the worker phone app uses).
 *
 * Server address, in order of preference:
 *   1. `?api=https://...` in the page address (remembered in this browser), so a changing tunnel address
 *      does not need a rebuild;
 *   2. VITE_NAVISYNC_API_URL at build time (e.g. in Render's environment settings).
 * Organisation code: `?org=CODE` (remembered), VITE_NAVISYNC_ORG_CODE, or typed as "CODE/EMPLOYEE-ID" in
 * the operator ID box.
 *
 * Real data only: where the server has no value for something the dashboard displays (tunnel position,
 * level, task progress, smart tag), the value is marked unknown instead of invented. Workers without a known
 * position are not drawn in the 3D view.
 */
import { LEVEL_META, TUNNEL_NETWORK, findZoneAtPosition } from "@/data/tunnelGraph";
import type {
  AlertIncident,
  AlertSeverity,
  BroadcastMessage,
  BroadcastPriority,
  BroadcastTemplateId,
  DeliveryReceiptStatus,
  IncidentState,
  IncidentTransition,
  LevelId,
  UserRole,
  Vec3,
  Worker,
  WorkerStatus,
  WorkerTeam,
} from "@/types/domain";

// ---------------------------------------------------------------- configuration

const API_KEY = "navisync_api_url";
const ORG_KEY = "navisync_org_code";
const TOKENS_KEY = "navisync_tokens";
// Build-time settings (Vite replaces import.meta.env at build time).
const viteEnv = (import.meta as unknown as { env: Record<string, string | undefined> }).env;

function rememberFromQuery(param: string, key: string): void {
  if (typeof window === "undefined") return;
  const value = new URLSearchParams(window.location.search).get(param);
  if (value) window.localStorage.setItem(key, value.trim());
}
rememberFromQuery("api", API_KEY);
rememberFromQuery("org", ORG_KEY);

export function apiBase(): string | null {
  const raw =
    (typeof window !== "undefined" && window.localStorage.getItem(API_KEY)) ||
    viteEnv.VITE_NAVISYNC_API_URL ||
    "";
  if (!raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !local) return null; // real data only over HTTPS
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}/api/v1`;
  } catch {
    return null;
  }
}

function defaultOrgCode(): string {
  return (
    (typeof window !== "undefined" && window.localStorage.getItem(ORG_KEY)) ||
    viteEnv.VITE_NAVISYNC_ORG_CODE ||
    ""
  ).trim();
}

// ---------------------------------------------------------------- server shapes (subset used here)

type ServerRole = "ORG_ADMIN" | "SUPERVISOR" | "SAFETY_OFFICER" | "WORKER";
interface PersonRef { id: string; employee_id: string; full_name: string }
interface TokenPair {
  access_token: string;
  refresh_token: string;
  must_change_password: boolean;
}
interface Me { id: string; employee_id: string; full_name: string; role: ServerRole }
interface CheckpointScan {
  worker: PersonRef;
  checkpoint_code: string;
  checkpoint_name: string;
  device_recorded_at: string;
}
interface ContactRow {
  worker: PersonRef;
  site_id: string;
  site_name: string;
  shift_status: string;
  checked_in_at: string;
  last_heartbeat_at: string | null;
  battery_level: number | null;
  contact_lost: boolean;
}
interface EmergencyEvent { type: string; actor: string; note: string | null; created_at: string }
interface Emergency {
  id: string;
  number: string;
  kind: "TRAPPED" | "INJURY" | "FIRE_SMOKE" | "GAS" | "COLLAPSE" | "OTHER";
  status: "OPEN" | "ACKNOWLEDGED" | "RESOLVED" | "CANCELLED";
  people_count: number;
  note: string | null;
  worker: PersonRef;
  site_name: string | null;
  checkpoint_code: string | null;
  checkpoint_name: string | null;
  position_source: string;
  latitude: number | null;
  longitude: number | null;
  position_recorded_at: string | null;
  device_recorded_at: string;
  server_received_at: string;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  response_message: string | null;
  closed_by: string | null;
  closed_at: string | null;
  closing_note: string | null;
  events?: EmergencyEvent[];
}
interface Alarm {
  id: string;
  kind: "WORKER_CONTACT_LOST" | "WORKER_LOW_BATTERY" | "DEVICE_OFFLINE" | "DEVICE_FAULT" | "DEVICE_ON_BATTERY";
  site_name: string | null;
  subject_type: string;
  subject_name: string;
  message: string;
  raised_at: string;
  cleared_at: string | null;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
}
interface SafetyAlert {
  id: string;
  site_name: string | null;
  severity: "INFO" | "WARNING" | "CRITICAL";
  is_evacuation: boolean;
  title: string;
  body: string;
  created_by: string;
  created_at: string;
  ended_at: string | null;
}
interface BoardRow {
  worker: PersonRef;
  status: "ACKNOWLEDGED" | "SAFE" | "NEED_HELP" | null;
  answered_at: string | null;
}
interface AdminWorker {
  employee_id: string;
  full_name: string;
  job_title: string | null;
  role: ServerRole;
  status: string;
  team: { name: string } | null;
}
interface WorkOrder {
  title: string;
  status: string;
  assignee: PersonRef | null;
  started_at: string | null;
  created_at: string;
  due_at: string | null;
}

// ---------------------------------------------------------------- HTTP

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

let tokens: { access: string; refresh: string; role: ServerRole } | null = (() => {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(TOKENS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
})();

function saveTokens(next: typeof tokens) {
  tokens = next;
  if (next) window.sessionStorage.setItem(TOKENS_KEY, JSON.stringify(next));
  else window.sessionStorage.removeItem(TOKENS_KEY);
}

async function raw(path: string, init: RequestInit = {}, auth = true): Promise<Response> {
  const base = apiBase();
  if (!base) {
    throw new ApiError(0, "The NAVI-SYNC server address is not configured (add ?api=https://... to the page address).");
  }
  const headers = new Headers(init.headers);
  if (init.body) headers.set("Content-Type", "application/json");
  if (auth && tokens) headers.set("Authorization", `Bearer ${tokens.access}`);
  try {
    return await fetch(`${base}${path}`, { ...init, headers });
  } catch {
    throw new ApiError(0, "Cannot reach the NAVI-SYNC server.");
  }
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = await res.json();
    return body?.error?.message ?? body?.detail ?? `Server error ${res.status}`;
  } catch {
    return `Server error ${res.status}`;
  }
}

async function refresh(): Promise<boolean> {
  if (!tokens) return false;
  const res = await raw("/auth/refresh", { method: "POST", body: JSON.stringify({ refresh_token: tokens.refresh }) }, false);
  if (!res.ok) return false;
  const pair = (await res.json()) as TokenPair;
  saveTokens({ access: pair.access_token, refresh: pair.refresh_token, role: tokens.role });
  return true;
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res = await raw(path, init);
  if (res.status === 401 && (await refresh())) res = await raw(path, init);
  if (res.status === 401) {
    saveTokens(null);
    onSessionExpired?.();
  }
  if (!res.ok) throw new ApiError(res.status, await errorMessage(res));
  return (res.status === 204 ? undefined : await res.json()) as T;
}

let onSessionExpired: (() => void) | null = null;
export function setSessionExpiredHandler(fn: () => void) {
  onSessionExpired = fn;
}

// ---------------------------------------------------------------- sign-in

export interface SignedIn {
  displayName: string;
  role: UserRole;
}

/** Real sign-in. Accepts "EMPLOYEE-ID" (with a configured organisation) or "ORG/EMPLOYEE-ID". */
export async function signIn(operatorId: string, password: string): Promise<SignedIn> {
  let org = defaultOrgCode();
  let employee = operatorId.trim();
  if (employee.includes("/")) {
    [org, employee] = employee.split("/", 2).map((s) => s.trim()) as [string, string];
  }
  if (!org) throw new ApiError(0, "Enter your operator ID as ORGANISATION/EMPLOYEE-ID (for example MRPLT/ADM1).");

  const res = await raw("/auth/login", {
    method: "POST",
    body: JSON.stringify({ organisation_code: org, employee_id: employee, password }),
  }, false);
  if (!res.ok) throw new ApiError(res.status, await errorMessage(res));
  const pair = (await res.json()) as TokenPair;
  saveTokens({ access: pair.access_token, refresh: pair.refresh_token, role: "WORKER" });
  if (pair.must_change_password) {
    await signOut();
    throw new ApiError(403, "Set your own password in the NAVI-SYNC app first, then sign in here.");
  }

  const me = await api<Me>("/worker/me");
  if (me.role === "WORKER") {
    await signOut();
    throw new ApiError(403, "This account is a worker account. Use a supervisor, safety officer or administrator account.");
  }
  saveTokens({ access: pair.access_token, refresh: pair.refresh_token, role: me.role });
  if (org) window.localStorage.setItem(ORG_KEY, org);
  return { displayName: me.full_name, role: me.role === "ORG_ADMIN" ? "Admin" : "Supervisor" };
}

export async function signOut(): Promise<void> {
  if (tokens) {
    try {
      await raw("/auth/logout", { method: "POST" });
    } catch {
      /* signing out locally anyway */
    }
  }
  saveTokens(null);
}

export function isSignedIn(): boolean {
  return tokens !== null;
}

// ---------------------------------------------------------------- unknown position / level

/** Level 0 = not known. Registered here so existing label lookups show "Level not known" instead of a guess. */
(LEVEL_META as unknown as Record<number, { code: string; label: string; depthLabel: string; y: number }>)[0] = {
  code: "—",
  label: "Level not known",
  depthLabel: "—",
  y: 0,
};
const UNKNOWN_LEVEL = 0 as unknown as LevelId;
const UNKNOWN_POSITION: Vec3 = { x: Number.NaN, y: Number.NaN, z: Number.NaN };
const SCAN_FADE_MS = 30 * 60 * 1000;

export function hasKnownPosition(p: { position: Vec3 }): boolean {
  return Number.isFinite(p.position.x) && Number.isFinite(p.position.z);
}

// ---------------------------------------------------------------- mapping

const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : 0);
const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("") || "?";

const KIND_LABEL: Record<Emergency["kind"], string> = {
  TRAPPED: "Trapped",
  INJURY: "Injury",
  FIRE_SMOKE: "Fire / smoke",
  GAS: "Gas",
  COLLAPSE: "Collapse",
  OTHER: "Other",
};

function sosLocation(e: Emergency): string {
  const parts = [e.site_name ?? "Site not given"];
  if (e.checkpoint_code) parts.push(`last checkpoint ${e.checkpoint_code}${e.checkpoint_name ? ` (${e.checkpoint_name})` : ""}`);
  else if (e.latitude != null && e.longitude != null) parts.push(`GPS ${e.latitude.toFixed(5)}, ${e.longitude.toFixed(5)}`);
  else parts.push("position not known");
  return parts.join(" · ");
}

function sosIncident(e: Emergency): AlertIncident {
  const state: IncidentState =
    e.status === "OPEN" ? "Raised" : e.status === "ACKNOWLEDGED" ? "Acknowledged" : "Resolved";
  const transitions: IncidentTransition[] = [
    { state: "Raised", timestamp: ms(e.device_recorded_at), actor: e.worker.full_name, note: "SOS raised on the phone" },
  ];
  if (e.acknowledged_at) {
    transitions.push({
      state: "Acknowledged",
      timestamp: ms(e.acknowledged_at),
      actor: e.acknowledged_by ?? "Responder",
      note: e.response_message ?? undefined,
    });
  }
  if (e.closed_at) {
    transitions.push({
      state: "Resolved",
      timestamp: ms(e.closed_at),
      actor: e.closed_by ?? "Responder",
      note: e.status === "CANCELLED" ? `Withdrawn by the worker. ${e.closing_note ?? ""}`.trim() : e.closing_note ?? undefined,
    });
  }
  const others = e.people_count > 1 ? ` and ${e.people_count - 1} other(s)` : "";
  const description = [
    `${e.worker.full_name} (${e.worker.employee_id})${others}: ${KIND_LABEL[e.kind]}.`,
    `Location: ${sosLocation(e)}.`,
    e.note ? `Note: ${e.note}` : "",
    `Raised ${new Date(ms(e.device_recorded_at)).toLocaleTimeString()} on the phone, received ${new Date(ms(e.server_received_at)).toLocaleTimeString()}.`,
  ].filter(Boolean).join(" ");
  return {
    id: `sos:${e.id}`,
    code: e.number,
    title: `SOS · ${KIND_LABEL[e.kind]}`,
    description,
    kind: e.kind === "INJURY" ? "Medical" : e.kind === "GAS" ? "Gas" : "SOS",
    severity: "Emergency",
    workerId: e.worker.employee_id,
    zoneId: sosLocation(e),
    level: UNKNOWN_LEVEL,
    position: UNKNOWN_POSITION,
    state,
    raisedAt: ms(e.device_recorded_at),
    resolvedAt: e.closed_at ? ms(e.closed_at) : undefined,
    transitions,
    nearestExitId: "",
    nearestMedicalId: "",
    nearbyWorkerIds: [],
    routeToTarget: [],
  };
}

function alarmIncident(a: Alarm): AlertIncident {
  const severity: AlertSeverity =
    a.kind === "WORKER_CONTACT_LOST" || a.kind === "DEVICE_OFFLINE" || a.kind === "DEVICE_FAULT" ? "Critical" : "Warning";
  const state: IncidentState = a.cleared_at ? "Resolved" : a.acknowledged_at ? "Acknowledged" : "Raised";
  const transitions: IncidentTransition[] = [{ state: "Raised", timestamp: ms(a.raised_at), actor: "NAVI-SYNC monitor" }];
  if (a.acknowledged_at) transitions.push({ state: "Acknowledged", timestamp: ms(a.acknowledged_at), actor: a.acknowledged_by ?? "Responder" });
  if (a.cleared_at) transitions.push({ state: "Resolved", timestamp: ms(a.cleared_at), actor: "NAVI-SYNC monitor" });
  return {
    id: `alarm:${a.id}`,
    code: a.kind.replace(/_/g, " "),
    title: a.subject_name,
    description: a.message,
    kind: a.kind === "WORKER_LOW_BATTERY" || a.kind === "DEVICE_ON_BATTERY" ? "TagBattery" : "SignalLost",
    severity,
    workerId: undefined,
    zoneId: a.site_name ?? "All sites",
    level: UNKNOWN_LEVEL,
    position: UNKNOWN_POSITION,
    state,
    raisedAt: ms(a.raised_at),
    resolvedAt: a.cleared_at ? ms(a.cleared_at) : undefined,
    transitions,
    nearestExitId: "",
    nearestMedicalId: "",
    nearbyWorkerIds: [],
    routeToTarget: [],
  };
}

function broadcastFrom(a: SafetyAlert, board: BoardRow[] | undefined, idOf: Map<string, string>): BroadcastMessage {
  const priority: BroadcastPriority = a.severity === "CRITICAL" ? "Critical" : a.severity === "WARNING" ? "Important" : "Info";
  const receipts = (board ?? []).map((r) => ({
    workerId: idOf.get(r.worker.id) ?? r.worker.employee_id,
    status: (r.status ? "Acknowledged" : "Sent") as DeliveryReceiptStatus,
    updatedAt: ms(r.answered_at) || ms(a.created_at),
  }));
  return {
    id: a.id,
    templateId: a.is_evacuation ? "evacuate" : "custom",
    title: a.title,
    body: a.body,
    priority,
    targetType: a.site_name ? "Zone" : "All",
    targetLabel: a.site_name ?? "All sites",
    senderName: a.created_by,
    sentAt: ms(a.created_at),
    receipts,
  };
}

// ---------------------------------------------------------------- live snapshot

export interface LiveSnapshot {
  workers: Worker[];
  incidents: AlertIncident[];
  broadcasts: BroadcastMessage[];
  evacuationActive: boolean;
  earliestCheckInMs: number | null;
  serverTimeMs: number;
}

export async function loadSnapshot(): Promise<LiveSnapshot> {
  const isAdmin = tokens?.role === "ORG_ADMIN";
  const [consoleData, contact, recentSos, alertsList, people, orders] = await Promise.all([
    api<{ server_time: string; emergencies: Emergency[]; alarms: Alarm[]; alerts: SafetyAlert[] }>("/manage/safety-console"),
    api<ContactRow[]>("/manage/worker-contact"),
    api<Emergency[]>("/manage/emergencies?active=false&limit=50"),
    api<SafetyAlert[]>("/manage/safety-alerts?active=false&limit=20"),
    isAdmin ? api<{ data: AdminWorker[] }>("/admin/workers?limit=200").then((p) => p.data) : Promise.resolve([] as AdminWorker[]),
    api<WorkOrder[]>("/manage/work-orders?limit=200").catch(() => [] as WorkOrder[]),
  ]);
  const activeAlerts = alertsList.filter((a) => !a.ended_at);
  const boards = await Promise.all(
    activeAlerts.map((a) =>
      api<{ rows: BoardRow[] }>(`/manage/safety-alerts/${a.id}/board`)
        .then((b): [string, BoardRow[]] => [a.id, b.rows])
        .catch((): [string, BoardRow[]] => [a.id, []]),
    ),
  );
  const boardOf = new Map<string, BoardRow[]>(boards.map(([id, rows]) => [id, rows]));
  const now = ms(consoleData.server_time) || Date.now();

  // Workers: everyone on shift (from contact rows) plus, for administrators, every active worker account.
  const byEmployee = new Map<string, Worker>();
  const openSosBy = new Set(consoleData.emergencies.filter((e) => e.status === "OPEN").map((e) => e.worker.employee_id));
  const openOrderFor = (employeeId: string) =>
    orders.find((o) => o.assignee?.employee_id === employeeId && !["APPROVED", "COMPLETED", "CANCELLED"].includes(o.status));

  const base = (employeeId: string, name: string, role: string, team: string): Worker => {
    const order = openOrderFor(employeeId);
    return {
      id: employeeId,
      name,
      role,
      team: team as WorkerTeam,
      initials: initials(name),
      zoneId: "Off shift",
      level: UNKNOWN_LEVEL,
      position: UNKNOWN_POSITION,
      heading: 0,
      speed: 0,
      status: "Standby",
      statusSince: now,
      distanceWalkedMeters: 0,
      workingSeconds: 0,
      standbySeconds: 0,
      currentTask: {
        id: "",
        name: order ? `${order.title} (${order.status.replace(/_/g, " ").toLowerCase()})` : "No open work order",
        startTime: ms(order?.started_at ?? order?.created_at) || now,
        expectedEndTime: ms(order?.due_at) || now,
        progress: order && ["SUBMITTED_FOR_REVIEW"].includes(order.status) ? 100 : 0,
      },
      tasksCompletedToday: 0,
      smartTagId: "Phone app",
      tagBattery: 0,
      lastPing: 0,
      positionConfidence: 0,
      trail: [],
      timeline: [],
      currentJunctionId: "",
      targetJunctionId: "",
      edgeProgress: 0,
      routeQueue: [],
      stateTimerSec: 0,
    };
  };

  for (const p of people) {
    if (p.role !== "WORKER" || p.status !== "ACTIVE") continue;
    byEmployee.set(p.employee_id, base(p.employee_id, p.full_name, p.job_title ?? "Worker", p.team?.name ?? "No team"));
  }
  for (const row of contact) {
    const w = byEmployee.get(row.worker.employee_id) ?? base(row.worker.employee_id, row.worker.full_name, "Worker", "No team");
    const status: WorkerStatus = row.contact_lost ? "Signal lost" : "Working";
    byEmployee.set(row.worker.employee_id, {
      ...w,
      zoneId: row.site_name,
      status,
      statusSince: ms(row.last_heartbeat_at) || ms(row.checked_in_at),
      workingSeconds: Math.max(0, Math.round((now - ms(row.checked_in_at)) / 1000)),
      tagBattery: row.battery_level != null ? Math.round(row.battery_level * 100) : 0,
      lastPing: ms(row.last_heartbeat_at),
    });
  }
  // Position: only from a real checkpoint scan whose code names a junction of this drawing (e.g. "J1-08").
  // Confidence falls from 100 at the scan to 0 after SCAN_FADE_MS, so an old scan never looks current.
  const siteIds = [...new Set(contact.map((c) => c.site_id))];
  const scans = (
    await Promise.all(
      siteIds.map((sid) =>
        api<CheckpointScan[]>(`/manage/checkpoint-scans?site_id=${sid}&latest_per_worker=true&limit=200`).catch(
          () => [] as CheckpointScan[],
        ),
      ),
    )
  ).flat();
  for (const scan of scans) {
    const w = byEmployee.get(scan.worker.employee_id);
    const j = TUNNEL_NETWORK.junctionMap[scan.checkpoint_code];
    if (!w || !j) continue;
    const at = ms(scan.device_recorded_at);
    const zone = findZoneAtPosition(j.level, j.x, j.z, TUNNEL_NETWORK.zones);
    byEmployee.set(w.id, {
      ...w,
      level: j.level,
      position: { x: j.x, y: j.y, z: j.z },
      zoneId: zone?.id ?? w.zoneId,
      currentJunctionId: j.id,
      targetJunctionId: j.id,
      positionConfidence: Math.max(0, Math.round(100 * (1 - (now - at) / SCAN_FADE_MS))),
      timeline: [
        { id: `scan-${at}`, timestamp: at, kind: "zone", summary: `Scanned checkpoint ${scan.checkpoint_code}`, detail: scan.checkpoint_name },
        ...w.timeline,
      ],
    });
  }
  for (const id of openSosBy) {
    const w = byEmployee.get(id);
    if (w) byEmployee.set(id, { ...w, status: "Alert" });
  }
  const idOf = new Map<string, string>();
  for (const e of [...consoleData.emergencies, ...recentSos]) idOf.set(e.worker.id, e.worker.employee_id);

  // Incidents: open SOS first, then recent SOS history, then open alarms (newest first within each).
  const seen = new Set<string>();
  const sos = [...consoleData.emergencies, ...recentSos].filter((e) => !seen.has(e.id) && seen.add(e.id));
  const incidents = [
    ...sos.map(sosIncident),
    ...consoleData.alarms.map(alarmIncident),
  ].sort((a, b) => Number(a.state === "Resolved") - Number(b.state === "Resolved") || b.raisedAt - a.raisedAt);

  const broadcasts = alertsList
    .map((a) => broadcastFrom(a, boardOf.get(a.id), idOf))
    .sort((a, b) => b.sentAt - a.sentAt);

  const checkIns = contact.map((c) => ms(c.checked_in_at)).filter((t) => t > 0);
  return {
    workers: [...byEmployee.values()].sort((a, b) => a.name.localeCompare(b.name)),
    incidents,
    broadcasts,
    evacuationActive: activeAlerts.some((a) => a.is_evacuation),
    earliestCheckInMs: checkIns.length ? Math.min(...checkIns) : null,
    serverTimeMs: now,
  };
}

// ---------------------------------------------------------------- actions

/** Responder action on an SOS or alarm. Every step before "Resolved" is sent to the worker as a reply. */
export async function advanceIncident(incidentId: string, nextState: IncidentState, actorNote?: string): Promise<void> {
  const [type, id] = incidentId.split(":", 2);
  const note = actorNote?.trim() || nextState;
  if (type === "sos") {
    if (nextState === "Resolved") {
      await api(`/manage/emergencies/${id}/resolve`, { method: "POST", body: JSON.stringify({ note }) });
    } else {
      await api(`/manage/emergencies/${id}/respond`, { method: "POST", body: JSON.stringify({ message: note }) });
    }
  } else if (type === "alarm") {
    // Alarms clear by themselves when the phone or device reports again; a responder can only acknowledge.
    await api(`/manage/health-alarms/${id}/acknowledge`, { method: "POST", body: JSON.stringify({ note }) });
  }
}

const TEMPLATE_ASSEMBLY: Partial<Record<BroadcastTemplateId, string>> = {
  assemble_a: "Assembly point A",
  assemble_b: "Assembly point B",
};

/** Sends a real safety alert. Fictional zone/team targets cannot be resolved, so alerts go to every site. */
export async function sendAlert(params: {
  templateId: BroadcastTemplateId;
  title: string;
  body: string;
  priority: BroadcastPriority;
}): Promise<void> {
  const isEvacuation = params.templateId === "evacuate" || params.templateId in TEMPLATE_ASSEMBLY;
  await api("/manage/safety-alerts", {
    method: "POST",
    body: JSON.stringify({
      site_id: null,
      severity: params.priority === "Critical" ? "CRITICAL" : params.priority === "Important" ? "WARNING" : "INFO",
      title: params.title,
      body: params.body,
      is_evacuation: isEvacuation,
      assembly_point: isEvacuation ? TEMPLATE_ASSEMBLY[params.templateId] ?? "As directed in the message" : null,
    }),
  });
}

/** Ends every active evacuation alert ("all clear"). */
export async function endEvacuations(note: string): Promise<void> {
  const active = await api<SafetyAlert[]>("/manage/safety-alerts?active=true&limit=20");
  await Promise.all(
    active
      .filter((a) => a.is_evacuation)
      .map((a) => api(`/manage/safety-alerts/${a.id}/end`, { method: "POST", body: JSON.stringify({ note }) })),
  );
}
