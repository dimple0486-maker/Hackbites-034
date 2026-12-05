"""Site maps, checkpoints, route blocks and assets. Coordinates here are made up for the throwaway test
database only; they describe no real place."""

import hashlib
import json

from app.models import Role
from tests.conftest import bearer, make_user
from tests.team import build_team, new_id, now_iso

X0, Y0 = 10.0, 20.0  # arbitrary test origin


def _line(ref, a, b, name=None):
    return {"type": "Feature", "properties": {"navi_kind": "PATH", "ref": ref, "name": name},
            "geometry": {"type": "LineString", "coordinates": [[X0 + a[0], Y0 + a[1]], [X0 + b[0], Y0 + b[1]]]}}


def _box(kind, x1, y1, x2, y2, **props):
    ring = [[X0 + x1, Y0 + y1], [X0 + x2, Y0 + y1], [X0 + x2, Y0 + y2], [X0 + x1, Y0 + y2], [X0 + x1, Y0 + y1]]
    return {"type": "Feature", "properties": {"navi_kind": kind, **props}, "geometry": {"type": "Polygon", "coordinates": [ring]}}


def _fc(*features):
    return {"type": "FeatureCollection", "features": list(features)}


async def _publish(client, h, site_id, fc, name="Drawing 12 rev B"):
    return await client.post(f"/admin/sites/{site_id}/maps", headers=h, data={"name": name},
                             files={"file": ("site.geojson", json.dumps(fc).encode(), "application/geo+json")})


async def _restricted_zone(client, t):
    z = (await client.post(f"/admin/sites/{t.site['id']}/zones", headers=t.h_admin,
                           json={"code": "HV", "name": "High voltage room", "is_restricted": True})).json()
    return z


def _good_map():
    return _fc(
        _line("P1", (0, 0), (0.001, 0), "Main tunnel"),
        _line("P2", (0.001, 0), (0.002, 0)),
        _line("P9", (0.005, 0.005), (0.006, 0.005)),
        _box("ZONE", 0.0012, -0.0005, 0.0019, 0.0005, zone_code="HV"),
        _box("AREA", -0.001, -0.001, 0, 0, name="Workshop"),
        {"type": "Feature", "properties": {"navi_kind": "EMERGENCY_EXIT", "name": "Exit A"},
         "geometry": {"type": "Point", "coordinates": [X0, Y0]}},
    )


async def test_map_upload_is_validated_and_versioned(client, db):
    t = await build_team(client, db)
    hv = await _restricted_zone(client, t)
    sid = t.site["id"]

    bundle = (await client.get(f"/sites/{sid}/map", headers=t.h_worker)).json()
    assert bundle["map"] is None and bundle["checkpoints"] == [] and bundle["assets"] == []

    assert (await _publish(client, t.h_sup, sid, _good_map())).status_code == 403

    bad = _fc(
        {"type": "Feature", "properties": {"navi_kind": "ROAD"}, "geometry": {"type": "Point", "coordinates": [1, 2]}},
        _line("P1", (0, 0), (0.001, 0)),
        _line("P1", (0, 0), (0, 0.001)),
        {"type": "Feature", "properties": {"navi_kind": "PATH"}, "geometry": {"type": "LineString", "coordinates": [[1, 2], [1, 3]]}},
        _box("ZONE", 0, 0, 1, 1, zone_code="NOPE"),
        {"type": "Feature", "properties": {"navi_kind": "AREA"},
         "geometry": {"type": "Polygon", "coordinates": [[[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]]]}},
        {"type": "Feature", "properties": {"navi_kind": "EMERGENCY_EXIT", "name": "X"},
         "geometry": {"type": "Point", "coordinates": [20.0, 95.0]}},
    )
    r = await _publish(client, t.h_admin, sid, bad)
    assert r.status_code == 400 and r.json()["error"]["code"] == "MAP_INVALID"
    problems = " | ".join(r.json()["error"]["fields"]["file"])
    for expected in ("navi_kind must be one of", "used by more than one path", "needs properties.ref",
                     "'NOPE' is not an active zone", "invalid outline", "WGS 84"):
        assert expected in problems, problems
    r = await client.post(f"/admin/sites/{sid}/maps", headers=t.h_admin, data={"name": "x"},
                          files={"file": ("m.json", b"{not json", "application/json")})
    assert r.status_code == 400

    r = await _publish(client, t.h_admin, sid, _good_map())
    assert r.status_code == 201, r.text
    m = r.json()
    assert m["version"] == 1
    assert m["summary"]["features"] == {"AREA": 1, "ZONE": 1, "PATH": 3, "EMERGENCY_EXIT": 1, "ASSEMBLY_POINT": 0}
    assert m["summary"]["path_networks"] == 2 and m["summary"]["path_edges"] == 3
    assert any("2 separate networks" in w for w in m["summary"]["warnings"])

    bundle = (await client.get(f"/sites/{sid}/map", headers=t.h_worker)).json()
    graph = bundle["map"]["route_graph"]
    p2 = next(e for e in graph["edges"] if e[3] == "P2")
    assert p2[4] == hv["id"]  # the edge lies in the restricted zone
    assert 100 < p2[2] < 110  # ~0.001 degrees of longitude at 20°N, in metres
    zones = {z["code"]: z for z in bundle["zones"]}
    assert zones["HV"]["authorised"] is False and zones["Z1"]["authorised"] is True

    # Not assigned to site two: not visible to the worker.
    assert (await client.get(f"/sites/{t.site2['id']}/map", headers=t.h_worker)).status_code == 404

    r = await _publish(client, t.h_admin, sid, _fc(_line("P1", (0, 0), (0.001, 0))), name="rev C")
    assert r.json()["version"] == 2
    assert any("HV has no boundary" in w for w in r.json()["summary"]["warnings"])
    bundle = (await client.get(f"/sites/{sid}/map", headers=t.h_worker)).json()
    assert bundle["map"]["version"] == 2 and len(bundle["map"]["features"]) == 1


async def test_checkpoint_codes_scans_and_restricted_zones(client, db):
    t = await build_team(client, db)
    hv = await _restricted_zone(client, t)
    sid = t.site["id"]
    safety = await make_user(db, await _org(db, t), "SO1", role=Role.SAFETY_OFFICER)

    r = await client.post(f"/admin/sites/{sid}/checkpoints", headers=t.h_admin,
                          json={"code": "CP-1", "name": "Shaft bottom", "latitude": Y0, "longitude": X0, "zone_id": hv["id"]})
    assert r.status_code == 201, r.text
    cp = r.json()
    payload = (await client.get(f"/admin/checkpoints/{cp['id']}/qr", headers=t.h_admin)).json()["qr_payload"]
    prefix, version, cp_id, token = payload.split(":")
    assert (prefix, version, cp_id) == ("NAVISYNC-CP", "1", cp["id"])
    svg = await client.get(f"/admin/checkpoints/{cp['id']}/qr.svg", headers=t.h_admin)
    assert svg.headers["content-type"].startswith("image/svg+xml") and "Shaft bottom" in svg.text

    offline = (await client.get(f"/sites/{sid}/map", headers=t.h_worker)).json()["checkpoints"][0]
    assert offline["token_sha256"] == hashlib.sha256(token.encode()).hexdigest()
    assert "token" not in offline and "token_version" not in offline

    scan = {"id": new_id(), "checkpoint_id": cp["id"], "token": token, "device_recorded_at": now_iso(-30)}
    r = await client.post("/positions/checkpoints", headers=t.h_worker, json=scan)
    assert r.status_code == 200, r.text
    s = r.json()
    assert s["replayed"] is False and s["scan"]["restricted_unauthorised"] is True
    assert s["scan"]["latitude"] == Y0 and s["scan"]["zone_name"] == "High voltage room"
    assert (await client.post("/positions/checkpoints", headers=t.h_worker, json=scan)).json()["replayed"] is True
    assert (await client.post("/positions/checkpoints", headers=t.h_other, json=scan)).json()["error"]["code"] == "EVENT_ID_CONFLICT"

    for h in (t.h_sup, await bearer(client, safety)):
        notes = (await client.get("/worker/notifications", headers=h)).json()["data"]
        assert [n["category"] for n in notes] == ["RESTRICTED_ZONE_ENTRY"]

    # Authorised for the zone: no flag.
    await client.put(f"/admin/workers/{t.worker.user_id}/zones", headers=t.h_admin, json={"zone_ids": [hv["id"]]})
    r = await client.post("/positions/checkpoints", headers=t.h_worker, json={**scan, "id": new_id()})
    assert r.json()["scan"]["restricted_unauthorised"] is False

    bad = await client.post("/positions/checkpoints", headers=t.h_worker, json={**scan, "id": new_id(), "token": "x" * 32})
    assert bad.status_code == 400 and bad.json()["error"]["code"] == "CHECKPOINT_CODE_REPLACED"

    # Reissued: the old print stops working.
    assert (await client.post(f"/admin/checkpoints/{cp['id']}/reissue", headers=t.h_admin)).json()["token_version"] == 2
    r = await client.post("/positions/checkpoints", headers=t.h_worker, json={**scan, "id": new_id()})
    assert r.json()["error"]["code"] == "CHECKPOINT_CODE_REPLACED"
    new_token = (await client.get(f"/admin/checkpoints/{cp['id']}/qr", headers=t.h_admin)).json()["qr_payload"].split(":")[3]

    await client.patch(f"/admin/checkpoints/{cp['id']}", headers=t.h_admin, json={"status": "INACTIVE"})
    r = await client.post("/positions/checkpoints", headers=t.h_worker, json={**scan, "id": new_id(), "token": new_token})
    assert r.json()["error"]["code"] == "CHECKPOINT_WITHDRAWN"
    assert (await client.get(f"/sites/{sid}/map", headers=t.h_worker)).json()["checkpoints"] == []

    # A checkpoint at a site the worker is not assigned to, and one in another organisation.
    cp2 = (await client.post(f"/admin/sites/{t.site2['id']}/checkpoints", headers=t.h_admin,
                             json={"code": "CP-9", "name": "Gate", "latitude": 1, "longitude": 1})).json()
    tok2 = (await client.get(f"/admin/checkpoints/{cp2['id']}/qr", headers=t.h_admin)).json()["qr_payload"].split(":")[3]
    r = await client.post("/positions/checkpoints", headers=t.h_worker,
                          json={"id": new_id(), "checkpoint_id": cp2["id"], "token": tok2, "device_recorded_at": now_iso()})
    assert r.status_code == 403 and r.json()["error"]["code"] == "SITE_NOT_ASSIGNED"
    other = await build_team(client, db, "ORGB")
    r = await client.post("/positions/checkpoints", headers=other.h_worker,
                          json={"id": new_id(), "checkpoint_id": cp["id"], "token": new_token, "device_recorded_at": now_iso()})
    assert r.status_code == 404

    mine = (await client.get("/positions/checkpoint-scans", headers=t.h_worker)).json()
    assert len(mine) == 2
    latest = (await client.get("/manage/checkpoint-scans", headers=t.h_sup,
                               params={"site_id": sid, "latest_per_worker": True})).json()
    assert len(latest) == 1 and latest[0]["worker"]["employee_id"] == "W1"
    assert (await client.get("/manage/checkpoint-scans", headers=t.h_worker, params={"site_id": sid})).status_code == 403


async def _org(db, t):
    from app.models import Organisation

    return await db.get(Organisation, t.admin.org_id)


async def test_route_blocks(client, db):
    t = await build_team(client, db)
    await _restricted_zone(client, t)
    sid = t.site["id"]
    body = {"path_ref": "P1", "reason": "Roof fall reported at chainage 40."}
    r = await client.post(f"/manage/sites/{sid}/route-blocks", headers=t.h_sup, json=body)
    assert r.status_code == 400  # no map yet
    await _publish(client, t.h_admin, sid, _good_map())

    assert (await client.post(f"/manage/sites/{sid}/route-blocks", headers=t.h_worker, json=body)).status_code == 403
    r = await client.post(f"/manage/sites/{sid}/route-blocks", headers=t.h_sup, json={**body, "path_ref": "NOPE"})
    assert r.status_code == 400 and "path_ref" in r.json()["error"]["fields"]
    r = await client.post(f"/manage/sites/{sid}/route-blocks", headers=t.h_sup, json=body)
    assert r.status_code == 201, r.text
    block = r.json()
    assert block["blocked_by"] == "Test user S1"
    assert (await client.post(f"/manage/sites/{sid}/route-blocks", headers=t.h_sup, json=body)).status_code == 409

    bundle = (await client.get(f"/sites/{sid}/map", headers=t.h_worker)).json()
    assert [b["path_ref"] for b in bundle["route_blocks"]] == ["P1"]
    notes = (await client.get("/worker/notifications", headers=t.h_worker)).json()["data"]
    assert notes[0]["category"] == "ROUTE_BLOCKED" and "Main tunnel" in notes[0]["title"]

    r = await client.post(f"/manage/route-blocks/{block['id']}/clear", headers=t.h_sup, json={"note": "Supported and inspected."})
    assert r.status_code == 200 and r.json()["cleared_by"] == "Test user S1"
    assert (await client.get(f"/sites/{sid}/map", headers=t.h_worker)).json()["route_blocks"] == []
    history = (await client.get(f"/manage/sites/{sid}/route-blocks", headers=t.h_sup,
                                params={"include_cleared": True})).json()
    assert len(history) == 1


async def test_assets(client, db):
    t = await build_team(client, db)
    sid = t.site["id"]
    r = await client.post(f"/admin/sites/{sid}/assets", headers=t.h_admin, json={"code": "PMP-1", "name": "Pump", "latitude": 1})
    assert r.status_code == 400
    r = await client.post(f"/admin/sites/{sid}/assets", headers=t.h_admin,
                          json={"code": "PMP-1", "name": "Dewatering pump", "asset_type": "Pump", "zone_id": t.zone["id"]})
    assert r.status_code == 201, r.text
    a = r.json()
    assert a["latitude"] is None  # location is optional and never guessed
    assert (await client.post(f"/admin/sites/{sid}/assets", headers=t.h_admin,
                              json={"code": "PMP-1", "name": "Dup"})).status_code == 400
    assert (await client.post(f"/admin/sites/{t.site2['id']}/assets", headers=t.h_admin,
                              json={"code": "X", "name": "X", "zone_id": t.zone["id"]})).status_code == 400
    r = await client.patch(f"/admin/assets/{a['id']}", headers=t.h_admin, json={"latitude": Y0, "longitude": X0})
    assert r.json()["latitude"] == Y0
    assert [x["code"] for x in (await client.get(f"/sites/{sid}/map", headers=t.h_worker)).json()["assets"]] == ["PMP-1"]
    await client.patch(f"/admin/assets/{a['id']}", headers=t.h_admin, json={"status": "INACTIVE"})
    assert (await client.get(f"/sites/{sid}/map", headers=t.h_worker)).json()["assets"] == []
