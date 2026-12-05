# NAVI-SYNC backend

The shared operations API used by the worker mobile app (and, later, the admin portal).
FastAPI · SQLAlchemy 2 (async) · PostgreSQL · Alembic · Argon2id · JWT.

## What exists now (Phase 2 — foundation)

| Area | Endpoints |
|---|---|
| Health | `GET /api/v1/health` |
| Auth | login, refresh (rotating, reuse-detecting), logout, change-password, list/revoke own sessions |
| Worker | `GET /api/v1/worker/me`: profile, organisation, department, team, supervisor, assigned sites, authorised zones, permissions |
| Admin (ORG_ADMIN) | sites, zones, departments, teams, workers (create / update / suspend / reset password / assign sites and zones / revoke sessions), audit log |

### Phase 5 — shifts, work orders, notifications

| Area | Endpoints |
|---|---|
| Shifts (worker) | `GET /shifts/current`, `GET /shifts/history`, `GET /shifts/assignments`, `POST /shifts/events` (CHECK_IN, BREAK_START, BREAK_END, CHECK_OUT) |
| Work orders (worker) | `GET /work-orders/assigned?group=open\|review\|closed`, `GET /work-orders/{id}`, `POST /work-orders/{id}/actions` |
| Notifications | `GET /worker/notifications`, `POST /worker/notifications/{id}/read`, `POST /worker/notifications/read-all` |
| Supervision (SUPERVISOR, ORG_ADMIN) | `/manage/work-orders` (create, list, update/reassign, review: approve / reject / complete / cancel), `/manage/shift-assignments` (plan, cancel), `GET /manage/shifts` (who is checked in) |

Offline rules: the client's event id is the idempotency key (a replay returns `replayed: true`); device
time is stored as sent next to `server_received_at`; a work-order action based on an old `version` that
no longer applies returns `409 CONFLICT`. A shift's id is its check-in event id.

### Phase 6 — inspections, defects, evidence files

| Area | Endpoints |
|---|---|
| Inspections (worker) | `GET /checklist-templates`, `GET /inspections/assigned?group=open\|submitted\|closed`, `GET /inspections/{id}`, `POST /inspections` (start one yourself), `PUT /inspections/{id}/draft`, `POST /inspections/{id}/submit` |
| Defects (worker) | `GET /defects/options` (categories, severity levels), `POST /defects`, `GET /defects/my-reports`, `GET /defects/{id}` |
| Files | `POST /files` (multipart: `id`, `sha256`, `file`, `device_recorded_at`), `GET /files/{id}` |
| Review (SUPERVISOR, ORG_ADMIN) | `/manage/inspections` (assign, list, detail, review: accept / return / cancel). Inspectors cannot review their own inspection. |
| Defect follow-up (SUPERVISOR, ORG_ADMIN, SAFETY_OFFICER) | `/manage/defects` (list, detail, `POST {id}/status`: acknowledge, assign action, resolve, close, reject) |
| Configuration (ORG_ADMIN) | `/admin/checklist-templates` (versions are immutable; editing creates a new version), `/admin/defect-categories`, `/admin/severity-levels` |

Nothing is preconfigured: until an administrator creates checklists, defect categories and severity
levels, workers cannot start inspections or report defects, and the app says so. Checklist answers
are never defaulted; submitting requires every item answered (and a note where the checklist requires
one), otherwise `400 INSPECTION_INCOMPLETE` lists the items. Severity levels marked
`requires_immediate_action` notify every safety officer as well as the reporter's supervisor.

**Files:** JPEG and PNG only, detected from the content (not the file name), at most
`NAVISYNC_MAX_UPLOAD_BYTES` (default 10 MiB). The client sends the SHA-256 and the server rejects a
mismatch. Files are stored under `NAVISYNC_FILE_STORAGE_DIR` (default `storage/files`, git-ignored)
and only the uploader, supervisors, administrators and safety officers of the same organisation can
download them. Back that folder up together with the database.

### Phase 7 — site maps, checkpoints, routes, restricted zones

| Area | Endpoints |
|---|---|
| App download | `GET /sites/{id}/map`: current map (or `null`), zones with the caller's authorisation, active checkpoints, assets, open route blocks |
| Checkpoint scans | `POST /positions/checkpoints` (idempotent by the scan's `id`), `GET /positions/checkpoint-scans` |
| Configuration (ORG_ADMIN) | `POST /admin/sites/{id}/maps` (GeoJSON file upload, creates a new version), `GET /admin/sites/{id}/maps`, `GET /admin/maps/{id}`; `/admin/sites/{id}/assets`, `PATCH /admin/assets/{id}`; `/admin/sites/{id}/checkpoints`, `PATCH /admin/checkpoints/{id}`, `POST /admin/checkpoints/{id}/reissue`, `GET /admin/checkpoints/{id}/qr.svg` (printable label) |
| Supervision (SUPERVISOR, ORG_ADMIN, SAFETY_OFFICER) | `/manage/sites/{id}/route-blocks` (list, block a path), `POST /manage/route-blocks/{id}/clear`, `GET /manage/checkpoint-scans?site_id=&latest_per_worker=true` |

**Site map file.** A GeoJSON FeatureCollection in WGS 84 longitude/latitude (as GeoJSON requires;
export local site-grid drawings to EPSG:4326 first). Each feature needs `properties.navi_kind`:

| `navi_kind` | Geometry | Properties |
|---|---|---|
| `AREA` | Polygon / MultiPolygon | `name` (optional): buildings, structures |
| `ZONE` | Polygon / MultiPolygon | `zone_code` of an existing zone (create the zone first) |
| `PATH` | LineString | `ref` (required, unique, stable), `name` (optional): walkable corridors and tunnels |
| `EMERGENCY_EXIT`, `ASSEMBLY_POINT` | Point | `name` (required) |

The whole upload is refused with a list of problems if anything is wrong; nothing is guessed or
repaired. Paths join only where they share an exact point, so tunnels crossing at different depths are
not connected by accident; the upload's `summary` reports separate path networks and restricted
zones without a boundary. Route blocks refer to a path's `ref`, so they survive new map versions.

**Checkpoints.** Each has a surveyed position and a QR code signed with `NAVISYNC_CHECKPOINT_KEY`.
The app downloads only a hash of each code, enough to recognise genuine codes offline but not to make
one. *Reissue* makes every earlier print of that checkpoint invalid; *INACTIVE* withdraws it. A scan
in a restricted zone by someone without an authorisation for it notifies their supervisor and every
safety officer.

**Location privacy.** The server stores checkpoint scans and positions a worker chooses to attach to
a defect report. It receives no continuous location. Your organisation must have a policy for this
data (for example under India's DPDP Act 2023); this README is not legal advice.

**PostGIS is not required.** Geometry is validated with Shapely and stored as GeoJSON; site maps are
small enough that spatial checks run in Python.

### Phase 8 — offline conflicts

When a change made offline arrives for a work order or inspection that was changed on the server
meanwhile, it is **not applied and not dropped**: it is stored in `sync_conflicts` exactly as sent,
with the version and status the server held, and the worker's supervisor is notified. The phone shows
it as *Needs review*. Retries of the same change do not create duplicates.

| Area | Endpoints |
|---|---|
| Worker | `GET /sync/conflicts`: your kept changes and the decisions on them |
| Supervision (SUPERVISOR, ORG_ADMIN) | `GET /manage/sync-conflicts?status=OPEN`, `POST /manage/sync-conflicts/{id}/resolve` (`APPLIED`: you carried out the change through the normal actions; `DISCARDED`: no longer wanted; a note is required, the worker is notified) |

Nothing is ever applied automatically. Nobody can resolve a conflict with their own change.

### Phase 9 — safety: SOS, alerts, evacuation, health alarms

NAVI-SYNC is **not a certified safety system**. Everything here adds to the site's own alarms, radio and
muster procedures. There is no push delivery yet: responders see SOS and alarms in the app's safety
console (polled every 15–20 s while the app is open), in their notifications, or here in `/docs`.

| Area | Endpoints |
|---|---|
| SOS (any signed-in user) | `POST /emergencies/sos` (kinds `TRAPPED`, `INJURY`, `FIRE_SMOKE`, `GAS`, `COLLAPSE`, `OTHER`; people count; note; last position or checkpoint; idempotent by the phone's id), `POST /emergencies/{id}/updates`, `POST /emergencies/{id}/cancel`, `GET /emergencies/mine` |
| Responders (SUPERVISOR, SAFETY_OFFICER, ORG_ADMIN) | `GET /manage/safety-console`, `GET /manage/emergencies[?active=false]`, `GET /manage/emergencies/{id}`, `POST /manage/emergencies/{id}/respond` (message to the worker; first reply = ACKNOWLEDGED), `POST /manage/emergencies/{id}/resolve` |
| Alerts and evacuation | `POST /manage/safety-alerts` (site or all sites; `is_evacuation` needs `assembly_point`), `GET /manage/safety-alerts`, `GET /manage/safety-alerts/{id}/board` (everyone on shift at the site during the alert, latest answer, `unaccounted`), `POST /manage/safety-alerts/{id}/end`; workers: `GET /safety/alerts`, `POST /safety/alerts/{id}/responses` (`ACKNOWLEDGED`, `SAFE`, `NEED_HELP`) |
| Health checks | Phones: `POST /safety/heartbeat`. Responders: `GET /manage/health-alarms[?open=false]`, `POST /manage/health-alarms/{id}/acknowledge`, `GET /manage/worker-contact` |
| Site equipment (ORG_ADMIN) | `POST /admin/monitored-devices` (returns a token once), `GET`, `PATCH` (`active=false` stops watching), `POST /admin/monitored-devices/{id}/token` (reissue) |
| Equipment reporting | `POST /devices/telemetry` with header `X-Device-Token` (`ok`, `power_source` `MAINS`/`BATTERY`/`UNKNOWN`, `battery_pct`, `detail`) |

**Trapped workers.** An SOS is notified at once to every safety officer and organisation administrator
and to the worker's supervisor: who, how many people, the site, the last checkpoint or position and its
age, the note, and how long the SOS waited on the phone before reaching the server. It is never refused
for a wrong phone clock, an unknown site or a withdrawn checkpoint (those are flagged or left out).

**5-minute checks.** Phones on shift send a heartbeat every 5 minutes. The monitor (inside the API, every
`NAVISYNC_MONITOR_INTERVAL_S`, one process at a time via a Postgres advisory lock) raises, notifies and
later clears these alarms:

| Alarm | Raised when | Cleared when |
|---|---|---|
| `WORKER_CONTACT_LOST` | on shift and no heartbeat for `NAVISYNC_CONTACT_LOST_AFTER_S` (default 11 min) | the phone reports, or the shift ends |
| `WORKER_LOW_BATTERY` | on shift, battery ≤ 15 % and not charging (immediately) | charging, above 20 %, or shift ends |
| `DEVICE_OFFLINE` | no telemetry for twice the device's expected interval | it reports |
| `DEVICE_FAULT` | it reports `ok=false` (immediately) | it reports `ok=true` |
| `DEVICE_ON_BATTERY` | it reports `power_source=BATTERY`, i.e. mains failed (immediately) | it reports `MAINS` |

NAVI-SYNC does not talk to radios, repeaters or power supplies itself: each piece of equipment (or a
small script next to it, e.g. on a gateway that can read a UPS) must call `/devices/telemetry`. A phone
falling silent has many harmless causes; an alarm means "check on this person now".

Sites can now hold an `emergency_phone` (`PATCH /admin/sites/{id}`; `""` removes it). The app uses it
for call and SMS fallbacks when the server cannot be reached.

## Setup (Windows, PowerShell)

```powershell
cd C:\dev\navi-sync\backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"

# 1. Database role + databases (asks for the postgres password, then a new one for "navisync")
& "C:\Program Files\PostgreSQL\17\bin\psql.exe" -U postgres -h localhost -f scripts\create_dev_db.sql

# 2. Configuration
copy .env.example .env      # then fill in the password, a JWT secret and a checkpoint key
.\.venv\Scripts\python.exe -c "import secrets; print(secrets.token_urlsafe(48))"   # run once for each

# 3. Schema
.\.venv\Scripts\alembic.exe upgrade head

# 4. Your organisation and first administrator (real details; no sample data is ever created)
.\.venv\Scripts\navi-sync.exe create-organisation --code <CODE> --name "<Organisation name>"
.\.venv\Scripts\navi-sync.exe create-admin --org-code <CODE> --employee-id <ID> --full-name "<Name>"
#    -> prints a one-time temporary password; it must be changed at first sign-in.

# 5. Run (0.0.0.0 so a phone on the same Wi-Fi can reach it)
.\.venv\Scripts\uvicorn.exe app.asgi:app --host 0.0.0.0 --port 8000 --reload
```

## Administering without a portal

Open `http://localhost:8000/docs`, sign in through `POST /api/v1/auth/login`, copy `access_token`,
click **Authorize** and paste it. Then use the `/admin/*` endpoints to add sites, zones, departments,
teams and workers. Creating a worker returns their temporary password once; give it to them in person.
Supervisors sign in the same way and use `/manage/*` to create work orders, plan shifts, assign and
review inspections, follow up defect reports, and block or clear paths. Before inspections and defect reporting can be
used, an administrator must create at least one checklist template and the organisation's defect
categories and severity levels under `/admin/*`.

The interactive docs are disabled when `NAVISYNC_ENVIRONMENT=production`.

## Tests

```powershell
$env:NAVISYNC_TEST_DATABASE_URL = "postgresql+asyncpg://navisync:<password>@localhost:5432/navisync_test"
.\.venv\Scripts\python.exe -m pytest -q
```

The test database's tables are dropped and recreated on every run. Records created by tests exist
only there.

## Security notes

- Passwords: Argon2id. Temporary passwords are generated by the server and shown once.
- Access tokens: 15-minute JWT. Every request re-checks the session, user and organisation, so
  suspension, logout and revocation take effect immediately.
- Refresh tokens: opaque, stored only as SHA-256, rotated on each use. Presenting an old one revokes
  the session. **Clients must not refresh in parallel** (the mobile app serialises refreshes).
- Lockout after `NAVISYNC_LOGIN_MAX_FAILURES` failures. Unknown accounts and wrong passwords return
  identical responses.
- Every query is scoped to the caller's organisation; records outside it return 404.
- Every change is written to `audit_log` in the same transaction.
