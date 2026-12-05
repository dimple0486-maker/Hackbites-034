import React from "react";
import { AlertCircle, Inbox, RefreshCw } from "lucide-react";

export const LoadingSkeleton: React.FC<{ rows?: number; className?: string }> = ({
  rows = 4,
  className = "",
}) => (
  <div className={`space-y-3 animate-pulse ${className}`} aria-busy="true" aria-label="Loading">
    {Array.from({ length: rows }).map((_, i) => (
      <div
        key={i}
        className="h-12 rounded-xl bg-panel-elevated/60 border border-border/50"
      />
    ))}
  </div>
);

export const EmptyState: React.FC<{
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ title, description, action }) => (
  <div className="flex flex-col items-center justify-center text-center p-8 rounded-xl border border-dashed border-border bg-panel/40">
    <div className="w-10 h-10 rounded-full bg-panel-elevated flex items-center justify-center mb-3 text-muted">
      <Inbox className="w-5 h-5" aria-hidden="true" />
    </div>
    <p className="text-sm font-medium text-ink">{title}</p>
    <p className="text-xs text-muted mt-1 max-w-xs">{description}</p>
    {action && <div className="mt-4">{action}</div>}
  </div>
);

export const ErrorState: React.FC<{
  title?: string;
  message: string;
  onRetry?: () => void;
}> = ({ title = "Telemetry Unavailable", message, onRetry }) => (
  <div
    role="alert"
    className="flex flex-col items-center justify-center text-center p-6 rounded-xl border border-[var(--zone-high)]/40 bg-[var(--zone-high)]/10"
  >
    <AlertCircle className="w-6 h-6 text-[var(--zone-high)] mb-2" aria-hidden="true" />
    <p className="text-sm font-semibold text-ink">{title}</p>
    <p className="text-xs text-muted mt-1 max-w-sm">{message}</p>
    {onRetry && (
      <button
        type="button"
        onClick={onRetry}
        className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-panel-elevated border border-border hover:border-border-strong text-ink"
      >
        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
        Retry
      </button>
    )}
  </div>
);
