import { create } from "zustand";
import { simulationEngine } from "@/simulation/engine";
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

const snap = simulationEngine.getSnapshot();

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
    simulationEngine.updateThresholds(next);
    set({ thresholds: simulationEngine.getSnapshot().thresholds });
  },

  isLoaded: true,
  workers: snap.workers,
  zones: snap.zones,
  incidents: snap.incidents,
  broadcasts: snap.broadcasts,
  evacuationActive: snap.evacuationActive,
  evacuationAssemblyId: snap.evacuationAssemblyId,
  shiftProgressPct: snap.shiftProgressPct,
  lastTickAt: Date.now(),

  initSimulation: () => {
    simulationEngine.start();
    let prevIncidentCount = get().incidents.length;
    const unsub = simulationEngine.subscribe((ev) => {
      const latest = simulationEngine.getSnapshot();
      const newEmergency = latest.incidents.find(
        (inc, idx) =>
          idx === 0 &&
          latest.incidents.length > prevIncidentCount &&
          inc.severity === "Emergency" &&
          inc.state === "Raised"
      );
      prevIncidentCount = latest.incidents.length;

      if (newEmergency) {
        soundManager.playEmergencyTone();
        set({
          workers: ev.workers,
          zones: latest.zones,
          incidents: ev.incidents,
          broadcasts: latest.broadcasts,
          evacuationActive: ev.evacuationActive,
          evacuationAssemblyId: latest.evacuationAssemblyId,
          shiftProgressPct: ev.shiftProgressPct,
          lastTickAt: ev.timestamp,
          activeIncidentId: newEmergency.id,
          sosModalOpen: true,
          selectedWorkerId: newEmergency.workerId ?? get().selectedWorkerId,
          surfaceMode: false,
        });
      } else {
        set({
          workers: ev.workers,
          zones: latest.zones,
          incidents: ev.incidents,
          broadcasts: latest.broadcasts,
          evacuationActive: ev.evacuationActive,
          evacuationAssemblyId: latest.evacuationAssemblyId,
          shiftProgressPct: ev.shiftProgressPct,
          lastTickAt: ev.timestamp,
        });
      }
    });
    return () => {
      unsub();
    };
  },

  updateZoneRisk: (zoneId, risk) => {
    if (get().user?.role === "Supervisor") return;
    simulationEngine.updateZoneRisk(zoneId, risk);
  },

  sendWorkerToExit: (workerId) => {
    const actor = get().user?.username ?? "Operator";
    simulationEngine.sendWorkerToExit(workerId, actor);
    soundManager.playNoticeTone();
  },

  reassignWorkerTask: (workerId, taskName) => {
    const actor = get().user?.username ?? "Operator";
    simulationEngine.reassignWorkerTask(workerId, taskName, actor);
    soundManager.playNoticeTone();
  },

  logWorkerComms: (workerId, kind, note) => {
    simulationEngine.logWorkerComms(workerId, kind, note);
    soundManager.playNoticeTone();
  },

  triggerSOS: () => {
    const actor = get().user?.username ?? "Control Room";
    const inc = simulationEngine.triggerControlRoomSOS(actor);
    if (inc) {
      soundManager.playEmergencyTone();
      set({
        activeIncidentId: inc.id,
        sosModalOpen: true,
        selectedWorkerId: inc.workerId ?? null,
        surfaceMode: false,
      });
    }
  },

  triggerMedicalEmergency: (workerId) => {
    const targetId = workerId ?? get().selectedWorkerId ?? get().workers[0]?.id;
    if (!targetId) return;
    const inc = simulationEngine.triggerWorkerAlert(targetId, "Medical");
    if (inc) {
      soundManager.playEmergencyTone();
      set({
        activeIncidentId: inc.id,
        sosModalOpen: true,
        selectedWorkerId: inc.workerId ?? null,
        surfaceMode: false,
      });
    }
  },

  advanceIncidentState: (incidentId, nextState, note) => {
    const actor = get().user?.username ?? "Operator";
    simulationEngine.advanceIncidentState(incidentId, nextState, actor, note);
    soundManager.playNoticeTone();
  },

  sendBroadcast: (params) => {
    if (get().user?.role === "Supervisor") return;
    const senderName = get().user?.username ?? "Control Admin";
    simulationEngine.sendBroadcast({ ...params, senderName });
    soundManager.playNoticeTone();
  },

  clearEvacuation: () => {
    if (get().user?.role === "Supervisor") return;
    simulationEngine.clearEvacuation();
    soundManager.playNoticeTone();
  },
}));
