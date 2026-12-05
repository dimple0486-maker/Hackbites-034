# Deploying NAVI-SYNC

For the person who installs and runs NAVI-SYNC for an organisation: an IT administrator comfortable with
a server, PostgreSQL and Android Studio. Development setup is in `backend/README.md` and `mobile/README.md`;
this document covers a real deployment.

NAVI-SYNC is **not a certified safety system**. Deploy it alongside the site's own alarms, radio and
muster procedures, never instead of them, and tell workers so.

## 1. What you need

| Item | Notes |
|---|---|
| A server (Linux or Windows) reachable by the phones | On the site network, or on the internet. Phones underground will only reach it where there is Wi-Fi or mobile signal. |
| PostgreSQL 17 | A dedicated database and role. PostGIS is **not** required. |
| Python 3.13 | For the API. |
| A domain name and a TLS certificate | **Release builds of the app refuse plain `http://`.** Use a reverse proxy (Caddy, nginx, IIS) in front of the API. |
| Backups | Of the database **and** the uploaded-photos folder (`NAVISYNC_FILE_STORAGE_DIR`). |
| For the app: Android Studio (includes the Android SDK and JDK 17) | On the PC that builds the APK/AAB. Not installed on the development PC yet. |
| An upload keystore | Created once, kept safe, never committed (section 4.2). |

Not included yet (stated honestly in the app): push notifications (needs a Firebase project), an admin
website (administrators use `/docs` in development or the API directly), and a background basemap.

## 2. Backend

### 2.1 Install

```bash
git clone https://github.com/dimple0486-maker/Hackbites-034.git navi-sync
cd navi-sync/backend
python -m venv .venv
.venv/bin/python -m pip install .          # Windows: .venv\Scripts\python.exe -m pip install .
```

Create the database role and database (as the PostgreSQL superuser, with a strong password you choose):

```sql
CREATE ROLE navisync LOGIN PASSWORD '<strong password>';
CREATE DATABASE navisync OWNER navisync;
```

### 2.2 Configure

Copy `.env.example` to `.env` (or set the same variables in the service manager) and set at least:

| Variable | Value |
|---|---|
| `NAVISYNC_ENVIRONMENT` | `production` (turns off `/docs` and `/openapi.json`) |
| `NAVISYNC_DATABASE_URL` | `postgresql+asyncpg://navisync:<password>@<host>:5432/navisync` |
| `NAVISYNC_JWT_SECRET` | 48+ random characters: `python -c "import secrets; print(secrets.token_urlsafe(48))"` |
| `NAVISYNC_CHECKPOINT_KEY` | Another, different random value. Changing it later invalidates every printed checkpoint QR code. |
| `NAVISYNC_FILE_STORAGE_DIR` | An absolute path on a backed-up disk (not inside OneDrive or the code folder). |
| `NAVISYNC_MONITOR_INTERVAL_S` | `60` (the health monitor that raises "no contact" and equipment alarms). Do not set 0 in production. |

Keep `.env` readable only by the service account. Never commit it.

### 2.3 Create the schema and the first administrator

```bash
.venv/bin/alembic upgrade head
.venv/bin/navi-sync create-organisation --code <CODE> --name "<Organisation name>"
.venv/bin/navi-sync create-admin --org-code <CODE> --employee-id <ID> --full-name "<Name>"
```

`create-admin` prints a one-time temporary password; give it to the administrator in person. Nothing else
is created: sites, workers, checklists, defect categories, maps and checkpoints are entered by authorised
people afterwards. No sample data exists.

### 2.4 Run

```bash
.venv/bin/uvicorn app.asgi:app --host 127.0.0.1 --port 8000 --workers 2 \
    --proxy-headers --forwarded-allow-ips 127.0.0.1
```

- Run it as a service (systemd on Linux; NSSM or a scheduled task on Windows) that restarts on failure.
- `--proxy-headers` makes the audit log record the phone's address instead of the proxy's.
- Several workers are safe: the health monitor runs in each, but a PostgreSQL advisory lock lets only one
  do each pass.
- Check it: `curl https://<your domain>/api/v1/health` should return `{"status":"ok","database":"ok",...}`.

### 2.5 HTTPS reverse proxy (example: Caddy)

```
navisync.example.org {
    reverse_proxy 127.0.0.1:8000
    request_body {
        max_size 12MB
    }
}
```

Caddy obtains and renews the certificate itself. Keep `max_size` slightly above `NAVISYNC_MAX_UPLOAD_BYTES`.

### 2.6 Upgrades

```bash
git pull
.venv/bin/python -m pip install .
.venv/bin/alembic upgrade head        # back up the database first
# restart the service
```

Install the matching app version on phones afterwards (section 4). Phones keep their unsent records across
an app update.

### 2.7 Backups and restore

- Database: `pg_dump -Fc navisync > navisync-YYYYMMDD.dump` at least daily; keep copies off the server.
- Photos: copy `NAVISYNC_FILE_STORAGE_DIR` on the same schedule.
- Test a restore (`pg_restore -d <empty db> navisync-...dump`, copy the photos back) before go-live.

### 2.8 Site equipment health (optional)

To be alerted when a repeater, gateway or power supply fails, register each device with
`POST /api/v1/admin/monitored-devices` and configure the device (or a script beside it) to call
`POST /api/v1/devices/telemetry` with its `X-Device-Token` every `expected_interval_s`. Example script line:

```bash
curl -s -X POST https://navisync.example.org/api/v1/devices/telemetry \
  -H "X-Device-Token: $NAVISYNC_DEVICE_TOKEN" -H "Content-Type: application/json" \
  -d '{"ok": true, "power_source": "MAINS"}'
```

Report `"power_source": "BATTERY"` when the device is on backup power and `"ok": false` with a `detail` on
a fault. NAVI-SYNC does not talk to equipment itself.

## 3. Before go-live: organisation data

Through the API (an admin website is not built yet), an administrator enters:

1. Sites (with `emergency_phone`, the number the app offers to call or text when it cannot reach the server), zones and restricted zones.
2. Departments, teams, supervisors, safety officers and workers; site assignments and zone authorisations.
3. Checklist templates, defect categories and severity levels.
4. Each site's authorised map (GeoJSON) and checkpoints; print the checkpoint QR labels and fix them at the surveyed points.
5. Monitored equipment, if used.

## 4. Android app

### 4.1 One-time setup on the build PC

1. Install **Android Studio**; during setup install the Android SDK. It bundles JDK 17.
2. Set `ANDROID_HOME` to the SDK folder (usually `%LOCALAPPDATA%\Android\Sdk`) and add
   `%ANDROID_HOME%\platform-tools` to `PATH`. Set `JAVA_HOME` to Android Studio's `jbr` folder.
3. In `mobile/`, run `npm install`.

### 4.2 Upload keystore (once; keep it safe)

```powershell
& "$env:JAVA_HOME\bin\keytool.exe" -genkeypair -v -storetype PKCS12 -keystore C:\keys\navisync-upload.jks `
  -alias navisync-upload -keyalg RSA -keysize 2048 -validity 10000
```

Then put these lines in `%USERPROFILE%\.gradle\gradle.properties` (not in the project):

```
NAVISYNC_UPLOAD_STORE_FILE=C:/keys/navisync-upload.jks
NAVISYNC_UPLOAD_STORE_PASSWORD=<store password>
NAVISYNC_UPLOAD_KEY_ALIAS=navisync-upload
NAVISYNC_UPLOAD_KEY_PASSWORD=<key password>
```

Losing this keystore means existing installs cannot be updated: back it up somewhere safe. A release build
without these settings stops with an error rather than signing with the public debug key.

### 4.3 Build

```powershell
cd C:\dev\navi-sync\mobile
# The production server address, over HTTPS (release builds refuse http):
$env:EXPO_PUBLIC_API_URL = "https://navisync.example.org"
npx expo prebuild --platform android --clean
cd android
.\gradlew.bat assembleRelease     # APK, for installing directly: app\build\outputs\apk\release\app-release.apk
.\gradlew.bat bundleRelease       # AAB, for Google Play: app\build\outputs\bundle\release\app-release.aab
```

Before each release, raise `expo.version` and `expo.android.versionCode` in `app.json`.

### 4.4 Install on phones

- APK: `adb install -r app-release.apk`, or copy it to the phone and allow installation from that source.
- Managed devices: distribute the APK through your MDM.
- Google Play (optional): upload the AAB. The shift safety service uses the `specialUse` foreground-service
  type, which needs a written justification in the Play Console's foreground-service declaration.

On each phone, at first use: allow notifications (the shift safety notification), camera, and location if
GPS is wanted, and **exclude NAVI-SYNC from battery optimisation** (Settings → Apps → NAVI-SYNC → Battery →
Unrestricted), otherwise some phones stop the shift safety service.

### 4.5 Branding still to supply

The icon and splash images in `mobile/assets/` are Expo's defaults. Replace them with images the
organisation is entitled to use before distributing the app.

## 5. Acceptance

Run the 28 acceptance tests and the device test plans before go-live and record the results in
`docs/ACCEPTANCE_RUN.md` and `docs/OFFLINE_TEST_PLAN.md`. Do not mark a test passed unless it was run.
