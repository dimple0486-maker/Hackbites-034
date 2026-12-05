"""Inspections, defects and evidence files. Everything here exists only in the throwaway test database."""

import hashlib
import os

from sqlalchemy import select

from app.models import Organisation, Role
from tests.conftest import bearer, make_user
from tests.team import build_team, new_id, now_iso

ITEMS = [
    {"key": "guard", "text": "Guard in place"},
    {"key": "leak", "text": "No visible leaks", "allow_not_applicable": False},
    {"key": "label", "text": "Label legible", "note_required_if_non_compliant": False},
]


async def _template(client, t, items=ITEMS, code="PUMP"):
    r = await client.post("/admin/checklist-templates", headers=t.h_admin,
                          json={"code": code, "name": "Pump check", "items": items})
    assert r.status_code == 201, r.text
    return r.json()


async def _options(client, t, immediate=False):
    c = (await client.post("/admin/defect-categories", headers=t.h_admin,
                           json={"code": "MECH", "name": "Mechanical"})).json()
    s = (await client.post("/admin/severity-levels", headers=t.h_admin,
                           json={"code": "HIGH", "name": "High", "rank": 1,
                                 "requires_immediate_action": immediate})).json()
    return c, s


def _jpeg(size=2048) -> bytes:
    return b"\xff\xd8\xff\xe0" + os.urandom(size)


async def _upload(client, headers, data: bytes, file_id=None, sha=None, mime="image/jpeg"):
    file_id = file_id or new_id()
    return await client.post("/files", headers=headers,
                             data={"id": file_id, "sha256": sha or hashlib.sha256(data).hexdigest()},
                             files={"file": ("photo.jpg", data, mime)})


def _save(insp, responses, **kw):
    return {"event_id": new_id(), "base_version": insp["version"], "device_recorded_at": now_iso(),
            "responses": responses, **kw}


async def test_nothing_is_preconfigured_and_admin_config_is_admin_only(client, db):
    t = await build_team(client, db)
    assert (await client.get("/defects/options", headers=t.h_worker)).json() == {"categories": [], "severity_levels": []}
    assert (await client.get("/checklist-templates", headers=t.h_worker)).json() == []
    assert (await client.post("/admin/defect-categories", headers=t.h_sup,
                              json={"code": "X", "name": "X"})).status_code == 403
    await _options(client, t)
    await _template(client, t)
    opts = (await client.get("/defects/options", headers=t.h_worker)).json()
    assert [c["code"] for c in opts["categories"]] == ["MECH"]
    templates = (await client.get("/checklist-templates", headers=t.h_worker)).json()
    assert templates[0]["current"]["version"] == 1 and len(templates[0]["current"]["items"]) == 3
    r = await client.post("/admin/checklist-templates", headers=t.h_admin,
                          json={"code": "DUP", "name": "D", "items": [ITEMS[0], ITEMS[0]]})
    assert r.status_code == 400  # duplicate item keys


async def test_assigned_inspection_lifecycle(client, db):
    t = await build_team(client, db)
    tpl = await _template(client, t)
    r = await client.post("/manage/inspections", headers=t.h_sup, json={
        "template_id": tpl["id"], "site_id": t.site["id"], "zone_id": t.zone["id"],
        "inspector_id": str(t.worker.user_id), "instructions": "Check pump P-3.", "due_at": now_iso(60 * 24)})
    assert r.status_code == 201, r.text
    insp = r.json()
    assert insp["number"] == "INS-000001" and insp["status"] == "ASSIGNED"
    assert [x["value"] for x in insp["responses"]] == [None, None, None]  # never answered by default
    notes = (await client.get("/worker/notifications", headers=t.h_worker)).json()["data"]
    assert notes[0]["category"] == "INSPECTION_ASSIGNED" and notes[0]["entity_type"] == "inspection"

    listed = (await client.get("/inspections/assigned", headers=t.h_worker)).json()
    assert listed[0]["answered_count"] == 0 and listed[0]["item_count"] == 3

    r = await client.put(f"/inspections/{insp['id']}/draft", headers=t.h_worker,
                         json=_save(insp, [{"item_key": "guard", "value": "COMPLIANT"}]))
    insp = r.json()["inspection"]
    assert insp["status"] == "IN_PROGRESS" and insp["answered_count"] == 1

    # Submitting with gaps is refused, item by item, and nothing is saved.
    r = await client.post(f"/inspections/{insp['id']}/submit", headers=t.h_worker,
                          json=_save(insp, [{"item_key": "leak", "value": "NON_COMPLIANT"}]))
    assert r.status_code == 400 and r.json()["error"]["code"] == "INSPECTION_INCOMPLETE"
    assert set(r.json()["error"]["fields"]) == {"responses.leak", "responses.label"}
    r = await client.post(f"/inspections/{insp['id']}/submit", headers=t.h_worker,
                          json=_save(insp, [{"item_key": "leak", "value": "NOT_APPLICABLE"}]))
    assert r.status_code == 400 and "responses.leak" in r.json()["error"]["fields"]

    r = await client.post(f"/inspections/{insp['id']}/submit", headers=t.h_worker, json=_save(insp, [
        {"item_key": "leak", "value": "NON_COMPLIANT", "note": "Drip at the seal"},
        {"item_key": "label", "value": "NON_COMPLIANT"},  # note not required for this item
    ]))
    assert r.status_code == 200, r.text
    insp = r.json()["inspection"]
    assert insp["status"] == "SUBMITTED"
    sup = (await client.get("/worker/notifications", headers=t.h_sup)).json()["data"]
    assert sup[0]["category"] == "INSPECTION_SUBMITTED"

    # Supervisor returns it; the worker corrects and resubmits; supervisor accepts.
    r = await client.post(f"/manage/inspections/{insp['id']}/review", headers=t.h_sup, json={"action": "return"})
    assert r.status_code == 400  # needs a note
    await client.post(f"/manage/inspections/{insp['id']}/review", headers=t.h_sup,
                      json={"action": "return", "note": "Describe the label."})
    insp = (await client.get(f"/inspections/{insp['id']}", headers=t.h_worker)).json()
    assert insp["status"] == "RETURNED" and insp["latest_review"]["note"] == "Describe the label."
    insp = (await client.post(f"/inspections/{insp['id']}/submit", headers=t.h_worker, json=_save(
        insp, [{"item_key": "label", "value": "NON_COMPLIANT", "note": "Faded"}]))).json()["inspection"]
    r = await client.post(f"/manage/inspections/{insp['id']}/review", headers=t.h_sup, json={"action": "accept"})
    assert r.json()["status"] == "ACCEPTED"
    assert [e["action"] for e in r.json()["events"]] == ["assign", "save", "submit", "return", "submit", "accept"]

    closed = (await client.get("/inspections/assigned", headers=t.h_worker, params={"group": "closed"})).json()
    assert closed[0]["status"] == "ACCEPTED"
    # Workers cannot see each other's inspections or review.
    assert (await client.get(f"/inspections/{insp['id']}", headers=t.h_other)).status_code == 404
    assert (await client.get("/manage/inspections", headers=t.h_worker)).status_code == 403


async def test_self_started_inspection_offline_replay_and_conflict(client, db):
    t = await build_team(client, db)
    tpl = await _template(client, t)
    body = {"id": new_id(), "template_version_id": tpl["current"]["id"], "site_id": t.site["id"],
            "device_recorded_at": now_iso()}
    first = await client.post("/inspections", headers=t.h_worker, json=body)
    again = await client.post("/inspections", headers=t.h_worker, json=body)
    assert first.json()["replayed"] is False and again.json()["replayed"] is True
    insp = first.json()["inspection"]
    assert insp["id"] == body["id"] and insp["status"] == "IN_PROGRESS" and insp["reviewer"]["employee_id"] == "S1"
    assert (await client.post("/inspections", headers=t.h_other, json=body)).status_code == 409
    wrong_site = {**body, "id": new_id(), "site_id": t.site2["id"]}
    assert (await client.post("/inspections", headers=t.h_worker, json=wrong_site)).status_code == 400

    save = _save(insp, [{"item_key": "guard", "value": "COMPLIANT"}])
    a = await client.put(f"/inspections/{insp['id']}/draft", headers=t.h_worker, json=save)
    b = await client.put(f"/inspections/{insp['id']}/draft", headers=t.h_worker, json=save)
    assert a.json()["replayed"] is False and b.json()["replayed"] is True
    assert [e["action"] for e in b.json()["inspection"]["events"]] == ["start", "save"]

    # A new checklist version does not change an inspection already under way.
    await client.post(f"/admin/checklist-templates/{tpl['id']}/versions", headers=t.h_admin,
                      json={"items": [{"key": "new", "text": "New item"}]})
    cur = (await client.get(f"/inspections/{insp['id']}", headers=t.h_worker)).json()
    assert cur["template"]["current"]["version"] == 1 and cur["item_count"] == 3

    # Cancelled on the server while the device was offline: the queued save conflicts.
    stale = cur["version"]
    await client.post(f"/manage/inspections/{insp['id']}/review", headers=t.h_sup,
                      json={"action": "cancel", "note": "Duplicate"})
    r = await client.put(f"/inspections/{insp['id']}/draft", headers=t.h_worker,
                         json={**_save(cur, []), "base_version": stale - 1})
    assert r.status_code == 409 and r.json()["error"]["code"] == "CONFLICT"


async def test_file_upload_checks_and_scoped_download(client, db):
    t = await build_team(client, db)
    data = _jpeg()
    fid = new_id()
    r = await _upload(client, t.h_worker, data, fid)
    assert r.status_code == 200, r.text
    assert r.json()["file"]["mime_type"] == "image/jpeg" and r.json()["replayed"] is False
    assert (await _upload(client, t.h_worker, data, fid)).json()["replayed"] is True
    assert (await _upload(client, t.h_worker, _jpeg(), fid)).status_code == 409  # same id, different file

    assert (await _upload(client, t.h_worker, data, sha="0" * 64)).status_code == 400  # damaged in transit
    assert (await _upload(client, t.h_worker, b"%PDF-1.7 not a photo")).status_code == 415
    assert (await _upload(client, t.h_worker, _jpeg(101 * 1024))).status_code == 413

    got = await client.get(f"/files/{fid}", headers=t.h_worker)
    assert got.status_code == 200 and got.content == data
    assert (await client.get(f"/files/{fid}", headers=t.h_other)).status_code == 404
    assert (await client.get(f"/files/{fid}", headers=t.h_sup)).status_code == 200


async def test_defect_report_with_photo_follow_up_and_notifications(client, db):
    t = await build_team(client, db)
    org = await db.scalar(select(Organisation).where(Organisation.code == "ORGA"))
    officer = await make_user(db, org, "SO1", role=Role.SAFETY_OFFICER)
    h_officer = await bearer(client, officer)
    cat, sev = await _options(client, t, immediate=True)
    tpl = await _template(client, t)
    insp = (await client.post("/inspections", headers=t.h_worker, json={
        "id": new_id(), "template_version_id": tpl["current"]["id"], "site_id": t.site["id"],
        "device_recorded_at": now_iso()})).json()["inspection"]

    photo = _jpeg()
    fid = (await _upload(client, t.h_worker, photo)).json()["file"]["id"]
    body = {"id": new_id(), "site_id": t.site["id"], "zone_id": t.zone["id"], "category_id": cat["id"],
            "severity_id": sev["id"], "title": "Seal leaking", "description": "Oil dripping from pump seal.",
            "device_recorded_at": "2026-12-01T03:15:00+05:30", "inspection_id": insp["id"],
            "inspection_item_key": "leak", "file_ids": [fid]}

    # A photo that has not been uploaded cannot be attached.
    r = await client.post("/defects", headers=t.h_worker, json={**body, "id": new_id(), "file_ids": [new_id()]})
    assert r.status_code == 400 and "file_ids" in r.json()["error"]["fields"]
    # Another worker's photo cannot be attached either.
    other_fid = (await _upload(client, t.h_other, _jpeg())).json()["file"]["id"]
    r = await client.post("/defects", headers=t.h_worker, json={**body, "id": new_id(), "file_ids": [other_fid]})
    assert r.status_code == 400

    first = await client.post("/defects", headers=t.h_worker, json=body)
    assert first.status_code == 200, first.text
    again = await client.post("/defects", headers=t.h_worker, json=body)
    d = first.json()["defect"]
    assert again.json()["replayed"] is True and again.json()["defect"]["number"] == d["number"] == "DEF-000001"
    assert d["file_ids"] == [fid] and d["position_source"] == "NONE"
    assert d["reported_at"].startswith("2026-11-30T21:45:00")  # device time kept
    assert [h["to_status"] for h in d["history"]] == ["REPORTED"]

    detail = (await client.get(f"/inspections/{insp['id']}", headers=t.h_worker)).json()
    assert detail["defects"][0]["inspection_item_key"] == "leak"
    assert [x["id"] for x in (await client.get("/defects/my-reports", headers=t.h_worker)).json()] == [d["id"]]
    assert (await client.get(f"/defects/{d['id']}", headers=t.h_other)).status_code == 404

    # Supervisor and (because of the severity) the safety officer are told.
    for h in (t.h_sup, h_officer):
        assert (await client.get("/worker/notifications", headers=h)).json()["data"][0]["category"] == "DEFECT_REPORTED"

    path = f"/manage/defects/{d['id']}/status"
    assert (await client.post(path, headers=t.h_worker, json={"status": "ACKNOWLEDGED"})).status_code == 403
    assert (await client.post(path, headers=h_officer, json={"status": "ACTION_ASSIGNED"})).status_code == 400
    r = await client.post(path, headers=h_officer,
                          json={"status": "ACTION_ASSIGNED", "action_owner_id": str(t.other_worker.user_id)})
    assert r.status_code == 200 and r.json()["action_owner"]["employee_id"] == "W2"
    other_notes = (await client.get("/worker/notifications", headers=t.h_other)).json()["data"]
    assert other_notes[0]["category"] == "DEFECT_ACTION_ASSIGNED"
    assert (await client.post(path, headers=t.h_sup, json={"status": "CLOSED"})).status_code == 409
    assert (await client.post(path, headers=t.h_sup, json={"status": "RESOLVED"})).status_code == 400
    await client.post(path, headers=t.h_sup, json={"status": "RESOLVED", "note": "Seal replaced"})
    r = await client.post(path, headers=t.h_sup, json={"status": "CLOSED"})
    assert [h["to_status"] for h in r.json()["history"]] == ["REPORTED", "ACTION_ASSIGNED", "RESOLVED", "CLOSED"]
    mine = (await client.get(f"/defects/{d['id']}", headers=t.h_worker)).json()
    assert mine["status"] == "CLOSED"
    cats = [n["category"] for n in (await client.get("/worker/notifications", headers=t.h_worker)).json()["data"]]
    assert cats.count("DEFECT_UPDATED") == 3


async def test_defect_validation_and_organisation_scope(client, db):
    t = await build_team(client, db, "ORGA")
    u = await build_team(client, db, "ORGB")
    cat, sev = await _options(client, t)
    base = {"id": new_id(), "site_id": t.site["id"], "category_id": cat["id"], "severity_id": sev["id"],
            "title": "T", "description": "D", "device_recorded_at": now_iso()}
    # Another organisation's worker cannot use these categories or this site.
    r = await client.post("/defects", headers=u.h_worker, json={**base, "site_id": u.site["id"]})
    assert r.status_code == 400 and "category_id" in r.json()["error"]["fields"]
    r = await client.post("/defects", headers=t.h_worker, json={**base, "site_id": t.site2["id"]})
    assert r.status_code == 400 and "site_id" in r.json()["error"]["fields"]
    r = await client.post("/defects", headers=t.h_worker, json={**base, "inspection_item_key": "x"})
    assert r.status_code == 400
    await client.patch(f"/admin/defect-categories/{cat['id']}", headers=t.h_admin, json={"status": "INACTIVE"})
    r = await client.post("/defects", headers=t.h_worker, json=base)
    assert r.status_code == 400 and "category_id" in r.json()["error"]["fields"]
    assert (await client.get("/manage/defects", headers=u.h_sup)).json() == []
