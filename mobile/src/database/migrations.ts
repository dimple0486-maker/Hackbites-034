/**
 * Local SQLite schema, applied in order and tracked with PRAGMA user_version.
 * Never edit a shipped migration: add a new one.
 */

export const EVENT_TYPES = [
  'SHIFT_CHECK_IN',
  'SHIFT_CHECK_OUT',
  'WORK_ORDER_STARTED',
  'WORK_ORDER_UPDATED',
  'INSPECTION_COMPLETED',
  'DEFECT_REPORTED',
  'POSITION_UPDATED',
  'CHECKPOINT_SCANNED',
  'SOS_TRIGGERED',
  'HAZARD_ACKNOWLEDGED',
  'EVACUATION_ACKNOWLEDGED',
] as const;

export const SYNC_STATUSES = [
  'PENDING',
  'UPLOADING',
  'SYNCED',
  'FAILED',
  'RETRY_REQUIRED',
  'CONFLICT_REQUIRES_REVIEW',
] as const;

const list = (xs: readonly string[]) => xs.map((x) => `'${x}'`).join(', ');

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
    event_type TEXT NOT NULL CHECK (event_type IN (${list(EVENT_TYPES)})),
    payload TEXT NOT NULL,                      -- JSON
    device_recorded_at TEXT NOT NULL,           -- original device time, never altered
    created_at TEXT NOT NULL,
    sync_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (sync_status IN (${list(SYNC_STATUSES)})),
    retry_count INTEGER NOT NULL DEFAULT 0,
    last_retry_at TEXT,
    error_details TEXT,
    server_acknowledged_at TEXT
  );
  CREATE INDEX ix_outbox_worker_status ON outbox (worker_id, sync_status);
  `,
];
