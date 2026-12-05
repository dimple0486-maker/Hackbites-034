# NAVI-SYNC

Offline-first industrial worker operations, navigation and infrastructure platform.

| Folder | Contents | Status |
|---|---|---|
| `backend/` | Shared FastAPI + PostgreSQL API | Foundation + Phases 5–9 (shifts, work orders, notifications, inspections, defects, files, site maps, checkpoints, sync conflicts, SOS, alerts, evacuation, health alarms) |
| `mobile/` | Expo / React Native worker app (Android first) | Foundation + Phases 5–9 (offline shifts, work orders, inspections, defect reports, photos, maps, checkpoint scans, routes, sync recovery, SOS, alerts, shift safety checks) |
| `docs/` | Architecture and integration plan | Approved 2026-12-05 |

The admin portal is deferred; administrators use the backend's `/docs` page and CLI meanwhile.

**Data rule:** the platform never generates sample, demo or placeholder operational data.
Screens with no real data show an honest empty state.

**Safety rule:** the app does not replace a site's certified emergency communication systems.
An offline phone cannot deliver an SOS; the app always shows whether the server has received and acknowledged one,
and offers to call or text the site's emergency line. Responders see SOS and alarms only while their app (or `/docs`)
is open, because push notifications are not built yet.

Start with [docs/PHASE1_ARCHITECTURE_PLAN.md](docs/PHASE1_ARCHITECTURE_PLAN.md) and [backend/README.md](backend/README.md).

Phase 10 (in progress): deployment guide [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) and the acceptance record
[docs/ACCEPTANCE_RUN.md](docs/ACCEPTANCE_RUN.md). The server side of the 28 acceptance tests has been run;
the on-phone run and the release APK/AAB build have not been done yet.
