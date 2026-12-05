"""Phase 9: SOS (including trapped workers), safety alerts and evacuations, heartbeats and equipment alarms."""

from datetime import timedelta

from app.core.security import utcnow
from app.models import Role
from app.services.health import run_checks
from tests.conftest import bearer, make_user
from tests.team import build_team, new_id, now_iso
from tests.test_maps import X0, Y0, _org


async def _responders(client, db, t):
    so = await make_user(db, await _org(db, t), "SO1", role=Role.SAFETY_OFFICER)
    return await bearer(client, so)


async def _check_in(client, t, headers):
    ev = {"event_id": new_id(), "type": "CHECK_IN", "site_id": t.site["id"], "device_recorded_at": now_iso()}
    r = await client.post("/shifts/events", headers=headers, json=ev)
    assert r.status_code == 200, r.text
    return ev["event_id"]


def _cats(notes, category):
    return [n for n in notes if n["category"] == category]


async def _notes(client, h):
    return (await client.get("/worker/notifications", headers=h)).json()["data"]


async def test_trapped_sos_reaches_responders_at_once_and_their_reply_reaches_the_worker(client, db):
    t = await build_team(client, db)
    h_so = await _responders(client, db, t)
    sid = t.site["id"]
    assert (await client.patch(f"/admin/sites/{sid}", headers=t.h_admin,
                               json={"emergency_phone": "call the gate"})).status_code == 400
    r = await client.patch(f"/admin/sites/{sid}", headers=t.h_admin, json={"emergency_phone": "+91 80 1234 5678"})
    assert r.json()["emergency_phone"] == "+91 80 1234 5678"
    me = (await client.get("/worker/me", headers=t.h_worker)).json()
    assert me["sites"][0]["emergency_phone"] == "+91 80 1234 5678"  # the phone keeps it for offline calls

    cp = (await client.post(f"/admin/sites/{sid}/checkpoints", headers=t.h_admin,
                            json={"code": "T-3", "name": "Tunnel 3 face", "latitude": Y0, "longitude": X0})).json()
    sos = {"id": new_id(), "kind": "TRAPPED", "people_count": 3, "note": "Roof fall behind us, air OK",
           "site_id": sid, "checkpoint_id": cp["id"],
           "position": {"source": "CHECKPOINT", "latitude": Y0, "longitude": X0, "recorded_at": now_iso(-20)},
           "device_recorded_at": now_iso(-6)}  # raised offline 6 minutes ago, delivered now
    r = await client.post("/emergencies/sos", headers=t.h_worker, json=sos)
    assert r.status_code == 201, r.text
    e = r.json()
    assert (e["status"], e["number"], e["people_count"]) == ("OPEN", "SOS-000001", 3)
    assert (e["checkpoint_code"], e["site_emergency_phone"]) == ("T-3", "+91 80 1234 5678")

    # Retried sends are the same SOS; another user cannot reuse the id.
    r = await client.post("/emergencies/sos", headers=t.h_worker, json=sos)
    assert r.status_code == 200 and r.json()["replayed"] is True and r.json()["id"] == e["id"]
    assert (await client.post("/emergencies/sos", headers=t.h_other, json=sos)).status_code == 409

    # Safety officer, administrator and the worker's supervisor are each told once, with where and how late.
    for h in (h_so, t.h_admin, t.h_sup):
        got = _cats(await _notes(client, h), "EMERGENCY_SOS")
        assert len(got) == 1
        assert "trapped" in got[0]["title"] and "and 2 others" in got[0]["title"]
        assert "checkpoint T-3" in got[0]["body"] and "6 min before it reached the server" in got[0]["body"]
    assert _cats(await _notes(client, t.h_other), "EMERGENCY_SOS") == []

    # A wrong phone clock never stops an SOS.
    clock = {**sos, "id": new_id(), "kind": "INJURY", "people_count": 1, "checkpoint_id": None,
             "position": {"source": "NONE"}, "device_recorded_at": now_iso(2 * 24 * 60)}
    r = await client.post("/emergencies/sos", headers=t.h_worker, json=clock)
    assert r.status_code == 201 and r.json()["device_clock_suspect"] is True

    assert (await client.get("/manage/safety-console", headers=t.h_worker)).status_code == 403
    console = (await client.get("/manage/safety-console", headers=h_so)).json()
    assert [x["kind"] for x in console["emergencies"]] == ["INJURY", "TRAPPED"]  # both open, newest first

    # The worker cannot answer their own SOS; a responder can, and the worker sees the reply.
    r = await client.post(f"/manage/emergencies/{e['id']}/respond", headers=t.h_sup,
                          json={"message": "Rescue team entering from portal B. Stay at T-3."})
    assert r.status_code == 200 and r.json()["status"] == "ACKNOWLEDGED"
    assert r.json()["acknowledged_by"] == "Test user S1"
    worker_notes = _cats(await _notes(client, t.h_worker), "EMERGENCY_RESPONSE")
    assert "portal B" in worker_notes[0]["body"]
    mine = (await client.get("/emergencies/mine", headers=t.h_worker)).json()
    trapped = next(x for x in mine if x["id"] == e["id"])
    assert trapped["response_message"].startswith("Rescue team") and trapped["events"][-1]["type"] == "RESPONSE"

    upd = {"event_id": new_id(), "people_count": 2, "note": "One got out", "device_recorded_at": now_iso()}
    r = await client.post(f"/emergencies/{e['id']}/updates", headers=t.h_worker, json=upd)
    assert r.json()["people_count"] == 2
    assert (await client.post(f"/emergencies/{e['id']}/updates", headers=t.h_worker, json=upd)).json()["replayed"]
    assert len(_cats(await _notes(client, h_so), "EMERGENCY_UPDATE")) == 1

    r = await client.post(f"/manage/emergencies/{e['id']}/resolve", headers=h_so, json={"note": "All three out, checked by medic"})
    assert r.json()["status"] == "RESOLVED" and r.json()["closed_by"] == "Test user SO1"
    assert (await client.post(f"/manage/emergencies/{e['id']}/resolve", headers=h_so,
                              json={"note": "x"})).status_code == 409

    # The worker withdraws the other one; responders are told.
    cancel = {"event_id": new_id(), "note": "Twisted ankle only, walked out", "device_recorded_at": now_iso()}
    clock_id = next(x["id"] for x in mine if x["kind"] == "INJURY")
    assert (await client.post(f"/emergencies/{clock_id}/cancel", headers=t.h_worker, json=cancel)).json()["status"] == "CANCELLED"
    assert (await client.get("/manage/emergencies", headers=h_so)).json() == []
    assert len((await client.get("/manage/emergencies?active=false", headers=h_so)).json()) == 2

    other = await build_team(client, db, "ORGB")
    assert (await client.get(f"/manage/emergencies/{e['id']}", headers=other.h_sup)).status_code == 404
    assert (await client.post(f"/emergencies/{e['id']}/cancel", headers=t.h_other, json={**cancel, "event_id": new_id()})).status_code == 404


async def test_evacuation_alert_shows_who_is_unaccounted_for(client, db):
    t = await build_team(client, db)
    await _check_in(client, t, t.h_worker)  # W1 is on site; W2 is assigned but not on shift
    body = {"site_id": t.site["id"], "severity": "CRITICAL", "title": "Gas alarm in tunnel 2",
            "body": "Leave by the nearest exit.", "is_evacuation": True}
    assert (await client.post("/manage/safety-alerts", headers=t.h_sup, json=body)).status_code == 400
    r = await client.post("/manage/safety-alerts", headers=t.h_sup, json={**body, "assembly_point": "Main gate"})
    assert r.status_code == 201, r.text
    alert = r.json()
    for h in (t.h_worker, t.h_other):
        n = _cats(await _notes(client, h), "SAFETY_ALERT")
        assert n[0]["title"] == "EVACUATE: Gas alarm in tunnel 2" and "Main gate" in n[0]["body"]
    other_site = (await client.post("/manage/safety-alerts", headers=t.h_sup, json={
        "site_id": t.site2["id"], "severity": "INFO", "title": "Site two only", "body": "x"})).json()

    seen = (await client.get("/safety/alerts", headers=t.h_worker)).json()
    assert [a["id"] for a in seen] == [alert["id"]] and seen[0]["my_response"] is None
    board = (await client.get(f"/manage/safety-alerts/{alert['id']}/board", headers=t.h_sup)).json()
    assert board["unaccounted"] == 1 and board["rows"][0]["status"] is None
    assert board["rows"][0]["worker"]["employee_id"] == "W1"

    help_ = {"id": new_id(), "status": "NEED_HELP", "note": "Leg trapped", "device_recorded_at": now_iso()}
    assert (await client.post(f"/safety/alerts/{alert['id']}/responses", headers=t.h_worker, json=help_)).json()["replayed"] is False
    assert (await client.post(f"/safety/alerts/{alert['id']}/responses", headers=t.h_worker, json=help_)).json()["replayed"] is True
    assert "NEEDS HELP" in _cats(await _notes(client, t.h_sup), "EMERGENCY_UPDATE")[0]["title"]
    board = (await client.get(f"/manage/safety-alerts/{alert['id']}/board", headers=t.h_sup)).json()
    assert board["rows"][0]["status"] == "NEED_HELP" and board["unaccounted"] == 1

    safe = {"id": new_id(), "status": "SAFE", "device_recorded_at": now_iso(1)}
    await client.post(f"/safety/alerts/{alert['id']}/responses", headers=t.h_worker, json=safe)
    board = (await client.get(f"/manage/safety-alerts/{alert['id']}/board", headers=t.h_sup)).json()
    assert board["unaccounted"] == 0 and board["alert"]["response_counts"]["SAFE"] == 1
    assert (await client.get("/safety/alerts", headers=t.h_worker)).json()[0]["my_response"]["status"] == "SAFE"
    # Not assigned to site two: cannot see or answer its alert.
    r = await client.post(f"/safety/alerts/{other_site['id']}/responses", headers=t.h_worker,
                          json={**safe, "id": new_id()})
    assert r.status_code == 404

    assert (await client.post(f"/manage/safety-alerts/{alert['id']}/end", headers=t.h_sup,
                              json={"note": "Gas cleared, all accounted for"})).json()["ended_by"] == "Test user S1"
    assert (await client.post(f"/manage/safety-alerts/{alert['id']}/end", headers=t.h_sup,
                              json={"note": "x"})).status_code == 409
    assert [a["id"] for a in (await client.get("/manage/safety-alerts", headers=t.h_sup)).json()] == [other_site["id"]]


async def test_silent_phone_on_shift_raises_an_alarm_that_clears_when_it_reports(client, db, settings):
    t = await build_team(client, db)
    h_so = await _responders(client, db, t)
    shift_id = await _check_in(client, t, t.h_worker)
    beat = {"shift_id": shift_id, "battery_level": 0.8, "charging": False, "network": "CELLULAR",
            "pending_uploads": 0, "device_recorded_at": now_iso()}
    r = await client.post("/safety/heartbeat", headers=t.h_worker, json=beat)
    assert r.json()["interval_s"] == 300

    now = utcnow()
    assert (await run_checks(db, settings, now + timedelta(minutes=5)))["raised"] == 0
    result = await run_checks(db, settings, now + timedelta(minutes=12))
    assert result["raised"] == 1
    assert (await run_checks(db, settings, now + timedelta(minutes=13)))["raised"] == 0  # no duplicates
    alarms = (await client.get("/manage/health-alarms", headers=h_so)).json()
    assert [(a["kind"], a["subject_name"]) for a in alarms] == [("WORKER_CONTACT_LOST", "Test user W1")]
    assert "Battery was 80%" in alarms[0]["message"]
    for h in (h_so, t.h_admin, t.h_sup):
        assert len(_cats(await _notes(client, h), "HEALTH_ALARM")) == 1
    assert _cats(await _notes(client, t.h_worker), "HEALTH_ALARM") == []

    r = await client.post(f"/manage/health-alarms/{alarms[0]['id']}/acknowledge", headers=t.h_sup,
                          json={"note": "Calling team lead on radio"})
    assert r.json()["acknowledged_by"] == "Test user S1" and r.json()["cleared_at"] is None

    # The phone reports again: cleared at once. A low, uncharged battery raises its own alarm at once.
    await client.post("/safety/heartbeat", headers=t.h_worker, json={**beat, "battery_level": 0.1})
    open_ = (await client.get("/manage/health-alarms", headers=h_so)).json()
    assert [a["kind"] for a in open_] == ["WORKER_LOW_BATTERY"]
    closed = (await client.get("/manage/health-alarms?open=false", headers=h_so)).json()
    assert any(a["kind"] == "WORKER_CONTACT_LOST" and a["clear_reason"] == "The phone reported again" for a in closed)
    await client.post("/safety/heartbeat", headers=t.h_worker, json={**beat, "battery_level": 0.11, "charging": True})
    assert (await client.get("/manage/health-alarms", headers=h_so)).json() == []

    contact = (await client.get("/manage/worker-contact", headers=h_so)).json()
    assert contact[0]["worker"]["employee_id"] == "W1" and contact[0]["contact_lost"] is False
    assert contact[0]["network"] == "CELLULAR"

    # A worker who checked in but whose phone never sent a heartbeat is also caught.
    await _check_in(client, t, t.h_other)
    await run_checks(db, settings, utcnow() + timedelta(minutes=12))
    lost = (await client.get("/manage/health-alarms", headers=h_so)).json()
    w2 = next(a for a in lost if a["subject_name"] == "Test user W2")
    assert "No report from the phone since the check-in" in w2["message"]

    # Ending the shift clears that worker's alarms on the next pass.
    out = {"event_id": new_id(), "type": "CHECK_OUT", "shift_id": shift_id, "device_recorded_at": now_iso()}
    assert (await client.post("/shifts/events", headers=t.h_worker, json=out)).status_code == 200
    await run_checks(db, settings, utcnow() + timedelta(minutes=12))
    names = {a["subject_name"] for a in (await client.get("/manage/health-alarms", headers=h_so)).json()}
    assert names == {"Test user W2"}


async def test_site_equipment_power_failure_fault_and_silence_raise_alarms(client, db, settings):
    t = await build_team(client, db)
    h_so = await _responders(client, db, t)
    body = {"site_id": t.site["id"], "name": "Tunnel 2 leaky-feeder repeater", "kind": "RADIO_REPEATER",
            "location_note": "Chainage 450 m", "expected_interval_s": 60}
    assert (await client.post("/admin/monitored-devices", headers=t.h_sup, json=body)).status_code == 403
    r = await client.post("/admin/monitored-devices", headers=t.h_admin, json=body)
    assert r.status_code == 201, r.text
    dev, token = r.json()["device"], r.json()["token"]

    async def report(tok, **kw):
        return await client.post("/devices/telemetry", headers={"X-Device-Token": tok} if tok else {},
                                 json={"ok": True, "power_source": "MAINS", **kw})

    assert (await report(None)).status_code == 401
    assert (await report(dev["id"] + ".wrong")).status_code == 401
    assert (await report(token)).json()["next_report_within_s"] == 60

    async def open_kinds():
        return sorted(a["kind"] for a in (await client.get("/manage/health-alarms", headers=h_so)).json())

    await report(token, power_source="BATTERY", battery_pct=64)
    assert await open_kinds() == ["DEVICE_ON_BATTERY"]
    n = _cats(await _notes(client, h_so), "HEALTH_ALARM")
    assert "Power failure" in n[0]["title"] and "64%" in n[0]["body"] and "Chainage 450 m" in n[0]["body"]
    await report(token, ok=False, power_source="BATTERY", detail="Amplifier 2 no output")
    assert await open_kinds() == ["DEVICE_FAULT", "DEVICE_ON_BATTERY"]
    await report(token)
    assert await open_kinds() == []

    assert (await run_checks(db, settings, utcnow() + timedelta(minutes=3)))["raised"] == 1
    assert await open_kinds() == ["DEVICE_OFFLINE"]
    await report(token)
    assert await open_kinds() == []

    new_token = (await client.post(f"/admin/monitored-devices/{dev['id']}/token", headers=t.h_admin)).json()["token"]
    assert (await report(token)).status_code == 401 and (await report(new_token)).status_code == 200

    await run_checks(db, settings, utcnow() + timedelta(minutes=3))
    assert await open_kinds() == ["DEVICE_OFFLINE"]
    await client.patch(f"/admin/monitored-devices/{dev['id']}", headers=t.h_admin, json={"active": False})
    await run_checks(db, settings, utcnow() + timedelta(minutes=3))
    assert await open_kinds() == []
    assert (await report(new_token)).status_code == 403
