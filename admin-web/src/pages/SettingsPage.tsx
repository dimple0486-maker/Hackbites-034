import React from "react";
import { Bell, Info, Moon, Sliders, Sun, Volume2, VolumeX } from "lucide-react";
import { useAppStore } from "@/store/useAppStore";
import { soundManager } from "@/utils/sound";

export const SettingsPage: React.FC = () => {
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const soundMuted = useAppStore((s) => s.soundMuted);
  const setSoundMuted = useAppStore((s) => s.setSoundMuted);
  const thresholds = useAppStore((s) => s.thresholds);
  const updateThresholds = useAppStore((s) => s.updateThresholds);

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6 space-y-5 max-w-4xl">
      <div>
        <h1 className="font-display text-xl font-semibold text-ink">Settings</h1>
        <p className="text-xs text-muted mt-0.5">
          Appearance, alert acoustics, and telemetry warning thresholds
        </p>
      </div>

      {/* Appearance & Audio */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <section className="glass-panel rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink">
            {theme === "dark" ? (
              <Moon className="w-4 h-4 text-accent" aria-hidden="true" />
            ) : (
              <Sun className="w-4 h-4 text-[var(--accent-amber)]" aria-hidden="true" />
            )}
            <span>Theme</span>
          </div>
          <p className="text-xs text-muted">
            Switch between dark control-room mode and daylight blueprint paper.
          </p>
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={() => setTheme("dark")}
              className={`py-2 px-3 rounded-xl text-xs font-medium border ${
                theme === "dark"
                  ? "border-accent bg-[var(--accent-cyan-soft)] text-accent"
                  : "border-border bg-panel-elevated/40 text-muted hover:text-ink"
              }`}
            >
              Dark Control Room
            </button>
            <button
              type="button"
              onClick={() => setTheme("light")}
              className={`py-2 px-3 rounded-xl text-xs font-medium border ${
                theme === "light"
                  ? "border-accent bg-[var(--accent-cyan-soft)] text-accent"
                  : "border-border bg-panel-elevated/40 text-muted hover:text-ink"
              }`}
            >
              Light Blueprint Paper
            </button>
          </div>
        </section>

        <section className="glass-panel rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Bell className="w-4 h-4 text-[var(--accent-amber)]" aria-hidden="true" />
            <span>Alert Sound</span>
          </div>
          <p className="text-xs text-muted">
            Audible tone for incoming SOS distress beacons and medical alarms.
          </p>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setSoundMuted(!soundMuted)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium border ${
                !soundMuted
                  ? "border-accent bg-[var(--accent-cyan-soft)] text-accent"
                  : "border-border bg-panel-elevated/40 text-muted"
              }`}
            >
              {soundMuted ? (
                <>
                  <VolumeX className="w-4 h-4" aria-hidden="true" />
                  <span>Sound Muted</span>
                </>
              ) : (
                <>
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                  <span>Sound Enabled</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={soundMuted}
              onClick={() => soundManager.playNoticeTone()}
              className="px-3 py-2 rounded-xl text-xs font-medium border border-border bg-panel-elevated/60 text-ink disabled:opacity-45"
            >
              Test Tone
            </button>
          </div>
        </section>
      </div>

      {/* Telemetry Thresholds */}
      <section className="glass-panel rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink">
          <Sliders className="w-4 h-4 text-accent" aria-hidden="true" />
          <span>Operational Thresholds</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="th-battery" className="block text-xs text-muted mb-1">
              Smart-Tag Low Battery Warning (%)
            </label>
            <input
              id="th-battery"
              type="number"
              min={5}
              max={50}
              value={thresholds.lowBatteryPct}
              onChange={(e) =>
                updateThresholds({ lowBatteryPct: Number(e.target.value) || 20 })
              }
              className="w-full rounded-xl px-3 py-2 text-xs font-mono bg-[var(--bg-input)] border border-border text-ink"
            />
          </div>

          <div>
            <label htmlFor="th-signal" className="block text-xs text-muted mb-1">
              Signal Timeout Threshold (seconds)
            </label>
            <input
              id="th-signal"
              type="number"
              min={10}
              max={300}
              value={thresholds.signalTimeoutSec}
              onChange={(e) =>
                updateThresholds({ signalTimeoutSec: Number(e.target.value) || 45 })
              }
              className="w-full rounded-xl px-3 py-2 text-xs font-mono bg-[var(--bg-input)] border border-border text-ink"
            />
          </div>

          <div>
            <label htmlFor="th-gas" className="block text-xs text-muted mb-1">
              Atmospheric Gas Warning (ppm)
            </label>
            <input
              id="th-gas"
              type="number"
              min={10}
              max={100}
              value={thresholds.gasWarningPpm}
              onChange={(e) =>
                updateThresholds({ gasWarningPpm: Number(e.target.value) || 25 })
              }
              className="w-full rounded-xl px-3 py-2 text-xs font-mono bg-[var(--bg-input)] border border-border text-ink"
            />
          </div>

          <div>
            <label htmlFor="th-shift" className="block text-xs text-muted mb-1">
              Standard Shift Length (hours)
            </label>
            <input
              id="th-shift"
              type="number"
              min={4}
              max={12}
              value={thresholds.shiftDurationHours}
              onChange={(e) =>
                updateThresholds({ shiftDurationHours: Number(e.target.value) || 8 })
              }
              className="w-full rounded-xl px-3 py-2 text-xs font-mono bg-[var(--bg-input)] border border-border text-ink"
            />
          </div>
        </div>
      </section>

      {/* About Section (ONLY place mentioning simulated data) */}
      <section className="glass-panel rounded-2xl p-4 sm:p-5 space-y-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink">
          <Info className="w-4 h-4 text-accent" aria-hidden="true" />
          <span>About NAVI-ADMIN</span>
        </div>
        <p className="text-xs text-muted">
          NAVI-ADMIN Subsurface Control System v1.0 · Kuthethoor Industrial Site, Mangaluru, Karnataka.
        </p>
        <p className="text-xs font-mono text-muted pt-1">
          Data source: simulated
        </p>
      </section>
    </div>
  );
};
