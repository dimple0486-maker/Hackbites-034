import React, { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  FileText,
  Layers,
  LogOut,
  Map as MapIcon,
  Radio,
  Settings,
  Shield,
  ShieldAlert,
  UserCheck,
  Users,
} from "lucide-react";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { ErrorBoundary } from "@/components/ui/ErrorBoundary";
import { SosPriorityOverlay } from "@/components/alerts/SosPriorityOverlay";
import { useAppStore } from "@/store/useAppStore";
import { formatTime } from "@/utils/format";

export const AppShell: React.FC = () => {
  const navigate = useNavigate();
  const user = useAppStore((s) => s.user);
  const logoutSession = useAppStore((s) => s.logoutSession);
  const sidebarCollapsed = useAppStore((s) => s.sidebarCollapsed);
  const setSidebarCollapsed = useAppStore((s) => s.setSidebarCollapsed);
  const incidents = useAppStore((s) => s.incidents);
  const triggerSOS = useAppStore((s) => s.triggerSOS);
  const evacuationActive = useAppStore((s) => s.evacuationActive);
  const clearEvacuation = useAppStore((s) => s.clearEvacuation);
  const initSimulation = useAppStore((s) => s.initSimulation);

  const [clock, setClock] = useState(Date.now());
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  // On narrow screens the nav is always an icon rail so content keeps its width
  const [isNarrow, setIsNarrow] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches
  );
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const onChange = () => setIsNarrow(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const railCollapsed = sidebarCollapsed || isNarrow;

  // Close the profile menu on outside click / Escape
  useEffect(() => {
    if (!profileMenuOpen) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      if (e instanceof MouseEvent && (e.target as HTMLElement).closest("[data-profile-menu]")) return;
      setProfileMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [profileMenuOpen]);

  useEffect(() => {
    const unsub = initSimulation();
    return unsub;
  }, [initSimulation]);

  useEffect(() => {
    const t = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const openAlertsCount = incidents.filter((i) => i.state !== "Resolved").length;
  const isSupervisor = user?.role === "Supervisor";

  const navItems = [
    { to: "/overview", label: "Overview", icon: MapIcon },
    { to: "/workers", label: "Workers", icon: Users },
    { to: "/analytics", label: "Analytics", icon: BarChart3 },
    { to: "/zones", label: "Zones", icon: Layers },
    { to: "/alerts", label: "Alerts", icon: AlertTriangle, badge: openAlertsCount },
    { to: "/broadcast", label: "Broadcast", icon: Radio, locked: isSupervisor },
    { to: "/reports", label: "Reports", icon: FileText },
    { to: "/settings", label: "Settings", icon: Settings },
  ];

  return (
    <div className="h-screen w-screen flex flex-col bg-bg text-ink overflow-hidden">
      {/* Top Bar */}
      <header className="no-print h-14 shrink-0 border-b border-border bg-panel-solid/80 backdrop-blur-md px-3 sm:px-4 flex items-center justify-between gap-2 sm:gap-3 z-30">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[var(--accent-cyan-soft)] border border-border-strong flex items-center justify-center text-accent font-mono text-xs font-bold shrink-0">
            NA
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-display text-sm font-semibold tracking-tight text-ink">
                NAVI-ADMIN
              </span>
              <span className="hidden md:inline-block text-xs text-muted truncate">
                · Kuthethoor Subsurface Facility
              </span>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono text-muted whitespace-nowrap">
              <span className="hidden sm:inline-flex items-center gap-1 text-[var(--accent-cyan)]">
                <Activity className="w-3 h-3" aria-hidden="true" />
                SHIFT B (14:00–22:00)
              </span>
              <span aria-hidden="true" className="hidden sm:inline">·</span>
              <span className="tabular-nums text-ink">{formatTime(clock)} IST</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {evacuationActive && (
            <div className="hidden sm:flex items-center gap-2 px-3 py-1 rounded-lg bg-[var(--status-assembled)]/15 border border-[var(--status-assembled)] text-xs font-medium text-[var(--status-assembled)]">
              <span>Evacuation Active</span>
              {!isSupervisor && (
                <button
                  type="button"
                  onClick={clearEvacuation}
                  className="underline font-semibold hover:opacity-80"
                >
                  All clear
                </button>
              )}
            </div>
          )}

          <ThemeToggle />

          <button
            type="button"
            disabled={isSupervisor}
            onClick={() => navigate("/broadcast")}
            title={
              isSupervisor
                ? "Broadcasts require Admin role"
                : "Open Broadcast & Evacuation console"
            }
            className="hidden sm:inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium border border-border bg-panel-elevated/70 hover:border-border-strong text-ink disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Radio className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
            <span>Broadcast</span>
          </button>

          <button
            type="button"
            onClick={triggerSOS}
            aria-label="Trigger SOS Emergency Alarm"
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold bg-[var(--status-alert)] text-white hover:opacity-90 sos-pulse"
          >
            <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
            <span>SOS</span>
          </button>

          {/* Profile Menu */}
          <div className="relative" data-profile-menu>
            <button
              type="button"
              onClick={() => setProfileMenuOpen((v) => !v)}
              aria-expanded={profileMenuOpen}
              aria-label="Operator profile menu"
              className="inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs border border-border bg-panel-elevated/70 hover:border-border-strong"
            >
              {user?.role === "Admin" ? (
                <Shield className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
              ) : (
                <UserCheck className="w-3.5 h-3.5 text-[var(--status-moving)]" aria-hidden="true" />
              )}
              <span className="hidden md:inline font-medium text-ink">
                {user?.username ?? "Operator"}
              </span>
              <span className="hidden sm:inline text-[10px] font-mono px-1.5 py-0.5 rounded bg-panel-solid text-muted">
                {user?.role ?? "Admin"}
              </span>
            </button>

            {profileMenuOpen && (
              <div className="absolute right-0 mt-2 w-48 glass-panel rounded-xl p-1.5 z-50">
                <div className="px-2.5 py-1.5 border-b border-border/60 mb-1">
                  <div className="text-xs font-semibold text-ink">{user?.username}</div>
                  <div className="text-[11px] font-mono text-muted">{user?.role} Access</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    logoutSession();
                    navigate("/login", { replace: true });
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-[var(--zone-high)] hover:bg-[var(--zone-high)]/10"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Sign Out</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Collapsible Rail */}
        <aside
          aria-label="Primary navigation"
          className={`no-print shrink-0 border-r border-border bg-panel-solid/60 flex flex-col justify-between transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] overflow-hidden ${
            railCollapsed ? "w-16" : "w-52"
          }`}
        >
          <nav className="p-2.5 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const hasBadge = typeof item.badge === "number" && item.badge > 0;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  title={railCollapsed ? item.label : undefined}
                  aria-label={item.label}
                  className={({ isActive }) =>
                    `relative flex items-center gap-2.5 rounded-xl py-2 text-xs font-medium transition-colors ${
                      railCollapsed ? "justify-center px-0" : "justify-between px-3"
                    } ${
                      isActive
                        ? "bg-[var(--accent-cyan-soft)] text-accent border border-border-strong"
                        : "text-muted hover:text-ink hover:bg-panel-elevated/50 border border-transparent"
                    }`
                  }
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    {!railCollapsed && <span className="truncate whitespace-nowrap">{item.label}</span>}
                  </span>
                  {hasBadge &&
                    (railCollapsed ? (
                      <span
                        className="absolute top-1 right-2 w-2 h-2 rounded-full bg-[var(--status-alert)]"
                        aria-hidden="true"
                      />
                    ) : (
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-[var(--status-alert)]/20 text-[var(--status-alert)]">
                        {item.badge}
                      </span>
                    ))}
                </NavLink>
              );
            })}
          </nav>

          <div className={`p-2.5 border-t border-border/60 ${isNarrow ? "hidden" : ""}`}>
            <button
              type="button"
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              aria-label={sidebarCollapsed ? "Expand navigation rail" : "Collapse navigation rail"}
              className="w-full flex items-center justify-center gap-2 rounded-xl px-2.5 py-2 text-xs text-muted hover:text-ink hover:bg-panel-elevated/50"
            >
              {sidebarCollapsed ? (
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              ) : (
                <>
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  <span>Collapse</span>
                </>
              )}
            </button>
          </div>
        </aside>

        {/* Content Column */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <SosPriorityOverlay />
          <div className="flex-1 min-h-0 overflow-hidden">
            <ErrorBoundary title="Control Room View Error">
              <Outlet />
            </ErrorBoundary>
          </div>
        </main>
      </div>
    </div>
  );
};
