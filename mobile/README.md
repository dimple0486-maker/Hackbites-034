# NAVI-SYNC Worker (mobile)

Android-first worker app. Expo SDK 58 · React Native 0.88 · TypeScript · Expo Router · TanStack Query ·
Zustand · React Hook Form + Zod · expo-sqlite · expo-secure-store.

## What works in this version (Phase 4 — foundation)

- Sign-in with organisation code, employee ID and password issued by an administrator.
- Forced first-time password change, voluntary password change, sign-out (with a warning if unsynced
  records exist), list and sign out other devices.
- Session handling: short-lived access token in memory, rotating refresh token in the Android Keystore,
  one refresh at a time, automatic sign-out only when the **server** rejects the session.
- Offline start: if the server cannot be reached, the app opens with the profile saved on the device and
  says how old it is.
- Home: the worker's real assignment (site, department, team, supervisor) and real device status
  (network, server reachability, offline storage, records waiting to sync, last sync, app version).
- Profile, Settings, Sync centre.
- Local SQLite database with the offline event queue (outbox).

## Phase 5 — shifts, work orders, notifications

- **Shift:** check in at an assigned site (or against a planned shift, from an hour before it starts),
  start/end break, check out (with confirmation), shift history. No location is recorded: the record
  says `position.source = NONE` rather than carrying a guess.
- **Work orders:** To do / In review / Closed lists sorted by the server (priority, due date); detail
  with safety instructions, supervisor feedback and history. Actions: acknowledge, start (requires
  confirming the safety instructions when there are any), hold (reason required), resume, add note,
  submit for review. Review decisions stay with supervisors on the server.
- **Notifications:** bell with unread count in the header, list, mark read / mark all read. Checked
  every 60 s while the app is open; no push notifications yet (deferred, decision D6).
- **Offline-first:** every shift event and work-order action is written to the outbox first, with a
  client UUID (the server's idempotency key) and the device time, then uploaded in order by
  `src/services/synchronization/syncEngine.ts` when the server is reachable (on reconnect, on sign-in,
  after each action, or with **Sync now** in the Sync centre). Until the server confirms, the UI says
  "saved on this device, not yet confirmed". Refused records stay on the device as *Failed* with the
  server's reason; records that clash with a supervisor's change become *Needs review*. Nothing is
  silently dropped or overwritten.
- **Offline reading:** the last server answers are saved in SQLite (`api_cache`) and shown with their
  age when the server cannot be reached. Data never downloaded is reported as such, never invented.

## Phase 6 — inspections, defect reports, photos

- **Inspections:** the Tasks tab has Work orders | Inspections, each with To do / Submitted / Closed.
  Workers can also start an inspection themselves from an active checklist at one of their sites.
  Each item is answered Compliant / Non-compliant / Not applicable (where allowed), with a note and
  photos; nothing is pre-answered. Unsaved answers are kept on the device and put in the outbox when
  the worker taps **Save progress** or leaves the screen. **Submit** checks the same rules as the
  server first. Supervisor decisions (accept / return with a note) are shown on the inspection.
- **Defect reports:** Report tab → *Report a defect*, or *Report a defect for this item* from an
  inspection (then linked to it). Site, category, severity, title and description are required;
  nothing is pre-selected except the site when there is only one. The screen says plainly that a
  defect report is not an emergency alert. *My defect reports* shows reports still on the device and
  the follow-up from the server.
- **Photos:** taken with the camera only (no gallery import), so evidence is captured on site. Each
  photo is re-encoded (max 1600 px, JPEG), which strips its metadata including any GPS position,
  stored in the app's private folder, and fingerprinted (SHA-256). Photos are uploaded before the
  record that uses them; a photo on a report that is abandoned is deleted from the device.
- Started-but-unsynced inspections and unsent defect reports are shown from the device and get their
  number once the server receives them.

## Phase 7 — maps, checkpoints, routes

- **Navigate tab:** the site's authorised map (MapLibre, no background map, works offline), with
  emergency exits, assembly points, checkpoints, located assets, blocked paths (red, dashed) and zones
  you may not enter (red). Tapping a marker names it. Sites without a published map say so.
- **Position, always labelled:** source (checkpoint, GPS or experimental estimate), age, an
  uncertainty radius and a confidence level. GPS is read once, only when the worker taps *Use GPS*,
  after a one-time explanation. Checkpoint fixes go out of date after 30 minutes, GPS after 2. With no
  source there is no position marker.
- **Checkpoint scan:** the camera reads the QR code; the app checks it against the downloaded list
  (offline), uses it as the position, and queues the scan for the server. Scanning in a restricted
  zone you are not authorised for shows a warning at once.
- **Routes:** computed on the phone from the downloaded path network, avoiding blocked paths and
  restricted zones you are not authorised for. When there is no route, the app says why (blocked,
  restricted, not connected, or too far from a path).
- **Defect reports** can carry the current position if the worker switches it on (off by default).
- **Experimental step-based estimate (PDR):** off by default, starts from a checkpoint scan, never
  sent or used for routes, labelled experimental, with an uncertainty that grows with every step.
  It has not been field-tested and must not be relied on.

## Phase 8 — offline hardening

- **Automatic retries while the app is open:** on reconnect, when the app comes to the foreground,
  after each action, and on a timer while records are waiting, backing off after failures (30 s, 1, 2,
  4, 8 min, then every 10 min). Android does not allow reliable background uploads, so the app says
  to open it when back in coverage. (Phase 9 adds the shift safety service, which keeps uploads and
  checks running in the background during a shift, in the same JavaScript runtime as the app, so it
  cannot race the app's token refresh.)
- **Needs your attention** in the Sync centre: refused records can be sent again or removed from the
  queue (after a confirmation that says what removing means; removed records stay as history and are
  never sent). Conflicts show whether the server kept the change and the supervisor's decision.
- **Storage:** confirmed and removed records are deleted from the phone 30 days later, with their
  uploaded photos. Records still waiting, failed or in conflict are never deleted automatically.
- Local database migration 4 adds the *removed by you* status, keeping upload order.
- Airplane-mode tests to run on a phone: [docs/OFFLINE_TEST_PLAN.md](../docs/OFFLINE_TEST_PLAN.md).

## Phase 9 — safety

The app is **not a certified safety system**; the Safety tab says so first.

- **SOS** (Safety tab): choose what is happening (Trapped first) if there is time, the number of
  people, an optional note, then **hold the SOS button for 2 seconds**. It is saved on the phone at
  once, sent before any other record, and retried every 15 seconds until the server confirms it. The
  screen says exactly where it stands: *Saved on this phone. NOT delivered yet* → *Delivered, no
  reply yet* → *Received by …* with the responder's message. Until a responder replies it offers
  **Call** and **Text SOS** to the site's emergency phone (set by the administrator). Updates and
  withdrawal (with a reason) are queued the same way. Its position is the last checkpoint scan or GPS
  reading, with its age; nothing is guessed.
- **Alerts and evacuation:** active alerts for the worker's sites; evacuation alerts ask *I am safe* /
  *I need help*. An unanswered evacuation or critical alert is shown above every screen.
- **5-minute safety check:** while on shift the phone sends a heartbeat every 5 minutes (battery,
  charging, network, records waiting); the server alarms supervisors if it stops. The phone also
  checks itself every minute and **vibrates and shows an alarm** when it has not reached the server
  for 10 minutes, the battery is low and not charging, or an SOS is still waiting. It can only check
  the phone; radios, power and equipment report to the server themselves.
- **Shift safety service (Android):** from check-in to check-out a foreground service (permanent
  notification "NAVI-SYNC: on shift") keeps the checks and uploads running in the background. Type
  `specialUse` (Android 15 stops `dataSync` services after 6 h a day). Some phones' battery savers can
  still stop it; the Safety tab says when it is not running. Not available in Expo Go or on iOS.
  It uses `react-native-background-actions`, which React Native Directory lists as untested on the New
  Architecture: **test it on your phones before relying on it** (see the Phase 9 tests in
  [docs/OFFLINE_TEST_PLAN.md](../docs/OFFLINE_TEST_PLAN.md)).
- **Safety console** (supervisors, safety officers, administrators): open SOS, alarms and alerts,
  refreshed every 15 s while open; reply to and close SOS, acknowledge alarms. New SOS and alarms
  vibrate and appear above any screen **only while the app is open** (no push yet).
- Local database migration 5 adds SOS updates, withdrawals and alert answers to the outbox.

Nothing shows sample data.

## Prerequisites

- Node 22.13+ (Node 26 is installed on the dev machine).
- **Android Studio** (includes the Android SDK and JDK 17) for local builds.
- An Android phone with Developer options and USB debugging enabled.
- The backend running and reachable from the phone (see `../backend/README.md`).

## Configure

```powershell
cd C:\dev\navi-sync\mobile
npm install
copy .env.example .env.local   # set EXPO_PUBLIC_API_URL to http://<your PC's LAN IP>:8000
```

Start the backend with `--host 0.0.0.0` and allow port 8000 through Windows Firewall for private
networks, otherwise the phone cannot reach it.

## Run on a phone (development build)

```powershell
npx expo run:android     # first time: builds and installs the development app over USB
npm start                # later: starts the bundler; open the installed app
```

Expo Go cannot be used: the app relies on native modules configured at build time.

## Checks

```powershell
npm run typecheck
npm run lint
npm test
npx expo-doctor
```

## API types

`src/api/types.ts` re-exports types generated from the backend's OpenAPI schema
(`packages/api-types`). After changing the backend, run `npm run api-types`.

## Release build (APK / AAB)

See [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md) section 4. Release signing comes from
`plugins/withReleaseSigning.js`, which reads the keystore settings from `~/.gradle/gradle.properties`
(never from the project) and stops a release build if they are missing instead of signing with the
debug key.

## Before a production release

- Replace the default Expo icon and splash images in `assets/`.
- Confirm the Android package name (`com.navisync.worker` in `app.json`); it cannot change after
  publishing to Google Play.
- Set `EXPO_PUBLIC_API_URL` to the production **https** address; release builds refuse plain http.
