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

Not built yet: maps, positioning, safety. Those arrive in later phases.

## Setup (Windows, PowerShell)

```powershell
cd C:\dev\navi-sync\backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"

# 1. Database role + databases (asks for the postgres password, then a new one for "navisync")
& "C:\Program Files\PostgreSQL\17\bin\psql.exe" -U postgres -h localhost -f scripts\create_dev_db.sql

# 2. Configuration
copy .env.example .env      # then fill in the password and a JWT secret:
.\.venv\Scripts\python.exe -c "import secrets; print(secrets.token_urlsafe(48))"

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
review inspections, and follow up defect reports. Before inspections and defect reporting can be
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
