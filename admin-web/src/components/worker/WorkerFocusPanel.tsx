import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  Ambulance,
  ArrowLeft,
  BatteryCharging,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  DoorOpen,
  Footprints,
  MessageSquare,
  PanelRightClose,
  Phone,
  Radio,
  RefreshCw,
  Send,
  Signal,
} from "lucide-react";
import { LEVEL_META, findNearestFacility } from "@/data/tunnelGraph";
import { WorkerStatusBadge, ZoneRiskBadge } from "@/components/ui/Badges";
import { useAppStore } from "@/store/useAppStore";
import {
  formatDuration,
  formatShortTime,
  formatTime,
} from "@/utils/format";

const REASSIGN_TASKS = [
  "Gas sensor calibration check",
  "Refuge chamber oxygen audit",
  "Shotcrete rib inspection",
  "Booster fan thermal scan",
  "Portal egress path sweep",
];

export const WorkerFocusPanel: React.FC<{ onCollapsePanel?: () => void }> = ({
  onCollapsePanel,
}) => {
  const workers = useAppStore((s) => s.workers);
  const zones = useAppStore((s) => s.zones);
  const selectedWorkerId = useAppStore((s) => s.selectedWorkerId);
  const selectWorker = useAppStore((s) => s.selectWorker);
  const triggerIsometricPreset = useAppStore((s) => s.triggerIsometricPreset);
  const sendWorkerToExit = useAppStore((s) => s.sendWorkerToExit);
  const reassignWorkerTask = useAppStore((s) => s.reassignWorkerTask);
  const logWorkerComms = useAppStore((s) => s.logWorkerComms);
  const triggerMedicalEmergency = useAppStore((s) => s.triggerMedicalEmergency);

  const [messageOpen, setMessageOpen] = useState(false);
  const [messageText, setMessageText] = useState("");
  const [reassignOpen, setReassignOpen] = useState(false);
  const [callActive, setCallActive] = useState(false);
  const [actionToast, setActionToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    },
    []
  );

  const workerIdx = workers.findIndex((w) => w.id === selectedWorkerId);
  const worker = workerIdx >= 0 ? workers[workerIdx] : null;

  const zone = useMemo(
    () => zones.find((z) => z.id === worker?.zoneId),
    [zones, worker?.zoneId]
  );

  const nearestExit = useMemo(() => {
    if (!worker || !worker.currentJunctionId) return null; // position in the tunnels not known
    return findNearestFacility(worker.currentJunctionId, "exit");
  }, [worker?.currentJunctionId]);

  if (!worker) return null;

  const prevWorker = workers[(workerIdx - 1 + workers.length) % workers.length];
  const nextWorker = workers[(workerIdx + 1) % workers.length];

  const notify = (msg: string) => {
    setActionToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setActionToast(null), 2600);
  };

  return (
    <motion.div
      initial={{ opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 16 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      className="h-full flex flex-col glass-panel rounded-2xl overflow-hidden"
    >
      {/* Header Navigation: Back to site + Prev/Next */}
      <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={triggerIsometricPreset}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:opacity-80"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Back to site</span>
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => selectWorker(prevWorker.id)}
            aria-label={`Previous worker (${prevWorker.name})`}
            className="p-1.5 rounded-lg border border-border bg-panel-elevated/60 hover:border-border-strong text-ink"
          >
            <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <span className="px-2 text-[11px] font-mono text-muted tabular-nums">
            {workerIdx + 1}/{workers.length}
          </span>
          <button
            type="button"
            onClick={() => selectWorker(nextWorker.id)}
            aria-label={`Next worker (${nextWorker.name})`}
            className="p-1.5 rounded-lg border border-border bg-panel-elevated/60 hover:border-border-strong text-ink"
          >
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          {onCollapsePanel && (
            <button
              type="button"
              onClick={onCollapsePanel}
              aria-label="Collapse panel"
              title="Collapse panel"
              className="ml-1 p-1.5 rounded-lg text-muted hover:text-ink hover:bg-panel-elevated/60 transition-colors"
            >
              <PanelRightClose className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Telemetry Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Identity & Clear Status Badge */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-[var(--accent-amber-soft)] border border-[var(--accent-amber)]/50 flex items-center justify-center font-display font-bold text-sm text-[var(--accent-amber)] shrink-0">
              {worker.initials}
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-base font-semibold text-ink truncate">
                {worker.name}
              </h3>
              <div className="flex items-center gap-2 text-xs text-muted">
                <span className="font-mono text-accent">{worker.id}</span>
                <span>·</span>
                <span className="truncate">{worker.role}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <WorkerStatusBadge status={worker.status} verbose />
          {zone && <ZoneRiskBadge risk={zone.risk} />}
        </div>

        {/* Current Task + Progress */}
        <div className="rounded-xl p-3 border border-border bg-panel-elevated/45 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted">Current Task</span>
            <span className="font-mono font-semibold text-accent tabular-nums">
              {worker.currentTask.progress}%
            </span>
          </div>
          <div className="text-sm font-medium text-ink">{worker.currentTask.name}</div>
          <div className="h-1.5 rounded-full bg-panel-solid overflow-hidden">
            <div
              className="h-full rounded-full bg-accent transition-all duration-300"
              style={{ width: `${worker.currentTask.progress}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono text-muted">
            <span>Start {formatShortTime(worker.currentTask.startTime)}</span>
            <span>ETA {formatShortTime(worker.currentTask.expectedEndTime)}</span>
          </div>
        </div>

        {/* Metrics Grid */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-xl p-2.5 border border-border bg-panel-elevated/35">
            <div className="flex items-center gap-1 text-[11px] text-muted">
              <Clock className="w-3 h-3" aria-hidden="true" />
              Time in state
            </div>
            <div className="font-mono text-sm font-semibold text-ink mt-0.5 tabular-nums">
              {formatDuration(Date.now() - worker.statusSince)}
            </div>
          </div>

          <div className="rounded-xl p-2.5 border border-border bg-panel-elevated/35">
            <div className="flex items-center gap-1 text-[11px] text-muted">
              <Compass className="w-3 h-3" aria-hidden="true" />
              Speed
            </div>
            <div className="font-mono text-sm font-semibold text-ink mt-0.5 tabular-nums">
              {worker.speed.toFixed(1)} m/s
            </div>
          </div>

          <div className="rounded-xl p-2.5 border border-border bg-panel-elevated/35">
            <div className="flex items-center gap-1 text-[11px] text-muted">
              <Footprints className="w-3 h-3" aria-hidden="true" />
              Distance walked
            </div>
            <div className="font-mono text-sm font-semibold text-ink mt-0.5 tabular-nums">
              {worker.distanceWalkedMeters.toLocaleString()} m
            </div>
          </div>

          <div className="rounded-xl p-2.5 border border-border bg-panel-elevated/35">
            <div className="flex items-center gap-1 text-[11px] text-muted">
              <DoorOpen className="w-3 h-3 text-[var(--zone-safe)]" aria-hidden="true" />
              Nearest exit
            </div>
            <div className="font-mono text-sm font-semibold text-ink mt-0.5 tabular-nums">
              {nearestExit?.facility.code} · {nearestExit?.distanceMeters}m
            </div>
          </div>
        </div>

        {/* Smart Tag Telemetry */}
        <div className="rounded-xl p-3 border border-border bg-panel-elevated/35 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-mono text-muted">SMART TAG {worker.smartTagId}</span>
            <span className="font-mono text-[11px] text-muted">
              {LEVEL_META[worker.level].label} · {zone?.code}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 pt-1 text-center">
            <div className="rounded-lg bg-panel-solid/70 p-2">
              <div className="flex items-center justify-center gap-1 text-[10px] text-muted">
                <BatteryCharging className="w-3 h-3" aria-hidden="true" />
                Battery
              </div>
              <div
                className={`font-mono text-xs font-semibold mt-0.5 ${
                  worker.tagBattery <= 22 ? "text-[var(--zone-medium)]" : "text-ink"
                }`}
              >
                {worker.tagBattery}%
              </div>
            </div>
            <div className="rounded-lg bg-panel-solid/70 p-2">
              <div className="flex items-center justify-center gap-1 text-[10px] text-muted">
                <Radio className="w-3 h-3" aria-hidden="true" />
                Last ping
              </div>
              <div className="font-mono text-xs font-semibold text-ink mt-0.5 tabular-nums">
                {Math.max(0, Math.round((Date.now() - worker.lastPing) / 1000))}s ago
              </div>
            </div>
            <div className="rounded-lg bg-panel-solid/70 p-2">
              <div className="flex items-center justify-center gap-1 text-[10px] text-muted">
                <Signal className="w-3 h-3" aria-hidden="true" />
                Confidence
              </div>
              <div className="font-mono text-xs font-semibold text-ink mt-0.5 tabular-nums">
                {worker.positionConfidence}%
              </div>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setMessageOpen((v) => !v);
                setReassignOpen(false);
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium border border-border bg-panel-elevated/70 hover:border-border-strong text-ink"
            >
              <MessageSquare className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
              Message
            </button>

            <button
              type="button"
              onClick={() => {
                setCallActive((v) => !v);
                if (!callActive) {
                  logWorkerComms(worker.id, "Call", "Two-way radio check initiated");
                  notify(`Voice channel open with ${worker.id}`);
                }
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium border transition-colors ${
                callActive
                  ? "border-[var(--status-assembled)] bg-[var(--status-assembled)]/15 text-[var(--status-assembled)]"
                  : "border-border bg-panel-elevated/70 hover:border-border-strong text-ink"
              }`}
            >
              <Phone className="w-3.5 h-3.5" aria-hidden="true" />
              {callActive ? "End Call" : "Call"}
            </button>

            <button
              type="button"
              onClick={() => {
                sendWorkerToExit(worker.id);
                notify(`Routing ${worker.name} to ${nearestExit?.facility.code}`);
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium border border-border bg-panel-elevated/70 hover:border-border-strong text-ink"
            >
              <DoorOpen className="w-3.5 h-3.5 text-[var(--zone-safe)]" aria-hidden="true" />
              Send to exit
            </button>

            <button
              type="button"
              onClick={() => {
                setReassignOpen((v) => !v);
                setMessageOpen(false);
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium border border-border bg-panel-elevated/70 hover:border-border-strong text-ink"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[var(--accent-amber)]" aria-hidden="true" />
              Reassign task
            </button>
          </div>

          <button
            type="button"
            onClick={() => triggerMedicalEmergency(worker.id)}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium border border-[var(--status-alert)]/40 bg-[var(--status-alert)]/10 text-[var(--status-alert)] hover:bg-[var(--status-alert)]/20"
          >
            <Ambulance className="w-3.5 h-3.5" aria-hidden="true" />
            Trigger Medical Emergency Alarm
          </button>
        </div>

        {/* Inline Message Composer */}
        {messageOpen && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!messageText.trim()) return;
              logWorkerComms(worker.id, "Message", messageText.trim());
              setMessageText("");
              setMessageOpen(false);
              notify(`Dispatched message to ${worker.id}`);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              placeholder={`Message ${worker.name}...`}
              className="flex-1 rounded-xl px-3 py-1.5 text-xs bg-[var(--bg-input)] border border-border focus:border-accent focus:outline-none text-ink"
            />
            <button
              type="submit"
              aria-label="Send direct message"
              className="px-3 py-1.5 rounded-xl bg-accent text-[#06111A] text-xs font-semibold inline-flex items-center gap-1"
            >
              <Send className="w-3 h-3" aria-hidden="true" />
            </button>
          </form>
        )}

        {/* Inline Task Reassign Picker */}
        {reassignOpen && (
          <div className="rounded-xl p-2.5 border border-border bg-panel-solid/90 space-y-1">
            <div className="text-[11px] font-mono text-muted px-1 mb-1">Select New Task</div>
            {REASSIGN_TASKS.map((task) => (
              <button
                key={task}
                type="button"
                onClick={() => {
                  reassignWorkerTask(worker.id, task);
                  setReassignOpen(false);
                  notify(`Reassigned task to ${worker.id}`);
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-ink hover:bg-[var(--accent-cyan-soft)]"
              >
                {task}
              </button>
            ))}
          </div>
        )}

        {actionToast && (
          <div className="rounded-lg px-3 py-1.5 text-xs bg-[var(--accent-cyan-soft)] border border-border-strong text-accent">
            {actionToast}
          </div>
        )}

        {/* Timeline Log */}
        <div>
          <div className="text-[11px] font-mono uppercase tracking-wider text-muted mb-2">
            Activity Timeline
          </div>
          <div className="space-y-1.5">
            {worker.timeline.slice(0, 8).map((entry) => (
              <div
                key={entry.id}
                className="rounded-lg px-2.5 py-2 border border-border/60 bg-panel-elevated/30 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-ink">{entry.summary}</span>
                  <span className="font-mono text-[10px] text-muted shrink-0">
                    {formatTime(entry.timestamp)}
                  </span>
                </div>
                {entry.detail && <div className="text-[11px] text-muted mt-0.5">{entry.detail}</div>}
              </div>
            ))}
          </div>
        </div>
      </div>
    </motion.div>
  );
};
