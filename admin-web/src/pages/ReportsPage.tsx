import React, { useMemo } from "react";
import { Printer } from "lucide-react";
import { LEVEL_META } from "@/data/tunnelGraph";
import { useAppStore } from "@/store/useAppStore";
import { formatHours } from "@/utils/format";

export const ReportsPage: React.FC = () => {
  const workers = useAppStore((s) => s.workers);
  const incidents = useAppStore((s) => s.incidents);
  const shiftProgressPct = useAppStore((s) => s.shiftProgressPct);

  const summary = useMemo(() => {
    const tasksDone = workers.reduce((acc, w) => acc + w.tasksCompletedToday, 0);
    const totalWorkSec = workers.reduce((acc, w) => acc + w.workingSeconds, 0);
    const totalStandbySec = workers.reduce((acc, w) => acc + w.standbySeconds, 0);
    const resolvedIncidents = incidents.filter((i) => i.state === "Resolved").length;
    return {
      tasksDone,
      totalWorkSec,
      totalStandbySec,
      totalIncidents: incidents.length,
      resolvedIncidents,
    };
  }, [workers, incidents]);

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-semibold text-ink">
            End-of-Day Shift Report
          </h1>
          <p className="text-xs text-muted mt-0.5">
            Kuthethoor Subsurface Facility · Shift B Operational Summary
          </p>
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          className="no-print inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-accent text-[#06111A] hover:opacity-90"
        >
          <Printer className="w-4 h-4" aria-hidden="true" />
          Export PDF
        </button>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 print-break-inside-avoid">
        <div className="glass-panel rounded-2xl p-4">
          <div className="text-[11px] font-mono text-muted uppercase">Total Progress</div>
          <div className="font-mono text-2xl font-semibold text-accent mt-1 tabular-nums">
            {shiftProgressPct}%
          </div>
        </div>
        <div className="glass-panel rounded-2xl p-4">
          <div className="text-[11px] font-mono text-muted uppercase">Tasks Done</div>
          <div className="font-mono text-2xl font-semibold text-ink mt-1 tabular-nums">
            {summary.tasksDone}
          </div>
        </div>
        <div className="glass-panel rounded-2xl p-4">
          <div className="text-[11px] font-mono text-muted uppercase">Incidents / Alerts</div>
          <div className="font-mono text-2xl font-semibold text-[var(--accent-amber)] mt-1 tabular-nums">
            {summary.totalIncidents}
          </div>
          <div className="text-[11px] text-muted mt-0.5">
            {summary.resolvedIncidents} resolved
          </div>
        </div>
        <div className="glass-panel rounded-2xl p-4">
          <div className="text-[11px] font-mono text-muted uppercase">Working Hours</div>
          <div className="font-mono text-2xl font-semibold text-[var(--status-working)] mt-1 tabular-nums">
            {formatHours(summary.totalWorkSec)}
          </div>
        </div>
        <div className="glass-panel rounded-2xl p-4">
          <div className="text-[11px] font-mono text-muted uppercase">Standby Hours</div>
          <div className="font-mono text-2xl font-semibold text-[var(--status-standby)] mt-1 tabular-nums">
            {formatHours(summary.totalStandbySec)}
          </div>
        </div>
      </div>

      {/* Per-Worker Summary Table */}
      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-border flex items-center justify-between">
          <h2 className="text-sm font-semibold text-ink">Per-Worker Summary</h2>
          <span className="font-mono text-xs text-muted">{workers.length} personnel</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-xs whitespace-nowrap print:min-w-0 print:whitespace-normal">
            <thead className="border-b border-border bg-panel-elevated/45 text-[11px] font-mono uppercase text-muted">
              <tr>
                <th className="py-2.5 px-4">ID</th>
                <th className="py-2.5 px-3">Name</th>
                <th className="py-2.5 px-3">Team</th>
                <th className="py-2.5 px-3">Level / Zone</th>
                <th className="py-2.5 px-3">Current Task</th>
                <th className="py-2.5 px-3">Done</th>
                <th className="py-2.5 px-3">Working</th>
                <th className="py-2.5 px-4">Standby</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {workers.map((w) => (
                <tr key={w.id}>
                  <td className="py-2 px-4 font-mono text-accent">{w.id}</td>
                  <td className="py-2 px-3 font-medium text-ink">{w.name}</td>
                  <td className="py-2 px-3 text-muted">{w.team}</td>
                  <td className="py-2 px-3 font-mono text-muted">
                    {LEVEL_META[w.level].code} · {w.zoneId}
                  </td>
                  <td className="py-2 px-3 text-ink">
                    <span
                      className="inline-block max-w-[260px] truncate align-bottom print:max-w-none"
                      title={w.currentTask.name}
                    >
                      {w.currentTask.name}
                    </span>{" "}
                    <span className="font-mono text-accent">({w.currentTask.progress}%)</span>
                  </td>
                  <td className="py-2 px-3 font-mono text-ink">{w.tasksCompletedToday}</td>
                  <td className="py-2 px-3 font-mono text-ink">
                    {formatHours(w.workingSeconds)}
                  </td>
                  <td className="py-2 px-4 font-mono text-muted">
                    {formatHours(w.standbySeconds)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
