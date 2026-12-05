/**
 * Local SQLite schema, applied in order and tracked with PRAGMA user_version.
 * Never edit a shipped migration: add a new one. Lists used inside migrations are frozen copies.
 */

export const EVENT_TYPES = [
  'SHIFT_CHECK_IN',
  'SHIFT_BREAK_STARTED',
  'SHIFT_BREAK_ENDED',
  'SHIFT_CHECK_OUT',
  'WORK_ORDER_STARTED',
  'WORK_ORDER_UPDATED',
  'INSPECTION_STARTED',
  'INSPECTION_SAVED',
  'INSPECTION_COMPLETED',
  'DEFECT_REPORTED',
  'FILE_UPLOADED',
  'POSITION_UPDATED',
  'CHECKPOINT_SCANNED',
  'SOS_TRIGGERED',
  'HAZARD_ACKNOWLEDGED',
  'EVACUATION_ACKNOWLEDGED',
  'SOS_UPDATED',
  'SOS_CANCELLED',
  'ALERT_RESPONDED',
] as const;

/** Safety records: uploaded before anything else waiting on the phone (see outbox.sendable). */
export const SAFETY_EVENT_TYPES = ['SOS_TRIGGERED', 'SOS_UPDATED', 'SOS_CANCELLED', 'ALERT_RESPONDED'] as const;

export const SYNC_STATUSES = [
  'PENDING',
  'UPLOADING',
  'SYNCED',
  'FAILED',
  'RETRY_REQUIRED',
  'CONFLICT_REQUIRES_REVIEW',
  'DISMISSED', // the worker chose to remove a refused record from this phone; kept for history, never sent
] as const;

const list = (xs: readonly string[]) => xs.map((x) => `'${x}'`).join(', ');

// Frozen: the lists exactly as each migration shipped them.
const V1_EVENT_TYPES = [
  'SHIFT_CHECK_IN', 'SHIFT_CHECK_OUT', 'WORK_ORDER_STARTED', 'WORK_ORDER_UPDATED', 'INSPECTION_COMPLETED',
  'DEFECT_REPORTED', 'POSITION_UPDATED', 'CHECKPOINT_SCANNED', 'SOS_TRIGGERED', 'HAZARD_ACKNOWLEDGED',
  'EVACUATION_ACKNOWLEDGED',
];
const V2_EVENT_TYPES = [
  'SHIFT_CHECK_IN', 'SHIFT_BREAK_STARTED', 'SHIFT_BREAK_ENDED', 'SHIFT_CHECK_OUT', 'WORK_ORDER_STARTED',
  'WORK_ORDER_UPDATED', 'INSPECTION_COMPLETED', 'DEFECT_REPORTED', 'POSITION_UPDATED', 'CHECKPOINT_SCANNED',
  'SOS_TRIGGERED', 'HAZARD_ACKNOWLEDGED', 'EVACUATION_ACKNOWLEDGED',
];
const V3_EVENT_TYPES = [
  'SHIFT_CHECK_IN', 'SHIFT_BREAK_STARTED', 'SHIFT_BREAK_ENDED', 'SHIFT_CHECK_OUT', 'WORK_ORDER_STARTED',
  'WORK_ORDER_UPDATED', 'INSPECTION_STARTED', 'INSPECTION_SAVED', 'INSPECTION_COMPLETED', 'DEFECT_REPORTED',
  'FILE_UPLOADED', 'POSITION_UPDATED', 'CHECKPOINT_SCANNED', 'SOS_TRIGGERED', 'HAZARD_ACKNOWLEDGED',
  'EVACUATION_ACKNOWLEDGED',
];
const V5_EVENT_TYPES = [...V3_EVENT_TYPES, 'SOS_UPDATED', 'SOS_CANCELLED', 'ALERT_RESPONDED'];
const STATUSES_V1 = list(['PENDING', 'UPLOADING', 'SYNCED', 'FAILED', 'RETRY_REQUIRED', 'CONFLICT_REQUIRES_REVIEW']);
const STATUSES_V4 = list([
  'PENDING', 'UPLOADING', 'SYNCED', 'FAILED', 'RETRY_REQUIRED', 'CONFLICT_REQUIRES_REVIEW', 'DISMISSED',
]);

export const MIGRATIONS: string[] = [
  // 1: offline foundation
  `
  CREATE TABLE app_meta (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );

  -- Last profile received from the server, so the app can open without a connection.
  CREATE TABLE cached_profile (
    user_id TEXT PRIMARY KEY NOT NULL,
    data TEXT NOT NULL,
    fetched_at TEXT NOT NULL
  );

  -- Every locally created event waits here until the server confirms it. Rows are never
  -- deleted automatically while unsynced.
  CREATE TABLE outbox (
    id TEXT PRIMARY KEY NOT NULL,              -- UUID, also the idempotency key
    worker_id TEXT NOT NULL,
    site_id TEXT,
    event_type TEXT NOT NULL CHECK (event_type IN (${list(V1_EVENT_TYPES)})),
    payload TEXT NOT NULL,                      -- JSON
    device_recorded_at TEXT NOT NULL,           -- original device time, never altered
    created_at TEXT NOT NULL,
    sync_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (sync_status IN (${STATUSES_V1})),
    retry_count INTEGER NOT NULL DEFAULT 0,
    last_retry_at TEXT,
    error_details TEXT,
    server_acknowledged_at TEXT
  );
  CREATE INDEX ix_outbox_worker_status ON outbox (worker_id, sync_status);
  `,

  // 2: shift breaks, entity reference on queued events, and a cache of server data for offline reading.
  `
  CREATE TABLE outbox_v2 (
    id TEXT PRIMARY KEY NOT NULL,
    worker_id TEXT NOT NULL,
    site_id TEXT,
    entity_id TEXT,                             -- the shift / work order the event belongs to
    event_type TEXT NOT NULL CHECK (event_type IN (${list(V2_EVENT_TYPES)})),
    payload TEXT NOT NULL,
    device_recorded_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    sync_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (sync_status IN (${STATUSES_V1})),
    retry_count INTEGER NOT NULL DEFAULT 0,
    last_retry_at TEXT,
    error_details TEXT,
    server_acknowledged_at TEXT
  );
  INSERT INTO outbox_v2 (id, worker_id, site_id, event_type, payload, device_recorded_at, created_at,
                         sync_status, retry_count, last_retry_at, error_details, server_acknowledged_at)
    SELECT id, worker_id, site_id, event_type, payload, device_recorded_at, created_at,
           sync_status, retry_count, last_retry_at, error_details, server_acknowledged_at FROM outbox;
  DROP TABLE outbox;
  ALTER TABLE outbox_v2 RENAME TO outbox;
  CREATE INDEX ix_outbox_worker_status ON outbox (worker_id, sync_status);
  CREATE INDEX ix_outbox_entity ON outbox (entity_id);

  -- Copies of server responses for offline reading. Always shown with their age.
  CREATE TABLE api_cache (
    user_id TEXT NOT NULL,
    key TEXT NOT NULL,
    data TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (user_id, key)
  );
  `,

  // 3: inspections, defects and photos.
  `
  CREATE TABLE outbox_v3 (
    id TEXT PRIMARY KEY NOT NULL,
    worker_id TEXT NOT NULL,
    site_id TEXT,
    entity_id TEXT,
    event_type TEXT NOT NULL CHECK (event_type IN (${list(V3_EVENT_TYPES)})),
    payload TEXT NOT NULL,
    device_recorded_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    sync_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (sync_status IN (${STATUSES_V1})),
    retry_count INTEGER NOT NULL DEFAULT 0,
    last_retry_at TEXT,
    error_details TEXT,
    server_acknowledged_at TEXT
  );
  INSERT INTO outbox_v3 SELECT id, worker_id, site_id, entity_id, event_type, payload, device_recorded_at,
    created_at, sync_status, retry_count, last_retry_at, error_details, server_acknowledged_at FROM outbox;
  DROP TABLE outbox;
  ALTER TABLE outbox_v3 RENAME TO outbox;
  CREATE INDEX ix_outbox_worker_status ON outbox (worker_id, sync_status);
  CREATE INDEX ix_outbox_entity ON outbox (entity_id);

  -- Photos taken on this device, kept in the app's private storage until (and after) upload.
  CREATE TABLE local_files (
    id TEXT PRIMARY KEY NOT NULL,               -- also the server file id
    worker_id TEXT NOT NULL,
    path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  -- Inspections started on this device: what is needed to show them before the server has them.
  CREATE TABLE local_inspections (
    id TEXT PRIMARY KEY NOT NULL,
    worker_id TEXT NOT NULL,
    data TEXT NOT NULL,                         -- JSON: template, site, zone
    created_at TEXT NOT NULL
  );

  -- Answers entered but not yet saved into the outbox.
  CREATE TABLE inspection_drafts (
    inspection_id TEXT PRIMARY KEY NOT NULL,
    worker_id TEXT NOT NULL,
    data TEXT NOT NULL,                         -- JSON: { [itemKey]: { value, note, file_ids } }
    updated_at TEXT NOT NULL
  );
  `,
  // 4: a record the server refused can be removed from the queue by the worker (kept as DISMISSED).
  `
  CREATE TABLE outbox_v4 (
    id TEXT PRIMARY KEY NOT NULL,
    worker_id TEXT NOT NULL,
    site_id TEXT,
    entity_id TEXT,
    event_type TEXT NOT NULL CHECK (event_type IN (${list(V3_EVENT_TYPES)})),
    payload TEXT NOT NULL,
    device_recorded_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    sync_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (sync_status IN (${STATUSES_V4})),
    retry_count INTEGER NOT NULL DEFAULT 0,
    last_retry_at TEXT,
    error_details TEXT,
    server_acknowledged_at TEXT
  );
  -- ORDER BY keeps upload order: rowid breaks ties between records saved in the same millisecond.
  INSERT INTO outbox_v4 SELECT id, worker_id, site_id, entity_id, event_type, payload, device_recorded_at,
    created_at, sync_status, retry_count, last_retry_at, error_details, server_acknowledged_at FROM outbox
    ORDER BY created_at, rowid;
  DROP TABLE outbox;
  ALTER TABLE outbox_v4 RENAME TO outbox;
  CREATE INDEX ix_outbox_worker_status ON outbox (worker_id, sync_status);
  CREATE INDEX ix_outbox_entity ON outbox (entity_id);
  `,
  // 5: SOS updates and withdrawals, and answers to safety alerts.
  `
  CREATE TABLE outbox_v5 (
    id TEXT PRIMARY KEY NOT NULL,
    worker_id TEXT NOT NULL,
    site_id TEXT,
    entity_id TEXT,
    event_type TEXT NOT NULL CHECK (event_type IN (${list(V5_EVENT_TYPES)})),
    payload TEXT NOT NULL,
    device_recorded_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    sync_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (sync_status IN (${STATUSES_V4})),
    retry_count INTEGER NOT NULL DEFAULT 0,
    last_retry_at TEXT,
    error_details TEXT,
    server_acknowledged_at TEXT
  );
  INSERT INTO outbox_v5 SELECT id, worker_id, site_id, entity_id, event_type, payload, device_recorded_at,
    created_at, sync_status, retry_count, last_retry_at, error_details, server_acknowledged_at FROM outbox
    ORDER BY created_at, rowid;
  DROP TABLE outbox;
  ALTER TABLE outbox_v5 RENAME TO outbox;
  CREATE INDEX ix_outbox_worker_status ON outbox (worker_id, sync_status);
  CREATE INDEX ix_outbox_entity ON outbox (entity_id);
  `,
];
