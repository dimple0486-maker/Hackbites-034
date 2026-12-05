"""Phase 10: the brief's 28 acceptance tests, run as one connected scenario against the real API.

This proves the server side of each test with records created through the API (in the throwaway test
database only). It does NOT replace the on-device run: tests that need the phone (screens, camera,
airplane mode) are recorded separately in docs/ACCEPTANCE_RUN.md. "Admin Website" steps use the
backend's admin endpoints, as agreed in the plan (the portal is deferred).
"""

from app.models import Role
from tests.conftest import bearer, make_org, make_user
from tests.team import new_id, now_iso
from tests.test_maps import X0, Y0, _good_map, _publish
from tests.test_quality import _jpeg, _upload


async def test_acceptance_scenario(client, db):
    org = await make_org(db, "MRPLT")  # test-only organisation in the throwaway database
    admin = await make_user(db, org, "ADM1", role=Role.ORG_ADMIN)  # in production: the create-admin CLI
    h_admin = await bearer(client, admin)

    site = (await client.post("/admin/sites", headers=h_admin, json={
        "code": "S1", "name": "Site one", "timezone": "Asia/Kolkata", "emergency_phone": "+91 824 000 0000"})).json()
    zone = (await client.post(f"/admin/sites/{site['id']}/zones", headers=h_admin,
                              json={"code": "Z1", "name": "Zone one"})).json()
    # The published drawing marks a restricted high-voltage room, so the zone must exist first.
    await client.post(f"/admin/sites/{site['id']}/zones", headers=h_admin,
                      json={"code": "HV", "name": "High voltage room", "is_restricted": True})

    async def create_person(emp, name, role):
        r = await client.post("/admin/workers", headers=h_admin, json={
            "employee_id": emp, "full_name": name, "role": role,
            **({"supervisor_id": sup_id} if role == "WORKER" else {})})
        assert r.status_code == 201, r.text
        body = r.json()
        login = await client.post("/auth/login", json={"organisation_code": "MRPLT", "employee_id": emp,
                                                       "password": body["temporary_password"]})
        h = {"Authorization": f"Bearer {login.json()['access_token']}"}
        assert (await client.post("/auth/change-password", headers=h, json={
            "current_password": body["temporary_password"], "new_password": f"{name}-chosen-pass-9"})).status_code == 204
        return body["worker"]["id"], h

    sup_id = None
    sup_id, h_sup = await create_person("SUP1", "Supervisor One", "SUPERVISOR")
    so_id, h_so = await create_person("SAFE1", "Safety Officer", "SAFETY_OFFICER")

    # AT1: administrator creates a worker. AT2: the worker signs in (admin-issued password, forced change).
    worker_id, h_w = await create_person("W100", "Worker Hundred", "WORKER")
    other_id, h_other = await create_person("W200", "Worker Two", "WORKER")
    for wid in (worker_id, other_id):
        assert (await client.put(f"/admin/workers/{wid}/sites", headers=h_admin,
                                 json={"site_ids": [site["id"]]})).status_code == 200

    # AT3: the worker sees their real profile and assigned site.
    me = (await client.get("/worker/me", headers=h_w)).json()
    assert me["full_name"] == "Worker Hundred" and me["supervisor"]["employee_id"] == "SUP1"
    assert [s["code"] for s in me["sites"]] == ["S1"] and me["sites"][0]["emergency_phone"] == "+91 824 000 0000"

    # AT28 (server side): nothing exists that nobody entered.
    assert (await client.get("/work-orders/assigned", headers=h_w)).json() == []
    assert (await client.get("/checklist-templates", headers=h_w)).json() == []
    assert (await client.get("/defects/options", headers=h_w)).json() == {"categories": [], "severity_levels": []}
    assert (await client.get(f"/sites/{site['id']}/map", headers=h_w)).json()["map"] is None
    assert (await client.get("/safety/alerts", headers=h_w)).json() == []

    # AT4: supervisor creates a work order. AT5: the worker receives it. AT6: the worker opens it.
    wo = (await client.post("/manage/work-orders", headers=h_sup, json={
        "site_id": site["id"], "zone_id": zone["id"], "title": "Inspect valve V-12", "description": "Check for leaks.",
        "priority": "HIGH", "assignee_id": worker_id, "due_at": now_iso(60 * 24)})).json()
    assert [w["id"] for w in (await client.get("/work-orders/assigned", headers=h_w)).json()] == [wo["id"]]
    notes = (await client.get("/worker/notifications", headers=h_w)).json()["data"]
    assert notes[0]["category"] == "WORK_ORDER_ASSIGNED"
    assert (await client.get(f"/work-orders/{wo['id']}", headers=h_w)).json()["title"] == "Inspect valve V-12"

    # AT7: the worker checks in. AT8: the supervisor (admin endpoints) sees the check-in.
    check_in = {"event_id": new_id(), "type": "CHECK_IN", "site_id": site["id"], "device_recorded_at": now_iso()}
    assert (await client.post("/shifts/events", headers=h_w, json=check_in)).status_code == 200
    live = (await client.get("/manage/shifts", headers=h_sup)).json()
    assert [s["user"]["employee_id"] for s in live] == ["W100"]

    # AT9: authorised map. AT10: scan of a registered checkpoint.
    assert (await _publish(client, h_admin, site["id"], _good_map())).status_code == 201
    bundle = (await client.get(f"/sites/{site['id']}/map", headers=h_w)).json()
    assert bundle["map"] is not None and bundle["map"]["features"]
    cp = (await client.post(f"/admin/sites/{site['id']}/checkpoints", headers=h_admin, json={
        "code": "CP-1", "name": "Shaft bottom", "latitude": Y0, "longitude": X0})).json()
    token = (await client.get(f"/admin/checkpoints/{cp['id']}/qr", headers=h_admin)).json()["qr_payload"].split(":")[-1]
    scan = {"id": new_id(), "checkpoint_id": cp["id"], "token": token, "device_recorded_at": now_iso()}
    assert (await client.post("/positions/checkpoints", headers=h_w, json=scan)).status_code == 200

    # AT11: inspection completed. AT12: photographic evidence uploaded. AT13: defect report submitted.
    tpl = (await client.post("/admin/checklist-templates", headers=h_admin, json={
        "code": "VALVE", "name": "Valve check", "items": [{"key": "leak", "text": "No visible leaks"}]})).json()
    insp = (await client.post("/inspections", headers=h_w, json={
        "id": new_id(), "template_version_id": tpl["current"]["id"], "site_id": site["id"],
        "device_recorded_at": now_iso()})).json()["inspection"]
    photo = (await _upload(client, h_w, _jpeg())).json()["file"]
    r = await client.post(f"/inspections/{insp['id']}/submit", headers=h_w, json={
        "event_id": new_id(), "base_version": insp["version"], "device_recorded_at": now_iso(),
        "responses": [{"item_key": "leak", "value": "NON_COMPLIANT", "note": "Drip at seal", "file_ids": [photo["id"]]}]})
    assert r.status_code == 200 and r.json()["inspection"]["status"] == "SUBMITTED", r.text
    cat = (await client.post("/admin/defect-categories", headers=h_admin, json={"code": "MECH", "name": "Mechanical"})).json()
    sev = (await client.post("/admin/severity-levels", headers=h_admin,
                             json={"code": "HIGH", "name": "High", "rank": 1})).json()
    defect_body = {"id": new_id(), "site_id": site["id"], "category_id": cat["id"], "severity_id": sev["id"],
                   "title": "Seal leaking", "description": "Oil at the valve seal.", "device_recorded_at": now_iso(),
                   "inspection_id": insp["id"], "inspection_item_key": "leak", "file_ids": [photo["id"]]}
    d = (await client.post("/defects", headers=h_w, json=defect_body)).json()["defect"]

    # AT14: the report is visible to supervision. AT15: assigned for maintenance. AT16: the worker is told.
    assert d["id"] in [x["id"] for x in (await client.get("/manage/defects", headers=h_sup)).json()]
    r = await client.post(f"/manage/defects/{d['id']}/status", headers=h_sup,
                          json={"status": "ACTION_ASSIGNED", "action_owner_id": other_id})
    assert r.status_code == 200
    assert (await client.get(f"/defects/{d['id']}", headers=h_w)).json()["status"] == "ACTION_ASSIGNED"
    cats = [n["category"] for n in (await client.get("/worker/notifications", headers=h_w)).json()["data"]]
    assert "DEFECT_UPDATED" in cats

    # AT17-21 (server side): a record made offline arrives later with its phone time and is accepted.
    offline_defect = {**defect_body, "id": new_id(), "title": "Cracked grating", "device_recorded_at": now_iso(-45),
                      "inspection_id": None, "inspection_item_key": None, "file_ids": []}
    late = (await client.post("/defects", headers=h_w, json=offline_defect)).json()["defect"]
    assert late["reported_at"][:16] == offline_defect["device_recorded_at"][:16]

    # AT22: duplicates are prevented (the same record sent twice is applied once).
    again = (await client.post("/defects", headers=h_w, json=offline_defect)).json()
    assert again["replayed"] is True and again["defect"]["number"] == late["number"]
    assert (await client.post("/positions/checkpoints", headers=h_w, json=scan)).json()["replayed"] is True

    # AT23 (server side): a refused record gets a clear reason (the phone keeps it as Failed, retryable).
    bad = await client.post("/defects", headers=h_w, json={**offline_defect, "id": new_id(), "file_ids": [new_id()]})
    assert bad.status_code == 400 and bad.json()["error"]["message"]

    # AT24: an authorised safety alert reaches the worker.
    alert = (await client.post("/manage/safety-alerts", headers=h_so, json={
        "site_id": site["id"], "severity": "CRITICAL", "title": "Gas alarm", "body": "Leave now.",
        "is_evacuation": True, "assembly_point": "Main gate"})).json()
    assert [a["id"] for a in (await client.get("/safety/alerts", headers=h_w)).json()] == [alert["id"]]
    assert any(n["category"] == "SAFETY_ALERT" for n in (await client.get("/worker/notifications", headers=h_w)).json()["data"])

    # AT25: an SOS is acknowledged by the backend when connectivity permits (raised offline, sent later).
    sos = {"id": new_id(), "kind": "TRAPPED", "people_count": 2, "site_id": site["id"], "checkpoint_id": cp["id"],
           "position": {"source": "CHECKPOINT", "latitude": Y0, "longitude": X0, "recorded_at": now_iso(-10)},
           "device_recorded_at": now_iso(-5)}
    r = await client.post("/emergencies/sos", headers=h_w, json=sos)
    assert r.status_code == 201 and r.json()["status"] == "OPEN"
    r = await client.post(f"/manage/emergencies/{sos['id']}/respond", headers=h_so, json={"message": "Team on the way"})
    assert r.json()["status"] == "ACKNOWLEDGED"
    assert (await client.get("/emergencies/mine", headers=h_w)).json()[0]["response_message"] == "Team on the way"
    # AT26 is about the phone's wording while it cannot send; see mobile tests/safety.test.ts and the device run.

    # AT27: unauthorised access is refused.
    assert (await client.get(f"/work-orders/{wo['id']}", headers=h_other)).status_code == 404
    assert (await client.get(f"/defects/{d['id']}", headers=h_other)).status_code == 404
    assert (await client.get("/manage/defects", headers=h_w)).status_code == 403
    assert (await client.post("/admin/workers", headers=h_w, json={"employee_id": "X", "full_name": "X"})).status_code == 403
    other_org = await make_org(db, "OTHER")
    outsider = await bearer(client, await make_user(db, other_org, "OADM", role=Role.ORG_ADMIN))
    assert (await client.get(f"/manage/emergencies/{sos['id']}", headers=outsider)).status_code == 404
    assert (await client.get(f"/sites/{site['id']}/map", headers=outsider)).status_code == 404
