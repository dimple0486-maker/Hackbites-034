# Offline test plan (Phase 8)

These tests need a real Android phone with a development build, the backend running on the same
network, and an administrator and supervisor signed in on a computer (`/docs`). **None of them has
been run yet.** Record each result honestly: Passed, Failed (with what happened) or Not run.

Use your organisation's real setup (sites, workers, checklists, checkpoints). Nothing here asks you
to create sample data; use records you would create anyway, or a test organisation you remove after.

How to go offline: switch on airplane mode (and check Wi-Fi is off). To make only the server
unreachable, stop the backend instead.

| # | Steps | Expected | Result |
|---|---|---|---|
| O1 | Online, sign in. Open Tasks, Navigate (each site), Report. Then go offline and kill the app. Reopen it. | Opens without the server. Every screen shows its saved copy with its age ("Saved copy from …"). Nothing invented, no blank errors. | |
| O2 | Offline: check in, start a work order, add a note, put it on hold. | Each action is shown at once, marked "on this device, not yet confirmed". Sync centre counts them as Waiting. | |
| O3 | Offline: report a defect with two photos; save progress on an inspection with a photo; scan a checkpoint. | All saved. Photo uploads are listed before the records that use them in Latest records. | |
| O4 | Go online with the app open. Wait up to a minute without touching anything. | Everything uploads in the order it was made and becomes "Confirmed by server". Server records show the phone's times, not the upload time. | |
| O5 | Offline: make one work-order action. Turn airplane mode off and on repeatedly during upload (or stop the backend mid-upload). | No record is lost or applied twice. The server shows the action once (replays are harmless). | |
| O6 | Kill the app while it shows "Uploading", reopen online. | The record is sent again and confirmed once. | |
| O7 | Worker offline: acknowledge a work order. Meanwhile the supervisor cancels it in `/docs`. Worker goes online. | The worker's record becomes "Needs review" with the server's reason; the supervisor is notified; `/manage/sync-conflicts` shows the worker's change exactly as made. Nothing was applied. | |
| O8 | Supervisor resolves the conflict from O7 (DISCARDED with a note). Worker opens the Sync centre online. | The record shows the supervisor's decision and note; the worker gets a notification; "Remove from queue" removes it locally after confirmation. | |
| O9 | Make a record the server refuses (e.g. scan a checkpoint the admin has just withdrawn, phone offline while it is withdrawn). Go online. | Record is "Failed" with the server's reason; later records still upload. "Try again" resends it; "Remove from queue" asks first and then keeps it only as history. | |
| O10 | Stop the backend (phone online). Make a record. Watch the Sync centre for ~5 minutes. Start the backend. | Retries happen with increasing gaps (about 30 s, 1, 2, 4 min); nothing is marked failed for a server outage. Upload completes after the backend returns, at the latest on the next retry or when the app is brought to the front. | |
| O11 | With records waiting, sign out. | A warning says records are waiting. After signing out and in again as the same worker, they upload. Another worker signing in on the same phone does not see or send them. | |
| O12 | Phone clock set 2 days ahead, make a record, go online. | The server refuses it with a clear message about the phone's clock; it is kept as Failed, not lost. | |
| O13 | Leave the phone offline for more than 15 minutes while the access token expires, then go online. | Records upload after a silent token refresh; the worker is not signed out. | |

When all are recorded, keep this file (with results) as the evidence for Phase 10's acceptance run.

## Phase 9: safety tests (not run yet)

Needs: a worker phone (development build), a second phone or tablet signed in as a safety officer or
supervisor with the app open, the backend running with the monitor on (`NAVISYNC_MONITOR_INTERVAL_S=60`),
and a real site with `emergency_phone` set. Tell the site's control room before testing so a test SOS is
not mistaken for a real one.

| # | Steps | Expected | Result |
|---|---|---|---|
| S1 | Worker online, on shift: scan a checkpoint, choose Trapped, 3 people, hold SOS for 2 s. | Within ~20 s the responder's phone vibrates and shows "SOS Trapped: <name> +2" with the checkpoint. The worker's card says "Delivered, no reply yet". | |
| S2 | Responder replies "Team entering from portal B" in the console. | Worker's card changes to "Received by <responder>" with the message within ~15 s. | |
| S3 | Worker in airplane mode: hold SOS. | Card says "Saved on this phone. NOT delivered yet: nobody knows", with Call and Text buttons; the phone vibrates (self-check alarm "NOT been delivered"). Never shown as delivered. | |
| S4 | From S3, turn airplane mode off. | SOS is sent before other waiting records within ~15 s; responder notification says how many minutes it waited on the phone. | |
| S5 | Tap Text SOS and Call. | Messages app opens with the site number and an SOS text with name, site and last position; dialler opens with the number. | |
| S6 | Worker on shift, then airplane mode for 12 minutes (app in background, screen off). | Worker's phone vibrates after ~10 min. Responders get "No contact: <name>" after ~11–12 min. Turning airplane mode off clears it within ~5 min. | |
| S7 | Battery under 15 % and unplugged, on shift. | Phone alarm "Battery low", responders get "Low phone battery" within 5 min; plugging in clears it. | |
| S8 | Check in; lock the phone for 30 minutes. | The "NAVI-SYNC: on shift" notification stays; `/manage/worker-contact` shows heartbeats every ~5 min. Check out: notification disappears. | |
| S9 | Register a device; report `power_source=BATTERY` with curl; then stop reporting for 3× the interval. | "Power failure" alarm immediately; then "Equipment not reporting"; both clear when it reports MAINS again. | |
| S10 | Responder sends an evacuation alert to the site. | Worker sees "EVACUATE: …" above any screen with vibration; answers I am safe; board shows `unaccounted` falling to 0. | |
