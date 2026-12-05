"""Offline changes that clash with server-side changes are kept for a supervisor, never applied or dropped."""

from tests.team import build_team, new_id, now_iso
from tests.test_work_orders import _create


async def test_conflicting_change_is_kept_resolved_and_reported_back(client, db):
    t = await build_team(client, db)
    wo = await _create(client, t)
    await client.post(f"/manage/work-orders/{wo['id']}/review", headers=t.h_sup,
                      json={"action": "cancel", "note": "Duplicate job"})

    change = {"event_id": new_id(), "action": "note", "note": "Valve replaced, seal was cracked.",
              "base_version": wo["version"], "device_recorded_at": now_iso(-120)}
    r = await client.post(f"/work-orders/{wo['id']}/actions", headers=t.h_worker, json=change)
    assert r.status_code == 409 and r.json()["error"]["code"] == "CONFLICT"
    assert "kept for your supervisor" in r.json()["error"]["message"]
    # The phone retries the same change: still one record of it.
    assert (await client.post(f"/work-orders/{wo['id']}/actions", headers=t.h_worker, json=change)).status_code == 409

    mine = (await client.get("/sync/conflicts", headers=t.h_worker)).json()
    assert len(mine) == 1
    c = mine[0]
    assert c["event_id"] == change["event_id"] and c["status"] == "OPEN"
    assert c["payload"]["note"] == "Valve replaced, seal was cracked."  # kept exactly as sent
    assert (c["base_version"], c["server_status"]) == (wo["version"], "CANCELLED")
    assert c["server_version"] > c["base_version"]
    # Not applied: the work order has no such note.
    detail = (await client.get(f"/manage/work-orders/{wo['id']}", headers=t.h_sup)).json()
    assert all(e.get("note") != change["note"] for e in detail["events"])

    notes = (await client.get("/worker/notifications", headers=t.h_sup)).json()["data"]
    assert [n["category"] for n in notes].count("SYNC_CONFLICT") == 1

    assert (await client.get("/manage/sync-conflicts", headers=t.h_worker)).status_code == 403
    listed = (await client.get("/manage/sync-conflicts", headers=t.h_sup)).json()
    assert [x["id"] for x in listed] == [c["id"]]

    r = await client.post(f"/manage/sync-conflicts/{c['id']}/resolve", headers=t.h_sup,
                          json={"resolution": "DISCARDED", "note": "Job was a duplicate of WO-000002; note added there."})
    assert r.status_code == 200 and r.json()["resolved_by"] == "Test user S1"
    assert (await client.post(f"/manage/sync-conflicts/{c['id']}/resolve", headers=t.h_sup,
                              json={"resolution": "APPLIED", "note": "x"})).status_code == 409
    assert (await client.get("/manage/sync-conflicts", headers=t.h_sup)).json() == []

    mine = (await client.get("/sync/conflicts", headers=t.h_worker)).json()
    assert mine[0]["resolution"] == "DISCARDED"
    worker_notes = (await client.get("/worker/notifications", headers=t.h_worker)).json()["data"]
    assert worker_notes[0]["category"] == "SYNC_CONFLICT_RESOLVED" and "not applied" in worker_notes[0]["body"]


async def test_inspection_conflicts_are_kept_and_other_orgs_cannot_see_them(client, db):
    t = await build_team(client, db)
    tpl = (await client.post("/admin/checklist-templates", headers=t.h_admin,
                             json={"code": "C", "name": "Check", "items": [{"key": "a", "text": "A"}]})).json()
    insp = (await client.post("/manage/inspections", headers=t.h_sup, json={
        "template_id": tpl["id"], "site_id": t.site["id"], "inspector_id": str(t.worker.user_id)})).json()
    await client.post(f"/manage/inspections/{insp['id']}/review", headers=t.h_sup,
                      json={"action": "cancel", "note": "Plant shut down"})
    r = await client.put(f"/inspections/{insp['id']}/draft", headers=t.h_worker, json={
        "event_id": new_id(), "base_version": insp["version"], "device_recorded_at": now_iso(),
        "responses": [{"item_key": "a", "value": "COMPLIANT"}]})
    assert r.status_code == 409 and r.json()["error"]["code"] == "CONFLICT"
    c = (await client.get("/manage/sync-conflicts", headers=t.h_sup)).json()[0]
    assert c["entity_type"] == "inspection" and c["action"] == "save"
    assert c["payload"]["responses"][0]["value"] == "COMPLIANT"

    other = await build_team(client, db, "ORGB")
    assert (await client.get("/manage/sync-conflicts", headers=other.h_sup)).json() == []
    r = await client.post(f"/manage/sync-conflicts/{c['id']}/resolve", headers=other.h_sup,
                          json={"resolution": "DISCARDED", "note": "x"})
    assert r.status_code == 404
