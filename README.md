# NAVI-SYNC

Offline-first industrial worker operations, navigation and infrastructure platform.

| Folder | Contents | Status |
|---|---|---|
| `backend/` | Shared FastAPI + PostgreSQL API | Foundation + Phases 5–8 (shifts, work orders, notifications, inspections, defects, files, site maps, checkpoints, sync conflicts) |
| `mobile/` | Expo / React Native worker app (Android first) | Foundation + Phases 5–8 (offline shifts, work orders, inspections, defect reports, photos, maps, checkpoint scans, routes, sync recovery) |
| `docs/` | Architecture and integration plan | Approved 2026-12-05 |

The admin portal is deferred; administrators use the backend's `/docs` page and CLI meanwhile.

**Data rule:** the platform never generates sample, demo or placeholder operational data.
Screens with no real data show an honest empty state.

**Safety rule:** the app does not replace a site's certified emergency communication systems.
An offline phone cannot deliver an SOS; the app always shows whether the server has acknowledged one.

Start with [docs/PHASE1_ARCHITECTURE_PLAN.md](docs/PHASE1_ARCHITECTURE_PLAN.md) and [backend/README.md](backend/README.md).
