import type { WorkerMe } from '@/api/types';
import { getDb } from './db';
import type { EVENT_TYPES, SYNC_STATUSES } from './migrations';

export type SyncStatus = (typeof SYNC_STATUSES)[number];
export type EventType = (typeof EVENT_TYPES)[number];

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
    await db.execAsync('DELETE FROM cached_profile; DELETE FROM api_cache;');
  },
};

// --- api_cache: last server responses, for offline reading ---------------------------------------

export const apiCache = {
  async get<T>(userId: string, key: string): Promise<{ data: T; fetchedAt: string } | null> {
    const db = await getDb();
    const row = await db.getFirstAsync<{ data: string; fetched_at: string }>(
      'SELECT data, fetched_at FROM api_cache WHERE user_id = ? AND key = ?',
      userId,
      key,
    );
    return row ? { data: JSON.parse(row.data) as T, fetchedAt: row.fetched_at } : null;
  },
  async set(userId: string, key: string, data: unknown, fetchedAt: string): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      `INSERT INTO api_cache (user_id, key, data, fetched_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, key) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at`,
      userId,
      key,
      JSON.stringify(data),
      fetchedAt,
    );
  },
};

// --- outbox ------------------------------------------------------------------------------------

export type OutboxCounts = Record<SyncStatus, number>;

export type OutboxRow = {
  id: string;
  worker_id: string;
  site_id: string | null;
  entity_id: string | null;
  event_type: EventType;
  payload: string;
  device_recorded_at: string;
  created_at: string;
  sync_status: SyncStatus;
  retry_count: number;
  last_retry_at: string | null;
  error_details: string | null;
  server_acknowledged_at: string | null;
};

export type NewOutboxEvent = {
  id: string;
  workerId: string;
  siteId: string | null;
  entityId: string | null;
  eventType: EventType;
  payload: unknown;
  deviceRecordedAt: string;
};

/** Statuses the sync engine will (re)send. UPLOADING is included in case the app stopped mid-upload. */
const SENDABLE: SyncStatus[] = ['PENDING', 'RETRY_REQUIRED', 'UPLOADING'];
const UNSYNCED: SyncStatus[] = ['PENDING', 'UPLOADING', 'RETRY_REQUIRED', 'FAILED', 'CONFLICT_REQUIRES_REVIEW'];
const inList = (xs: string[]) => xs.map((x) => `'${x}'`).join(', ');

export const outbox = {
  async enqueue(e: NewOutboxEvent): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      `INSERT INTO outbox (id, worker_id, site_id, entity_id, event_type, payload, device_recorded_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      e.id,
      e.workerId,
      e.siteId,
      e.entityId,
      e.eventType,
      JSON.stringify(e.payload),
      e.deviceRecordedAt,
      new Date().toISOString(),
    );
  },

  async sendable(workerId: string): Promise<OutboxRow[]> {
    const db = await getDb();
    return db.getAllAsync<OutboxRow>(
      `SELECT * FROM outbox WHERE worker_id = ? AND sync_status IN (${inList(SENDABLE)}) ORDER BY created_at, rowid`,
      workerId,
    );
  },

  /** Events not yet confirmed by the server, oldest first (optionally for one shift / work order). */
  async unsynced(workerId: string, entityId?: string): Promise<OutboxRow[]> {
    const db = await getDb();
    const sql = `SELECT * FROM outbox WHERE worker_id = ? AND sync_status IN (${inList(UNSYNCED)})
                 ${entityId ? 'AND entity_id = ?' : ''} ORDER BY created_at, rowid`;
    return entityId ? db.getAllAsync<OutboxRow>(sql, workerId, entityId) : db.getAllAsync<OutboxRow>(sql, workerId);
  },

  async recent(workerId: string, limit = 50): Promise<OutboxRow[]> {
    const db = await getDb();
    return db.getAllAsync<OutboxRow>(
      'SELECT * FROM outbox WHERE worker_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?',
      workerId,
      limit,
    );
  },

  async markUploading(id: string): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      `UPDATE outbox SET sync_status = 'UPLOADING', last_retry_at = ?, retry_count = retry_count + 1 WHERE id = ?`,
      new Date().toISOString(),
      id,
    );
  },

  async markSynced(id: string): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      `UPDATE outbox SET sync_status = 'SYNCED', error_details = NULL, server_acknowledged_at = ? WHERE id = ?`,
      new Date().toISOString(),
      id,
    );
  },

  async markProblem(id: string, status: 'RETRY_REQUIRED' | 'FAILED' | 'CONFLICT_REQUIRES_REVIEW', error: string) {
    const db = await getDb();
    await db.runAsync('UPDATE outbox SET sync_status = ?, error_details = ? WHERE id = ?', status, error, id);
  },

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
