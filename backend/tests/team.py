"""Builds a small organisation inside the test database through the real API. Test-only."""

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from app.models import Role
from tests.conftest import Account, bearer, make_org, make_user


@dataclass
class Team:
    admin: Account
    supervisor: Account
    worker: Account
    other_worker: Account
    h_admin: dict
    h_sup: dict
    h_worker: dict
    h_other: dict
    site: dict
    zone: dict
    site2: dict


async def build_team(client, db, org_code: str = "ORGA") -> Team:
    org = await make_org(db, org_code)
    admin = await make_user(db, org, "A1", role=Role.ORG_ADMIN)
    sup = await make_user(db, org, "S1", role=Role.SUPERVISOR)
    worker = await make_user(db, org, "W1")
    other = await make_user(db, org, "W2")
    ha = await bearer(client, admin)
    site = (await client.post("/admin/sites", headers=ha, json={"code": "S1", "name": "Site one", "timezone": "Asia/Kolkata"})).json()
    site2 = (await client.post("/admin/sites", headers=ha, json={"code": "S2", "name": "Site two", "timezone": "Asia/Kolkata"})).json()
    zone = (await client.post(f"/admin/sites/{site['id']}/zones", headers=ha, json={"code": "Z1", "name": "Zone one"})).json()
    for acct in (worker, other):
        r = await client.put(f"/admin/workers/{acct.user_id}/sites", headers=ha, json={"site_ids": [site["id"]]})
        assert r.status_code == 200, r.text
    await client.patch(f"/admin/workers/{worker.user_id}", headers=ha, json={"supervisor_id": str(sup.user_id)})
    return Team(admin, sup, worker, other, ha, await bearer(client, sup), await bearer(client, worker),
                await bearer(client, other), site, zone, site2)


def now_iso(offset_minutes: float = 0) -> str:
    return (datetime.now(UTC) + timedelta(minutes=offset_minutes)).isoformat()


def new_id() -> str:
    return str(uuid.uuid4())
