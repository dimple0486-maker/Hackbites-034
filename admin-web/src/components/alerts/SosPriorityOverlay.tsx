import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  Ambulance,
  CheckCircle2,
  DoorOpen,
  MapPin,
  Radio,
  ShieldAlert,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { TUNNEL_NETWORK, LEVEL_META } from "@/data/tunnelGraph";
import { useAppStore } from "@/store/useAppStore";
import type { IncidentState } from "@/types/domain";
import { formatDuration, formatTime } from "@/utils/format";

const STATE_FLOW: IncidentState[] = [
  "Raised",
  "Acknowledged",
  "Responder dispatched",
  "On site",
  "Resolved",
];

export const SosPriorityOverlay: React.FC = () => {
  const incidents = useAppStore((s) => s.incidents);
  const activeIncidentId = useAppStore((s) => s.activeIncidentId);
  const setActiveIncidentId = useAppStore((s) => s.setActiveIncidentId);
  const sosModalOpen = useAppStore((s) => s.sosModalOpen);
  const setSosModalOpen = useAppStore((s) => s.setSosModalOpen);
  const advanceIncidentState = useAppStore((s) => s.advanceIncidentState);
  const workers = useAppStore((s) => s.workers);
  const soundMuted = useAppStore((s) => s.soundMuted);
  const setSoundMuted = useAppStore((s) => s.setSoundMuted);
  const selectWorker = useAppStore((s) => s.selectWorker);

  const [now, setNow] = useState(Date.now());
  const [note, setNote] = useState("");

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const openEmergencies = incidents.filter(
    (inc) => inc.state !== "Resolved" && (inc.severity === "Emergency" || inc.severity === "Critical")
  );
  const focusedIncident =
    incidents.find((inc) => inc.id === activeIncidentId) ?? openEmergencies[0] ?? null;

  if (!focusedIncident) return null;

  const isOpen = focusedIncident.state !== "Resolved";
  const worker = workers.find((w) => w.id === focusedIncident.workerId);
  const exitFac = TUNNEL_NETWORK.facilities.find((f) => f.id === focusedIncident.nearestExitId);
  const medFac = TUNNEL_NETWORK.facilities.find((f) => f.id === focusedIncident.nearestMedicalId);
  const nearbyWorkers = workers.filter((w) => focusedIncident.nearbyWorkerIds.includes(w.id));
  const currentStepIdx = STATE_FLOW.indexOf(focusedIncident.state);
  const nextStep = currentStepIdx >= 0 && currentStepIdx < STATE_FLOW.length - 1
    ? STATE_FLOW[currentStepIdx + 1]
    : null;

  return (
    <>
      {/* Priority Top Banner whenever an active emergency exists */}
      {isOpen && (
        <div
          role="alert"
          className="no-print mx-4 mt-2 rounded-xl px-4 py-2.5 border border-[var(--status-alert)] bg-[var(--status-alert)]/15 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-[var(--status-alert)] text-white flex items-center justify-center shrink-0 sos-pulse">
              <ShieldAlert className="w-4 h-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                <span className="font-mono text-[var(--status-alert)]">
                  {focusedIncident.code}
                </span>
                <span className="truncate">{focusedIncident.title}</span>
                <span className="px-2 py-0.5 rounded bg-panel-solid/80 font-mono text-[11px] text-[var(--accent-amber)]">
                  {focusedIncident.state}
                </span>
              </div>
              <p className="text-xs text-muted truncate">
                {worker ? `${worker.name} (${worker.id})` : "Site Sector"} ·{" "}
                {LEVEL_META[focusedIncident.level].label} · Elapsed{" "}
                <span className="font-mono tabular-nums text-ink">
                  {formatDuration(now - focusedIncident.raisedAt)}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSoundMuted(!soundMuted)}
              aria-label={soundMuted ? "Unmute alert sound" : "Mute alert sound"}
              className="p-1.5 rounded-lg border border-border bg-panel-solid/80 text-ink hover:border-border-strong"
            >
              {soundMuted ? (
                <VolumeX className="w-4 h-4 text-muted" aria-hidden="true" />
              ) : (
                <Volume2 className="w-4 h-4 text-[var(--status-alert)]" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveIncidentId(focusedIncident.id);
                setSosModalOpen(true);
                if (focusedIncident.workerId) selectWorker(focusedIncident.workerId);
              }}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--status-alert)] text-white hover:opacity-90"
            >
              Open Incident Console
            </button>
          </div>
        </div>
      )}

      {/* Focused SOS Modal */}
      <AnimatePresence>
        {sosModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 8 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              role="dialog"
              aria-modal="true"
              aria-labelledby="sos-modal-title"
              className="w-full max-w-2xl glass-panel rounded-2xl overflow-hidden border-[var(--status-alert)]/60"
            >
              {/* Header */}
              <div className="px-5 py-4 border-b border-border bg-[var(--status-alert)]/12 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-[var(--status-alert)] text-white flex items-center justify-center">
                    <AlertTriangle className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-[var(--status-alert)]">
                        {focusedIncident.code}
                      </span>
                      <span className="text-xs font-mono text-muted">
                        Elapsed {formatDuration((focusedIncident.resolvedAt ?? now) - focusedIncident.raisedAt)}
                      </span>
                    </div>
                    <h2 id="sos-modal-title" className="font-display text-base font-semibold text-ink">
                      {focusedIncident.title}
                    </h2>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSoundMuted(!soundMuted)}
                    aria-label={soundMuted ? "Unmute alert sound" : "Mute alert sound"}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-border bg-panel-solid text-xs text-ink"
                  >
                    {soundMuted ? (
                      <>
                        <VolumeX className="w-3.5 h-3.5 text-muted" aria-hidden="true" />
                        <span>Muted</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="w-3.5 h-3.5 text-[var(--status-alert)]" aria-hidden="true" />
                        <span>Sound On</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSosModalOpen(false)}
                    aria-label="Close SOS console"
                    className="p-1.5 rounded-lg border border-border bg-panel-solid text-muted hover:text-ink"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Body */}
              <div className="p-5 space-y-5 max-h-[75vh] overflow-y-auto">
                {/* Response State Stepper */}
                <div>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-muted mb-2.5">
                    Response Protocol
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {STATE_FLOW.map((st, idx) => {
                      const done = idx <= currentStepIdx;
                      const isCurrent = idx === currentStepIdx;
                      return (
                        <div
                          key={st}
                          className={`rounded-lg p-2 border text-center transition-colors ${
                            isCurrent
                              ? "border-[var(--accent-amber)] bg-[var(--accent-amber-soft)]"
                              : done
                              ? "border-[var(--status-assembled)]/50 bg-[var(--status-assembled)]/10"
                              : "border-border bg-panel-elevated/40 opacity-60"
                          }`}
                        >
                          <div className="text-[10px] font-mono text-muted">0{idx + 1}</div>
                          <div className="text-[11px] font-medium text-ink mt-0.5 leading-tight">
                            {st}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Location & Assets */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-xl p-3 border border-border bg-panel-elevated/40">
                    <div className="flex items-center gap-1.5 text-[11px] text-muted">
                      <MapPin className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                      Subject & Location
                    </div>
                    <div className="text-sm font-semibold text-ink mt-1">
                      {worker ? `${worker.name} (${worker.id})` : focusedIncident.zoneId}
                    </div>
                    <div className="text-xs font-mono text-muted mt-0.5">
                      {LEVEL_META[focusedIncident.level].label} · {focusedIncident.zoneId}
                    </div>
                  </div>

                  <div className="rounded-xl p-3 border border-border bg-panel-elevated/40">
                    <div className="flex items-center gap-1.5 text-[11px] text-muted">
                      <DoorOpen className="w-3.5 h-3.5 text-[var(--zone-safe)]" aria-hidden="true" />
                      Nearest Exit
                    </div>
                    <div className="text-sm font-semibold text-ink mt-1">
                      {exitFac?.code ?? "EX-01"}
                    </div>
                    <div className="text-xs text-muted mt-0.5">{exitFac?.name}</div>
                  </div>

                  <div className="rounded-xl p-3 border border-border bg-panel-elevated/40">
                    <div className="flex items-center gap-1.5 text-[11px] text-muted">
                      <Ambulance className="w-3.5 h-3.5 text-[var(--zone-high)]" aria-hidden="true" />
                      Nearest Medical Bay
                    </div>
                    <div className="text-sm font-semibold text-ink mt-1">
                      {medFac?.code ?? "MB-1"}
                    </div>
                    <div className="text-xs text-muted mt-0.5">{medFac?.name}</div>
                  </div>
                </div>

                {/* Nearby Workers */}
                <div className="rounded-xl p-3 border border-border bg-panel-elevated/30">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-ink mb-2">
                    <Users className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                    Nearest Personnel on Sector
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {nearbyWorkers.map((nw) => (
                      <button
                        key={nw.id}
                        type="button"
                        onClick={() => {
                          selectWorker(nw.id);
                          setSosModalOpen(false);
                        }}
                        className="px-2.5 py-1 rounded-lg border border-border bg-panel-solid text-xs hover:border-border-strong flex items-center gap-1.5"
                      >
                        <span className="font-mono text-accent">{nw.id}</span>
                        <span className="text-ink">{nw.name}</span>
                        <span className="text-[10px] text-muted">({nw.team})</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Timestamped Transition Log */}
                <div>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-muted mb-2">
                    Incident Timeline
                  </div>
                  <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                    {focusedIncident.transitions.map((tr, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between text-xs px-3 py-1.5 rounded-lg bg-panel-elevated/40 border border-border/60"
                      >
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 text-[var(--status-assembled)]" aria-hidden="true" />
                          <span className="font-medium text-ink">{tr.state}</span>
                          <span className="text-muted">by {tr.actor}</span>
                          {tr.note && <span className="text-muted italic">— {tr.note}</span>}
                        </div>
                        <span className="font-mono text-[11px] text-muted">
                          {formatTime(tr.timestamp)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Advance Action */}
                {nextStep && (
                  <div className="pt-2 border-t border-border flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder={`Optional dispatch note for "${nextStep}"...`}
                      className="flex-1 rounded-xl px-3 py-2 text-xs bg-[var(--bg-input)] border border-border focus:border-accent focus:outline-none text-ink"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        advanceIncidentState(focusedIncident.id, nextStep, note.trim() || undefined);
                        setNote("");
                      }}
                      className="inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold bg-accent text-[#06111A] hover:opacity-90"
                    >
                      <Radio className="w-3.5 h-3.5" aria-hidden="true" />
                      Mark: {nextStep}
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
};
