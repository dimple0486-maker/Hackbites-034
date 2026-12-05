import uuid

from fastapi import Request
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import AuthContext
from app.core.errors import AppError, field_error, not_found
from app.models import (
    RecordStatus,
    Shift,
    ShiftAssignment,
    ShiftEvent,
    ShiftEventType,
    ShiftStatus,
    Site,
    WorkerSiteAssignment,
)
from app.schemas.operations import ShiftEventIn, ShiftEventOut, ShiftOut, SiteRef
from app.services import audit
from app.services.common import check_device_time

# event type -> (allowed current statuses, resulting status)
_TRANSITIONS: dict[ShiftEventType, tuple[set[ShiftStatus], ShiftStatus]] = {
    ShiftEventType.BREAK_START: ({ShiftStatus.ACTIVE}, ShiftStatus.ON_BREAK),
    ShiftEventType.BREAK_END: ({ShiftStatus.ON_BREAK}, ShiftStatus.ACTIVE),
    ShiftEventType.CHECK_OUT: ({ShiftStatus.ACTIVE, ShiftStatus.ON_BREAK}, ShiftStatus.ENDED),
}

_STATE_TEXT = {
    ShiftStatus.ACTIVE: "This shift is in progress, not on a break.",
    ShiftStatus.ON_BREAK: "This shift is on a break; end the break first.",
    ShiftStatus.ENDED: "This shift has already ended.",
}


async def load_shift(db: AsyncSession, shift_id: uuid.UUID) -> Shift:
    shift = await db.scalar(
        select(Shift)
        .where(Shift.id == shift_id)
        .options(selectinload(Shift.site), selectinload(Shift.events))
        .execution_options(populate_existing=True)
    )
    assert shift is not None
    return shift


def shift_out(shift: Shift) -> ShiftOut:
    return ShiftOut(
        id=shift.id,
        status=shift.status,
        site=SiteRef.model_validate(shift.site),
        shift_assignment_id=shift.shift_assignment_id,
        check_in_at=shift.check_in_at,
        check_out_at=shift.check_out_at,
        events=[ShiftEventOut.model_validate(e) for e in shift.events],
    )


async def _replay(db: AsyncSession, ctx: AuthContext, event_id: uuid.UUID) -> Shift | None:
    existing = await db.get(ShiftEvent, event_id)
    if existing is None:
        return None
    if existing.user_id != ctx.user.id:
        raise AppError(409, "EVENT_ID_CONFLICT", "This event id has already been used.")
    return await load_shift(db, existing.shift_id)


async def apply_shift_event(
    db: AsyncSession, ctx: AuthContext, body: ShiftEventIn, request: Request
) -> tuple[Shift, bool]:
    """Record one shift event. Returns (shift, replayed)."""
    if (shift := await _replay(db, ctx, body.event_id)) is not None:
        return shift, True
    check_device_time(body.device_recorded_at)
    me = ctx.user

    if body.type == ShiftEventType.CHECK_IN:
        assert body.site_id is not None
        assigned = await db.scalar(
            select(WorkerSiteAssignment.id)
            .join(Site, Site.id == WorkerSiteAssignment.site_id)
            .where(
                WorkerSiteAssignment.user_id == me.id,
                WorkerSiteAssignment.site_id == body.site_id,
                Site.organisation_id == me.organisation_id,
                Site.status == RecordStatus.ACTIVE,
            )
        )
        if assigned is None:
            raise field_error("site_id", "You are not assigned to this site.")
        open_shift = await db.scalar(select(Shift.id).where(Shift.user_id == me.id, Shift.status != ShiftStatus.ENDED))
        if open_shift is not None:
            raise AppError(409, "SHIFT_ALREADY_OPEN", "You are already checked in. Check out of that shift first.")
        if body.shift_assignment_id is not None:
            sa = await db.get(ShiftAssignment, body.shift_assignment_id)
            if sa is None or sa.user_id != me.id or sa.cancelled_at is not None or sa.site_id != body.site_id:
                raise field_error("shift_assignment_id", "This planned shift is not assigned to you at this site.")
        shift = Shift(
            id=body.event_id,
            organisation_id=me.organisation_id,
            user_id=me.id,
            site_id=body.site_id,
            shift_assignment_id=body.shift_assignment_id,
            status=ShiftStatus.ACTIVE,
            check_in_at=body.device_recorded_at,
        )
        db.add(shift)
        await db.flush()
    else:
        assert body.shift_id is not None
        shift = await db.get(Shift, body.shift_id, with_for_update=True)
        if shift is None or shift.user_id != me.id:
            raise not_found("Shift")
        allowed, result = _TRANSITIONS[body.type]
        if shift.status not in allowed:
            raise AppError(409, "INVALID_SHIFT_TRANSITION", _STATE_TEXT[shift.status])
        if body.device_recorded_at < shift.check_in_at:
            raise field_error("device_recorded_at", "This time is earlier than the shift's check-in.")
        shift.status = result
        if body.type == ShiftEventType.CHECK_OUT:
            shift.check_out_at = body.device_recorded_at

    p = body.position
    db.add(
        ShiftEvent(
            id=body.event_id,
            organisation_id=me.organisation_id,
            shift_id=shift.id,
            user_id=me.id,
            site_id=shift.site_id,
            event_type=body.type,
            device_recorded_at=body.device_recorded_at,
            device_session_id=ctx.session.id,
            note=body.note,
            position_source=p.source,
            latitude=p.latitude,
            longitude=p.longitude,
            accuracy_m=p.accuracy_m,
            position_recorded_at=p.recorded_at,
        )
    )
    audit.record(
        db, action=f"SHIFT_{body.type.value}", entity_type="shift", entity_id=shift.id,
        organisation_id=me.organisation_id, actor_user_id=me.id,
        details={"event_id": str(body.event_id), "position_source": p.source.value}, request=request,
    )
    shift_id = shift.id
    try:
        await db.commit()
    except IntegrityError:
        # A concurrent request recorded the same event, or opened another shift, first.
        await db.rollback()
        if (replayed := await _replay(db, ctx, body.event_id)) is not None:
            return replayed, True
        raise AppError(409, "SHIFT_ALREADY_OPEN", "You are already checked in. Check out of that shift first.")
    return await load_shift(db, shift_id), False
