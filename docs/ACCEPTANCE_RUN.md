# Acceptance run: the 28 tests (Phase 10)

The brief: *"Do not mark tests as passed unless they have actually been executed."* Each test therefore has
two parts:

- **Server evidence:** automated, against the real API and a real PostgreSQL database (throwaway test
  database, records created through the API). Executed on 2026-12-05 on the development PC:
  `backend/tests/test_acceptance.py::test_acceptance_scenario` (one connected scenario, each step marked
  with its test number) plus the module tests named below. Result: **54 of 54 backend tests passed**;
  mobile unit tests **94 of 94 passed**.
- **Device run:** on an Android phone with a release or development build, against a running backend.
  **Not run yet**: this PC has no Android SDK or JDK, and the run needs a phone. Fill in the last two
  columns when it is done.

A test counts as **passed** only when its device run is recorded as passed. "Admin Website" steps use the
backend's admin endpoints (the portal is deferred, as approved in the plan).

| # | Test | Server evidence (executed 2026-12-05) | Device run: how | Device result | Evidence |
|---|---|---|---|---|---|
| 1 | Administrator creates a worker in the Admin Website | Passed: `test_acceptance_scenario` (AT1), `test_admin_onboards_worker_end_to_end` (via `/admin/workers`) | Admin creates the worker in `/docs` | Not run | |
| 2 | Worker logs into the Android application | Passed: login with admin-issued password and forced change (AT2, `test_forced_password_change_flow`) | Sign in on the phone, set a new password | Not run | |
| 3 | Worker sees their actual profile and assigned site | Passed: `/worker/me` (AT3) | Home and Profile show the real name, site, supervisor | Not run | |
| 4 | Supervisor creates a work order | Passed (AT4, `test_full_lifecycle_with_supervisor_review`) | Supervisor creates it in `/docs` | Not run | |
| 5 | Worker receives the work order | Passed: listed and notified (AT5) | Appears in My Tasks; notification shown | Not run | |
| 6 | Worker opens the task | Passed: detail returned (AT6) | Open it on the phone | Not run | |
| 7 | Worker checks in | Passed (AT7, `test_full_shift_lifecycle_visible_to_supervisor`) | Check in on Home | Not run | |
| 8 | The Admin Website reflects the check-in | Passed: `/manage/shifts` shows it (AT8) | Supervisor sees it in `/docs` | Not run | |
| 9 | Worker accesses an authorised map | Passed: published map in the site bundle (AT9, `test_map_upload_is_validated_and_versioned`) | Navigate tab shows the site map | Not run | |
| 10 | Worker scans a registered checkpoint | Passed: signed QR token accepted (AT10, `test_checkpoint_codes_scans_and_restricted_zones`) | Scan a printed label with the camera | Not run | |
| 11 | Worker completes an inspection | Passed (AT11, `test_assigned_inspection_lifecycle`) | Complete a checklist on the phone | Not run | |
| 12 | Worker captures actual photographic evidence | Passed for the upload: checksummed file attached (AT12, `test_file_upload_checks_and_scoped_download`) | Take a photo with the phone camera | Not run | |
| 13 | Worker submits a defect report | Passed (AT13, `test_defect_report_with_photo_follow_up_and_notifications`) | Report a defect with a photo | Not run | |
| 14 | The Admin Website displays the report | Passed: `/manage/defects` lists it (AT14) | Supervisor sees it in `/docs` | Not run | |
| 15 | Supervisor assigns the issue for maintenance | Passed: ACTION_ASSIGNED with owner (AT15) | Supervisor assigns in `/docs` | Not run | |
| 16 | The worker receives the relevant update | Passed: status visible, DEFECT_UPDATED notification (AT16) | Notification and report status on the phone | Not run | |
| 17 | Internet connectivity is disabled | Not applicable to the server | Airplane mode (OFFLINE_TEST_PLAN O1) | Not run | |
| 18 | Worker can access previously downloaded authorised work information | Not applicable to the server; mobile cache logic unit-tested | O1: screens show saved copies with their age | Not run | |
| 19 | Worker can save an offline inspection or defect report | Server accepts a late record with its phone time (AT17–21) | O2, O3 | Not run | |
| 20 | Internet connectivity is restored | Not applicable to the server | O4 | Not run | |
| 21 | Pending records synchronise successfully | Passed: late record accepted in order (AT17–21); sync engine unit tests | O4, O6, O10 | Not run | |
| 22 | Duplicate events are prevented | Passed: replays return `replayed: true`, applied once (AT22, `test_replaying_an_event_never_records_it_twice`, `test_offline_action_replay_and_conflict`) | O5 | Not run | |
| 23 | Failed synchronisations remain visible and recoverable | Passed: refusal carries a reason (AT23); conflicts kept (`test_conflicting_change_is_kept_resolved_and_reported_back`); Sync centre logic unit-tested | O7, O8, O9 | Not run | |
| 24 | An authorised safety alert reaches the worker | Passed: alert listed and notified (AT24, `test_evacuation_alert_shows_who_is_unaccounted_for`) | S10 | Not run | |
| 25 | An SOS event is acknowledged by the backend when connectivity permits | Passed: SOS raised earlier, accepted, responder reply seen by worker (AT25, `test_trapped_sos_reaches_responders_at_once_and_their_reply_reaches_the_worker`) | S1, S2, S4 | Not run | |
| 26 | An offline SOS is clearly marked as not yet delivered | Phone wording unit-tested (`mobile/tests/safety.test.ts`: never "delivered" before the server confirms; SOS stays waiting on network failure in `syncEngine.test.ts`) | S3 | Not run | |
| 27 | An unauthorised worker cannot access restricted records | Passed: other worker 404, worker 403 on manage/admin, other organisation 404 (AT27, `test_organisations_are_isolated`, `test_workers_cannot_review_or_see_others_work`) | Second worker tries the first worker's records | Not run | |
| 28 | The application does not display fabricated operational information | Passed server side: a new organisation has no work orders, checklists, defect options, map or alerts (AT28, `test_nothing_is_preconfigured_and_admin_config_is_admin_only`) | Fresh install, new organisation: every screen shows an honest empty state | Not run | |

## Also before go-live

- Offline tests O1–O13 and safety tests S1–S10: `docs/OFFLINE_TEST_PLAN.md` (none run yet).
- Release APK/AAB build: `docs/DEPLOYMENT.md` section 4 (not built yet: needs Android Studio on the build PC).
  The generated Android project was checked on 2026-12-05 with `expo prebuild`: release signing config,
  shift safety service (`specialUse`) and its permissions are present.
