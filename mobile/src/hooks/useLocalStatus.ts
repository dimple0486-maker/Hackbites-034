import { useQuery } from '@tanstack/react-query';

import { getDb } from '@/database/db';
import { meta, outbox, unsyncedTotal } from '@/database/repositories';
import { useSession } from '@/store/session';

/** Facts about this device's offline storage, read from the real local database. */
export function useLocalStatus() {
  const userId = useSession((s) => s.userId);

  const storage = useQuery({
    queryKey: ['local', 'storage'],
    queryFn: async () => {
      await getDb();
      return true;
    },
    retry: false,
    staleTime: Infinity,
  });

  const counts = useQuery({
    queryKey: ['local', 'outbox', userId],
    queryFn: () => outbox.countsFor(userId!),
    enabled: !!userId && storage.isSuccess,
  });

  const lastSync = useQuery({
    queryKey: ['local', 'last_sync'],
    queryFn: () => meta.get('last_successful_sync_at'),
    enabled: storage.isSuccess,
  });

  return {
    storageReady: storage.isSuccess,
    storageError: storage.isError,
    counts: counts.data ?? null,
    unsynced: counts.data ? unsyncedTotal(counts.data) : null,
    lastSuccessfulSyncAt: lastSync.data ?? null,
    refetch: () => Promise.all([storage.refetch(), counts.refetch(), lastSync.refetch()]),
  };
}
