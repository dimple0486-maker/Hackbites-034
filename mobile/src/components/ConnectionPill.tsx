import { useConnectivity, type ServerStatus } from '@/services/connectivity';
import type { Tone } from '@/theme';
import { StatusPill } from './StatusPill';

const SERVER: Record<ServerStatus, { label: string; tone: Tone }> = {
  unknown: { label: 'Checking', tone: 'neutral' },
  checking: { label: 'Checking', tone: 'neutral' },
  reachable: { label: 'Online', tone: 'success' },
  degraded: { label: 'Server problem', tone: 'warning' },
  unreachable: { label: 'Offline', tone: 'warning' },
  misconfigured: { label: 'Not configured', tone: 'danger' },
};

export function serverStatusText(s: ServerStatus): { label: string; tone: Tone } {
  return SERVER[s];
}

/** Compact "can I reach the operations server" indicator for headers. */
export function ConnectionPill() {
  const server = useConnectivity((s) => s.server);
  const networkConnected = useConnectivity((s) => s.networkConnected);
  const view = networkConnected === false ? { label: 'No network', tone: 'warning' as Tone } : SERVER[server];
  return <StatusPill label={view.label} tone={view.tone} />;
}
