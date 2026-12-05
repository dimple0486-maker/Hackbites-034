from typing import Annotated

from fastapi import APIRouter, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.api.deps import AuthDep, DbDep
from app.core.security import utcnow
from app.models import Shift, ShiftAssignment, ShiftStatus
from app.schemas.operations import CurrentShiftOut, ShiftAssignmentOut, ShiftEventIn, ShiftEventResult, ShiftOut, SiteRef
from app.schemas.worker import PersonRef
from app.services.shifts import apply_shift_event, shift_out

router = APIRouter(prefix="/shifts", tags=["shifts"])


@router.get("/current", response_model=CurrentShiftOut)
async def current_shift(ctx: AuthDep, db: DbDep) -> CurrentShiftOut:
    shift = await db.scalar(
        select(Shift)
        .where(Shift.user_id == ctx.user.id, Shift.status != ShiftStatus.ENDED)
        .options(selectinload(Shift.site), selectinload(Shift.events))
    )
    return CurrentShiftOut(shift=shift_out(shift) if shift else None)


@router.get("/history", response_model=list[ShiftOut])
async def shift_history(
    ctx: AuthDep, db: DbDep, limit: Annotated[int, Query(ge=1, le=100)] = 30, offset: Annotated[int, Query(ge=0)] = 0
) -> list[ShiftOut]:
    rows = await db.scalars(
        select(Shift)
        .where(Shift.user_id == ctx.user.id)
        .options(selectinload(Shift.site), selectinload(Shift.events))
        .order_by(Shift.check_in_at.desc())
        .limit(limit)
        .offset(offset)
    )
    return [shift_out(s) for s in rows]


@router.get("/assignments", response_model=list[ShiftAssignmentOut])
async def my_assignments(ctx: AuthDep, db: DbDep) -> list[ShiftAssignmentOut]:
    """Planned shifts that have not finished yet, soonest first."""
    rows = await db.scalars(
        select(ShiftAssignment)
        .where(
            ShiftAssignment.user_id == ctx.user.id,
            ShiftAssignment.cancelled_at.is_(None),
            ShiftAssignment.planned_end >= utcnow(),
        )
        .options(selectinload(ShiftAssignment.site))
        .order_by(ShiftAssignment.planned_start)
        .limit(50)
    )
    me = PersonRef.model_validate(ctx.user)
    return [
        ShiftAssignmentOut(id=a.id, user=me, site=SiteRef.model_validate(a.site), planned_start=a.planned_start,
                           planned_end=a.planned_end, notes=a.notes, cancelled_at=a.cancelled_at)
        for a in rows
    ]


@router.post("/events", response_model=ShiftEventResult)
async def record_shift_event(body: ShiftEventIn, ctx: AuthDep, request: Request, db: DbDep) -> ShiftEventResult:
    """Check in, start or end a break, or check out. Safe to retry with the same event_id."""
    shift, replayed = await apply_shift_event(db, ctx, body, request)
    return ShiftEventResult(shift=shift_out(shift), replayed=replayed)
