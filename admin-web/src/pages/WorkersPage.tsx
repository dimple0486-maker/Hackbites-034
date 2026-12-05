import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { BatteryCharging, Crosshair, Search } from "lucide-react";
import { LEVEL_META } from "@/data/tunnelGraph";
import { WorkerStatusBadge } from "@/components/ui/Badges";
import { EmptyState } from "@/components/ui/States";
import { useAppStore } from "@/store/useAppStore";
import type { WorkerStatus, WorkerTeam } from "@/types/domain";

const TEAMS: Array<"ALL" | WorkerTeam> = [
  "ALL",
  "Excavation",
  "Structural",
  "Electrical",
  "Ventilation",
  "Logistics",
  "Safety & Med",
];

const STATUSES: Array<"ALL" | WorkerStatus> = [
  "ALL",
  "Working",
  "Moving",
  "Standby",
  "Alert",
  "Assembled",
];

export const WorkersPage: React.FC = () => {
  const navigate = useNavigate();
  const workers = useAppStore((s) => s.workers);
  const selectWorker = useAppStore((s) => s.selectWorker);

  const [search, setSearch] = useState("");
  const [teamFilter, setTeamFilter] = useState<"ALL" | WorkerTeam>("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | WorkerStatus>("ALL");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workers.filter((w) => {
      if (teamFilter !== "ALL" && w.team !== teamFilter) return false;
      if (statusFilter !== "ALL" && w.status !== statusFilter) return false;
      if (!q) return true;
      return (
        w.name.toLowerCase().includes(q) ||
        w.id.toLowerCase().includes(q) ||
        w.smartTagId.toLowerCase().includes(q) ||
        w.zoneId.toLowerCase().includes(q)
      );
    });
  }, [workers, search, teamFilter, statusFilter]);

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-semibold text-ink">Personnel Directory</h1>
          <p className="text-xs text-muted mt-0.5">
            Live smart-tag telemetry across Levels 380, 420, and 460
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, ID, tag..."
              aria-label="Search workers"
              className="rounded-xl pl-8 pr-3 py-1.5 text-xs bg-[var(--bg-input)] border border-border focus:border-accent focus:outline-none text-ink"
            />
          </div>

          <select
            aria-label="Filter by team"
            value={teamFilter}
            onChange={(e) => setTeamFilter(e.target.value as "ALL" | WorkerTeam)}
            className="rounded-xl px-3 py-1.5 text-xs bg-panel-solid border border-border text-ink"
          >
            {TEAMS.map((t) => (
              <option key={t} value={t}>
                {t === "ALL" ? "All Teams" : t}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "ALL" | WorkerStatus)}
            className="rounded-xl px-3 py-1.5 text-xs bg-panel-solid border border-border text-ink"
          >
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s === "ALL" ? "All Statuses" : s}
              </option>
            ))}
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No personnel match filters"
          description="Clear or adjust team, status, or search filters."
          action={
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setTeamFilter("ALL");
                setStatusFilter("ALL");
              }}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-accent text-[#06111A]"
            >
              Reset filters
            </button>
          }
        />
      ) : (
        <div className="glass-panel rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            {/* Fixed minimum width + no wrapping: on narrow screens the table
                scrolls sideways instead of squashing cells onto several lines */}
            <table className="w-full min-w-[980px] text-left text-xs whitespace-nowrap">
              <thead className="sticky top-0 border-b border-border bg-panel-elevated/50 text-[11px] font-mono uppercase tracking-wider text-muted">
                <tr>
                  <th className="py-3 px-4">Worker</th>
                  <th className="py-3 px-3">Team & Role</th>
                  <th className="py-3 px-3">Location</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Task Progress</th>
                  <th className="py-3 px-3">Smart Tag</th>
                  <th className="py-3 px-4 text-right">Locate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {filtered.map((w) => (
                  <tr
                    key={w.id}
                    className="hover:bg-panel-elevated/35 transition-colors"
                  >
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-2.5">
                        <span className="w-8 h-8 rounded-lg bg-panel-solid border border-border flex items-center justify-center font-mono text-[11px] font-semibold text-accent shrink-0">
                          {w.initials}
                        </span>
                        <div>
                          <div className="font-semibold text-ink">{w.name}</div>
                          <div className="font-mono text-[11px] text-muted">{w.id}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="text-ink font-medium">{w.team}</div>
                      <div className="text-[11px] text-muted">{w.role}</div>
                    </td>
                    <td className="py-2.5 px-3 font-mono">
                      <div className="text-ink">{w.zoneId}</div>
                      <div className="text-[11px] text-muted">{LEVEL_META[w.level].label}</div>
                    </td>
                    <td className="py-2.5 px-3">
                      <WorkerStatusBadge status={w.status} verbose />
                    </td>
                    <td className="py-2.5 px-3 w-[220px]">
                      <div className="flex items-center justify-between gap-3 text-[11px] mb-1">
                        <span className="truncate max-w-[170px] text-ink" title={w.currentTask.name}>
                          {w.currentTask.name}
                        </span>
                        <span className="font-mono text-accent tabular-nums shrink-0">
                          {w.currentTask.progress}%
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-panel-solid overflow-hidden">
                        <div
                          className="h-full rounded-full bg-accent"
                          style={{ width: `${w.currentTask.progress}%` }}
                        />
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono">
                      <div className="text-ink">{w.smartTagId}</div>
                      <div className="inline-flex items-center gap-1 text-[11px] text-muted">
                        <BatteryCharging className="w-3 h-3" aria-hidden="true" />
                        <span>{w.tagBattery}%</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          selectWorker(w.id);
                          navigate("/overview");
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border bg-panel-elevated/70 hover:border-border-strong text-xs font-medium text-ink"
                      >
                        <Crosshair className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                        <span>Focus</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
