import React from "react";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Flame,
  Lock,
  Navigation,
  PauseCircle,
  ShieldCheck,
  WifiOff,
} from "lucide-react";
import type { AlertSeverity, IncidentState, WorkerStatus, ZoneRisk } from "@/types/domain";
import { getWorkerDisplayStatusLabel } from "@/utils/format";

export const ZoneRiskBadge: React.FC<{ risk: ZoneRisk; compact?: boolean }> = ({
  risk,
  compact = false,
}) => {
  const config: Record<
    ZoneRisk,
    { color: string; bg: string; icon: React.ReactNode; pattern?: boolean }
  > = {
    Safe: {
      color: "var(--zone-safe)",
      bg: "rgba(63, 213, 139, 0.14)",
      icon: <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    },
    Medium: {
      color: "var(--zone-medium)",
      bg: "rgba(242, 176, 74, 0.15)",
      icon: <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    },
    "High risk": {
      color: "var(--zone-high)",
      bg: "rgba(242, 100, 106, 0.15)",
      icon: <Flame className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    },
    Restricted: {
      color: "var(--zone-restricted)",
      bg: "rgba(124, 139, 151, 0.16)",
      icon: <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      pattern: true,
    },
  };

  const c = config[risk];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium border ${
        c.pattern ? "restricted-hatch" : ""
      }`}
      style={{
        color: c.color,
        backgroundColor: c.bg,
        borderColor: c.color,
      }}
    >
      {c.icon}
      <span>{compact && risk === "High risk" ? "High" : risk}</span>
    </span>
  );
};

export const WorkerStatusBadge: React.FC<{
  status: WorkerStatus;
  verbose?: boolean;
}> = ({ status, verbose = false }) => {
  const config: Record<
    WorkerStatus,
    { color: string; bg: string; icon: React.ReactNode }
  > = {
    Working: {
      color: "var(--status-working)",
      bg: "rgba(56, 225, 245, 0.13)",
      icon: <Activity className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    },
    Moving: {
      color: "var(--status-moving)",
      bg: "rgba(124, 157, 255, 0.14)",
      icon: <Navigation className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    },
    Standby: {
      color: "var(--status-standby)",
      bg: "rgba(143, 165, 184, 0.14)",
      icon: <PauseCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    },
    Alert: {
      color: "var(--status-alert)",
      bg: "rgba(255, 115, 85, 0.16)",
      icon: <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    },
    "Signal lost": {
      color: "var(--status-signal-lost)",
      bg: "rgba(168, 155, 185, 0.16)",
      icon: <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    },
    Assembled: {
      color: "var(--status-assembled)",
      bg: "rgba(34, 197, 139, 0.15)",
      icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
    },
  };

  const c = config[status];
  const label = verbose ? getWorkerDisplayStatusLabel(status) : status;

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium border whitespace-nowrap"
      style={{
        color: c.color,
        backgroundColor: c.bg,
        borderColor: "color-mix(in srgb, currentColor 36%, transparent)",
      }}
    >
      {c.icon}
      <span>{label}</span>
    </span>
  );
};

export const SeverityBadge: React.FC<{ severity: AlertSeverity }> = ({ severity }) => {
  const styles: Record<AlertSeverity, { color: string; bg: string }> = {
    Info: { color: "var(--status-moving)", bg: "rgba(124, 157, 255, 0.14)" },
    Warning: { color: "var(--zone-medium)", bg: "rgba(242, 176, 74, 0.15)" },
    Critical: { color: "var(--zone-high)", bg: "rgba(242, 100, 106, 0.16)" },
    Emergency: { color: "var(--status-alert)", bg: "rgba(255, 115, 85, 0.22)" },
  };
  const s = styles[severity];
  return (
    <span
      className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider border"
      style={{
        color: s.color,
        backgroundColor: s.bg,
        borderColor: s.color,
      }}
    >
      <AlertTriangle className="w-3 h-3" aria-hidden="true" />
      {severity}
    </span>
  );
};

export const IncidentStateBadge: React.FC<{ state: IncidentState }> = ({ state }) => {
  const resolved = state === "Resolved";
  return (
    <span
      className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium border"
      style={{
        color: resolved ? "var(--status-assembled)" : "var(--accent-amber)",
        backgroundColor: resolved
          ? "rgba(34, 197, 139, 0.14)"
          : "rgba(242, 176, 74, 0.14)",
        borderColor: resolved
          ? "rgba(34, 197, 139, 0.35)"
          : "rgba(242, 176, 74, 0.35)",
      }}
    >
      {state}
    </span>
  );
};
