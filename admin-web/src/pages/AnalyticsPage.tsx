import React, { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Clock, Search, X } from "lucide-react";
import { LEVEL_META, TUNNEL_NETWORK } from "@/data/tunnelGraph";
import { WorkerStatusBadge } from "@/components/ui/Badges";
import { EmptyState } from "@/components/ui/States";
import { useAppStore } from "@/store/useAppStore";
import type { Worker, WorkerStatus, WorkerTeam } from "@/types/domain";
import { formatHours } from "@/utils/format";

const ProgressRing: React.FC<{ progress: number }> = ({ progress }) => {
  const radius = 18;
  const circ = 2 * Math.PI * radius;
  const offset = circ - (progress / 100) * circ;
  return (
    <div className="relative w-11 h-11 flex items-center justify-center shrink-0">
      <svg className="w-11 h-11 -rotate-90" viewBox="0 0 44 44" aria-hidden="true">
        <circle
          cx="22"
          cy="22"
          r={radius}
          fill="none"
          stroke="var(--border-subtle)"
          strokeWidth="3.5"
        />
        <circle
          cx="22"
          cy="22"
          r={radius}
          fill="none"
          stroke="var(--accent-cyan)"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
        />
      </svg>
      <span className="absolute font-mono text-[10px] font-semibold text-ink tabular-nums">
        {progress}%
      </span>
    </div>
  );
};

const WorkerMiniMap: React.FC<{ worker: Worker }> = ({ worker }) => {
  const levelSegments = useMemo(
    () =>
      TUNNEL_NETWORK.segments.filter((s) => {
        const a = TUNNEL_NETWORK.junctionMap[s.fromId];
        const b = TUNNEL_NETWORK.junctionMap[s.toId];
        return a?.level === worker.level && b?.level === worker.level;
      }),
    [worker.level]
  );

  const trailPoints = useMemo(() => {
    const pts = [
      ...worker.trail.map((p) => `${p.x},${p.z}`),
      `${worker.position.x},${worker.position.z}`,
    ];
    return pts.join(" ");
  }, [worker.trail, worker.position]);

  if (!Number.isFinite(worker.position.x)) return null; // position not known: no trail to draw

  return (
    <div className="rounded-xl border border-border bg-[var(--bg-blueprint)] p-2">
      <div className="flex items-center justify-between text-[10px] font-mono text-muted px-1 mb-1">
        <span>{LEVEL_META[worker.level].label} · Live Trail</span>
        <span>{worker.zoneId}</span>
      </div>
      <svg viewBox="-100 -56 200 112" className="w-full h-40">
        {levelSegments.map((seg) => {
          const a = TUNNEL_NETWORK.junctionMap[seg.fromId];
          const b = TUNNEL_NETWORK.junctionMap[seg.toId];
          return (
            <line
              key={seg.id}
              x1={a.x}
              y1={a.z}
              x2={b.x}
              y2={b.z}
              stroke="var(--blueprint-line)"
              strokeOpacity={0.45}
              strokeWidth={seg.widthType === "main" ? 3.2 : 1.8}
              strokeLinecap="round"
            />
          );
        })}
        {worker.trail.length > 0 && (
          <polyline
            fill="none"
            stroke="#F2B04A"
            strokeWidth="2.4"
            strokeDasharray="4 2.5"
            points={trailPoints}
          />
        )}
        <circle
          cx={worker.position.x}
          cy={worker.position.z}
          r="4.2"
          fill="#F2B04A"
          stroke="#08111A"
          strokeWidth="1.5"
        />
      </svg>
    </div>
  );
};

export const AnalyticsPage: React.FC = () => {
  const workers = useAppStore((s) => s.workers);
  const zones = useAppStore((s) => s.zones);
  const shiftProgressPct = useAppStore((s) => s.shiftProgressPct);

  const [search, setSearch] = useState("");
  const [teamFilter, setTeamFilter] = useState<"ALL" | WorkerTeam>("ALL");
  const [zoneFilter, setZoneFilter] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | WorkerStatus>("ALL");
  const [drawerWorkerId, setDrawerWorkerId] = useState<string | null>(null);

  const teamBreakdown = useMemo(() => {
    const map = new Map<WorkerTeam, { count: number; avgProg: number; tasksDone: number }>();
    for (const w of workers) {
      const curr = map.get(w.team) ?? { count: 0, avgProg: 0, tasksDone: 0 };
      curr.count += 1;
      curr.avgProg += w.currentTask.progress;
      curr.tasksDone += w.tasksCompletedToday;
      map.set(w.team, curr);
    }
    return Array.from(map.entries()).map(([team, val]) => ({
      team,
      count: val.count,
      avgProgress: Math.round(val.avgProg / val.count),
      tasksDone: val.tasksDone,
    }));
  }, [workers]);

  const totalTasksDone = useMemo(
    () => workers.reduce((acc, w) => acc + w.tasksCompletedToday, 0),
    [workers]
  );

  const avgCompletion = useMemo(() => {
    if (workers.length === 0) return 0;
    return Math.round(
      workers.reduce((acc, w) => acc + w.currentTask.progress, 0) / workers.length
    );
  }, [workers]);

  const filteredWorkers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workers.filter((w) => {
      if (teamFilter !== "ALL" && w.team !== teamFilter) return false;
      if (zoneFilter !== "ALL" && w.zoneId !== zoneFilter) return false;
      if (statusFilter !== "ALL" && w.status !== statusFilter) return false;
      if (!q) return true;
      return (
        w.name.toLowerCase().includes(q) ||
        w.id.toLowerCase().includes(q) ||
        w.currentTask.name.toLowerCase().includes(q)
      );
    });
  }, [workers, search, teamFilter, zoneFilter, statusFilter]);

  const drawerWorker = workers.find((w) => w.id === drawerWorkerId) ?? null;

  const drawerChartData = useMemo(() => {
    if (!drawerWorker) return [];
    const workH = Number((drawerWorker.workingSeconds / 3600).toFixed(2));
    const standbyH = Number((drawerWorker.standbySeconds / 3600).toFixed(2));
    return [
      { label: "Working", hours: workH },
      { label: "Standby", hours: standbyH },
    ];
  }, [drawerWorker]);

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 space-y-5">
      {/* Top: Shift Summary & Per-Team Breakdown */}
      <section className="glass-panel rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-xl font-semibold text-ink">
              Shift Performance & Analytics
            </h1>
            <p className="text-xs text-muted mt-0.5">
              End-of-day completion trajectory and team output across all subsurface sectors
            </p>
          </div>
          <div className="flex items-center gap-6">
            <div>
              <div className="text-[10px] font-mono uppercase text-muted">Shift Progress</div>
              <div className="font-mono text-xl font-semibold text-accent tabular-nums">
                {shiftProgressPct}%
              </div>
            </div>
            <div>
              <div className="text-[10px] font-mono uppercase text-muted">Active Task Avg</div>
              <div className="font-mono text-xl font-semibold text-ink tabular-nums">
                {avgCompletion}%
              </div>
            </div>
            <div>
              <div className="text-[10px] font-mono uppercase text-muted">Tasks Done</div>
              <div className="font-mono text-xl font-semibold text-[var(--status-assembled)] tabular-nums">
                {totalTasksDone}
              </div>
            </div>
          </div>
        </div>

        {/* Team Breakdown */}
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5">
          {teamBreakdown.map((tb) => (
            <div
              key={tb.team}
              className="rounded-xl p-3 border border-border/70 bg-panel-elevated/40"
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-semibold text-ink truncate">{tb.team}</span>
                <span className="font-mono text-sm font-semibold text-accent tabular-nums shrink-0">
                  {tb.avgProgress}%
                </span>
              </div>
              <div className="text-[11px] font-mono text-muted mt-1 truncate">
                {tb.count} staff · {tb.tasksDone} done
              </div>
              <div className="h-1 rounded-full bg-panel-solid overflow-hidden mt-2">
                <div
                  className="h-full rounded-full bg-accent"
                  style={{ width: `${tb.avgProgress}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Filters Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="relative flex-1 min-w-[200px] max-w-xs">
          <Search
            className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search worker or ID..."
            aria-label="Search worker analytics"
            className="w-full rounded-xl pl-8 pr-3 py-1.5 text-xs bg-[var(--bg-input)] border border-border focus:border-accent focus:outline-none text-ink"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by team"
            value={teamFilter}
            onChange={(e) => setTeamFilter(e.target.value as "ALL" | WorkerTeam)}
            className="rounded-xl px-3 py-1.5 text-xs bg-panel-solid border border-border text-ink"
          >
            <option value="ALL">All Teams</option>
            {teamBreakdown.map((tb) => (
              <option key={tb.team} value={tb.team}>
                {tb.team}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by zone"
            value={zoneFilter}
            onChange={(e) => setZoneFilter(e.target.value)}
            className="rounded-xl px-3 py-1.5 text-xs bg-panel-solid border border-border text-ink"
          >
            <option value="ALL">All Zones</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>
                {z.code}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "ALL" | WorkerStatus)}
            className="rounded-xl px-3 py-1.5 text-xs bg-panel-solid border border-border text-ink"
          >
            <option value="ALL">All Statuses</option>
            <option value="Working">Working</option>
            <option value="Moving">Moving</option>
            <option value="Standby">Standby</option>
            <option value="Alert">Alert</option>
            <option value="Assembled">Assembled</option>
          </select>
        </div>
      </div>

      {/* Tidy Grid of Worker Cards */}
      {filteredWorkers.length === 0 ? (
        <EmptyState
          title="No worker cards match filters"
          description="Try broadening the team, zone, or status filter."
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {filteredWorkers.map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => setDrawerWorkerId(w.id)}
              className="text-left glass-panel rounded-2xl p-3.5 hover:border-border-strong transition-colors flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-10 h-10 rounded-xl bg-panel-solid border border-border flex items-center justify-center font-mono text-xs font-semibold text-accent shrink-0">
                  {w.initials}
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-ink truncate">{w.name}</div>
                  <div className="font-mono text-[11px] text-muted">{w.id}</div>
                  <div className="mt-1.5">
                    <WorkerStatusBadge status={w.status} />
                  </div>
                </div>
              </div>
              <ProgressRing progress={w.currentTask.progress} />
            </button>
          ))}
        </div>
      )}

      {/* Worker Analytics Detail Drawer */}
      <AnimatePresence>
        {drawerWorker && (
          <div className="fixed inset-0 z-40 flex justify-end bg-black/50 backdrop-blur-sm">
            <motion.aside
              initial={{ x: 360, opacity: 0.5 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 360, opacity: 0 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              aria-label="Worker analytics detail"
              className="w-full max-w-md h-full glass-panel border-l border-border p-5 flex flex-col gap-4 overflow-y-auto"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-xl bg-[var(--accent-cyan-soft)] border border-border-strong flex items-center justify-center font-mono text-sm font-bold text-accent">
                    {drawerWorker.initials}
                  </div>
                  <div>
                    <h2 className="font-display text-lg font-semibold text-ink">
                      {drawerWorker.name}
                    </h2>
                    <div className="text-xs font-mono text-muted">
                      {drawerWorker.id} · {drawerWorker.team}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerWorkerId(null)}
                  aria-label="Close detail drawer"
                  className="p-1.5 rounded-lg border border-border bg-panel-solid text-muted hover:text-ink"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <div className="flex items-center justify-between">
                <WorkerStatusBadge status={drawerWorker.status} verbose />
                <span className="text-xs font-mono text-muted">
                  {drawerWorker.tasksCompletedToday} tasks completed today
                </span>
              </div>

              {/* Mini-map with Live Trail */}
              <WorkerMiniMap worker={drawerWorker} />

              {/* Day Progress & Working vs Standby */}
              <div className="rounded-xl p-3.5 border border-border bg-panel-elevated/40 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted">Active Task Progress</span>
                  <span className="font-mono font-semibold text-accent">
                    {drawerWorker.currentTask.progress}%
                  </span>
                </div>
                <div className="text-sm font-medium text-ink">
                  {drawerWorker.currentTask.name}
                </div>
                <div className="h-2 rounded-full bg-panel-solid overflow-hidden">
                  <div
                    className="h-full rounded-full bg-accent"
                    style={{ width: `${drawerWorker.currentTask.progress}%` }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl p-3 border border-border bg-panel-elevated/40">
                  <div className="flex items-center gap-1.5 text-xs text-muted">
                    <Clock className="w-3.5 h-3.5 text-[var(--status-working)]" aria-hidden="true" />
                    Working Hours
                  </div>
                  <div className="font-mono text-lg font-semibold text-ink mt-1">
                    {formatHours(drawerWorker.workingSeconds)}
                  </div>
                </div>
                <div className="rounded-xl p-3 border border-border bg-panel-elevated/40">
                  <div className="flex items-center gap-1.5 text-xs text-muted">
                    <Clock className="w-3.5 h-3.5 text-[var(--status-standby)]" aria-hidden="true" />
                    Standby Hours
                  </div>
                  <div className="font-mono text-lg font-semibold text-ink mt-1">
                    {formatHours(drawerWorker.standbySeconds)}
                  </div>
                </div>
              </div>

              {/* Recharts Working vs Standby Chart */}
              <div className="rounded-xl p-3.5 border border-border bg-panel-elevated/35">
                <div className="text-xs font-medium text-ink mb-2">
                  Shift Time Breakdown (Hours)
                </div>
                <div className="h-40 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={drawerChartData} layout="vertical" margin={{ left: 8, right: 16 }}>
                      <XAxis type="number" hide />
                      <YAxis
                        type="category"
                        dataKey="label"
                        width={64}
                        tick={{ fill: "var(--text-muted)", fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        cursor={{ fill: "rgba(56, 225, 245, 0.08)" }}
                        contentStyle={{
                          backgroundColor: "var(--bg-panel-solid)",
                          borderColor: "var(--border-subtle)",
                          borderRadius: 10,
                          fontSize: 12,
                        }}
                      />
                      <Bar dataKey="hours" fill="var(--accent-cyan)" radius={[0, 6, 6, 0]} barSize={20} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
