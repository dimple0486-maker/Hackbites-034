import type { WorkerMe } from '@/api/types';
import { getDb } from './db';
import { SAFETY_EVENT_TYPES, type EVENT_TYPES, type SYNC_STATUSES } from './migrations';

export type SyncStatus = (typeof SYNC_STATUSES)[number];
export type EventType = (typeof EVENT_TYPES)[number];

// --- app_meta: small non-secret values -------------------------------------------------------

export type MetaKey =
  | 'last_successful_sync_at'
  | 'last_org_code'
  | 'last_employee_id'
  | `location_consent:${string}` // per worker: the location explanation was accepted
  | `last_fix:${string}`; // per worker: last checkpoint position, for offline display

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
const inList = (xs: readonly string[]) => xs.map((x) => `'${x}'`).join(', ');
/** SOS and alert answers go first; everything else keeps the order it was made in. */
const SEND_ORDER = `CASE WHEN event_type IN (${inList(SAFETY_EVENT_TYPES)}) THEN 0 ELSE 1 END, created_at, rowid`;

export const outbox = {
  /** Add a record. With ifAbsent, a record whose id is already queued is left as it is. */
  async enqueue(e: NewOutboxEvent, opts: { ifAbsent?: boolean } = {}): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      `INSERT ${opts.ifAbsent ? 'OR IGNORE ' : ''}INTO outbox (id, worker_id, site_id, entity_id, event_type, payload, device_recorded_at, created_at)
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
      `SELECT * FROM outbox WHERE worker_id = ? AND sync_status IN (${inList(SENDABLE)}) ORDER BY ${SEND_ORDER}`,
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

  async get(id: string): Promise<OutboxRow | null> {
    const db = await getDb();
    return db.getFirstAsync<OutboxRow>('SELECT * FROM outbox WHERE id = ?', id);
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
      DISMISSED: 0,
    };
    for (const r of rows) counts[r.sync_status] = r.n;
    return counts;
  },

  async sendableCount(workerId: string): Promise<number> {
    const db = await getDb();
    const row = await db.getFirstAsync<{ n: number }>(
      `SELECT COUNT(*) AS n FROM outbox WHERE worker_id = ? AND sync_status IN (${inList(SENDABLE)})`,
      workerId,
    );
    return row?.n ?? 0;
  },

  /** Safety records (SOS, alert answers) still waiting to be sent. */
  async urgentCount(workerId: string): Promise<number> {
    const db = await getDb();
    const row = await db.getFirstAsync<{ n: number }>(
      `SELECT COUNT(*) AS n FROM outbox WHERE worker_id = ? AND sync_status IN (${inList(SENDABLE)})
       AND event_type IN (${inList(SAFETY_EVENT_TYPES)})`,
      workerId,
    );
    return row?.n ?? 0;
  },

  /** Safety records of every status, newest first, for the Safety screen. */
  async safety(workerId: string, limit = 50): Promise<OutboxRow[]> {
    const db = await getDb();
    return db.getAllAsync<OutboxRow>(
      `SELECT * FROM outbox WHERE worker_id = ? AND event_type IN (${inList(SAFETY_EVENT_TYPES)})
       ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      workerId,
      limit,
    );
  },

  /** The worker asks to send a refused record again (e.g. after their supervisor fixed an assignment). */
  async retry(id: string, workerId: string): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      `UPDATE outbox SET sync_status = 'PENDING', error_details = NULL
       WHERE id = ? AND worker_id = ? AND sync_status = 'FAILED'`,
      id,
      workerId,
    );
  },

  /** The worker removes a refused record from the queue. It stays as history and is never sent. */
  async dismiss(id: string, workerId: string): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      `UPDATE outbox SET sync_status = 'DISMISSED'
       WHERE id = ? AND worker_id = ? AND sync_status IN ('FAILED', 'CONFLICT_REQUIRES_REVIEW')`,
      id,
      workerId,
    );
  },

  /**
   * Delete records that are finished with: confirmed by the server, or removed by the worker, before
   * the given time. Never touches anything still waiting, failed or in conflict. Returns the ids of
   * confirmed photo uploads that were removed, so their files can be freed too.
   */
  async prune(workerId: string, before: string): Promise<string[]> {
    const db = await getDb();
    const done = `worker_id = ? AND ((sync_status = 'SYNCED' AND server_acknowledged_at < ?)
                  OR (sync_status = 'DISMISSED' AND created_at < ?))`;
    const photos = await db.getAllAsync<{ entity_id: string | null; id: string }>(
      `SELECT id, entity_id FROM outbox WHERE ${done} AND event_type = 'FILE_UPLOADED' AND sync_status = 'SYNCED'`,
      workerId, before, before,
    );
    await db.runAsync(`DELETE FROM outbox WHERE ${done}`, workerId, before, before);
    return photos.map((p) => p.entity_id ?? p.id);
  },
};

export function unsyncedTotal(c: OutboxCounts): number {
  return c.PENDING + c.UPLOADING + c.FAILED + c.RETRY_REQUIRED + c.CONFLICT_REQUIRES_REVIEW;
}

// --- photos taken on this device ----------------------------------------------------------------

export type LocalFile = {
  id: string;
  worker_id: string;
  path: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  created_at: string;
};

export const localFiles = {
  async add(f: LocalFile): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      'INSERT INTO local_files (id, worker_id, path, mime_type, size_bytes, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      f.id, f.worker_id, f.path, f.mime_type, f.size_bytes, f.sha256, f.created_at,
    );
  },
  async get(id: string): Promise<LocalFile | null> {
    const db = await getDb();
    return db.getFirstAsync<LocalFile>('SELECT * FROM local_files WHERE id = ?', id);
  },
  async many(ids: string[]): Promise<LocalFile[]> {
    if (ids.length === 0) return [];
    const db = await getDb();
    return db.getAllAsync<LocalFile>(`SELECT * FROM local_files WHERE id IN (${ids.map(() => '?').join(', ')})`, ...ids);
  },
  async remove(id: string): Promise<void> {
    const db = await getDb();
    await db.runAsync('DELETE FROM local_files WHERE id = ?', id);
  },
};

// --- inspections started on this device and unsaved answers --------------------------------------

export const localInspections = {
  async save<T>(id: string, workerId: string, data: T): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      'INSERT OR REPLACE INTO local_inspections (id, worker_id, data, created_at) VALUES (?, ?, ?, ?)',
      id, workerId, JSON.stringify(data), new Date().toISOString(),
    );
  },
  async get<T>(id: string): Promise<{ data: T; createdAt: string } | null> {
    const db = await getDb();
    const row = await db.getFirstAsync<{ data: string; created_at: string }>(
      'SELECT data, created_at FROM local_inspections WHERE id = ?', id);
    return row ? { data: JSON.parse(row.data) as T, createdAt: row.created_at } : null;
  },
  async list<T>(workerId: string): Promise<{ id: string; data: T; createdAt: string }[]> {
    const db = await getDb();
    const rows = await db.getAllAsync<{ id: string; data: string; created_at: string }>(
      'SELECT id, data, created_at FROM local_inspections WHERE worker_id = ? ORDER BY created_at DESC', workerId);
    return rows.map((r) => ({ id: r.id, data: JSON.parse(r.data) as T, createdAt: r.created_at }));
  },
};

export const inspectionDrafts = {
  async get<T>(inspectionId: string): Promise<{ data: T; updatedAt: string } | null> {
    const db = await getDb();
    const row = await db.getFirstAsync<{ data: string; updated_at: string }>(
      'SELECT data, updated_at FROM inspection_drafts WHERE inspection_id = ?', inspectionId);
    return row ? { data: JSON.parse(row.data) as T, updatedAt: row.updated_at } : null;
  },
  async set(inspectionId: string, workerId: string, data: unknown): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      `INSERT INTO inspection_drafts (inspection_id, worker_id, data, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(inspection_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
      inspectionId, workerId, JSON.stringify(data), new Date().toISOString(),
    );
  },
  async clear(inspectionId: string): Promise<void> {
    const db = await getDb();
    await db.runAsync('DELETE FROM inspection_drafts WHERE inspection_id = ?', inspectionId);
  },
};
