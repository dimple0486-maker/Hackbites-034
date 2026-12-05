"""Supervision (SUPERVISOR and ORG_ADMIN): work orders, planned shifts, and who is checked in.
Until a supervisor portal exists, these are used through the interactive API docs at /docs."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.api.deps import AuthContext, DbDep, require_roles
from app.core.errors import AppError, field_error, not_found
from app.core.security import utcnow
from app.models import (
    NotificationCategory,
    RecordStatus,
    Role,
    Shift,
    ShiftAssignment,
    ShiftStatus,
    Site,
    User,
    UserStatus,
    WorkerSiteAssignment,
    WorkOrder,
    WorkOrderStatus,
)
from app.schemas.operations import (
    ReviewIn,
    ShiftAssignmentCreate,
    ShiftAssignmentOut,
    ShiftWithWorkerOut,
    SiteRef,
    WorkOrderCreate,
    WorkOrderDetailOut,
    WorkOrderOut,
    WorkOrderUpdate,
)
from app.schemas.worker import PersonRef
from app.services import audit
from app.services.notifications import notify
from app.services.shifts import shift_out
from app.services.work_orders import (
    create_work_order,
    load_query,
    load_work_order,
    review_work_order,
    update_work_order,
    work_order_out,
)

router = APIRouter(prefix="/manage", tags=["supervision"])
SupervisorDep = Annotated[AuthContext, Depends(require_roles(Role.SUPERVISOR, Role.ORG_ADMIN))]


# --- work orders ------------------------------------------------------------------------------

@router.post("/work-orders", response_model=WorkOrderDetailOut, status_code=201)
async def create(body: WorkOrderCreate, ctx: SupervisorDep, request: Request, db: DbDep) -> WorkOrderDetailOut:
    return work_order_out(await create_work_order(db, ctx, body, request), detail=True)  # type: ignore[return-value]


@router.get("/work-orders", response_model=list[WorkOrderOut])
async def list_work_orders(
    ctx: SupervisorDep,
    db: DbDep,
    status: Annotated[list[WorkOrderStatus] | None, Query()] = None,
    site_id: uuid.UUID | None = None,
    assignee_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[WorkOrderOut]:
    q = load_query().where(WorkOrder.organisation_id == ctx.org_id)
    if status:
        q = q.where(WorkOrder.status.in_(status))
    if site_id:
        q = q.where(WorkOrder.site_id == site_id)
    if assignee_id:
        q = q.where(WorkOrder.assignee_id == assignee_id)
    rows = await db.scalars(q.order_by(WorkOrder.updated_at.desc()).limit(limit).offset(offset))
    return [work_order_out(w) for w in rows]  # type: ignore[misc]


@router.get("/work-orders/{work_order_id}", response_model=WorkOrderDetailOut)
async def get_one(work_order_id: uuid.UUID, ctx: SupervisorDep, db: DbDep) -> WorkOrderDetailOut:
    return work_order_out(await load_work_order(db, work_order_id, ctx.org_id), detail=True)  # type: ignore[return-value]


@router.patch("/work-orders/{work_order_id}", response_model=WorkOrderDetailOut)
async def update(
    work_order_id: uuid.UUID, body: WorkOrderUpdate, ctx: SupervisorDep, request: Request, db: DbDep
) -> WorkOrderDetailOut:
    wo = await update_work_order(db, ctx, work_order_id, body, request)
    return work_order_out(wo, detail=True)  # type: ignore[return-value]


@router.post("/work-orders/{work_order_id}/review", response_model=WorkOrderDetailOut)
async def review(
    work_order_id: uuid.UUID, body: ReviewIn, ctx: SupervisorDep, request: Request, db: DbDep
) -> WorkOrderDetailOut:
    """approve | reject (note required) | complete | cancel (note required)."""
    wo = await review_work_order(db, ctx, work_order_id, body, request)
    return work_order_out(wo, detail=True)  # type: ignore[return-value]


# --- planned shifts ---------------------------------------------------------------------------

def _assignment_out(a: ShiftAssignment, user: User) -> ShiftAssignmentOut:
    return ShiftAssignmentOut(id=a.id, user=PersonRef.model_validate(user), site=SiteRef.model_validate(a.site),
                              planned_start=a.planned_start, planned_end=a.planned_end, notes=a.notes,
                              cancelled_at=a.cancelled_at)


@router.post("/shift-assignments", response_model=ShiftAssignmentOut, status_code=201)
async def plan_shift(body: ShiftAssignmentCreate, ctx: SupervisorDep, request: Request, db: DbDep) -> ShiftAssignmentOut:
    user = await db.get(User, body.user_id)
    if user is None or user.organisation_id != ctx.org_id or user.status != UserStatus.ACTIVE:
        raise field_error("user_id", "Active worker not found in your organisation.")
    site = await db.get(Site, body.site_id)
    if site is None or site.organisation_id != ctx.org_id or site.status != RecordStatus.ACTIVE:
        raise field_error("site_id", "Active site not found in your organisation.")
    assigned = await db.scalar(select(WorkerSiteAssignment.id).where(
        WorkerSiteAssignment.user_id == user.id, WorkerSiteAssignment.site_id == site.id))
    if assigned is None:
        raise field_error("site_id", "This worker is not assigned to this site.")
    overlap = await db.scalar(select(ShiftAssignment.id).where(
        ShiftAssignment.user_id == user.id, ShiftAssignment.cancelled_at.is_(None),
        ShiftAssignment.planned_start < body.planned_end, ShiftAssignment.planned_end > body.planned_start))
    if overlap is not None:
        raise AppError(409, "SHIFT_OVERLAP", "This worker already has a planned shift overlapping this time.")

    a = ShiftAssignment(id=uuid.uuid4(), organisation_id=ctx.org_id, user_id=user.id, site_id=site.id,
                        planned_start=body.planned_start, planned_end=body.planned_end, notes=body.notes,
                        created_by_id=ctx.user.id)
    db.add(a)
    notify(db, organisation_id=ctx.org_id, user_id=user.id, category=NotificationCategory.SHIFT_ASSIGNED,
           title="New planned shift", body=f"You have a planned shift at {site.name}.",
           entity_type="shift_assignment", entity_id=a.id)
    audit.record(db, action="SHIFT_ASSIGNMENT_CREATED", entity_type="shift_assignment", entity_id=a.id,
                 organisation_id=ctx.org_id, actor_user_id=ctx.user.id, details={"user_id": str(user.id)},
                 request=request)
    await db.commit()
    a.site = site
    return _assignment_out(a, user)


@router.get("/shift-assignments", response_model=list[ShiftAssignmentOut])
async def list_planned(
    ctx: SupervisorDep, db: DbDep, site_id: uuid.UUID | None = None, include_past: bool = False
) -> list[ShiftAssignmentOut]:
    q = select(ShiftAssignment, User).join(User, User.id == ShiftAssignment.user_id).where(
        ShiftAssignment.organisation_id == ctx.org_id).options(selectinload(ShiftAssignment.site))
    if site_id:
        q = q.where(ShiftAssignment.site_id == site_id)
    if not include_past:
        q = q.where(ShiftAssignment.planned_end >= utcnow())
    rows = await db.execute(q.order_by(ShiftAssignment.planned_start).limit(500))
    return [_assignment_out(a, u) for a, u in rows.all()]


@router.post("/shift-assignments/{assignment_id}/cancel", response_model=ShiftAssignmentOut)
async def cancel_planned(assignment_id: uuid.UUID, ctx: SupervisorDep, request: Request, db: DbDep) -> ShiftAssignmentOut:
    a = await db.scalar(select(ShiftAssignment).where(
        ShiftAssignment.id == assignment_id, ShiftAssignment.organisation_id == ctx.org_id
    ).options(selectinload(ShiftAssignment.site)).with_for_update())
    if a is None:
        raise not_found("Planned shift")
    if a.cancelled_at is None:
        a.cancelled_at = utcnow()
        notify(db, organisation_id=ctx.org_id, user_id=a.user_id, category=NotificationCategory.SHIFT_CANCELLED,
               title="Planned shift cancelled", body=f"A planned shift at {a.site.name} was cancelled.",
               entity_type="shift_assignment", entity_id=a.id)
        audit.record(db, action="SHIFT_ASSIGNMENT_CANCELLED", entity_type="shift_assignment", entity_id=a.id,
                     organisation_id=ctx.org_id, actor_user_id=ctx.user.id, request=request)
        await db.commit()
    user = await db.get(User, a.user_id)
    assert user is not None
    return _assignment_out(a, user)


# --- live shift status ------------------------------------------------------------------------

@router.get("/shifts", response_model=list[ShiftWithWorkerOut])
async def shifts(
    ctx: SupervisorDep,
    db: DbDep,
    open_only: bool = True,
    site_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 200,
) -> list[ShiftWithWorkerOut]:
    """Who is checked in (open_only=true), or recent shifts. Times are as recorded by each device."""
    q = select(Shift, User).join(User, User.id == Shift.user_id).where(Shift.organisation_id == ctx.org_id).options(
        selectinload(Shift.site), selectinload(Shift.events))
    if open_only:
        q = q.where(Shift.status != ShiftStatus.ENDED)
    if site_id:
        q = q.where(Shift.site_id == site_id)
    rows = await db.execute(q.order_by(Shift.check_in_at.desc()).limit(limit))
    return [ShiftWithWorkerOut(**shift_out(s).model_dump(), user=PersonRef.model_validate(u)) for s, u in rows.all()]
