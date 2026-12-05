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
- Local SQLite database with the offline event queue (outbox) table, ready for later modules.

**Not built yet, and stated as such in the app:** shifts, work orders, maps/navigation, reporting,
safety/SOS. The Safety tab says plainly that SOS is not available. Nothing shows sample data.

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

## Before a production release

- Replace the default Expo icon and splash images in `assets/`.
- Confirm the Android package name (`com.navisync.worker` in `app.json`); it cannot change after
  publishing to Google Play.
- Set `EXPO_PUBLIC_API_URL` to the production **https** address; release builds refuse plain http.
