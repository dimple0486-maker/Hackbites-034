import { create } from "zustand";
import {
  advanceIncident,
  endEvacuations,
  isSignedIn,
  loadSnapshot,
  sendAlert,
  setSessionExpiredHandler,
  signOut,
} from "@/api/navisync";
import { TUNNEL_NETWORK } from "@/data/tunnelGraph";
import { soundManager } from "@/utils/sound";
import type {
  AlertIncident,
  BroadcastMessage,
  BroadcastPriority,
  BroadcastTemplateId,
  IncidentState,
  LevelSelector,
  SystemThresholds,
  ThemeMode,
  UserRole,
  Worker,
  Zone,
  ZoneRisk,
} from "@/types/domain";

const THEME_STORAGE_KEY = "navi_admin_theme";
const AUTH_STORAGE_KEY = "navi_admin_session";

function loadInitialTheme(): ThemeMode {
  if (typeof window === "undefined") return "dark";
  const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
  return saved === "light" ? "light" : "dark";
}

function applyThemeToDom(theme: ThemeMode) {
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-theme", theme);
  }
}

interface SessionUser {
  username: string;
  role: UserRole;
  signedInAt: number;
}

function loadInitialSession(): SessionUser | null {
  if (typeof window === "undefined") return null;
  if (!isSignedIn()) return null; // no NAVI-SYNC server session in this tab
  try {
    const raw = window.sessionStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as SessionUser;
  } catch {
    return null;
  }
}

interface AppState {
  // Theme & UI
  theme: ThemeMode;
  toggleTheme: () => void;
  setTheme: (theme: ThemeMode) => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  surfaceMode: boolean;
  setSurfaceMode: (open: boolean) => void;

  // Auth
  user: SessionUser | null;
  loginSession: (username: string, role: UserRole) => void;
  logoutSession: () => void;

  // Map / Camera / Selection
  levelFilter: LevelSelector;
  setLevelFilter: (level: LevelSelector) => void;
  selectedWorkerId: string | null;
  selectWorker: (workerId: string | null) => void;
  cameraPresetTrigger: number;
  triggerIsometricPreset: () => void;
  activeIncidentId: string | null;
  setActiveIncidentId: (incidentId: string | null) => void;
  sosModalOpen: boolean;
  setSosModalOpen: (open: boolean) => void;

  // Audio & Settings
  soundMuted: boolean;
  setSoundMuted: (muted: boolean) => void;
  thresholds: SystemThresholds;
  updateThresholds: (next: Partial<SystemThresholds>) => void;

  // Live Simulation State
  isLoaded: boolean;
  workers: Worker[];
  zones: Zone[];
  incidents: AlertIncident[];
  broadcasts: BroadcastMessage[];
  evacuationActive: boolean;
  evacuationAssemblyId: "AP-A" | "AP-B" | null;
  shiftProgressPct: number;
  lastTickAt: number;

  // Actions
  initSimulation: () => () => void;
  updateZoneRisk: (zoneId: string, risk: ZoneRisk) => void;
  sendWorkerToExit: (workerId: string) => void;
  reassignWorkerTask: (workerId: string, taskName: string) => void;
  logWorkerComms: (workerId: string, kind: "Message" | "Call", note: string) => void;
  triggerSOS: () => void;
  triggerMedicalEmergency: (workerId?: string) => void;
  advanceIncidentState: (incidentId: string, nextState: IncidentState, note?: string) => void;
  sendBroadcast: (params: {
    templateId: BroadcastTemplateId;
    title: string;
    body: string;
    priority: BroadcastPriority;
    targetType: "All" | "Zone" | "Team" | "Selected";
    targetIds: string[];
    targetLabel: string;
  }) => void;
  clearEvacuation: () => void;
}

const initialTheme = loadInitialTheme();
applyThemeToDom(initialTheme);

// Live data comes from the NAVI-SYNC server (src/api/navisync.ts), polled every few seconds.
// The zones are the dashboard's own drawing of the tunnels; workers, SOS, alarms and alerts are real.
const POLL_MS = 5000;
const snap = {
  thresholds: { lowBatteryPct: 22, signalTimeoutSec: 45, gasWarningPpm: 25, shiftDurationHours: 8 } as SystemThresholds,
  workers: [] as Worker[],
  zones: TUNNEL_NETWORK.zones.map((z) => ({ ...z })) as Zone[],
  incidents: [] as AlertIncident[],
  broadcasts: [] as BroadcastMessage[],
  evacuationActive: false,
  evacuationAssemblyId: null as "AP-A" | "AP-B" | null,
  shiftProgressPct: 0,
};
let refreshNow: (() => Promise<void>) | null = null;

export const useAppStore = create<AppState>((set, get) => ({
  theme: initialTheme,
  toggleTheme: () => {
    const next: ThemeMode = get().theme === "dark" ? "light" : "dark";
    applyThemeToDom(next);
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
    set({ theme: next });
  },
  setTheme: (theme) => {
    applyThemeToDom(theme);
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    set({ theme });
  },
  sidebarCollapsed: false,
  setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
  surfaceMode: false,
  setSurfaceMode: (open) => set({ surfaceMode: open }),

  user: loadInitialSession(),
  loginSession: (username, role) => {
    const session: SessionUser = { username, role, signedInAt: Date.now() };
    window.sessionStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
    set({ user: session });
  },
  logoutSession: () => {
    void signOut();
    window.sessionStorage.removeItem(AUTH_STORAGE_KEY);
    set({ user: null, selectedWorkerId: null, activeIncidentId: null, sosModalOpen: false });
  },

  levelFilter: "ALL",
  setLevelFilter: (levelFilter) => set({ levelFilter }),
  selectedWorkerId: null,
  selectWorker: (workerId) => set({ selectedWorkerId: workerId, surfaceMode: false }),
  cameraPresetTrigger: 0,
  triggerIsometricPreset: () =>
    set((s) => ({
      cameraPresetTrigger: s.cameraPresetTrigger + 1,
      selectedWorkerId: null,
    })),
  activeIncidentId: null,
  setActiveIncidentId: (incidentId) => set({ activeIncidentId: incidentId }),
  sosModalOpen: false,
  setSosModalOpen: (open) => set({ sosModalOpen: open }),

  soundMuted: false,
  setSoundMuted: (muted) => {
    soundManager.setMuted(muted);
    set({ soundMuted: muted });
  },
  thresholds: snap.thresholds,
  updateThresholds: (next) => {
    set({ thresholds: { ...get().thresholds, ...next } });
  },

  isLoaded: false,
  workers: snap.workers,
  zones: snap.zones,
  incidents: snap.incidents,
  broadcasts: snap.broadcasts,
  evacuationActive: snap.evacuationActive,
  evacuationAssemblyId: snap.evacuationAssemblyId,
  shiftProgressPct: snap.shiftProgressPct,
  lastTickAt: Date.now(),

  initSimulation: () => {
    // Name kept for the existing layout; this now polls the real NAVI-SYNC server.
    let stopped = false;
    let timer: number | null = null;
    const seenEmergencies = new Set<string>();
    setSessionExpiredHandler(() => get().logoutSession());

    const tick = async () => {
      if (stopped || !isSignedIn()) return;
      try {
        const live = await loadSnapshot();
        if (stopped) return;
        const hours = get().thresholds.shiftDurationHours;
        const shiftProgressPct = live.earliestCheckInMs
          ? Math.min(100, Math.max(0, Math.round(((live.serverTimeMs - live.earliestCheckInMs) / 3_600_000 / hours) * 100)))
          : 0;
        const newEmergency = live.incidents.find(
          (inc) => inc.severity === "Emergency" && inc.state === "Raised" && !seenEmergencies.has(inc.id)
        );
        live.incidents.forEach((inc) => seenEmergencies.add(inc.id));
        set({
          isLoaded: true,
          workers: live.workers,
          incidents: live.incidents,
          broadcasts: live.broadcasts,
          evacuationActive: live.evacuationActive,
          evacuationAssemblyId: null,
          shiftProgressPct,
          lastTickAt: Date.now(),
          ...(newEmergency
            ? {
                activeIncidentId: newEmergency.id,
                sosModalOpen: true,
                selectedWorkerId: newEmergency.workerId ?? get().selectedWorkerId,
                surfaceMode: false,
              }
            : {}),
        });
        if (newEmergency) soundManager.playEmergencyTone();
      } catch (err) {
        console.warn("NAVI-SYNC server:", err instanceof Error ? err.message : err);
      }
    };
    const loop = async () => {
      await tick();
      if (!stopped) timer = window.setTimeout(loop, POLL_MS);
    };
    refreshNow = tick;
    void loop();
    return () => {
      stopped = true;
      refreshNow = null;
      if (timer !== null) window.clearTimeout(timer);
    };
  },

  updateZoneRisk: (zoneId, risk) => {
    if (get().user?.role === "Supervisor") return;
    // Zones are the dashboard's own drawing; the NAVI-SYNC server has no zone risk to update.
    set({ zones: get().zones.map((z) => (z.id === zoneId ? { ...z, risk } : z)) });
  },

  // The NAVI-SYNC server cannot direct a worker to an exit, reassign tasks from here or log calls;
  // these stay local no-ops rather than pretending to reach the worker.
  sendWorkerToExit: (workerId) => {
    console.info("Not sent: NAVI-SYNC has no 'send to exit' command for", workerId);
  },

  reassignWorkerTask: (workerId, taskName) => {
    console.info("Not sent: reassign work orders in NAVI-SYNC itself", workerId, taskName);
  },

  logWorkerComms: (workerId, kind, note) => {
    console.info("Not recorded on the server:", workerId, kind, note);
  },

  // The control room cannot raise a worker's SOS; these open the newest open SOS, if there is one.
  triggerSOS: () => {
    const open = get().incidents.find((i) => i.severity === "Emergency" && i.state !== "Resolved");
    if (open) {
      set({ activeIncidentId: open.id, sosModalOpen: true, selectedWorkerId: open.workerId ?? null, surfaceMode: false });
    }
  },

  triggerMedicalEmergency: (workerId) => {
    const open = get().incidents.find(
      (i) => i.severity === "Emergency" && i.state !== "Resolved" && (!workerId || i.workerId === workerId)
    );
    if (open) {
      set({ activeIncidentId: open.id, sosModalOpen: true, selectedWorkerId: open.workerId ?? null, surfaceMode: false });
    }
  },

  advanceIncidentState: (incidentId, nextState, note) => {
    advanceIncident(incidentId, nextState, note)
      .then(() => {
        soundManager.playNoticeTone();
        return refreshNow?.();
      })
      .catch((err) => window.alert(`Not sent to NAVI-SYNC: ${err instanceof Error ? err.message : err}`));
  },

  sendBroadcast: (params) => {
    if (get().user?.role === "Supervisor") return;
    sendAlert(params)
      .then(() => {
        soundManager.playNoticeTone();
        return refreshNow?.();
      })
      .catch((err) => window.alert(`Alert NOT sent: ${err instanceof Error ? err.message : err}`));
  },

  clearEvacuation: () => {
    if (get().user?.role === "Supervisor") return;
    endEvacuations("All clear from NAVI-ADMIN")
      .then(() => {
        soundManager.playNoticeTone();
        return refreshNow?.();
      })
      .catch((err) => window.alert(`All clear NOT sent: ${err instanceof Error ? err.message : err}`));
  },
}));
