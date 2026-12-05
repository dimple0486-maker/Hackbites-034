import { focusManager, onlineManager, QueryClient } from '@tanstack/react-query';
import * as Network from 'expo-network';
import { AppState } from 'react-native';

import { ApiError } from './errors';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Always run query functions, even offline: they read the device's saved copies when the
      // server cannot be reached. The default ('online') would pause them and show nothing.
      networkMode: 'always',
      staleTime: 60_000,
      gcTime: 24 * 60 * 60_000,
      // Do not hammer an unreachable server; connectivity changes trigger refetches instead.
      retry: (count, error) => !(error instanceof ApiError && (error.isConnectivity || error.kind === 'http')) && count < 2,
    },
    mutations: { retry: false },
  },
});

/** Tell TanStack Query about real device connectivity so it pauses and resumes correctly. */
export function bindQueryClientToDevice(): () => void {
  onlineManager.setEventListener((setOnline) => {
    const sub = Network.addNetworkStateListener((s) => setOnline(s.isConnected !== false));
    return () => sub.remove();
  });
  const appState = AppState.addEventListener('change', (s) => focusManager.setFocused(s === 'active'));
  return () => appState.remove();
}
