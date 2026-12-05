from tests.conftest import bearer, login, make_org, make_user

from app.models import Role


async def _setup_site(client, h, code="S1"):
    r = await client.post("/admin/sites", headers=h,
                          json={"code": code, "name": f"Site {code}", "timezone": "Asia/Kolkata"})
    assert r.status_code == 201, r.text
    site = r.json()
    r = await client.post(f"/admin/sites/{site['id']}/zones", headers=h,
                          json={"code": "Z1", "name": "Zone 1", "is_restricted": True})
    assert r.status_code == 201, r.text
    return site, r.json()


async def test_admin_onboards_worker_end_to_end(client, db):
    org = await make_org(db, "ORGA")
    admin = await make_user(db, org, "A1", role=Role.ORG_ADMIN)
    sup = await make_user(db, org, "S1", role=Role.SUPERVISOR)
    h = await bearer(client, admin)

    site, zone = await _setup_site(client, h)
    dept = (await client.post("/admin/departments", headers=h, json={"name": "Maintenance"})).json()
    team = (await client.post("/admin/teams", headers=h,
                              json={"name": "Pipeline crew", "department_id": dept["id"], "site_id": site["id"]})).json()

    created = await client.post("/admin/workers", headers=h, json={
        "employee_id": "w-100", "full_name": "Worker Hundred", "job_title": "Technician",
        "department_id": dept["id"], "team_id": team["id"], "supervisor_id": str(sup.user_id),
    })
    assert created.status_code == 201, created.text
    body = created.json()
    temp = body["temporary_password"]
    wid = body["worker"]["id"]
    assert body["worker"]["employee_id"] == "W-100"
    assert body["worker"]["must_change_password"] is True

    assert (await client.put(f"/admin/workers/{wid}/sites", headers=h,
                             json={"site_ids": [site["id"]]})).status_code == 200
    assert (await client.put(f"/admin/workers/{wid}/zones", headers=h,
                             json={"zone_ids": [zone["id"]]})).status_code == 200

    # The worker signs in with the admin-issued credentials and sees exactly what was assigned.
    r = await client.post("/auth/login", json={"organisation_code": "ORGA", "employee_id": "W-100", "password": temp})
    assert r.status_code == 200 and r.json()["must_change_password"] is True
    hw = {"Authorization": f"Bearer {r.json()['access_token']}"}
    me = (await client.get("/worker/me", headers=hw)).json()
    assert me["full_name"] == "Worker Hundred"
    assert me["department"]["name"] == "Maintenance"
    assert me["team"]["name"] == "Pipeline crew"
    assert me["supervisor"]["employee_id"] == "S1"
    assert [s["code"] for s in me["sites"]] == ["S1"] and me["sites"][0]["is_primary"] is True
    assert [z["code"] for z in me["zones"]] == ["Z1"] and me["zones"][0]["is_restricted"] is True
    assert "sos:trigger" in me["permissions"] and "worker:administer" not in me["permissions"]


async def test_worker_cannot_use_admin_endpoints(client, db):
    org = await make_org(db, "ORGA")
    worker = await make_user(db, org, "W1")
    hw = await bearer(client, worker)
    for method, path in [("get", "/admin/workers"), ("get", "/admin/sites"), ("get", "/admin/audit")]:
        r = await getattr(client, method)(path, headers=hw)
        assert r.status_code == 403, path
    r = await client.post("/admin/workers", headers=hw, json={"employee_id": "X", "full_name": "X"})
    assert r.status_code == 403


async def test_organisations_are_isolated(client, db):
    org_a, org_b = await make_org(db, "ORGA"), await make_org(db, "ORGB")
    admin_a = await make_user(db, org_a, "A1", role=Role.ORG_ADMIN)
    admin_b = await make_user(db, org_b, "B1", role=Role.ORG_ADMIN)
    worker_b = await make_user(db, org_b, "WB")
    ha, hb = await bearer(client, admin_a), await bearer(client, admin_b)
    site_b, zone_b = await _setup_site(client, hb, "SB")
    site_a, _ = await _setup_site(client, ha, "SA")
    worker_a = (await client.post("/admin/workers", headers=ha,
                                  json={"employee_id": "WA", "full_name": "A worker"})).json()["worker"]

    # Reading or changing another organisation's records looks exactly like "not found".
    assert (await client.get(f"/admin/workers/{worker_b.user_id}", headers=ha)).status_code == 404
    assert (await client.patch(f"/admin/workers/{worker_b.user_id}", headers=ha,
                               json={"status": "SUSPENDED"})).status_code == 404
    assert (await client.get(f"/admin/sites/{site_b['id']}/zones", headers=ha)).status_code == 404
    assert (await client.post(f"/admin/workers/{worker_b.user_id}/reset-password", headers=ha)).status_code == 404

    # Cannot attach another organisation's site, zone or supervisor.
    r = await client.put(f"/admin/workers/{worker_a['id']}/sites", headers=ha, json={"site_ids": [site_b["id"]]})
    assert r.status_code == 400 and "site_ids" in r.json()["error"]["fields"]
    await client.put(f"/admin/workers/{worker_a['id']}/sites", headers=ha, json={"site_ids": [site_a["id"]]})
    r = await client.put(f"/admin/workers/{worker_a['id']}/zones", headers=ha, json={"zone_ids": [zone_b["id"]]})
    assert r.status_code == 400
    r = await client.patch(f"/admin/workers/{worker_a['id']}", headers=ha, json={"supervisor_id": str(admin_b.user_id)})
    assert r.status_code == 400

    # Lists only contain the caller's organisation.
    ids = {w["id"] for w in (await client.get("/admin/workers", headers=ha)).json()["data"]}
    assert str(worker_b.user_id) not in ids
    assert [s["code"] for s in (await client.get("/admin/sites", headers=ha)).json()] == ["SA"]
    audit_a = (await client.get("/admin/audit", headers=ha)).json()["data"]
    assert audit_a and all(e["entity_id"] != site_b["id"] for e in audit_a)

    # The same employee ID may exist in two organisations.
    r = await client.post("/admin/workers", headers=ha, json={"employee_id": "WB", "full_name": "Other WB"})
    assert r.status_code == 201


async def test_zone_access_requires_and_follows_site_assignment(client, db):
    org = await make_org(db, "ORGA")
    admin = await make_user(db, org, "A1", role=Role.ORG_ADMIN)
    worker = await make_user(db, org, "W1")
    h = await bearer(client, admin)
    site1, zone1 = await _setup_site(client, h, "S1")
    site2, _ = await _setup_site(client, h, "S2")

    r = await client.put(f"/admin/workers/{worker.user_id}/zones", headers=h, json={"zone_ids": [zone1["id"]]})
    assert r.status_code == 400  # not assigned to S1 yet

    await client.put(f"/admin/workers/{worker.user_id}/sites", headers=h, json={"site_ids": [site1["id"], site2["id"]]})
    assert (await client.put(f"/admin/workers/{worker.user_id}/zones", headers=h,
                             json={"zone_ids": [zone1["id"]]})).status_code == 200

    # Removing the site removes the zone access with it.
    r = await client.put(f"/admin/workers/{worker.user_id}/sites", headers=h, json={"site_ids": [site2["id"]]})
    assert r.json()["zones"] == []
    hw = await bearer(client, worker)
    me = (await client.get("/worker/me", headers=hw)).json()
    assert [s["code"] for s in me["sites"]] == ["S2"] and me["zones"] == []


async def test_inactive_site_hidden_from_worker(client, db):
    org = await make_org(db, "ORGA")
    admin = await make_user(db, org, "A1", role=Role.ORG_ADMIN)
    worker = await make_user(db, org, "W1")
    h = await bearer(client, admin)
    site, zone = await _setup_site(client, h)
    await client.put(f"/admin/workers/{worker.user_id}/sites", headers=h, json={"site_ids": [site["id"]]})
    await client.put(f"/admin/workers/{worker.user_id}/zones", headers=h, json={"zone_ids": [zone["id"]]})
    await client.patch(f"/admin/sites/{site['id']}", headers=h, json={"status": "INACTIVE"})

    me = (await client.get("/worker/me", headers=await bearer(client, worker))).json()
    assert me["sites"] == [] and me["zones"] == []


async def test_admin_safeguards_and_validation(client, db):
    org = await make_org(db, "ORGA")
    admin = await make_user(db, org, "A1", role=Role.ORG_ADMIN)
    h = await bearer(client, admin)

    r = await client.patch(f"/admin/workers/{admin.user_id}", headers=h, json={"role": "WORKER"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "SELF_LOCKOUT"

    await client.post("/admin/workers", headers=h, json={"employee_id": "W1", "full_name": "One"})
    dup = await client.post("/admin/workers", headers=h, json={"employee_id": "w1", "full_name": "Dup"})
    assert dup.status_code == 400 and "employee_id" in dup.json()["error"]["fields"]

    bad_tz = await client.post("/admin/sites", headers=h, json={"code": "X", "name": "X", "timezone": "Mars/Base"})
    assert bad_tz.status_code == 400 and "timezone" in bad_tz.json()["error"]["fields"]

    worker = (await client.get("/admin/workers", headers=h, params={"search": "W1"})).json()["data"][0]
    r = await client.patch(f"/admin/workers/{worker['id']}", headers=h, json={"supervisor_id": worker["id"]})
    assert r.status_code == 400  # cannot supervise yourself
    r = await client.patch(f"/admin/workers/{worker['id']}", headers=h, json={"full_name": None})
    assert r.status_code == 400


async def test_reset_password_unlocks_and_revokes(client, db):
    org = await make_org(db, "ORGA")
    admin = await make_user(db, org, "A1", role=Role.ORG_ADMIN)
    worker = await make_user(db, org, "W1")
    h = await bearer(client, admin)
    hw = await bearer(client, worker)
    for _ in range(3):
        await login(client, worker, password="wrong")
    assert (await login(client, worker)).status_code == 423

    r = await client.post(f"/admin/workers/{worker.user_id}/reset-password", headers=h)
    assert r.status_code == 200
    temp = r.json()["temporary_password"]
    assert (await client.get("/worker/me", headers=hw)).status_code == 401
    relog = await login(client, worker, password=temp)
    assert relog.status_code == 200 and relog.json()["must_change_password"] is True

    actions = {e["action"] for e in (await client.get("/admin/audit", headers=h,
                                                       params={"entity_id": str(worker.user_id)})).json()["data"]}
    assert {"LOGIN_FAILED", "LOGIN_LOCKED", "WORKER_PASSWORD_RESET"} <= actions
