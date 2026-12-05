# NAVI-SYNC — Phase 1: Architecture and Integration Plan

Status: **APPROVED 2026-12-05, with one change.**
Date: 2026-12-05

> **Approval note.** D2–D7 approved as recommended. **D1 changed: the Admin/Supervisor Portal (§8) is deferred.** Work focuses on the worker app and the shared backend it needs. Until a portal exists, authorised administrators enter organisations, sites, workers and work orders through the backend's `/api/v1/admin/*` endpoints (usable through the interactive API docs at `/docs`) and the `navi-sync` command-line tool. Acceptance tests that name the "Admin Website" are run against those endpoints instead, and are reported that way. The `admin-portal/` folder is not created.

---

## 1. Existing architecture assessment

| Item | Finding |
|---|---|
| Admin Website | **Does not exist.** Confirmed by owner. |
| Backend / API | Does not exist. |
| Database schema | Does not exist. |
| Auth, users, roles | Do not exist. |
| Map infrastructure | Does not exist. No authorised site maps have been supplied. |
| Design system | None in code. The first reference image (dark navy, card layout, status pills, bottom tabs) is adopted as the visual direction. |
| Working folder | `LandMapping/` is empty and sits inside OneDrive (see risk R1). |

**Consequence:** "integrate with the existing backend" becomes "build the one shared backend that both the Admin Portal and the Worker App use." This is not a second backend: it is the only one. Every endpoint, table and role in this plan is new.

**Consequence 2:** Acceptance tests 1, 4, 8, 14, 15 and 24 require an Admin Website. To pass them without fake data, a **minimal Admin/Supervisor Portal must be built** (section 8). Without it, there is no honest way for workers, work orders, maps or checkpoints to enter the system.

### Development machine (checked 2026-12-05)

| Tool | Status |
|---|---|
| Node.js 26 / npm 11 | Installed |
| Python 3.13 | Installed |
| Git | Installed |
| PostgreSQL 17 | Installed, service running |
| PostGIS | **Not installed** |
| JDK 17 / Android SDK / adb | **Not installed** (needed for local Android builds) |
| Docker | Not installed (optional) |
| EAS CLI | Not installed (needed only if using Expo cloud builds) |

---

## 2. Target architecture

```
 ┌──────────────────────┐        ┌──────────────────────────┐
 │  Worker Mobile App   │        │  Admin / Supervisor      │
 │  Expo (dev build)    │        │  Portal (React + Vite)   │
 │  SQLite + outbox     │        │                          │
 └──────────┬───────────┘        └────────────┬─────────────┘
            │  HTTPS /api/v1 (JWT)            │
            ▼                                 ▼
 ┌─────────────────────────────────────────────────────────┐
 │            NAVI-SYNC Backend (FastAPI, Python)          │
 │  auth · rbac · org/site scope · work orders · shifts    │
 │  inspections · defects · files · maps · routing · sync  │
 │  safety/SOS · evacuations · notifications · audit       │
 └───────────────┬──────────────────────┬──────────────────┘
                 ▼                      ▼
   ┌───────────────────────┐   ┌─────────────────────────┐
   │ PostgreSQL 17+PostGIS │   │ File storage            │
   │ (single source of     │   │ dev: local disk         │
   │  truth)               │   │ prod: S3-compatible     │
   └───────────────────────┘   └─────────────────────────┘
                 │
                 ▼
   Push delivery: Expo Push → FCM (needs Firebase project; see D6)
```

### Repository layout (monorepo)

```
navi-sync/
├── backend/            FastAPI app, Alembic migrations, pytest suite
├── admin-portal/       React + Vite + TypeScript supervisor/admin web app
├── mobile/             Expo + TypeScript worker app (structure in §7)
├── packages/
│   └── api-types/      TypeScript types generated from the backend OpenAPI schema
├── docs/               Architecture, API, deployment, device test checklist
└── README.md
```

The backend's OpenAPI schema is the single contract. `openapi-typescript` generates the client types for both front ends, so the app and portal cannot drift from the API.

---

## 3. Backend design

**Stack:** Python 3.13, FastAPI, SQLAlchemy 2 (async), Alembic, Pydantic v2, PostgreSQL + PostGIS (GeoAlchemy2), `argon2-cffi`, PyJWT, NetworkX, pytest + httpx.

### 3.1 Authentication

- **Login identifier:** organisation code + employee ID + password. Passwords hashed with Argon2id.
- **Access token:** JWT, short-lived (15 min, configurable). Contains `sub`, `org_id`, `role`, `session_id`.
- **Refresh token:** opaque random value. Only its hash is stored, in a `device_sessions` row. It is rotated on every use; reuse of an old token revokes the whole session (theft detection).
- **Device sessions:** one row per logged-in device (platform, app version, last seen). Admins can revoke a session; the next refresh fails and the app shows "Session expired".
- **Onboarding:** an admin creates the worker with a one-time temporary password. The first login forces the First-Time Setup / Change Password screen.
- **Password reset:** an admin issues a new temporary password (D5). Self-service reset needs an email or SMS provider, which does not exist yet.
- **First administrator:** created by a CLI command (`navi-sync create-admin`) run by whoever deploys the server. There is no seed script and no sample data.

### 3.2 Authorisation

Roles: `PLATFORM_ADMIN`, `ORG_ADMIN`, `SUPERVISOR`, `SAFETY_OFFICER`, `WORKER`.

Every query is scoped on the server, never by trusting request parameters:

1. **Organisation:** every tenant table carries `organisation_id`; it comes from the token.
2. **Site:** a worker sees a site only through `worker_site_assignments`.
3. **Zone:** map features, assets and checkpoints carry an access level / zone; filtered by the worker's authorised zones.
4. **Worker:** workers read only their own shifts, tasks, reports and notifications.

A request for a resource outside scope returns **404**, not 403, so IDs cannot be probed. Automated tests cover cross-organisation and cross-worker access (acceptance test 27).

### 3.3 Work-order state machine (server-enforced)

```
ASSIGNED → ACKNOWLEDGED → IN_PROGRESS ⇄ ON_HOLD
IN_PROGRESS → SUBMITTED_FOR_REVIEW → APPROVED → COMPLETED
                                   → REJECTED → IN_PROGRESS
any non-terminal → CANCELLED (supervisor only)
```

Workers can perform only: acknowledge, start, hold/resume, submit. Approve, reject, complete and cancel require `SUPERVISOR` or above, and a user can never approve their own submission.

### 3.4 Audit log

Append-only `audit_log` table: actor, action, entity, before/after summary, request ID, timestamp. Written for every mutation in the same transaction.

### 3.5 Time

All timestamps are stored as UTC `timestamptz`. Events from devices store **both** `device_recorded_at` (as sent, never altered) and `server_received_at`; the difference is kept so clock skew is visible, not silently corrected.

---

## 4. Data model (initial)

All primary keys are UUIDs. Mobile-generated records use client-generated UUIDv7 so they can be created offline.

| Area | Tables |
|---|---|
| Tenancy | `organisations`, `sites`, `departments`, `teams` |
| People | `users` (credentials, role, status), `worker_profiles` (employee ID, department, team, supervisor), `worker_site_assignments`, `worker_zone_authorisations`, `device_sessions` |
| Shifts | `shift_schedules`, `shifts`, `shift_events` (check-in, break, resume, check-out with location fields) |
| Assets & maps | `assets`, `map_layers`, `map_features` (PostGIS geometry, feature type, zone, access level), `tunnel_sections`, `checkpoints` (QR secret, status, geometry), `route_nodes`, `route_edges` (with `blocked`, `blocked_reason`, `confirmed_by`) |
| Work | `work_orders`, `work_order_events`, `checklist_templates`, `checklist_template_versions` |
| Inspections | `inspections`, `inspection_responses` (value can be `COMPLIANT`, `NON_COMPLIANT`, `NOT_APPLICABLE`, or null for unanswered; never defaulted) |
| Reporting | `defect_categories` (admin-configurable), `severity_levels` (admin-configurable), `defects`, `defect_status_history` |
| Evidence | `files` (SHA-256 hash, MIME type, size, uploader, storage key), `evidence_links` |
| Positioning | `position_events` (source, lat/lon or local x/y, accuracy_m, confidence, checkpoint_id, device time) |
| Safety | `safety_documents`, `safety_alerts`, `alert_acknowledgements`, `emergency_incidents` (SOS), `evacuations`, `evacuation_worker_status` |
| Notifications | `notifications`, `push_tokens` |
| Sync | `sync_events` (client event UUID = primary key = idempotency key, result, error) |
| Audit | `audit_log` |

Position fields on every location-bearing record: `position_source` (`GPS`, `PDR`, `CHECKPOINT`, `LAST_KNOWN`, `NONE`), `accuracy_m`, `confidence`, `position_recorded_at`.

---

## 5. API contract (proposed, `/api/v1`)

Adapted from the brief. ★ = added because it was needed; nothing exists today, so every route is new.

| Group | Routes |
|---|---|
| Auth | `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/change-password`, `GET /auth/sessions` ★, `DELETE /auth/sessions/{id}` ★ |
| Worker | `GET /worker/me` (profile + site + zones + permissions + current shift), `GET /worker/work-package` (everything needed offline, with `ETag`), `GET /worker/notifications`, `POST /worker/notifications/{id}/read` ★, `POST /worker/push-tokens` ★ |
| Shifts | `POST /shifts/check-in`, `POST /shifts/break` ★, `POST /shifts/resume` ★, `POST /shifts/check-out`, `GET /shifts/current`, `GET /shifts/history` |
| Work orders | `GET /work-orders/assigned`, `GET /work-orders/{id}`, `POST /work-orders/{id}/acknowledge`, `/start`, `/hold` ★, `/resume` ★, `/events`, `/submit` |
| Maps | `GET /sites/{id}/map` (GeoJSON, with version), `GET /sites/{id}/assets`, `GET /sites/{id}/checkpoints`, `GET /sites/{id}/emergency-exits`, `POST /sites/{id}/route` ★ (from → to, avoids confirmed blocked edges) |
| Positioning | `POST /positions`, `POST /positions/checkpoints` |
| Inspections | `GET /inspections/assigned`, `GET /inspections/{id}`, `POST /inspections`, `PUT /inspections/{id}/draft` ★, `POST /inspections/{id}/submit` |
| Defects | `GET /defect-categories` ★, `POST /defects`, `GET /defects/my-reports`, `GET /defects/{id}` |
| Safety | `POST /emergencies/sos`, `GET /safety/instructions`, `GET /safety/alerts`, `POST /safety/alerts/{id}/acknowledge`, `GET /evacuations/active` ★, `POST /evacuations/{id}/acknowledge`, `POST /evacuations/{id}/status` ★ |
| Sync | `POST /sync/events` (batch), `GET /sync/status`, `GET /sync/changes?since=` ★ |
| Files | `POST /files/upload` (multipart; type, size and hash validated), `GET /files/{id}` (scope-checked) |
| Admin ★ | `/admin/workers`, `/admin/sites`, `/admin/departments`, `/admin/teams`, `/admin/work-orders`, `/admin/checklists`, `/admin/maps` (GeoJSON upload), `/admin/checkpoints` (+ printable QR), `/admin/assets`, `/admin/defects`, `/admin/shifts`, `/admin/incidents`, `/admin/evacuations`, `/admin/safety-alerts`, `/admin/audit` |

Error format everywhere: `{ "error": { "code", "message", "fields?" } }`.

---

## 6. Offline and synchronisation design

### Mobile side

- **SQLite (expo-sqlite)** holds:
  - a cache of the work package (profile, tasks, checklists, assets, checkpoints, site map GeoJSON, safety documents, notifications);
  - the **outbox** table with every field the brief requires: UUID, worker ID, site ID, event type, payload, device timestamp, created timestamp, sync status, retry count, last retry, error.
- Every user action writes to the outbox **first** and updates local state; the UI never waits on the network.
- Photos are copied into the app's document directory and referenced by local path until uploaded.
- Tokens live in **expo-secure-store**, never in SQLite.

### Sync cycle (triggered on connectivity regained, app foreground, manual retry, and periodic background task)

1. Check network (expo-network) → `GET /health` to confirm the backend is reachable.
2. Refresh the access token if needed. If refresh fails, keep the outbox intact and send the user to login.
3. Upload pending files, then `POST /sync/events` in batches, **SOS events always first**.
4. The server processes each event idempotently: an already-seen UUID returns the stored result instead of applying twice (acceptance test 22).
5. Per-event result: `SYNCED`, `FAILED` (retryable), `RETRY_REQUIRED`, or `CONFLICT_REQUIRES_REVIEW`.
6. Pull changes: `GET /sync/changes?since=<cursor>`, then update the cache.
7. Record the last successful sync time.

**Nothing is marked `SYNCED` without a server acknowledgement. Nothing unsynced is ever deleted automatically.**

### Conflicts

Mutable server records (work orders, inspections) carry a `version`. Events include the `base_version` they were made against. If the server state has moved (e.g. a supervisor cancelled a task the worker completed offline), the event is stored but not applied, it is marked `CONFLICT_REQUIRES_REVIEW`, and both the worker's original event and the server state are kept and shown to the supervisor in the portal for resolution.

### Background limits (stated honestly)

Android limits background work: `expo-background-task` runs at most about every 15 minutes and the OS may defer it. Reliable sync therefore happens **when the app is open**. For SOS retry while the app is backgrounded, a foreground service with a persistent notification is required; it is proposed for Phase 9 and must be confirmed against the organisation's emergency policy.

---

## 7. Mobile app design

### 7.1 Platform

- Expo (latest stable SDK at setup time), TypeScript, Expo Router, **development build** (not Expo Go, because MapLibre, background tasks and the foreground service need native code).
- React Native Paper for components (customised to the navy theme), Zustand (session, connectivity and sync state), TanStack Query (server state), React Hook Form + Zod, Lucide icons.
- Android first. iOS is not in scope unless requested.

### 7.2 Navigation

```
(auth)   splash · login · first-time setup · change password · session expired
(tabs)   Home · My Tasks · Navigate · Report · Safety
stacks   tasks/[id] · inspections/[id] · defects/new · defects/[id] · shifts/history
         checkpoints/scan · emergency/sos · evacuation/[id] · notifications
         profile · settings · sync (Sync Centre)
header   profile avatar → profile/settings; notification bell; connectivity/sync pill
```

**SOS** is reachable from the Safety tab and from a persistent header control on every main screen. Activation is press-and-hold for 2 seconds with a visible fill, which prevents pocket triggers but needs no menus.

### 7.3 Folder structure

The structure follows the brief, with the monorepo placing it under `mobile/`:

```
mobile/
├── app/                     Expo Router routes only (thin screens)
├── src/
│   ├── api/                 generated types, fetch client, endpoint functions
│   ├── components/          StatusPill, ConfidenceBadge, EmptyState, TaskCard, ...
│   ├── database/            SQLite schema, migrations, repositories
│   ├── services/
│   │   ├── auth/  location/  positioning/  synchronization/
│   │   ├── notifications/  camera/  files/
│   ├── store/  hooks/  theme/  types/  utils/  validation/  constants/
├── tests/                   unit tests (mocks allowed here only)
├── app.config.ts  eas.json  .env.example
```

### 7.4 Positioning (honest capability statement)

| Source | Plan | Confidence handling |
|---|---|---|
| **GPS** | expo-location. Works outdoors only. | Derived from reported accuracy (thresholds configurable). Marked `STALE` after a configurable age. |
| **QR checkpoint** | Camera scan of a checkpoint QR registered in the portal. The QR holds checkpoint ID + signed token; the server re-validates on sync and the app validates against the cached list offline. Revoked or other-site checkpoints are rejected. | Highest confidence at the moment of scan, decaying with time and movement. |
| **PDR (step + heading)** | expo-sensors step counter and magnetometer/device motion, implementing `x += d·sin(h)`, `y += d·cos(h)`, snapped to authorised corridor geometry. | **Experimental, off by default.** Drift grows with every step, and magnetometer heading is unreliable near steel pipework and structures, which is the normal environment here. Uncertainty grows with distance since the last fix; it must be calibrated by field trials before anyone relies on it. |
| **NFC checkpoints** | `react-native-nfc-manager` via config plugin, once tags are deployed. | Same as QR. |
| **BLE / UWB / RFID** | Interface (`PositioningProvider`) only. No implementation until real infrastructure and SDK are provided. | n/a |

The map shows **no position marker at all** when there is no source, and always labels the marker with source, time, confidence and uncertainty radius.

### 7.5 Maps

- `@maplibre/maplibre-react-native` (open-source, BSD licence) in the app; MapLibre GL JS in the portal.
- Site maps are **authorised GeoJSON uploaded through the portal**, versioned, and downloaded into the offline cache.
- No background basemap by default. A tile provider is optional and needs its own licence and key (D7). OpenStreetMap's public tile servers forbid heavy app usage.
- Routing uses NetworkX on the server over `route_nodes`/`route_edges` built from the uploaded corridor geometry. A cached graph allows offline route display, flagged as possibly out of date.
- Evacuation routes are **never computed by the app**: only exits, assembly points and instructions published by an authorised safety officer are shown.

### 7.6 Empty-state rule

Every data view has an explicit empty, error and offline state, using the wording from the brief. There is no demo mode, no sample-data generator, and no charts.

---

## 8. Minimal Admin / Supervisor Portal (new scope)

Needed so real data can enter the system and so the acceptance tests can be run.

React + Vite + TypeScript + TanStack Query + MapLibre GL JS, using the same theme tokens as the app.

| Section | Functions |
|---|---|
| Organisation setup | Sites, departments, teams, zones, defect categories, severity levels |
| Workers | Create, assign site/team/supervisor/zones, reset password, deactivate, revoke sessions |
| Work orders | Create, assign, view progress, approve/reject submissions, resolve sync conflicts |
| Checklists | Template builder, versioned |
| Maps & assets | Upload GeoJSON layers, register assets, register checkpoints and print QR codes, mark/unmark blocked routes |
| Shifts | Live list of who is checked in, with location source and confidence |
| Inspections & defects | Review queue, assign for action, status updates |
| Safety | SOS incident console with acknowledgement, safety alerts, evacuation initiation and worker status board, safety documents |
| Audit | Searchable audit log |

---

## 9. Revised phase plan

| Phase | Deliverable | Verified by |
|---|---|---|
| 1 | This plan | Your approval |
| 2 | Backend foundation: project, config, Alembic, auth, sessions, RBAC/scoping, organisations/sites/workers, audit, `create-admin` CLI | pytest incl. cross-tenant access tests |
| 3 | Admin Portal foundation: login, sites, workers, work orders | Manual run against local backend |
| 4 | Mobile foundation: Expo dev build, theme, navigation, secure login, `/worker/me`, Home with real status | On a physical Android device |
| 5 | Worker operations: shifts, tasks + state machine, notifications (in-app; push after D6) | Device + portal round trip |
| 6 | Inspections, defects, camera, file upload, portal review | Device + portal round trip |
| 7 | Maps, checkpoints (QR), GPS positioning, routing, restricted zones; PDR as an experimental flag | Device; PDR only labelled after field test |
| 8 | Offline hardening: outbox, idempotent sync, conflicts, Sync Centre | Airplane-mode tests on device |
| 9 | Safety: SOS, alerts, evacuation, foreground retry service | Online and offline SOS tests |
| 10 | Integration run of all 28 acceptance tests, Android APK/AAB build, deployment docs | Each test recorded as passed/failed with evidence; none marked passed unless executed |

---

## 10. Risks and dependencies

| # | Risk / dependency | Mitigation |
|---|---|---|
| R1 | Project folder is inside OneDrive: `node_modules`, Gradle and Android build folders will sync, lock and break builds. | Put code in `C:\dev\navi-sync` with Git (D2). |
| R2 | PostGIS not installed. | Install the PostGIS bundle for PostgreSQL 17 via Stack Builder. |
| R3 | No JDK / Android SDK. | Install Android Studio + JDK 17 for local builds, or use EAS cloud builds (D3). |
| R4 | A physical Android phone is required: camera, sensors, offline and SOS cannot be meaningfully tested on an emulator. | Use your phone in developer mode. |
| R5 | Push notifications need a Firebase project (FCM) and credentials. | In-app notifications work without it; push is added when credentials exist (D6). |
| R6 | A phone cannot reach `localhost`. Production needs HTTPS. | Dev uses the PC's LAN IP; production needs a host with a domain and TLS (decide at Phase 10). |
| R7 | No authorised site maps, assets or checkpoints exist. | Map screens show "An authorised site map has not been made available for this location" until an authorised person uploads one. No MRPL data will be invented. |
| R8 | Underground positioning cannot be guaranteed with phone sensors alone. | PDR experimental and clearly labelled; checkpoints are the reliable correction source; BLE/UWB only with real infrastructure. |
| R9 | **This app is not a certified safety system.** An offline phone cannot deliver an SOS. | The app states delivery status truthfully and must complement, not replace, the site's existing emergency communication. This is written into the README and the Safety screen. |
| R10 | Location tracking of employees has privacy obligations (in India, the Digital Personal Data Protection Act 2023). | Location is collected only at events (check-in, checkpoint, report, SOS) by default, not continuous tracking. Consent screen and retention settings. The organisation must supply its policy; this is not legal advice. |
| R11 | Background sync timing is controlled by Android. | Foreground sync is primary; background is best-effort and labelled as such. |

---

## 11. Decisions needed before Phase 2

| # | Decision | Recommendation |
|---|---|---|
| D1 | Build the minimal Admin/Supervisor Portal (§8) as part of this project? | **Yes.** Without it no real data can enter the system. |
| D2 | Project location | `C:\dev\navi-sync`, Git-initialised. |
| D3 | Android build route | Local builds (install Android Studio + JDK 17): free, no account needed. EAS cloud is the alternative and needs an Expo account. |
| D4 | Multi-organisation from day one? | **Yes** in the schema (cheap now, expensive later); a single organisation in practice. |
| D5 | Password reset method | Admin-issued temporary password with forced change, until an email/SMS provider exists. |
| D6 | Push notifications | Defer until a Firebase project exists; in-app notifications first. |
| D7 | Background basemap | None for now; authorised site GeoJSON only. |
