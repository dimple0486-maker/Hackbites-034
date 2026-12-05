import React, { useMemo, useState } from "react";
import { ShieldAlert, Users } from "lucide-react";
import { LEVEL_META } from "@/data/tunnelGraph";
import { ZoneRiskBadge } from "@/components/ui/Badges";
import { useAppStore } from "@/store/useAppStore";
import type { LevelId, ZoneRisk } from "@/types/domain";
import { getZoneRiskColorVar } from "@/utils/format";

const RISK_OPTIONS: ZoneRisk[] = ["Safe", "Medium", "High risk", "Restricted"];

export const ZonesPage: React.FC = () => {
  const zones = useAppStore((s) => s.zones);
  const workers = useAppStore((s) => s.workers);
  const updateZoneRisk = useAppStore((s) => s.updateZoneRisk);
  const user = useAppStore((s) => s.user);
  const isSupervisor = user?.role === "Supervisor";

  const [levelTab, setLevelTab] = useState<"ALL" | LevelId>("ALL");

  const workerCountByZone = useMemo(() => {
    const map: Record<string, number> = {};
    for (const w of workers) {
      map[w.zoneId] = (map[w.zoneId] ?? 0) + 1;
    }
    return map;
  }, [workers]);

  const visibleZones = useMemo(() => {
    if (levelTab === "ALL") return zones;
    return zones.filter((z) => z.level === levelTab);
  }, [zones, levelTab]);

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-semibold text-ink">
            Subsurface Zones & Risk Controls
          </h1>
          <p className="text-xs text-muted mt-0.5">
            18 active sectors (6 per level). Risk updates propagate immediately to the 3D blueprint.
          </p>
        </div>

        <div className="glass-panel rounded-xl p-1 flex items-center gap-1">
          {(["ALL", 1, 2, 3] as const).map((lvl) => (
            <button
              key={lvl}
              type="button"
              onClick={() => setLevelTab(lvl)}
              className={`px-3 py-1 rounded-lg text-xs font-mono font-medium transition-colors ${
                levelTab === lvl
                  ? "bg-accent text-[#06111A]"
                  : "text-muted hover:text-ink"
              }`}
            >
              {lvl === "ALL" ? "All Levels" : LEVEL_META[lvl].label}
            </button>
          ))}
        </div>
      </div>

      {isSupervisor && (
        <div className="flex items-center gap-2 rounded-xl px-4 py-2.5 border border-[var(--accent-amber)]/40 bg-[var(--accent-amber-soft)] text-xs text-ink">
          <ShieldAlert className="w-4 h-4 text-[var(--accent-amber)] shrink-0" aria-hidden="true" />
          <span>
            Supervisor mode: zone risk levels are read-only. Sign in as Admin to modify sector risk classifications.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
        {visibleZones.map((zone) => {
          const occupancy = workerCountByZone[zone.id] ?? 0;
          const colorVar = getZoneRiskColorVar(zone.risk);
          return (
            <div
              key={zone.id}
              className={`glass-panel rounded-2xl p-4 space-y-3 border-l-4 ${
                zone.risk === "Restricted" ? "restricted-hatch" : ""
              }`}
              style={{ borderLeftColor: colorVar }}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-mono text-xs text-muted">{zone.code}</div>
                  <h2 className="text-sm font-semibold text-ink mt-0.5">{zone.name}</h2>
                </div>
                <ZoneRiskBadge risk={zone.risk} />
              </div>

              <div className="flex items-center justify-between text-xs text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                  <span className="font-mono text-ink">{occupancy}</span> / {zone.workerLimit} cap
                </span>
                <span className="font-mono">{LEVEL_META[zone.level].depthLabel}</span>
              </div>

              <div className="pt-2 border-t border-border/60">
                <div className="text-[11px] font-mono text-muted mb-1.5">
                  Classification
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {RISK_OPTIONS.map((riskOpt) => {
                    const active = zone.risk === riskOpt;
                    return (
                      <button
                        key={riskOpt}
                        type="button"
                        disabled={isSupervisor}
                        onClick={() => updateZoneRisk(zone.id, riskOpt)}
                        className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                          active
                            ? "border-accent bg-[var(--accent-cyan-soft)] text-ink"
                            : "border-border bg-panel-elevated/40 text-muted hover:text-ink"
                        }`}
                      >
                        {riskOpt === "High risk" ? "High" : riskOpt}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
