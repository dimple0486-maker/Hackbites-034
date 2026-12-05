import { useQuery, useQueryClient } from '@tanstack/react-query';

import { fetchMe } from '@/api/worker';
import { profileCache } from '@/database/repositories';
import { useSession } from '@/store/session';

/**
 * The signed-in worker's profile: live from the server when reachable, otherwise the copy saved on
 * this device. `updatedAt` is always the time the server last sent it, so the UI can say how old it is.
 */
export function useWorkerProfile() {
  const userId = useSession((s) => s.userId);
  const qc = useQueryClient();

  const live = useQuery({
    queryKey: ['worker', 'me'],
    queryFn: async () => {
      const me = await fetchMe();
      await qc.invalidateQueries({ queryKey: ['worker', 'me', 'cache'] });
      return me;
    },
    enabled: !!userId,
  });

  const cached = useQuery({
    queryKey: ['worker', 'me', 'cache', userId],
    queryFn: () => profileCache.load(userId!),
    enabled: !!userId,
    staleTime: Infinity,
  });

  const profile = live.data ?? cached.data?.profile ?? null;
  return {
    profile,
    updatedAt: cached.data?.fetchedAt ?? null,
    isLive: live.isSuccess && !live.isError,
    error: live.error,
    isLoading: !profile && (live.isLoading || cached.isLoading),
    refetch: live.refetch,
    isRefetching: live.isRefetching,
  };
}
