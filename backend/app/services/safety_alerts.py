"""Safety alerts and evacuations: sent by responders, answered by workers (ACKNOWLEDGED / SAFE / NEED_HELP).

Workers see alerts when their app next reaches the server (no push yet). The evacuation board lists everyone
who had a shift at the site while the alert was active, so anyone who has not answered SAFE is visible.
"""

import uuid
from datetime import timedelta

from fastapi import Request
from sqlalchemy import or_, select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AuthContext
from app.core.errors import AppError, not_found
from app.core.security import utcnow
from app.models import (
    AlertResponse,
    AlertResponseStatus,
    NotificationCategory,
    SafetyAlert,
    Shift,
    Site,
    User,
    UserStatus,
    WorkerHeartbeat,
    WorkerSiteAssignment,
)
from app.schemas.safety import (
    AlertBoard,
    AlertCreate,
    AlertOut,
    AlertResponseIn,
    AlertResponseOut,
    BoardRow,
    MyAlertResponse,
)
from app.schemas.worker import PersonRef
from app.services import audit
from app.services.notifications import notify

SHOW_ENDED_FOR = timedelta(hours=24)


async def _names(db: AsyncSession, ids: set[uuid.UUID]) -> dict[uuid.UUID, str]:
    ids = {i for i in ids if i}
    return {u.id: u.full_name for u in await db.scalars(select(User).where(User.id.in_(ids)))} if ids else {}


async def _latest_responses(db: AsyncSession, alert_id: uuid.UUID,
                            worker_id: uuid.UUID | None = None) -> dict[uuid.UUID, AlertResponse]:
    q = (select(AlertResponse).where(AlertResponse.alert_id == alert_id)
         .order_by(AlertResponse.worker_id, AlertResponse.device_recorded_at.desc(),
                   AlertResponse.server_received_at.desc())
         .ext(distinct_on(AlertResponse.worker_id)))
    if worker_id is not None:
        q = q.where(AlertResponse.worker_id == worker_id)
    return {r.worker_id: r for r in await db.scalars(q)}


async def alert_out(db: AsyncSession, a: SafetyAlert, *, for_worker: uuid.UUID | None = None,
                    with_counts: bool = False) -> AlertOut:
    names = await _names(db, {a.created_by_id, a.ended_by_id})
    site = await db.get(Site, a.site_id) if a.site_id else None
    mine = None
    if for_worker is not None:
        r = (await _latest_responses(db, a.id, for_worker)).get(for_worker)
        if r is not None:
            mine = MyAlertResponse(status=r.status, note=r.note, device_recorded_at=r.device_recorded_at,
                                   server_received_at=r.server_received_at)
    counts = None
    if with_counts:
        counts = {s.value: 0 for s in AlertResponseStatus}
        for r in (await _latest_responses(db, a.id)).values():
            counts[r.status.value] += 1
    return AlertOut(id=a.id, site_id=a.site_id, site_name=site.name if site else None, severity=a.severity,
                    is_evacuation=a.is_evacuation, title=a.title, body=a.body, assembly_point=a.assembly_point,
                    created_by=names.get(a.created_by_id, ""), created_at=a.created_at, ended_at=a.ended_at,
                    ended_by=names.get(a.ended_by_id) if a.ended_by_id else None, end_note=a.end_note,
                    my_response=mine, response_counts=counts)


async def create(db: AsyncSession, ctx: AuthContext, body: AlertCreate, request: Request) -> AlertOut:
    site = None
    if body.site_id is not None:
        site = await db.get(Site, body.site_id)
        if site is None or site.organisation_id != ctx.org_id:
            raise not_found("Site")
    if body.is_evacuation and not body.assembly_point:
        raise AppError(400, "VALIDATION_ERROR", "Please check the highlighted fields.",
                       {"assembly_point": ["Say where people should go."]})
    me = ctx.user
    a = SafetyAlert(id=uuid.uuid4(), organisation_id=ctx.org_id, site_id=body.site_id, severity=body.severity,
                    is_evacuation=body.is_evacuation, title=body.title, body=body.body,
                    assembly_point=body.assembly_point, created_by_id=me.id)
    db.add(a)
    await db.flush()
    q = select(User.id).where(User.organisation_id == ctx.org_id, User.status == UserStatus.ACTIVE)
    if site is not None:
        q = q.where(User.id.in_(select(WorkerSiteAssignment.user_id).where(WorkerSiteAssignment.site_id == site.id)))
    prefix = "EVACUATE: " if body.is_evacuation else ("" if body.severity.value == "INFO" else f"{body.severity.value}: ")
    text = body.body + (f" Go to: {body.assembly_point}." if body.assembly_point else "")
    for uid in set(await db.scalars(q)) - {me.id}:
        notify(db, organisation_id=ctx.org_id, user_id=uid, category=NotificationCategory.SAFETY_ALERT,
               title=f"{prefix}{body.title}", body=text, entity_type="safety_alert", entity_id=a.id)
    audit.record(db, action="SAFETY_ALERT_SENT", entity_type="safety_alert", entity_id=a.id,
                 organisation_id=ctx.org_id, actor_user_id=me.id,
                 details={"severity": body.severity.value, "evacuation": body.is_evacuation,
                          "site_id": str(body.site_id) if body.site_id else None}, request=request)
    await db.commit()
    await db.refresh(a)
    return await alert_out(db, a, with_counts=True)


async def _get(db: AsyncSession, org_id: uuid.UUID, alert_id: uuid.UUID, lock: bool = False) -> SafetyAlert:
    q = select(SafetyAlert).where(SafetyAlert.id == alert_id, SafetyAlert.organisation_id == org_id)
    a = await db.scalar(q.with_for_update() if lock else q)
    if a is None:
        raise not_found("Alert")
    return a


async def end(db: AsyncSession, ctx: AuthContext, alert_id: uuid.UUID, note: str, request: Request) -> AlertOut:
    a = await _get(db, ctx.org_id, alert_id, lock=True)
    if a.ended_at is not None:
        raise AppError(409, "ALERT_ENDED", "This alert has already ended.")
    a.ended_at, a.ended_by_id, a.end_note = utcnow(), ctx.user.id, note
    audit.record(db, action="SAFETY_ALERT_ENDED", entity_type="safety_alert", entity_id=a.id,
                 organisation_id=ctx.org_id, actor_user_id=ctx.user.id, details={}, request=request)
    await db.commit()
    await db.refresh(a)
    return await alert_out(db, a, with_counts=True)


async def list_for_org(db: AsyncSession, org_id: uuid.UUID, active_only: bool, limit: int) -> list[AlertOut]:
    q = select(SafetyAlert).where(SafetyAlert.organisation_id == org_id)
    if active_only:
        q = q.where(SafetyAlert.ended_at.is_(None))
    rows = await db.scalars(q.order_by(SafetyAlert.created_at.desc()).limit(limit))
    return [await alert_out(db, a, with_counts=True) for a in rows]


async def _worker_site_ids(db: AsyncSession, user_id: uuid.UUID) -> list[uuid.UUID]:
    return list(await db.scalars(select(WorkerSiteAssignment.site_id).where(WorkerSiteAssignment.user_id == user_id)))


async def list_for_worker(db: AsyncSession, ctx: AuthContext) -> list[AlertOut]:
    """Active alerts for the worker's sites (and organisation-wide ones), plus those ended in the last day."""
    site_ids = await _worker_site_ids(db, ctx.user.id)
    since = utcnow() - SHOW_ENDED_FOR
    rows = await db.scalars(select(SafetyAlert).where(
        SafetyAlert.organisation_id == ctx.org_id,
        or_(SafetyAlert.site_id.is_(None), SafetyAlert.site_id.in_(site_ids)),
        or_(SafetyAlert.ended_at.is_(None), SafetyAlert.ended_at >= since),
    ).order_by(SafetyAlert.ended_at.is_(None).desc(), SafetyAlert.created_at.desc()).limit(50))
    return [await alert_out(db, a, for_worker=ctx.user.id) for a in rows]


async def respond(db: AsyncSession, ctx: AuthContext, alert_id: uuid.UUID, body: AlertResponseIn) -> AlertResponseOut:
    existing = await db.get(AlertResponse, body.id)
    if existing is not None:
        if existing.worker_id != ctx.user.id or existing.alert_id != alert_id:
            raise AppError(409, "EVENT_ID_CONFLICT", "This response id has already been used.")
        return AlertResponseOut(id=existing.id, status=existing.status, replayed=True)
    a = await _get(db, ctx.org_id, alert_id)
    if a.site_id is not None and a.site_id not in await _worker_site_ids(db, ctx.user.id):
        raise not_found("Alert")
    # Answers are accepted after the alert ended too: a late "SAFE" or "NEED_HELP" still matters.
    pos = body.position
    r = AlertResponse(id=body.id, organisation_id=ctx.org_id, alert_id=a.id, worker_id=ctx.user.id,
                      status=body.status, note=body.note, device_recorded_at=body.device_recorded_at,
                      position_source=pos.source, latitude=pos.latitude, longitude=pos.longitude,
                      accuracy_m=pos.accuracy_m, position_recorded_at=pos.recorded_at)
    db.add(r)
    if body.status == AlertResponseStatus.NEED_HELP:
        me = ctx.user
        recipients = {a.created_by_id} | ({me.supervisor_id} if me.supervisor_id else set())
        for uid in recipients - {me.id}:
            notify(db, organisation_id=ctx.org_id, user_id=uid, category=NotificationCategory.EMERGENCY_UPDATE,
                   title=f"NEEDS HELP: {me.full_name} ({me.employee_id})",
                   body=f"Answered '{a.title}' with NEED_HELP.{' ' + body.note if body.note else ''}",
                   entity_type="safety_alert", entity_id=a.id)
    await db.commit()
    return AlertResponseOut(id=r.id, status=r.status, replayed=False)


async def board(db: AsyncSession, ctx: AuthContext, alert_id: uuid.UUID) -> AlertBoard:
    a = await _get(db, ctx.org_id, alert_id)
    until = a.ended_at or utcnow()
    q = select(Shift.user_id).distinct().where(
        Shift.organisation_id == ctx.org_id, Shift.check_in_at <= until,
        or_(Shift.check_out_at.is_(None), Shift.check_out_at >= a.created_at))
    if a.site_id is not None:
        q = q.where(Shift.site_id == a.site_id)
    on_site = set(await db.scalars(q))
    latest = await _latest_responses(db, a.id)
    ids = on_site | set(latest)
    users = {u.id: u for u in await db.scalars(select(User).where(User.id.in_(ids)))} if ids else {}
    beats = ({h.user_id: h for h in await db.scalars(select(WorkerHeartbeat).where(WorkerHeartbeat.user_id.in_(ids)))}
             if ids else {})
    order = {AlertResponseStatus.NEED_HELP: 0, None: 1, AlertResponseStatus.ACKNOWLEDGED: 2, AlertResponseStatus.SAFE: 3}
    rows = []
    for uid in ids:
        r, u, hb = latest.get(uid), users[uid], beats.get(uid)
        rows.append(BoardRow(
            worker=PersonRef.model_validate(u), on_site_during_alert=uid in on_site,
            status=r.status if r else None, note=r.note if r else None,
            answered_at=r.device_recorded_at if r else None, position_source=r.position_source if r else None,
            latitude=r.latitude if r else None, longitude=r.longitude if r else None,
            last_heartbeat_at=hb.last_seen_at if hb else None))
    rows.sort(key=lambda x: (order[x.status], x.worker.full_name))
    unaccounted = sum(1 for x in rows if x.on_site_during_alert and x.status != AlertResponseStatus.SAFE)
    return AlertBoard(alert=await alert_out(db, a, with_counts=True), rows=rows, unaccounted=unaccounted)

