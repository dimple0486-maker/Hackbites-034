import type { WorkerMe } from '@/api/types';
import { getDb } from './db';
import type { SYNC_STATUSES } from './migrations';

export type SyncStatus = (typeof SYNC_STATUSES)[number];

// --- app_meta: small non-secret values -------------------------------------------------------

export type MetaKey = 'last_successful_sync_at' | 'last_org_code' | 'last_employee_id';

export const meta = {
  async get(key: MetaKey): Promise<string | null> {
    const db = await getDb();
    const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM app_meta WHERE key = ?', key);
    return row?.value ?? null;
  },
  async set(key: MetaKey, value: string): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      'INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      key,
      value,
    );
  },
};

// --- cached_profile ----------------------------------------------------------------------------

export type CachedProfile = { profile: WorkerMe; fetchedAt: string };

export const profileCache = {
  async save(profile: WorkerMe, fetchedAt = new Date().toISOString()): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      `INSERT INTO cached_profile (user_id, data, fetched_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at`,
      profile.id,
      JSON.stringify(profile),
      fetchedAt,
    );
  },
  async load(userId: string): Promise<CachedProfile | null> {
    const db = await getDb();
    const row = await db.getFirstAsync<{ data: string; fetched_at: string }>(
      'SELECT data, fetched_at FROM cached_profile WHERE user_id = ?',
      userId,
    );
    return row ? { profile: JSON.parse(row.data) as WorkerMe, fetchedAt: row.fetched_at } : null;
  },
  /** Removes cached operational data on sign-out. The outbox is deliberately untouched. */
  async clearAll(): Promise<void> {
    const db = await getDb();
    await db.runAsync('DELETE FROM cached_profile');
  },
};

// --- outbox ------------------------------------------------------------------------------------

export type OutboxCounts = Record<SyncStatus, number>;

export const outbox = {
  async countsFor(workerId: string): Promise<OutboxCounts> {
    const db = await getDb();
    const rows = await db.getAllAsync<{ sync_status: SyncStatus; n: number }>(
      'SELECT sync_status, COUNT(*) AS n FROM outbox WHERE worker_id = ? GROUP BY sync_status',
      workerId,
    );
    const counts: OutboxCounts = {
      PENDING: 0,
      UPLOADING: 0,
      SYNCED: 0,
      FAILED: 0,
      RETRY_REQUIRED: 0,
      CONFLICT_REQUIRES_REVIEW: 0,
    };
    for (const r of rows) counts[r.sync_status] = r.n;
    return counts;
  },
};

export function unsyncedTotal(c: OutboxCounts): number {
  return c.PENDING + c.UPLOADING + c.FAILED + c.RETRY_REQUIRED + c.CONFLICT_REQUIRES_REVIEW;
}
