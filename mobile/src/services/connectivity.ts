/**
 * Two separate facts, both shown to the worker:
 *  1. Does the phone have a network?            (from the OS, via expo-network)
 *  2. Can the operations server be reached now? (from a real request to /health)
 * A phone can be "connected" underground and still be unable to reach the server.
 */
import * as Network from 'expo-network';
import { AppState } from 'react-native';
import { create } from 'zustand';

import { ApiError } from '@/api/errors';
import { rawRequest } from '@/api/http';
import type { HealthResponse } from '@/api/types';
import { revalidateSession } from '@/services/auth/session';

export type ServerStatus = 'unknown' | 'checking' | 'reachable' | 'degraded' | 'unreachable' | 'misconfigured';

type ConnectivityState = {
  networkConnected: boolean | null; // null = not yet known
  networkType: string | null;
  server: ServerStatus;
  serverCheckedAt: string | null;
  serverReachedAt: string | null; // last time the server actually answered
};

export const useConnectivity = create<ConnectivityState>(() => ({
  networkConnected: null,
  networkType: null,
  server: 'unknown',
  serverCheckedAt: null,
  serverReachedAt: null,
}));

const CHECK_INTERVAL_MS = 60_000;
let checking: Promise<void> | null = null;

export function checkServer(): Promise<void> {
  if (!checking) {
    checking = runCheck().finally(() => {
      checking = null;
    });
  }
  return checking;
}

async function runCheck(): Promise<void> {
  const set = useConnectivity.setState;
  if (useConnectivity.getState().networkConnected === false) {
    set({ server: 'unreachable', serverCheckedAt: new Date().toISOString() });
    return;
  }
  set({ server: 'checking' });
  const now = () => new Date().toISOString();
  try {
    await rawRequest<HealthResponse>('/health', { timeoutMs: 8_000 });
    set({ server: 'reachable', serverCheckedAt: now(), serverReachedAt: now() });
    void revalidateSession();
  } catch (e) {
    if (e instanceof ApiError && e.kind === 'config') set({ server: 'misconfigured', serverCheckedAt: now() });
    else if (e instanceof ApiError && e.kind === 'http' && e.status === 503)
      set({ server: 'degraded', serverCheckedAt: now(), serverReachedAt: now() });
    else set({ server: 'unreachable', serverCheckedAt: now() });
  }
}

function applyNetwork(s: Network.NetworkState): void {
  const prev = useConnectivity.getState().networkConnected;
  const connected = s.isConnected ?? null;
  useConnectivity.setState({ networkConnected: connected, networkType: s.type ?? null });
  if (connected !== prev) void checkServer();
}

/** Start monitoring. Returns a function that stops it. */
export function startConnectivityMonitor(): () => void {
  void Network.getNetworkStateAsync().then(applyNetwork, () => undefined);
  const netSub = Network.addNetworkStateListener(applyNetwork);

  let timer: ReturnType<typeof setInterval> | null = null;
  const startTimer = () => {
    if (!timer) timer = setInterval(() => void checkServer(), CHECK_INTERVAL_MS);
  };
  const stopTimer = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
  startTimer();
  const appSub = AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      void checkServer();
      startTimer();
    } else {
      stopTimer(); // no polling in the background: battery and data
    }
  });

  return () => {
    netSub.remove();
    appSub.remove();
    stopTimer();
  };
}

const NETWORK_LABELS: Record<string, string> = {
  WIFI: 'Wi-Fi',
  CELLULAR: 'Mobile data',
  ETHERNET: 'Ethernet',
  VPN: 'VPN',
  BLUETOOTH: 'Bluetooth',
  WIMAX: 'WiMAX',
  OTHER: 'Other network',
};

export function networkLabel(connected: boolean | null, type: string | null): string {
  if (connected === null) return 'Checking…';
  if (!connected) return 'No network';
  return (type && NETWORK_LABELS[type]) || 'Connected';
}
