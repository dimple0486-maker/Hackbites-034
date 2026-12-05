import { LEVEL_META } from "@/data/tunnelGraph";
import type { LevelId, WorkerStatus, ZoneRisk } from "@/types/domain";

export function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function formatShortTime(ts: number): string {
  return new Date(ts).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function formatDuration(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, "0")}s`;
  return `${s}s`;
}

export function formatHours(seconds: number): string {
  return `${(seconds / 3600).toFixed(1)}h`;
}

export function formatLevelName(level: LevelId): string {
  return LEVEL_META[level].label;
}

export function formatCoords(x: number, y: number, z: number): string {
  return `${x.toFixed(1)}, ${y.toFixed(0)}, ${z.toFixed(1)}`;
}

export function getZoneRiskColorVar(risk: ZoneRisk): string {
  switch (risk) {
    case "Safe":
      return "var(--zone-safe)";
    case "Medium":
      return "var(--zone-medium)";
    case "High risk":
      return "var(--zone-high)";
    case "Restricted":
      return "var(--zone-restricted)";
  }
}

export function getStatusColorVar(status: WorkerStatus): string {
  switch (status) {
    case "Working":
      return "var(--status-working)";
    case "Moving":
      return "var(--status-moving)";
    case "Standby":
      return "var(--status-standby)";
    case "Alert":
      return "var(--status-alert)";
    case "Signal lost":
      return "var(--status-signal-lost)";
    case "Assembled":
      return "var(--status-assembled)";
  }
}

export function getWorkerDisplayStatusLabel(status: WorkerStatus): string {
  if (status === "Working") return "Work in progress";
  if (status === "Standby") return "On standby";
  return status;
}
