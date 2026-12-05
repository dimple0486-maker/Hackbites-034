import { useQuery } from '@tanstack/react-query';

import { api, cachedFetch, cacheKeys } from '@/api/operations';
import type { Role } from '@/api/types';
import { outbox } from '@/database/repositories';
import { sosViews } from '@/domain/safety';
import { useSession } from '@/store/session';

export const RESPONDER_ROLES: Role[] = ['SUPERVISOR', 'SAFETY_OFFICER', 'ORG_ADMIN'];
export const isResponder = (role: Role | undefined | null) => !!role && RESPONDER_ROLES.includes(role);

/** SOS and alert answers saved on this phone (every status), newest first. */
export function useSafetyRecords() {
  const userId = useSession((s) => s.userId);
  return useQuery({
    queryKey: ['local', 'safety', userId],
    queryFn: () => outbox.safety(userId!),
    enabled: !!userId,
    refetchInterval: 5_000, // shows "sending…" and delivery as they happen
  });
}

/** The worker's SOS: server copies (saved for offline) merged with what is still only on the phone. */
export function useMySos() {
  const userId = useSession((s) => s.userId);
  const records = useSafetyRecords();
  const server = useQuery({
    queryKey: ['ops', 'sos', 'mine', userId],
    queryFn: () => cachedFetch(userId!, cacheKeys.myEmergencies, api.myEmergencies),
    enabled: !!userId,
    // While an SOS is open, look for a responder's reply every 15 seconds.
    refetchInterval: (q) =>
      q.state.data?.data.some((e) => e.status === 'OPEN' || e.status === 'ACKNOWLEDGED') ? 15_000 : 60_000,
  });
  const views = sosViews(records.data ?? [], server.data?.data ?? []);
  return { views, server, records, refetch: () => Promise.all([server.refetch(), records.refetch()]) };
}

export function useMyAlerts() {
  const userId = useSession((s) => s.userId);
  return useQuery({
    queryKey: ['ops', 'alerts', userId],
    queryFn: () => cachedFetch(userId!, cacheKeys.myAlerts, api.myAlerts),
    enabled: !!userId,
    refetchInterval: 60_000,
  });
}

/** Responders: open SOS, open alarms and active alerts, every 15 seconds while shown. */
export function useSafetyConsole(enabled: boolean, intervalMs = 15_000) {
  const userId = useSession((s) => s.userId);
  return useQuery({
    queryKey: ['ops', 'console', userId],
    queryFn: () => cachedFetch(userId!, cacheKeys.console, api.safetyConsole),
    enabled: !!userId && enabled,
    refetchInterval: enabled ? intervalMs : false,
  });
}
