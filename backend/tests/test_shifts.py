from tests.team import build_team, new_id, now_iso


def _event(type_, **kw):
    return {"event_id": new_id(), "type": type_, "device_recorded_at": now_iso(), **kw}


async def test_full_shift_lifecycle_visible_to_supervisor(client, db):
    t = await build_team(client, db)
    assert (await client.get("/shifts/current", headers=t.h_worker)).json() == {"shift": None}

    check_in = _event("CHECK_IN", site_id=t.site["id"])
    r = await client.post("/shifts/events", headers=t.h_worker, json=check_in)
    assert r.status_code == 200, r.text
    shift = r.json()["shift"]
    assert shift["id"] == check_in["event_id"]  # the device can reference the shift before syncing
    assert shift["status"] == "ACTIVE" and shift["site"]["code"] == "S1"
    assert shift["events"][0]["position_source"] == "NONE"

    # Acceptance test 8: the supervisor sees the check-in.
    live = (await client.get("/manage/shifts", headers=t.h_sup)).json()
    assert [s["user"]["employee_id"] for s in live] == ["W1"]

    for type_, expected in [("BREAK_START", "ON_BREAK"), ("BREAK_END", "ACTIVE"), ("CHECK_OUT", "ENDED")]:
        r = await client.post("/shifts/events", headers=t.h_worker, json=_event(type_, shift_id=shift["id"]))
        assert r.status_code == 200, r.text
        assert r.json()["shift"]["status"] == expected

    assert (await client.get("/shifts/current", headers=t.h_worker)).json() == {"shift": None}
    history = (await client.get("/shifts/history", headers=t.h_worker)).json()
    assert len(history) == 1 and len(history[0]["events"]) == 4
    assert (await client.get("/manage/shifts", headers=t.h_sup)).json() == []


async def test_device_time_is_preserved_not_replaced(client, db):
    t = await build_team(client, db)
    recorded = "2026-12-01T03:15:00+05:30"  # an offline check-in sent days later
    r = await client.post("/shifts/events", headers=t.h_worker,
                          json={"event_id": new_id(), "type": "CHECK_IN", "site_id": t.site["id"],
                                "device_recorded_at": recorded})
    ev = r.json()["shift"]["events"][0]
    assert ev["device_recorded_at"].startswith("2026-11-30T21:45:00")  # same instant, stored in UTC
    assert ev["server_received_at"] != ev["device_recorded_at"]


async def test_replaying_an_event_never_records_it_twice(client, db):
    t = await build_team(client, db)
    ev = _event("CHECK_IN", site_id=t.site["id"])
    first = await client.post("/shifts/events", headers=t.h_worker, json=ev)
    again = await client.post("/shifts/events", headers=t.h_worker, json=ev)
    assert first.json()["replayed"] is False and again.json()["replayed"] is True
    assert again.json()["shift"]["id"] == first.json()["shift"]["id"]
    assert len(again.json()["shift"]["events"]) == 1
    # Another worker cannot reuse the id.
    r = await client.post("/shifts/events", headers=t.h_other, json=ev)
    assert r.status_code == 409 and r.json()["error"]["code"] == "EVENT_ID_CONFLICT"


async def test_shift_rules(client, db):
    t = await build_team(client, db)
    # Not assigned to site two.
    r = await client.post("/shifts/events", headers=t.h_worker, json=_event("CHECK_IN", site_id=t.site2["id"]))
    assert r.status_code == 400 and "site_id" in r.json()["error"]["fields"]

    shift = (await client.post("/shifts/events", headers=t.h_worker,
                               json=_event("CHECK_IN", site_id=t.site["id"]))).json()["shift"]
    r = await client.post("/shifts/events", headers=t.h_worker, json=_event("CHECK_IN", site_id=t.site["id"]))
    assert r.status_code == 409 and r.json()["error"]["code"] == "SHIFT_ALREADY_OPEN"

    r = await client.post("/shifts/events", headers=t.h_worker, json=_event("BREAK_END", shift_id=shift["id"]))
    assert r.status_code == 409 and r.json()["error"]["code"] == "INVALID_SHIFT_TRANSITION"

    # Someone else's shift does not exist for you.
    r = await client.post("/shifts/events", headers=t.h_other, json=_event("CHECK_OUT", shift_id=shift["id"]))
    assert r.status_code == 404

    r = await client.post("/shifts/events", headers=t.h_worker,
                          json={**_event("CHECK_OUT", shift_id=shift["id"]), "device_recorded_at": now_iso(-600)})
    assert r.status_code == 400  # before check-in

    r = await client.post("/shifts/events", headers=t.h_worker,
                          json={**_event("CHECK_OUT", shift_id=shift["id"]), "device_recorded_at": now_iso(60 * 48)})
    assert r.status_code == 400  # device clock wildly ahead

    r = await client.post("/shifts/events", headers=t.h_worker, json=_event("CHECK_OUT"))
    assert r.status_code == 400  # shift_id missing


async def test_position_payload_must_be_consistent(client, db):
    t = await build_team(client, db)
    bad = _event("CHECK_IN", site_id=t.site["id"], position={"source": "NONE", "latitude": 12.9, "longitude": 74.8})
    assert (await client.post("/shifts/events", headers=t.h_worker, json=bad)).status_code == 400
    bad = _event("CHECK_IN", site_id=t.site["id"], position={"source": "GPS", "latitude": 12.9, "longitude": 74.8})
    assert (await client.post("/shifts/events", headers=t.h_worker, json=bad)).status_code == 400


async def test_planned_shifts(client, db):
    t = await build_team(client, db)
    body = {"user_id": str(t.worker.user_id), "site_id": t.site["id"],
            "planned_start": now_iso(60), "planned_end": now_iso(60 * 9), "notes": "Night maintenance"}
    r = await client.post("/manage/shift-assignments", headers=t.h_sup, json=body)
    assert r.status_code == 201, r.text
    plan = r.json()
    overlap = await client.post("/manage/shift-assignments", headers=t.h_sup,
                                json={**body, "planned_start": now_iso(120)})
    assert overlap.status_code == 409
    wrong_site = await client.post("/manage/shift-assignments", headers=t.h_sup,
                                   json={**body, "site_id": t.site2["id"], "planned_start": now_iso(60 * 24),
                                         "planned_end": now_iso(60 * 30)})
    assert wrong_site.status_code == 400

    mine = (await client.get("/shifts/assignments", headers=t.h_worker)).json()
    assert [a["id"] for a in mine] == [plan["id"]] and mine[0]["notes"] == "Night maintenance"
    assert (await client.get("/shifts/assignments", headers=t.h_other)).json() == []

    # Checking in against the plan links them; another worker cannot use it.
    r = await client.post("/shifts/events", headers=t.h_other,
                          json=_event("CHECK_IN", site_id=t.site["id"], shift_assignment_id=plan["id"]))
    assert r.status_code == 400
    r = await client.post("/shifts/events", headers=t.h_worker,
                          json=_event("CHECK_IN", site_id=t.site["id"], shift_assignment_id=plan["id"]))
    assert r.json()["shift"]["shift_assignment_id"] == plan["id"]

    notes = (await client.get("/worker/notifications", headers=t.h_worker)).json()
    assert notes["unread_count"] == 1 and notes["data"][0]["category"] == "SHIFT_ASSIGNED"

    await client.post(f"/manage/shift-assignments/{plan['id']}/cancel", headers=t.h_sup)
    assert (await client.get("/shifts/assignments", headers=t.h_worker)).json() == []


async def test_workers_cannot_supervise(client, db):
    t = await build_team(client, db)
    assert (await client.get("/manage/shifts", headers=t.h_worker)).status_code == 403
    assert (await client.get("/manage/work-orders", headers=t.h_worker)).status_code == 403
