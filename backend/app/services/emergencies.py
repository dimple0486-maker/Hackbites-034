"""SOS from workers' phones and responders' replies.

An SOS is accepted whenever it reaches the server: it is never refused for a wrong phone clock, an unknown
site or a withdrawn checkpoint (those details are dropped or flagged instead). Responders are notified in
the same transaction. Delivery to responders is in-app only (no push yet): they see it in the app's safety
console or the notifications list, so sites must keep their own alarm and radio procedures.
"""

import uuid
from datetime import timedelta

from fastapi import Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AuthContext
from app.core.errors import AppError, not_found
from app.core.security import utcnow
from app.models import (
    ACTIVE_EMERGENCY,
    Checkpoint,
    Emergency,
    EmergencyEvent,
    EmergencyEventType,
    EmergencyKind,
    EmergencyStatus,
    NotificationCategory,
    Role,
    Site,
    User,
    UserStatus,
)
from app.schemas.safety import EmergencyEventOut, EmergencyOut, SosCancelIn, SosIn, SosUpdateIn
from app.schemas.worker import PersonRef
from app.services import audit
from app.services.common import next_number
from app.services.notifications import notify

RESPONDER_ROLES = (Role.SAFETY_OFFICER, Role.ORG_ADMIN, Role.SUPERVISOR)
KIND_LABEL = {
    EmergencyKind.TRAPPED: "TRAPPED",
    EmergencyKind.INJURY: "Injury",
    EmergencyKind.FIRE_SMOKE: "Fire or smoke",
    EmergencyKind.GAS: "Gas",
    EmergencyKind.COLLAPSE: "Collapse",
    EmergencyKind.OTHER: "Emergency",
}
CLOCK_SUSPECT_AHEAD = timedelta(minutes=10)


async def responders(db: AsyncSession, org_id: uuid.UUID, worker: User) -> set[uuid.UUID]:
    """Every active safety officer and organisation administrator, plus the worker's own supervisor."""
    ids = set(await db.scalars(select(User.id).where(
        User.organisation_id == org_id, User.status == UserStatus.ACTIVE,
        User.role.in_([Role.SAFETY_OFFICER, Role.ORG_ADMIN]))))
    if worker.supervisor_id:
        ids.add(worker.supervisor_id)
    ids.discard(worker.id)
    return ids


def _ago(minutes: float) -> str:
    if minutes < 90:
        return f"{round(minutes)} min"
    return f"{minutes / 60:.1f} h"


async def build_out(db: AsyncSession, e: Emergency, with_events: bool = False, replayed: bool = False) -> EmergencyOut:
    worker = await db.get(User, e.worker_id)
    site = await db.get(Site, e.site_id) if e.site_id else None
    cp = await db.get(Checkpoint, e.checkpoint_id) if e.checkpoint_id else None
    events: list[EmergencyEvent] = []
    if with_events:
        events = list(await db.scalars(select(EmergencyEvent).where(EmergencyEvent.emergency_id == e.id)
                                       .order_by(EmergencyEvent.created_at)))
    ids = {x for x in (e.acknowledged_by_id, e.closed_by_id) if x} | {ev.actor_id for ev in events}
    names = {u.id: u.full_name for u in await db.scalars(select(User).where(User.id.in_(ids)))} if ids else {}
    return EmergencyOut(
        id=e.id, number=e.number, kind=e.kind, status=e.status, people_count=e.people_count, note=e.note,
        worker=PersonRef.model_validate(worker), site_id=e.site_id, site_name=site.name if site else None,
        site_emergency_phone=site.emergency_phone if site else None, shift_id=e.shift_id,
        checkpoint_code=cp.code if cp else None, checkpoint_name=cp.name if cp else None,
        position_source=e.position_source, latitude=e.latitude, longitude=e.longitude, accuracy_m=e.accuracy_m,
        position_recorded_at=e.position_recorded_at, device_recorded_at=e.device_recorded_at,
        server_received_at=e.server_received_at, device_clock_suspect=e.device_clock_suspect,
        acknowledged_by=names.get(e.acknowledged_by_id) if e.acknowledged_by_id else None,
        acknowledged_at=e.acknowledged_at, response_message=e.response_message,
        closed_by=names.get(e.closed_by_id) if e.closed_by_id else None, closed_at=e.closed_at,
        closing_note=e.closing_note,
        events=[EmergencyEventOut(type=ev.type, actor=names.get(ev.actor_id, ""), note=ev.note,
                                  people_count=ev.people_count, device_recorded_at=ev.device_recorded_at,
                                  created_at=ev.created_at) for ev in events],
        replayed=replayed,
    )


def _where_text(cp: Checkpoint | None, body: SosIn) -> str:
    pos = body.position
    if cp is not None:
        when = f", scanned {pos.recorded_at.isoformat(timespec='minutes')}" if pos.recorded_at else ""
        return f"Last known position: checkpoint {cp.code} ({cp.name}){when}."
    if pos.latitude is not None and pos.longitude is not None:
        acc = f" ±{round(pos.accuracy_m)} m" if pos.accuracy_m is not None else ""
        return f"Last known position ({pos.source.value}{acc}): {pos.latitude:.6f}, {pos.longitude:.6f}."
    return "No position was available on the phone."


async def raise_sos(db: AsyncSession, ctx: AuthContext, body: SosIn, request: Request) -> EmergencyOut:
    existing = await db.get(Emergency, body.id)
    if existing is not None:
        if existing.worker_id != ctx.user.id:
            raise AppError(409, "EVENT_ID_CONFLICT", "This emergency id has already been used.")
        return await build_out(db, existing, replayed=True)

    now = utcnow()
    site = await db.get(Site, body.site_id) if body.site_id else None
    if site is not None and site.organisation_id != ctx.org_id:
        site = None
    cp = await db.get(Checkpoint, body.checkpoint_id) if body.checkpoint_id else None
    if cp is not None and cp.organisation_id != ctx.org_id:
        cp = None
    if site is None and cp is not None:
        site = await db.get(Site, cp.site_id)
    pos = body.position

    worker = ctx.user
    org_id, worker_id, worker_name, employee_id = ctx.org_id, worker.id, worker.full_name, worker.employee_id
    e = Emergency(
        id=body.id, organisation_id=org_id, number=await next_number(db, org_id, "emergency", "SOS"),
        worker_id=worker_id, site_id=site.id if site else None, shift_id=body.shift_id, kind=body.kind,
        people_count=body.people_count, note=body.note, checkpoint_id=cp.id if cp else None,
        status=EmergencyStatus.OPEN, device_recorded_at=body.device_recorded_at,
        device_clock_suspect=body.device_recorded_at > now + CLOCK_SUSPECT_AHEAD,
        position_source=pos.source, latitude=pos.latitude, longitude=pos.longitude, accuracy_m=pos.accuracy_m,
        position_recorded_at=pos.recorded_at,
    )
    db.add(e)
    await db.flush()
    db.add(EmergencyEvent(id=uuid.uuid4(), emergency_id=e.id, type=EmergencyEventType.RAISED, actor_id=worker_id,
                          note=body.note, people_count=body.people_count, device_recorded_at=body.device_recorded_at))

    label = KIND_LABEL[body.kind]
    who = f"{worker_name} ({employee_id})"
    others = body.people_count - 1
    people = f"{who} and {others} other{'s' if others != 1 else ''}" if others > 0 else who
    delay_min = (now - body.device_recorded_at).total_seconds() / 60
    delay = (f" It was raised {_ago(delay_min)} before it reached the server (the phone was out of contact)."
             if delay_min >= 2 and not e.device_clock_suspect else "")
    clock = " The phone's clock looks wrong, so its time may be unreliable." if e.device_clock_suspect else ""
    site_txt = f" at {site.name}" if site else ""
    title = (f"SOS {label}: {people} trapped{site_txt}" if body.kind == EmergencyKind.TRAPPED
             else f"SOS {label}: {who}{site_txt}")
    site_line = f" Site: {site.name}." if site else ""
    text = (f"{people} raised an SOS ({label}).{site_line} {_where_text(cp, body)}"
            f"{' Note: ' + body.note if body.note else ''}{delay}{clock} Respond under /manage/emergencies "
            f"or in the app's safety console.")
    for uid in await responders(db, org_id, worker):
        notify(db, organisation_id=org_id, user_id=uid, category=NotificationCategory.EMERGENCY_SOS,
               title=title, body=text, entity_type="emergency", entity_id=e.id)
    audit.record(db, action="SOS_RAISED", entity_type="emergency", entity_id=e.id, organisation_id=org_id,
                 actor_user_id=worker_id, details={"kind": body.kind.value, "people_count": body.people_count},
                 request=request)
    await db.commit()
    await db.refresh(e)
    return await build_out(db, e)


async def _own(db: AsyncSession, ctx: AuthContext, emergency_id: uuid.UUID) -> Emergency:
    e = await db.scalar(select(Emergency).where(Emergency.id == emergency_id, Emergency.worker_id == ctx.user.id)
                        .with_for_update())
    if e is None:
        raise not_found("Emergency")
    return e


async def _replayed_event(db: AsyncSession, ctx: AuthContext, e: Emergency, event_id: uuid.UUID) -> bool:
    ev = await db.scalar(select(EmergencyEvent).where(EmergencyEvent.client_event_id == event_id))
    if ev is None:
        return False
    if ev.emergency_id != e.id or ev.actor_id != ctx.user.id:
        raise AppError(409, "EVENT_ID_CONFLICT", "This event id has already been used.")
    return True


async def worker_update(db: AsyncSession, ctx: AuthContext, emergency_id: uuid.UUID, body: SosUpdateIn) -> EmergencyOut:
    """More information from the worker. Accepted in any status: information is never refused in an emergency."""
    e = await _own(db, ctx, emergency_id)
    if await _replayed_event(db, ctx, e, body.event_id):
        return await build_out(db, e, replayed=True)
    org_id, worker = ctx.org_id, ctx.user
    db.add(EmergencyEvent(id=uuid.uuid4(), emergency_id=e.id, type=EmergencyEventType.WORKER_UPDATE,
                          actor_id=worker.id, client_event_id=body.event_id, note=body.note,
                          people_count=body.people_count, device_recorded_at=body.device_recorded_at))
    if body.people_count is not None:
        e.people_count = body.people_count
    parts = [p for p in (f"People: {body.people_count}." if body.people_count else None, body.note) if p]
    for uid in await responders(db, org_id, worker):
        notify(db, organisation_id=org_id, user_id=uid, category=NotificationCategory.EMERGENCY_UPDATE,
               title=f"{e.number} update from {worker.full_name}", body=" ".join(parts) or "No details given.",
               entity_type="emergency", entity_id=e.id)
    await db.commit()
    await db.refresh(e)
    return await build_out(db, e)


async def worker_cancel(db: AsyncSession, ctx: AuthContext, emergency_id: uuid.UUID, body: SosCancelIn,
                        request: Request) -> EmergencyOut:
    e = await _own(db, ctx, emergency_id)
    if await _replayed_event(db, ctx, e, body.event_id):
        return await build_out(db, e, replayed=True)
    org_id, worker = ctx.org_id, ctx.user
    db.add(EmergencyEvent(id=uuid.uuid4(), emergency_id=e.id, type=EmergencyEventType.CANCELLED, actor_id=worker.id,
                          client_event_id=body.event_id, note=body.note, device_recorded_at=body.device_recorded_at))
    if e.status in ACTIVE_EMERGENCY:
        e.status, e.closed_by_id, e.closed_at, e.closing_note = EmergencyStatus.CANCELLED, worker.id, utcnow(), body.note
        title = f"{e.number} withdrawn by {worker.full_name}"
    else:
        title = f"{e.number}: {worker.full_name} added a note after it was closed"
    for uid in await responders(db, org_id, worker):
        notify(db, organisation_id=org_id, user_id=uid, category=NotificationCategory.EMERGENCY_UPDATE,
               title=title, body=body.note, entity_type="emergency", entity_id=e.id)
    audit.record(db, action="SOS_CANCELLED", entity_type="emergency", entity_id=e.id, organisation_id=org_id,
                 actor_user_id=worker.id, details={}, request=request)
    await db.commit()
    await db.refresh(e)
    return await build_out(db, e)


async def _in_org(db: AsyncSession, ctx: AuthContext, emergency_id: uuid.UUID) -> Emergency:
    e = await db.scalar(select(Emergency).where(Emergency.id == emergency_id, Emergency.organisation_id == ctx.org_id)
                        .with_for_update())
    if e is None:
        raise not_found("Emergency")
    if e.worker_id == ctx.user.id:
        raise AppError(403, "SELF_REVIEW", "Someone else must respond to an emergency you raised.")
    return e


async def respond(db: AsyncSession, ctx: AuthContext, emergency_id: uuid.UUID, message: str,
                  request: Request) -> EmergencyOut:
    e = await _in_org(db, ctx, emergency_id)
    if e.status not in ACTIVE_EMERGENCY:
        raise AppError(409, "EMERGENCY_CLOSED", "This emergency is already closed.")
    now, me = utcnow(), ctx.user
    if e.status == EmergencyStatus.OPEN:
        e.status, e.acknowledged_by_id, e.acknowledged_at = EmergencyStatus.ACKNOWLEDGED, me.id, now
    e.response_message = message
    db.add(EmergencyEvent(id=uuid.uuid4(), emergency_id=e.id, type=EmergencyEventType.RESPONSE, actor_id=me.id,
                          note=message))
    notify(db, organisation_id=ctx.org_id, user_id=e.worker_id, category=NotificationCategory.EMERGENCY_RESPONSE,
           title=f"Your SOS was received by {me.full_name}", body=message, entity_type="emergency", entity_id=e.id)
    audit.record(db, action="SOS_RESPONDED", entity_type="emergency", entity_id=e.id, organisation_id=ctx.org_id,
                 actor_user_id=me.id, details={}, request=request)
    await db.commit()
    await db.refresh(e)
    return await build_out(db, e, with_events=True)


async def resolve(db: AsyncSession, ctx: AuthContext, emergency_id: uuid.UUID, note: str,
                  request: Request) -> EmergencyOut:
    e = await _in_org(db, ctx, emergency_id)
    if e.status not in ACTIVE_EMERGENCY:
        raise AppError(409, "EMERGENCY_CLOSED", "This emergency is already closed.")
    me = ctx.user
    e.status, e.closed_by_id, e.closed_at, e.closing_note = EmergencyStatus.RESOLVED, me.id, utcnow(), note
    db.add(EmergencyEvent(id=uuid.uuid4(), emergency_id=e.id, type=EmergencyEventType.RESOLVED, actor_id=me.id,
                          note=note))
    notify(db, organisation_id=ctx.org_id, user_id=e.worker_id, category=NotificationCategory.EMERGENCY_RESPONSE,
           title=f"{e.number} closed by {me.full_name}", body=note, entity_type="emergency", entity_id=e.id)
    audit.record(db, action="SOS_RESOLVED", entity_type="emergency", entity_id=e.id, organisation_id=ctx.org_id,
                 actor_user_id=me.id, details={}, request=request)
    await db.commit()
    await db.refresh(e)
    return await build_out(db, e, with_events=True)


async def list_for_org(db: AsyncSession, org_id: uuid.UUID, active_only: bool, limit: int) -> list[EmergencyOut]:
    q = select(Emergency).where(Emergency.organisation_id == org_id)
    if active_only:
        q = q.where(Emergency.status.in_(ACTIVE_EMERGENCY))
    # Open first (nobody has answered), then by when they reached the server, newest first.
    rows = await db.scalars(q.order_by((Emergency.status == EmergencyStatus.OPEN).desc(),
                                       Emergency.server_received_at.desc()).limit(limit))
    return [await build_out(db, e) for e in rows]


async def list_mine(db: AsyncSession, ctx: AuthContext, limit: int) -> list[EmergencyOut]:
    rows = await db.scalars(select(Emergency).where(Emergency.worker_id == ctx.user.id)
                            .order_by(Emergency.server_received_at.desc()).limit(limit))
    return [await build_out(db, e, with_events=True) for e in rows]

