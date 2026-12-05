import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Radio,
  Send,
  ShieldAlert,
  Users,
} from "lucide-react";
import { EmptyState } from "@/components/ui/States";
import { useAppStore } from "@/store/useAppStore";
import type {
  BroadcastPriority,
  BroadcastTemplateId,
  WorkerTeam,
} from "@/types/domain";
import { formatTime } from "@/utils/format";

const TEMPLATES: Array<{
  id: BroadcastTemplateId;
  label: string;
  title: string;
  body: string;
  defaultPriority: BroadcastPriority;
}> = [
  {
    id: "evacuate",
    label: "Evacuate now",
    title: "IMMEDIATE EVACUATION ORDER",
    body: "Stop all equipment immediately and proceed via nearest marked escape route to surface portals.",
    defaultPriority: "Critical",
  },
  {
    id: "assemble_a",
    label: "Assemble at Point A",
    title: "Assemble at Point A (North Portal)",
    body: "Report to Assembly Point A at Level 380 North Decline Portal for shift headcount.",
    defaultPriority: "Important",
  },
  {
    id: "assemble_b",
    label: "Assemble at Point B",
    title: "Assemble at Point B (Central Refuge)",
    body: "Proceed to Assembly Point B at Level 420 Central Refuge Hub and await supervisor briefing.",
    defaultPriority: "Important",
  },
  {
    id: "meeting",
    label: "Come for meeting",
    title: "Sector Briefing Requested",
    body: "Team leads report to Control Room L1 in 10 minutes for operational coordination.",
    defaultPriority: "Info",
  },
  {
    id: "all_clear",
    label: "All clear",
    title: "ALL CLEAR — RESUME OPERATIONS",
    body: "Hazard cleared and ventilation verified nominal. Resume assigned shift duties.",
    defaultPriority: "Info",
  },
  {
    id: "custom",
    label: "Custom",
    title: "",
    body: "",
    defaultPriority: "Info",
  },
];

export const BroadcastPage: React.FC = () => {
  const user = useAppStore((s) => s.user);
  const isSupervisor = user?.role === "Supervisor";
  const workers = useAppStore((s) => s.workers);
  const zones = useAppStore((s) => s.zones);
  const broadcasts = useAppStore((s) => s.broadcasts);
  const evacuationActive = useAppStore((s) => s.evacuationActive);
  const sendBroadcast = useAppStore((s) => s.sendBroadcast);
  const clearEvacuation = useAppStore((s) => s.clearEvacuation);

  const [templateId, setTemplateId] = useState<BroadcastTemplateId>("meeting");
  const [title, setTitle] = useState(TEMPLATES[3].title);
  const [body, setBody] = useState(TEMPLATES[3].body);
  const [priority, setPriority] = useState<BroadcastPriority>("Info");
  const [targetType, setTargetType] = useState<"All" | "Zone" | "Team" | "Selected">("All");
  const [selectedZone, setSelectedZone] = useState(zones[0]?.id ?? "");
  const [selectedTeam, setSelectedTeam] = useState<WorkerTeam>("Excavation");
  const [selectedWorkers, setSelectedWorkers] = useState<string[]>([]);
  const [confirmCriticalOpen, setConfirmCriticalOpen] = useState(false);

  const latestBroadcast = broadcasts[0] ?? null;

  const receiptStats = useMemo(() => {
    if (!latestBroadcast) return { sent: 0, delivered: 0, read: 0, ack: 0 };
    const counts = { sent: 0, delivered: 0, read: 0, ack: 0 };
    for (const r of latestBroadcast.receipts) {
      if (r.status === "Sent") counts.sent += 1;
      else if (r.status === "Delivered") counts.delivered += 1;
      else if (r.status === "Read") counts.read += 1;
      else counts.ack += 1;
    }
    return counts;
  }, [latestBroadcast]);

  const evacuationCounts = useMemo(() => {
    const assembled = workers.filter((w) => w.status === "Assembled");
    const pointA = assembled.filter((w) => w.assignedAssemblyId === "AP-A" || w.level === 1);
    const pointB = assembled.filter((w) => w.assignedAssemblyId === "AP-B" || w.level !== 1);
    const missing = workers.filter((w) => w.status !== "Assembled");
    return { assembled, pointA, pointB, missing };
  }, [workers]);

  const handleSelectTemplate = (id: BroadcastTemplateId) => {
    setTemplateId(id);
    const tpl = TEMPLATES.find((t) => t.id === id);
    if (tpl) {
      setTitle(tpl.title);
      setBody(tpl.body);
      setPriority(tpl.defaultPriority);
    }
  };

  const executeSend = () => {
    let targetIds: string[] = [];
    let targetLabel = "All Personnel (40)";
    if (targetType === "Zone") {
      targetIds = [selectedZone];
      targetLabel = `Zone ${selectedZone}`;
    } else if (targetType === "Team") {
      targetIds = [selectedTeam];
      targetLabel = `Team ${selectedTeam}`;
    } else if (targetType === "Selected") {
      targetIds = selectedWorkers;
      targetLabel = `${selectedWorkers.length} Selected Workers`;
    }

    sendBroadcast({
      templateId,
      title: title.trim() || "Site Broadcast",
      body: body.trim() || "Acknowledge receipt on your smart tag.",
      priority,
      targetType,
      targetIds,
      targetLabel,
    });
    setConfirmCriticalOpen(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSupervisor) return;
    if (targetType === "Selected" && selectedWorkers.length === 0) return;
    if (priority === "Critical") {
      setConfirmCriticalOpen(true);
      return;
    }
    executeSend();
  };

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-semibold text-ink">
            Site Broadcast & Evacuation Control
          </h1>
          <p className="text-xs text-muted mt-0.5">
            Targeted smart-tag messaging, acknowledgement tracking, and emergency muster mode
          </p>
        </div>

        {evacuationActive && !isSupervisor && (
          <button
            type="button"
            onClick={clearEvacuation}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-[var(--status-assembled)] text-[#06111A] hover:opacity-90"
          >
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            Issue All Clear & End Evacuation
          </button>
        )}
      </div>

      {isSupervisor && (
        <div className="flex items-center gap-2 rounded-xl px-4 py-3 border border-[var(--accent-amber)]/45 bg-[var(--accent-amber-soft)] text-xs text-ink">
          <ShieldAlert className="w-4 h-4 text-[var(--accent-amber)] shrink-0" aria-hidden="true" />
          <span>
            Supervisor role cannot transmit site broadcasts or initiate Evacuation Mode. Contact an Admin operator.
          </span>
        </div>
      )}

      {/* Evacuation Live Headcount Panel */}
      {evacuationActive && (
        <section className="glass-panel rounded-2xl p-4 border-[var(--status-assembled)]/60 bg-[var(--status-assembled)]/10 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-[var(--status-assembled)]" aria-hidden="true" />
              <h2 className="font-display text-base font-semibold text-ink">
                Evacuation Mode Active — Live Assembly Headcount
              </h2>
            </div>
            <div className="flex items-center gap-4 font-mono text-xs">
              <span>
                Point A: <strong className="text-ink">{evacuationCounts.pointA.length}</strong>
              </span>
              <span>
                Point B: <strong className="text-ink">{evacuationCounts.pointB.length}</strong>
              </span>
              <span>
                En-route / Unaccounted:{" "}
                <strong className="text-[var(--accent-amber)]">
                  {evacuationCounts.missing.length}
                </strong>
              </span>
            </div>
          </div>

          {evacuationCounts.missing.length > 0 && (
            <div className="rounded-xl p-3 bg-panel-solid/80 border border-border">
              <div className="text-[11px] font-mono uppercase text-muted mb-2">
                Personnel Still In Transit / Missing From Assembly
              </div>
              <div className="flex flex-wrap gap-1.5">
                {evacuationCounts.missing.slice(0, 18).map((w) => (
                  <span
                    key={w.id}
                    className="px-2 py-1 rounded-lg text-[11px] font-mono bg-[var(--accent-amber-soft)] text-[var(--accent-amber)] border border-[var(--accent-amber)]/30"
                  >
                    {w.id} · {w.name} ({w.zoneId})
                  </span>
                ))}
                {evacuationCounts.missing.length > 18 && (
                  <span className="px-2 py-1 text-[11px] font-mono text-muted">
                    +{evacuationCounts.missing.length - 18} more
                  </span>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* 2-Region Grid: Composer (Left) + Delivery Tracking (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Broadcast Composer */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 glass-panel rounded-2xl p-4 sm:p-5 space-y-4"
        >
          <div>
            <div className="text-[11px] font-mono uppercase tracking-wider text-muted mb-2">
              1. Template
            </div>
            <div className="flex flex-wrap gap-1.5">
              {TEMPLATES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  disabled={isSupervisor}
                  onClick={() => handleSelectTemplate(t.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    templateId === t.id
                      ? "border-accent bg-[var(--accent-cyan-soft)] text-accent"
                      : "border-border bg-panel-elevated/40 text-muted hover:text-ink"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-mono uppercase tracking-wider text-muted mb-2">
              2. Target Audience
            </div>
            <div className="grid grid-cols-4 gap-1.5 mb-2.5">
              {(["All", "Zone", "Team", "Selected"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  disabled={isSupervisor}
                  onClick={() => setTargetType(t)}
                  className={`py-1.5 rounded-lg text-xs font-medium border ${
                    targetType === t
                      ? "border-accent bg-[var(--accent-cyan-soft)] text-accent"
                      : "border-border bg-panel-elevated/40 text-muted hover:text-ink"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            {targetType === "Zone" && (
              <select
                aria-label="Target zone"
                value={selectedZone}
                onChange={(e) => setSelectedZone(e.target.value)}
                className="w-full rounded-xl px-3 py-2 text-xs bg-panel-solid border border-border text-ink"
              >
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.code} — {z.name}
                  </option>
                ))}
              </select>
            )}

            {targetType === "Team" && (
              <select
                aria-label="Target team"
                value={selectedTeam}
                onChange={(e) => setSelectedTeam(e.target.value as WorkerTeam)}
                className="w-full rounded-xl px-3 py-2 text-xs bg-panel-solid border border-border text-ink"
              >
                {["Excavation", "Structural", "Electrical", "Ventilation", "Logistics", "Safety & Med"].map(
                  (tm) => (
                    <option key={tm} value={tm}>
                      {tm}
                    </option>
                  )
                )}
              </select>
            )}

            {targetType === "Selected" && (
              <div className="max-h-32 overflow-y-auto rounded-xl p-2 border border-border bg-panel-elevated/30 flex flex-wrap gap-1.5">
                {workers.map((w) => {
                  const picked = selectedWorkers.includes(w.id);
                  return (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() =>
                        setSelectedWorkers((prev) =>
                          picked ? prev.filter((id) => id !== w.id) : [...prev, w.id]
                        )
                      }
                      className={`px-2 py-1 rounded-md text-[11px] font-mono border ${
                        picked
                          ? "border-accent bg-[var(--accent-cyan-soft)] text-accent"
                          : "border-border text-muted hover:text-ink"
                      }`}
                    >
                      {w.id} {w.name.split(" ")[0]}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <div className="text-[11px] font-mono uppercase tracking-wider text-muted mb-2">
              3. Priority & Message
            </div>
            <div className="grid grid-cols-3 gap-1.5 mb-3">
              {(["Info", "Important", "Critical"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  disabled={isSupervisor}
                  onClick={() => setPriority(p)}
                  className={`py-1.5 rounded-lg text-xs font-medium border ${
                    priority === p
                      ? p === "Critical"
                        ? "border-[var(--status-alert)] bg-[var(--status-alert)]/15 text-[var(--status-alert)]"
                        : p === "Important"
                        ? "border-[var(--accent-amber)] bg-[var(--accent-amber-soft)] text-[var(--accent-amber)]"
                        : "border-accent bg-[var(--accent-cyan-soft)] text-accent"
                      : "border-border bg-panel-elevated/40 text-muted hover:text-ink"
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>

            <div className="space-y-2.5">
              <input
                type="text"
                disabled={isSupervisor}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Broadcast title..."
                aria-label="Broadcast title"
                className="w-full rounded-xl px-3 py-2 text-xs bg-[var(--bg-input)] border border-border focus:border-accent focus:outline-none text-ink"
              />
              <textarea
                rows={3}
                disabled={isSupervisor}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Write instructions for smart-tag displays..."
                aria-label="Broadcast message body"
                className="w-full rounded-xl px-3 py-2 text-xs bg-[var(--bg-input)] border border-border focus:border-accent focus:outline-none text-ink"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={isSupervisor || (targetType === "Selected" && selectedWorkers.length === 0)}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold bg-accent text-[#06111A] hover:opacity-90 disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {templateId === "evacuate"
                ? "Broadcast & Trigger Evacuation Mode"
                : "Transmit Broadcast"}
            </span>
          </button>
        </form>

        {/* Delivery & Acknowledgement Panel */}
        <section className="lg:col-span-7 glass-panel rounded-2xl p-4 sm:p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4 text-accent" aria-hidden="true" />
              <h2 className="font-display text-base font-semibold text-ink">
                Delivery & Acknowledgement Tracking
              </h2>
            </div>
            {latestBroadcast && (
              <span className="font-mono text-[11px] text-muted">
                Sent {formatTime(latestBroadcast.sentAt)} · {latestBroadcast.targetLabel}
              </span>
            )}
          </div>

          {!latestBroadcast ? (
            <EmptyState
              title="No active broadcast transmitted"
              description="Send a message or evacuation directive from the composer to track live per-worker smart-tag receipts."
            />
          ) : (
            <>
              <div className="rounded-xl p-3 border border-border bg-panel-elevated/40">
                <div className="flex items-center justify-between text-xs font-semibold text-ink">
                  <span>{latestBroadcast.title}</span>
                  <span className="font-mono text-[11px] text-accent">
                    {latestBroadcast.priority}
                  </span>
                </div>
                <p className="text-xs text-muted mt-1">{latestBroadcast.body}</p>
              </div>

              <div className="grid grid-cols-4 gap-2.5 text-center">
                <div className="rounded-xl p-2.5 border border-border bg-panel-elevated/35">
                  <div className="text-[10px] font-mono text-muted uppercase">Sent</div>
                  <div className="font-mono text-lg font-semibold text-ink tabular-nums">
                    {receiptStats.sent}
                  </div>
                </div>
                <div className="rounded-xl p-2.5 border border-border bg-panel-elevated/35">
                  <div className="text-[10px] font-mono text-muted uppercase">Delivered</div>
                  <div className="font-mono text-lg font-semibold text-[var(--status-moving)] tabular-nums">
                    {receiptStats.delivered}
                  </div>
                </div>
                <div className="rounded-xl p-2.5 border border-border bg-panel-elevated/35">
                  <div className="text-[10px] font-mono text-muted uppercase">Read</div>
                  <div className="font-mono text-lg font-semibold text-[var(--accent-amber)] tabular-nums">
                    {receiptStats.read}
                  </div>
                </div>
                <div className="rounded-xl p-2.5 border border-border bg-panel-elevated/35">
                  <div className="text-[10px] font-mono text-muted uppercase">Acknowledged</div>
                  <div className="font-mono text-lg font-semibold text-[var(--status-assembled)] tabular-nums">
                    {receiptStats.ack}
                  </div>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto max-h-80 rounded-xl border border-border divide-y divide-border/50">
                {latestBroadcast.receipts.map((rec) => {
                  const w = workers.find((item) => item.id === rec.workerId);
                  if (!w) return null;
                  const unack = rec.status !== "Acknowledged";
                  return (
                    <div
                      key={rec.workerId}
                      className={`px-3 py-2 flex items-center justify-between text-xs ${
                        unack ? "bg-[var(--accent-amber-soft)]/50" : ""
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <Users className="w-3.5 h-3.5 text-muted" aria-hidden="true" />
                        <span className="font-mono text-accent">{w.id}</span>
                        <span className="font-medium text-ink">{w.name}</span>
                        <span className="text-[11px] text-muted">{w.zoneId}</span>
                      </div>
                      <span
                        className={`font-mono text-[11px] font-medium px-2 py-0.5 rounded ${
                          rec.status === "Acknowledged"
                            ? "text-[var(--status-assembled)] bg-[var(--status-assembled)]/15"
                            : "text-[var(--accent-amber)] bg-[var(--accent-amber)]/15"
                        }`}
                      >
                        {rec.status}
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      </div>

      {/* Critical Priority Confirmation Modal */}
      {confirmCriticalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md glass-panel rounded-2xl p-5 space-y-4 border-[var(--status-alert)]/60"
          >
            <div className="flex items-center gap-2.5 text-[var(--status-alert)]">
              <ShieldAlert className="w-5 h-5" aria-hidden="true" />
              <h3 className="font-display text-base font-semibold text-ink">
                Confirm Critical Broadcast
              </h3>
            </div>
            <p className="text-xs text-muted leading-relaxed">
              This will trigger high-priority smart-tag alerts across{" "}
              <strong className="text-ink">{targetType}</strong>
              {templateId === "evacuate"
                ? " and activate site-wide Evacuation Mode."
                : "."}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmCriticalOpen(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-medium border border-border text-ink"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={executeSend}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-[var(--status-alert)] text-white"
              >
                Confirm & Transmit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
