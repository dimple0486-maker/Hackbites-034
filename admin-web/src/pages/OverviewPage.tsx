import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  PanelRightClose,
  PanelRightOpen,
  Search,
  Users,
} from "lucide-react";
import { UndergroundBlueprint3D } from "@/components/blueprint/UndergroundBlueprint3D";
import { SurfaceSatelliteMap } from "@/components/map/SurfaceSatelliteMap";
import { WorkerFocusPanel } from "@/components/worker/WorkerFocusPanel";
import { SeverityBadge, WorkerStatusBadge } from "@/components/ui/Badges";
import { ErrorBoundary } from "@/components/ui/ErrorBoundary";
import { EmptyState, LoadingSkeleton } from "@/components/ui/States";
import { useAppStore } from "@/store/useAppStore";
import { formatShortTime } from "@/utils/format";
import type { WorkerStatus } from "@/types/domain";

function statusVar(status: WorkerStatus): string {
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

/** Slim rail shown when the right panel is collapsed: one click reopens a tab. */
const CollapsedRail: React.FC<{
  workerCount: number;
  alertCount: number;
  onExpand: (tab?: "workers" | "alerts") => void;
}> = ({ workerCount, alertCount, onExpand }) => {
  const itemCls =
    "relative inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-medium text-muted hover:text-ink hover:bg-panel-elevated/60 transition-colors w-9 h-9 lg:w-9 lg:h-9";
  return (
    <div className="h-full glass-panel rounded-2xl flex flex-row lg:flex-col items-center gap-1.5 p-1.5">
      <button
        type="button"
        onClick={() => onExpand()}
        aria-label="Expand workers and alerts panel"
        title="Expand panel"
        className={`${itemCls} text-accent`}
      >
        <PanelRightOpen className="w-4 h-4" aria-hidden="true" />
      </button>
      <div className="w-px h-6 lg:w-6 lg:h-px bg-border" aria-hidden="true" />
      <button
        type="button"
        onClick={() => onExpand("workers")}
        aria-label={`Show workers (${workerCount})`}
        title={`Workers (${workerCount})`}
        className={itemCls}
      >
        <Users className="w-4 h-4" aria-hidden="true" />
        <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-panel-solid border border-border text-[9px] font-mono font-semibold text-ink flex items-center justify-center tabular-nums">
          {workerCount}
        </span>
      </button>
      <button
        type="button"
        onClick={() => onExpand("alerts")}
        aria-label={`Show alerts (${alertCount})`}
        title={`Alerts (${alertCount})`}
        className={itemCls}
      >
        <AlertTriangle
          className={`w-4 h-4 ${alertCount > 0 ? "text-[var(--status-alert)]" : ""}`}
          aria-hidden="true"
        />
        {alertCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--status-alert)] text-[9px] font-mono font-bold text-white flex items-center justify-center tabular-nums">
            {alertCount}
          </span>
        )}
      </button>
    </div>
  );
};

export const OverviewPage: React.FC = () => {
  const workers = useAppStore((s) => s.workers);
  const isLoaded = useAppStore((s) => s.isLoaded);
  const incidents = useAppStore((s) => s.incidents);
  const selectedWorkerId = useAppStore((s) => s.selectedWorkerId);
  const selectWorker = useAppStore((s) => s.selectWorker);
  const surfaceMode = useAppStore((s) => s.surfaceMode);
  const setSurfaceMode = useAppStore((s) => s.setSurfaceMode);
  const shiftProgressPct = useAppStore((s) => s.shiftProgressPct);
  const setActiveIncidentId = useAppStore((s) => s.setActiveIncidentId);
  const setSosModalOpen = useAppStore((s) => s.setSosModalOpen);

  const [rightTab, setRightTab] = useState<"workers" | "alerts">("workers");
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [search, setSearch] = useState("");

  // Automatically expand right panel when a worker dot is selected on the 3D map
  useEffect(() => {
    if (selectedWorkerId) {
      setRightCollapsed(false);
    }
  }, [selectedWorkerId]);

  const stats = useMemo(() => {
    const onSite = workers.length;
    const working = workers.filter((w) => w.status === "Working" || w.status === "Moving").length;
    const standby = workers.filter((w) => w.status === "Standby").length;
    const openAlerts = incidents.filter((i) => i.state !== "Resolved").length;
    return { onSite, working, standby, openAlerts };
  }, [workers, incidents]);

  const filteredWorkers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return workers;
    return workers.filter(
      (w) =>
        w.name.toLowerCase().includes(q) ||
        w.id.toLowerCase().includes(q) ||
        w.zoneId.toLowerCase().includes(q) ||
        w.team.toLowerCase().includes(q)
    );
  }, [workers, search]);

  const openIncidents = useMemo(
    () => incidents.filter((i) => i.state !== "Resolved"),
    [incidents]
  );

  return (
    <div className="h-full flex flex-col p-3 sm:p-4 gap-3 overflow-y-auto lg:overflow-hidden">
      {/* Main Split: Center Canvas + Collapsible Right Panel */}
      <div className="shrink-0 lg:shrink lg:flex-1 lg:min-h-0 flex flex-col lg:flex-row gap-3">
        {/* Center Region: 3D Blueprint OR Surface Satellite Map */}
        <section
          aria-label={surfaceMode ? "Surface satellite view" : "3D underground blueprint"}
          className="relative flex-none lg:flex-1 min-w-0 h-[380px] sm:h-[460px] lg:h-auto lg:min-h-0"
        >
          <ErrorBoundary title={surfaceMode ? "Surface Map Error" : "3D Blueprint Error"}>
            {surfaceMode ? (
              <SurfaceSatelliteMap
                surfaceMode={surfaceMode}
                onSetSurfaceMode={setSurfaceMode}
              />
            ) : (
              <UndergroundBlueprint3D
                surfaceMode={surfaceMode}
                onSetSurfaceMode={setSurfaceMode}
              />
            )}
          </ErrorBoundary>
        </section>

        {/* Right Panel: Workers/Alerts or Worker Focus. Collapses to a slim rail
            (desktop) or a single header bar (mobile) instead of disappearing. */}
        <aside
          aria-label="Sector roster and alerts"
          className={`shrink-0 overflow-hidden transition-[width,height] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] w-full ${
            rightCollapsed
              ? "h-[52px] lg:h-auto lg:w-[52px]"
              : "h-[420px] lg:h-auto lg:w-[340px] xl:w-[368px]"
          }`}
        >
          {rightCollapsed ? (
            <CollapsedRail
              workerCount={workers.length}
              alertCount={openIncidents.length}
              onExpand={(tab) => {
                if (tab) setRightTab(tab);
                setRightCollapsed(false);
              }}
            />
          ) : (
            <div className="h-full lg:w-[340px] xl:w-[368px]">
              <AnimatePresence mode="wait" initial={false}>
                {selectedWorkerId ? (
                  <WorkerFocusPanel
                    key="worker-focus"
                    onCollapsePanel={() => setRightCollapsed(true)}
                  />
                ) : (
                  <motion.div
                    key="roster-tabs"
                    initial={{ opacity: 0, x: 12 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 12 }}
                    transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                    className="h-full glass-panel rounded-2xl flex flex-col overflow-hidden"
                  >
                    {/* Tabs + Collapse Toggle */}
                    <div className="p-2 border-b border-border flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setRightTab("workers")}
                        className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded-xl text-xs font-medium transition-colors ${
                          rightTab === "workers"
                            ? "bg-[var(--accent-cyan-soft)] text-accent border border-border-strong"
                            : "text-muted hover:text-ink"
                        }`}
                      >
                        <Users className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Workers ({workers.length})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRightTab("alerts")}
                        className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded-xl text-xs font-medium transition-colors ${
                          rightTab === "alerts"
                            ? "bg-[var(--accent-cyan-soft)] text-accent border border-border-strong"
                            : "text-muted hover:text-ink"
                        }`}
                      >
                        <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Alerts ({openIncidents.length})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRightCollapsed(true)}
                        aria-label="Collapse workers and alerts panel"
                        title="Collapse panel"
                        className="inline-flex p-1.5 rounded-lg text-muted hover:text-ink hover:bg-panel-elevated/60 shrink-0 transition-colors"
                      >
                        <PanelRightClose className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>

                    {/* Search */}
                    <div className="px-3 pt-3 pb-2">
                      <div className="relative">
                        <Search
                          className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2"
                          aria-hidden="true"
                        />
                        <input
                          type="search"
                          value={search}
                          onChange={(e) => setSearch(e.target.value)}
                          placeholder={
                            rightTab === "workers"
                              ? "Search worker, ID, zone..."
                              : "Filter active alerts..."
                          }
                          aria-label="Search roster or alerts"
                          className="w-full rounded-xl pl-8 pr-3 py-1.5 text-xs bg-[var(--bg-input)] border border-border focus:border-accent focus:outline-none text-ink placeholder:text-muted/60"
                        />
                      </div>
                    </div>

                    {/* Tab Content */}
                    <div className="flex-1 overflow-y-auto px-3 pb-3 space-y-2">
                      {!isLoaded ? (
                        <LoadingSkeleton rows={5} />
                      ) : rightTab === "workers" ? (
                        filteredWorkers.length === 0 ? (
                          <EmptyState
                            title="No matching personnel"
                            description="Adjust your search query to view active workers."
                          />
                        ) : (
                          filteredWorkers.map((w) => (
                            <button
                              key={w.id}
                              type="button"
                              onClick={() => selectWorker(w.id)}
                              className="w-full text-left rounded-xl p-2.5 border border-border/70 bg-panel-elevated/35 hover:border-border-strong hover:bg-panel-elevated/65 transition-colors flex items-center justify-between gap-2"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="relative w-8 h-8 rounded-lg bg-panel-solid border border-border flex items-center justify-center font-mono text-[11px] font-semibold text-accent shrink-0">
                                  {w.initials}
                                  {/* Same colour as this worker's dot on the 3D map */}
                                  <span
                                    className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-[var(--bg-panel-solid)]"
                                    style={{ backgroundColor: statusVar(w.status) }}
                                    aria-hidden="true"
                                  />
                                </span>
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold text-ink truncate">
                                    {w.name}
                                  </div>
                                  <div className="text-[11px] font-mono text-muted truncate">
                                    {w.id} · {w.zoneId}
                                  </div>
                                </div>
                              </div>
                              <WorkerStatusBadge status={w.status} />
                            </button>
                          ))
                        )
                      ) : openIncidents.length === 0 ? (
                        <EmptyState
                          title="All clear"
                          description="No active operational alerts in the subsurface network."
                        />
                      ) : (
                        openIncidents
                          .filter(
                            (inc) =>
                              !search.trim() ||
                              inc.title.toLowerCase().includes(search.toLowerCase()) ||
                              inc.code.toLowerCase().includes(search.toLowerCase())
                          )
                          .map((inc) => (
                            <button
                              key={inc.id}
                              type="button"
                              onClick={() => {
                                setActiveIncidentId(inc.id);
                                setSosModalOpen(true);
                                if (inc.workerId) selectWorker(inc.workerId);
                              }}
                              className="w-full text-left rounded-xl p-3 border border-border bg-panel-elevated/45 hover:border-border-strong space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <SeverityBadge severity={inc.severity} />
                                <span className="font-mono text-[10px] text-muted">
                                  {formatShortTime(inc.raisedAt)}
                                </span>
                              </div>
                              <div className="text-xs font-semibold text-ink">{inc.title}</div>
                              <div className="text-[11px] text-muted line-clamp-2">
                                {inc.description}
                              </div>
                              <div className="flex items-center justify-between text-[10px] font-mono text-accent pt-0.5">
                                <span>{inc.code}</span>
                                <span>{inc.state}</span>
                              </div>
                            </button>
                          ))
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}
        </aside>
      </div>

      {/* Bottom Strip: Telemetry Totals + Day Progress Bar */}
      <footer
        aria-label="Shift summary metrics"
        className="glass-panel rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-4 shrink-0"
      >
        <div className="flex flex-wrap items-center gap-5 sm:gap-7">
          <div>
            <div className="text-[10px] font-mono uppercase tracking-wider text-muted">
              On site
            </div>
            <div className="font-mono text-base font-semibold text-ink tabular-nums">
              {stats.onSite}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-mono uppercase tracking-wider text-muted">
              Working
            </div>
            <div className="font-mono text-base font-semibold text-[var(--status-working)] tabular-nums">
              {stats.working}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-mono uppercase tracking-wider text-muted">
              Standby
            </div>
            <div className="font-mono text-base font-semibold text-[var(--status-standby)] tabular-nums">
              {stats.standby}
            </div>
          </div>
          <div>
            <div className="text-[10px] font-mono uppercase tracking-wider text-muted">
              Alerts
            </div>
            <div
              className={`font-mono text-base font-semibold tabular-nums ${
                stats.openAlerts > 0 ? "text-[var(--status-alert)]" : "text-ink"
              }`}
            >
              {stats.openAlerts}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 min-w-[200px] flex-1 max-w-sm">
          <div className="text-xs text-muted whitespace-nowrap">Day Progress</div>
          <div className="flex-1 h-2 rounded-full bg-panel-solid overflow-hidden border border-border/60">
            <div
              className="h-full rounded-full bg-accent transition-all duration-500"
              style={{ width: `${shiftProgressPct}%` }}
            />
          </div>
          <div className="font-mono text-xs font-semibold text-ink tabular-nums">
            {shiftProgressPct}%
          </div>
        </div>
      </footer>
    </div>
  );
};
