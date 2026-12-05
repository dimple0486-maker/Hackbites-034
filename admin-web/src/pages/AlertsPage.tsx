import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Ambulance,
  CheckCircle2,
  Crosshair,
  ShieldAlert,
} from "lucide-react";
import { LEVEL_META, TUNNEL_NETWORK } from "@/data/tunnelGraph";
import { IncidentStateBadge, SeverityBadge } from "@/components/ui/Badges";
import { EmptyState } from "@/components/ui/States";
import { useAppStore } from "@/store/useAppStore";
import { formatDuration, formatTime } from "@/utils/format";

export const AlertsPage: React.FC = () => {
  const navigate = useNavigate();
  const incidents = useAppStore((s) => s.incidents);
  const workers = useAppStore((s) => s.workers);
  const triggerSOS = useAppStore((s) => s.triggerSOS);
  const triggerMedicalEmergency = useAppStore((s) => s.triggerMedicalEmergency);
  const setActiveIncidentId = useAppStore((s) => s.setActiveIncidentId);
  const setSosModalOpen = useAppStore((s) => s.setSosModalOpen);
  const selectWorker = useAppStore((s) => s.selectWorker);

  const [filter, setFilter] = useState<"OPEN" | "ALL" | "RESOLVED">("OPEN");
  const [selectedWorkerForMed, setSelectedWorkerForMed] = useState(workers[0]?.id ?? "");

  const filtered = useMemo(() => {
    if (filter === "OPEN") return incidents.filter((i) => i.state !== "Resolved");
    if (filter === "RESOLVED") return incidents.filter((i) => i.state === "Resolved");
    return incidents;
  }, [incidents, filter]);

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-semibold text-ink">
            Alerts, SOS & Incident History
          </h1>
          <p className="text-xs text-muted mt-0.5">
            Real-time emergency response state machine and atmospheric/telemetry alarms
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select worker for medical alarm"
            value={selectedWorkerForMed}
            onChange={(e) => setSelectedWorkerForMed(e.target.value)}
            className="rounded-xl px-3 py-1.5 text-xs bg-panel-solid border border-border text-ink"
          >
            {workers.slice(0, 15).map((w) => (
              <option key={w.id} value={w.id}>
                {w.id} · {w.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => triggerMedicalEmergency(selectedWorkerForMed)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-[var(--zone-high)]/50 bg-[var(--zone-high)]/12 text-[var(--zone-high)] hover:bg-[var(--zone-high)]/20"
          >
            <Ambulance className="w-3.5 h-3.5" aria-hidden="true" />
            Medical Alarm
          </button>

          <button
            type="button"
            onClick={triggerSOS}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-[var(--status-alert)] text-white hover:opacity-90"
          >
            <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
            Trigger Site SOS
          </button>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="glass-panel rounded-xl p-1 inline-flex items-center gap-1">
        {(["OPEN", "ALL", "RESOLVED"] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setFilter(tab)}
            className={`px-3 py-1 rounded-lg text-xs font-mono font-medium transition-colors ${
              filter === tab
                ? "bg-accent text-[#06111A]"
                : "text-muted hover:text-ink"
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No incidents in this view"
          description="All active alarms have been resolved or cleared."
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((inc) => {
            const w = workers.find((item) => item.id === inc.workerId);
            const med = TUNNEL_NETWORK.facilities.find((f) => f.id === inc.nearestMedicalId);
            const exit = TUNNEL_NETWORK.facilities.find((f) => f.id === inc.nearestExitId);
            const elapsed = (inc.resolvedAt ?? Date.now()) - inc.raisedAt;

            return (
              <div
                key={inc.id}
                className="glass-panel rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <SeverityBadge severity={inc.severity} />
                    <IncidentStateBadge state={inc.state} />
                    <span className="font-mono text-xs text-muted">{inc.code}</span>
                    <span className="font-mono text-xs text-muted">
                      · {formatTime(inc.raisedAt)} ({formatDuration(elapsed)})
                    </span>
                  </div>

                  <div>
                    <h2 className="text-sm font-semibold text-ink">{inc.title}</h2>
                    <p className="text-xs text-muted mt-0.5">{inc.description}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-xs text-muted font-mono">
                    <span>{LEVEL_META[inc.level].label}</span>
                    {w && <span>Worker: {w.name} ({w.id})</span>}
                    {exit && <span>Nearest Exit: {exit.code}</span>}
                    {med && <span>Medical: {med.code}</span>}
                  </div>

                  {/* Mini Transition Strip */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {inc.transitions.map((tr, i) => (
                      <span
                        key={i}
                        className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-panel-elevated/50 border border-border/60 text-muted"
                      >
                        <CheckCircle2 className="w-3 h-3 text-[var(--status-assembled)]" aria-hidden="true" />
                        <span className="text-ink">{tr.state}</span>
                        <span className="font-mono">{formatTime(tr.timestamp)}</span>
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveIncidentId(inc.id);
                      setSosModalOpen(true);
                      if (inc.workerId) selectWorker(inc.workerId);
                      navigate("/overview");
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-accent text-[#06111A] hover:opacity-90"
                  >
                    <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                    Focus & Respond
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
