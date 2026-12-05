from tests.team import build_team, new_id, now_iso


async def _create(client, t, **kw):
    body = {"site_id": t.site["id"], "zone_id": t.zone["id"], "title": "Inspect valve V-12",
            "description": "Check for leaks and record findings.", "priority": "HIGH",
            "assignee_id": str(t.worker.user_id), "due_at": now_iso(60 * 24), **kw}
    r = await client.post("/manage/work-orders", headers=t.h_sup, json=body)
    assert r.status_code == 201, r.text
    return r.json()


async def _act(client, headers, wo, action, **kw):
    body = {"event_id": new_id(), "action": action, "base_version": wo["version"],
            "device_recorded_at": now_iso(), **kw}
    return await client.post(f"/work-orders/{wo['id']}/actions", headers=headers, json=body)


async def test_full_lifecycle_with_supervisor_review(client, db):
    t = await build_team(client, db)
    wo = await _create(client, t, safety_instructions="Isolate the line before opening.")
    assert wo["number"] == "WO-000001" and wo["status"] == "ASSIGNED"
    assert wo["reviewer"]["employee_id"] == "S1"  # defaults to the worker's supervisor

    # The worker sees it and was notified (acceptance tests 4-6).
    listed = (await client.get("/work-orders/assigned", headers=t.h_worker)).json()
    assert [w["number"] for w in listed] == ["WO-000001"]
    notes = (await client.get("/worker/notifications", headers=t.h_worker)).json()
    assert notes["data"][0]["category"] == "WORK_ORDER_ASSIGNED" and notes["data"][0]["entity_id"] == wo["id"]

    wo = (await _act(client, t.h_worker, wo, "acknowledge")).json()["work_order"]
    # Safety instructions must be confirmed before starting.
    r = await _act(client, t.h_worker, wo, "start")
    assert r.status_code == 400 and "safety_instructions_acknowledged" in r.json()["error"]["fields"]
    wo = (await _act(client, t.h_worker, wo, "start", safety_instructions_acknowledged=True)).json()["work_order"]
    assert wo["status"] == "IN_PROGRESS" and wo["started_at"]

    assert (await _act(client, t.h_worker, wo, "hold")).status_code == 400  # needs a reason
    wo = (await _act(client, t.h_worker, wo, "hold", note="Waiting for isolation permit")).json()["work_order"]
    wo = (await _act(client, t.h_worker, wo, "resume")).json()["work_order"]
    wo = (await _act(client, t.h_worker, wo, "note", note="Minor corrosion on flange")).json()["work_order"]
    wo = (await _act(client, t.h_worker, wo, "submit")).json()["work_order"]
    assert wo["status"] == "SUBMITTED_FOR_REVIEW"

    # Supervisor was notified, rejects with feedback; the worker sees the feedback.
    sup_notes = (await client.get("/worker/notifications", headers=t.h_sup)).json()
    assert sup_notes["data"][0]["category"] == "WORK_ORDER_SUBMITTED"
    r = await client.post(f"/manage/work-orders/{wo['id']}/review", headers=t.h_sup,
                          json={"action": "reject", "note": "Photograph the flange."})
    assert r.json()["status"] == "REJECTED"
    wo = (await client.get(f"/work-orders/{wo['id']}", headers=t.h_worker)).json()
    assert wo["latest_review"]["note"] == "Photograph the flange."

    wo = (await _act(client, t.h_worker, wo, "start", safety_instructions_acknowledged=True)).json()["work_order"]
    wo = (await _act(client, t.h_worker, wo, "submit")).json()["work_order"]
    await client.post(f"/manage/work-orders/{wo['id']}/review", headers=t.h_sup, json={"action": "approve"})
    r = await client.post(f"/manage/work-orders/{wo['id']}/review", headers=t.h_sup, json={"action": "complete"})
    assert r.json()["status"] == "COMPLETED"

    assert (await client.get("/work-orders/assigned", headers=t.h_worker)).json() == []
    closed = (await client.get("/work-orders/assigned", headers=t.h_worker, params={"group": "closed"})).json()
    assert closed[0]["status"] == "COMPLETED"
    detail = (await client.get(f"/work-orders/{wo['id']}", headers=t.h_worker)).json()
    actions = [e["action"] for e in detail["events"]]
    assert actions == ["create", "acknowledge", "start", "hold", "resume", "note", "submit", "reject",
                       "start", "submit", "approve", "complete"]


async def test_workers_cannot_review_or_see_others_work(client, db):
    t = await build_team(client, db)
    wo = await _create(client, t)
    # Another worker cannot see or act on it.
    assert (await client.get(f"/work-orders/{wo['id']}", headers=t.h_other)).status_code == 404
    assert (await _act(client, t.h_other, wo, "acknowledge")).status_code == 404
    assert (await client.get("/work-orders/assigned", headers=t.h_other)).json() == []
    # Workers have no review endpoint at all.
    r = await client.post(f"/manage/work-orders/{wo['id']}/review", headers=t.h_worker, json={"action": "approve"})
    assert r.status_code == 403


async def test_supervisor_cannot_review_own_assigned_work(client, db):
    t = await build_team(client, db)
    await client.put(f"/admin/workers/{t.supervisor.user_id}/sites", headers=t.h_admin, json={"site_ids": [t.site["id"]]})
    r = await client.post("/manage/work-orders", headers=t.h_admin, json={
        "site_id": t.site["id"], "title": "T", "description": "D", "assignee_id": str(t.supervisor.user_id)})
    wo = r.json()
    assert wo["reviewer"]["employee_id"] == "A1"
    wo = (await _act(client, t.h_sup, wo, "start")).json()["work_order"]
    wo = (await _act(client, t.h_sup, wo, "submit")).json()["work_order"]
    r = await client.post(f"/manage/work-orders/{wo['id']}/review", headers=t.h_sup, json={"action": "approve"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "SELF_REVIEW"
    r = await client.post(f"/manage/work-orders/{wo['id']}/review", headers=t.h_admin, json={"action": "approve"})
    assert r.status_code == 200


async def test_offline_action_replay_and_conflict(client, db):
    t = await build_team(client, db)
    wo = await _create(client, t)
    body = {"event_id": new_id(), "action": "acknowledge", "base_version": wo["version"], "device_recorded_at": now_iso()}
    first = await client.post(f"/work-orders/{wo['id']}/actions", headers=t.h_worker, json=body)
    again = await client.post(f"/work-orders/{wo['id']}/actions", headers=t.h_worker, json=body)
    assert first.json()["replayed"] is False and again.json()["replayed"] is True
    assert [e["action"] for e in again.json()["work_order"]["events"]].count("acknowledge") == 1

    # The supervisor cancels while the worker is offline; the worker's queued "start" then conflicts.
    stale_version = first.json()["work_order"]["version"]
    await client.post(f"/manage/work-orders/{wo['id']}/review", headers=t.h_sup,
                      json={"action": "cancel", "note": "Duplicate job"})
    r = await client.post(f"/work-orders/{wo['id']}/actions", headers=t.h_worker, json={
        "event_id": new_id(), "action": "start", "base_version": stale_version, "device_recorded_at": now_iso()})
    assert r.status_code == 409 and r.json()["error"]["code"] == "CONFLICT"

    # Same request against the current version is a plain invalid transition.
    current = (await client.get(f"/work-orders/{wo['id']}", headers=t.h_worker)).json()
    r = await _act(client, t.h_worker, current, "start")
    assert r.json()["error"]["code"] == "INVALID_TRANSITION"


async def test_reassignment_moves_access_and_notifies_both(client, db):
    t = await build_team(client, db)
    wo = await _create(client, t)
    wo = (await _act(client, t.h_worker, wo, "start")).json()["work_order"]
    r = await client.patch(f"/manage/work-orders/{wo['id']}", headers=t.h_sup,
                           json={"assignee_id": str(t.other_worker.user_id)})
    assert r.status_code == 200 and r.json()["status"] == "ASSIGNED"
    assert (await client.get(f"/work-orders/{wo['id']}", headers=t.h_worker)).status_code == 404
    assert (await client.get(f"/work-orders/{wo['id']}", headers=t.h_other)).status_code == 200
    cats = [n["category"] for n in (await client.get("/worker/notifications", headers=t.h_worker)).json()["data"]]
    assert "WORK_ORDER_REASSIGNED" in cats


async def test_creation_validation(client, db):
    t = await build_team(client, db)
    base = {"site_id": t.site["id"], "title": "T", "description": "D", "assignee_id": str(t.worker.user_id)}
    r = await client.post("/manage/work-orders", headers=t.h_sup, json={**base, "site_id": t.site2["id"]})
    assert r.status_code == 400 and "assignee_id" in r.json()["error"]["fields"]  # not assigned to that site
    zone2 = (await client.post(f"/admin/sites/{t.site2['id']}/zones", headers=t.h_admin,
                               json={"code": "ZX", "name": "Other"})).json()
    r = await client.post("/manage/work-orders", headers=t.h_sup, json={**base, "zone_id": zone2["id"]})
    assert r.status_code == 400 and "zone_id" in r.json()["error"]["fields"]
    r = await client.post("/manage/work-orders", headers=t.h_sup, json={**base, "reviewer_id": str(t.worker.user_id)})
    assert r.status_code == 400
    r = await client.post("/manage/work-orders", headers=t.h_sup, json={**base, "reviewer_id": str(t.other_worker.user_id)})
    assert r.status_code == 400  # reviewers must be supervisors
    numbers = []
    for _ in range(2):
        numbers.append((await client.post("/manage/work-orders", headers=t.h_sup, json=base)).json()["number"])
    assert numbers == ["WO-000001", "WO-000002"]


async def test_numbers_and_data_are_per_organisation(client, db):
    t = await build_team(client, db, "ORGA")
    u = await build_team(client, db, "ORGB")
    a = await _create(client, t)
    b = await _create(client, u)
    assert a["number"] == b["number"] == "WO-000001"
    assert (await client.get(f"/manage/work-orders/{a['id']}", headers=u.h_sup)).status_code == 404
    r = await client.post("/manage/work-orders", headers=u.h_sup, json={
        "site_id": t.site["id"], "title": "T", "description": "D", "assignee_id": str(u.worker.user_id)})
    assert r.status_code == 400


async def test_notifications_read_state(client, db):
    t = await build_team(client, db)
    await _create(client, t)
    await _create(client, t)
    page = (await client.get("/worker/notifications", headers=t.h_worker)).json()
    assert page["unread_count"] == 2
    first = page["data"][0]["id"]
    assert (await client.post(f"/worker/notifications/{first}/read", headers=t.h_worker)).status_code == 204
    assert (await client.get("/worker/notifications", headers=t.h_worker)).json()["unread_count"] == 1
    assert (await client.post(f"/worker/notifications/{first}/read", headers=t.h_other)).status_code == 404
    await client.post("/worker/notifications/read-all", headers=t.h_worker)
    assert (await client.get("/worker/notifications", headers=t.h_worker, params={"unread_only": True})).json() == {
        "data": [], "unread_count": 0}
