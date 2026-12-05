from tests.conftest import bearer, login, make_org, make_user

from app.models import Role


async def test_health_reports_database(client):
    r = await client.get("/health")
    assert r.status_code == 200
    assert r.json()["database"] == "ok"


async def test_wrong_password_and_unknown_account_look_identical(client, db):
    org = await make_org(db, "ORGA")
    acct = await make_user(db, org, "W1")
    wrong = await login(client, acct, password="not-the-password")
    unknown = await client.post("/auth/login", json={
        "organisation_code": "NOPE", "employee_id": "W1", "password": "whatever"})
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()
    assert wrong.json()["error"]["code"] == "INVALID_CREDENTIALS"


async def test_employee_id_and_org_code_are_case_insensitive(client, db):
    org = await make_org(db, "ORGA")
    acct = await make_user(db, org, "W1")
    r = await client.post("/auth/login", json={
        "organisation_code": "orga", "employee_id": "w1", "password": acct.password})
    assert r.status_code == 200


async def test_forced_password_change_flow(client, db):
    org = await make_org(db, "ORGA")
    acct = await make_user(db, org, "W1", must_change=True)
    first = await login(client, acct)
    assert first.status_code == 200 and first.json()["must_change_password"] is True
    other_device = await login(client, acct)
    h = {"Authorization": f"Bearer {first.json()['access_token']}"}

    # Profile is readable; everything else is blocked until the password is changed.
    assert (await client.get("/worker/me", headers=h)).status_code == 200
    blocked = await client.get("/auth/sessions", headers=h)
    assert blocked.status_code == 403 and blocked.json()["error"]["code"] == "PASSWORD_CHANGE_REQUIRED"

    weak = await client.post("/auth/change-password", headers=h,
                             json={"current_password": acct.password, "new_password": "short"})
    assert weak.status_code == 400 and "new_password" in weak.json()["error"]["fields"]
    with_id = await client.post("/auth/change-password", headers=h,
                                json={"current_password": acct.password, "new_password": "my-id-is-w1-ok-long"})
    assert with_id.status_code == 400
    wrong_current = await client.post("/auth/change-password", headers=h,
                                      json={"current_password": "nope", "new_password": "a-good-new-password"})
    assert wrong_current.status_code == 400 and "current_password" in wrong_current.json()["error"]["fields"]

    ok = await client.post("/auth/change-password", headers=h,
                           json={"current_password": acct.password, "new_password": "a-good-new-password"})
    assert ok.status_code == 204
    assert (await client.get("/auth/sessions", headers=h)).status_code == 200

    # The other device was signed out by the password change.
    h2 = {"Authorization": f"Bearer {other_device.json()['access_token']}"}
    r = await client.get("/worker/me", headers=h2)
    assert r.status_code == 401 and r.json()["error"]["code"] == "SESSION_REVOKED"


async def test_refresh_rotates_and_reuse_revokes_session(client, db):
    org = await make_org(db, "ORGA")
    acct = await make_user(db, org, "W1")
    tokens = (await login(client, acct)).json()

    r1 = await client.post("/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert r1.status_code == 200
    new = r1.json()
    assert new["refresh_token"] != tokens["refresh_token"]
    assert new["session_id"] == tokens["session_id"]

    # Replaying the old refresh token is treated as theft: the session dies.
    replay = await client.post("/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert replay.status_code == 401 and replay.json()["error"]["code"] == "SESSION_REVOKED"
    after = await client.post("/auth/refresh", json={"refresh_token": new["refresh_token"]})
    assert after.status_code == 401
    me = await client.get("/worker/me", headers={"Authorization": f"Bearer {new['access_token']}"})
    assert me.status_code == 401


async def test_malformed_refresh_token(client):
    r = await client.post("/auth/refresh", json={"refresh_token": "garbage"})
    assert r.status_code == 401 and r.json()["error"]["code"] == "SESSION_INVALID"


async def test_lockout_after_repeated_failures(client, db):
    org = await make_org(db, "ORGA")
    acct = await make_user(db, org, "W1")
    for _ in range(3):  # login_max_failures=3 in tests
        assert (await login(client, acct, password="wrong-password")).status_code == 401
    locked = await login(client, acct)
    assert locked.status_code == 423 and locked.json()["error"]["code"] == "ACCOUNT_LOCKED"


async def test_logout_invalidates_token(client, db):
    org = await make_org(db, "ORGA")
    acct = await make_user(db, org, "W1")
    h = await bearer(client, acct)
    assert (await client.post("/auth/logout", headers=h)).status_code == 204
    r = await client.get("/worker/me", headers=h)
    assert r.status_code == 401 and r.json()["error"]["code"] == "SESSION_REVOKED"


async def test_bad_tokens_rejected(client):
    assert (await client.get("/worker/me")).status_code == 401
    r = await client.get("/worker/me", headers={"Authorization": "Bearer not.a.jwt"})
    assert r.status_code == 401 and r.json()["error"]["code"] == "UNAUTHORIZED"


async def test_suspension_takes_effect_immediately(client, db):
    org = await make_org(db, "ORGA")
    admin = await make_user(db, org, "A1", role=Role.ORG_ADMIN)
    worker = await make_user(db, org, "W1")
    ha, hw = await bearer(client, admin), await bearer(client, worker)

    r = await client.patch(f"/admin/workers/{worker.user_id}", headers=ha, json={"status": "SUSPENDED"})
    assert r.status_code == 200
    assert (await client.get("/worker/me", headers=hw)).status_code == 401
    relogin = await login(client, worker)
    assert relogin.status_code == 403 and relogin.json()["error"]["code"] == "ACCOUNT_INACTIVE"
    # A wrong password for a suspended account still says only "invalid credentials".
    assert (await login(client, worker, password="wrong")).json()["error"]["code"] == "INVALID_CREDENTIALS"


async def test_user_can_list_and_revoke_own_sessions(client, db):
    org = await make_org(db, "ORGA")
    acct = await make_user(db, org, "W1")
    h1 = await bearer(client, acct)
    second = (await login(client, acct)).json()

    sessions = (await client.get("/auth/sessions", headers=h1)).json()
    assert len(sessions) == 2 and sum(s["is_current"] for s in sessions) == 1

    r = await client.delete(f"/auth/sessions/{second['session_id']}", headers=h1)
    assert r.status_code == 204
    me = await client.get("/worker/me", headers={"Authorization": f"Bearer {second['access_token']}"})
    assert me.status_code == 401
