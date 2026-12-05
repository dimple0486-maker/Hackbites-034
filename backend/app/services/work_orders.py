"""Work-order lifecycle. Every transition is decided here, on the server.

  ASSIGNED -> ACKNOWLEDGED -> IN_PROGRESS <-> ON_HOLD
  IN_PROGRESS -> SUBMITTED_FOR_REVIEW -> APPROVED -> COMPLETED
                                      -> REJECTED -> IN_PROGRESS
  any open status -> CANCELLED (supervisor)
"""

import uuid
from datetime import datetime

from fastapi import Request
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import AuthContext
from app.core.errors import AppError, field_error, not_found
from app.core.security import utcnow
from app.models import (
    TERMINAL_STATUSES,
    NotificationCategory,
    RecordStatus,
    Role,
    Site,
    User,
    UserStatus,
    WorkerSiteAssignment,
    WorkOrder,
    WorkOrderEvent,
    WorkOrderStatus,
    Zone,
)
from app.schemas.operations import (
    ReviewIn,
    SiteRef,
    WorkOrderActionIn,
    WorkOrderCreate,
    WorkOrderDetailOut,
    WorkOrderEventOut,
    WorkOrderOut,
    WorkOrderUpdate,
    ZoneRef,
)
from app.schemas.worker import PersonRef
from app.services import audit
from app.services.common import check_device_time, next_number
from app.services.notifications import notify
from app.services.sync_conflicts import record_conflict

S = WorkOrderStatus
OPEN = {S.ASSIGNED, S.ACKNOWLEDGED, S.IN_PROGRESS, S.ON_HOLD, S.SUBMITTED_FOR_REVIEW, S.APPROVED, S.REJECTED}

WORKER_TRANSITIONS: dict[str, tuple[set[WorkOrderStatus], WorkOrderStatus | None]] = {
    "acknowledge": ({S.ASSIGNED}, S.ACKNOWLEDGED),
    "start": ({S.ASSIGNED, S.ACKNOWLEDGED, S.REJECTED}, S.IN_PROGRESS),
    "hold": ({S.IN_PROGRESS}, S.ON_HOLD),
    "resume": ({S.ON_HOLD}, S.IN_PROGRESS),
    "submit": ({S.IN_PROGRESS}, S.SUBMITTED_FOR_REVIEW),
    "note": ({S.ASSIGNED, S.ACKNOWLEDGED, S.IN_PROGRESS, S.ON_HOLD, S.REJECTED}, None),
}
REVIEW_TRANSITIONS: dict[str, tuple[set[WorkOrderStatus], WorkOrderStatus]] = {
    "approve": ({S.SUBMITTED_FOR_REVIEW}, S.APPROVED),
    "reject": ({S.SUBMITTED_FOR_REVIEW}, S.REJECTED),
    "complete": ({S.APPROVED}, S.COMPLETED),
    "cancel": (OPEN, S.CANCELLED),
}
NOTE_REQUIRED = {"hold", "note", "reject", "cancel"}
REVIEWER_ROLES = {Role.SUPERVISOR, Role.ORG_ADMIN}

STATUS_TEXT = {
    S.ASSIGNED: "assigned", S.ACKNOWLEDGED: "acknowledged", S.IN_PROGRESS: "in progress",
    S.ON_HOLD: "on hold", S.SUBMITTED_FOR_REVIEW: "submitted for review", S.APPROVED: "approved",
    S.REJECTED: "returned for rework", S.COMPLETED: "completed", S.CANCELLED: "cancelled",
}

GROUPS: dict[str, set[WorkOrderStatus]] = {
    "open": {S.ASSIGNED, S.ACKNOWLEDGED, S.IN_PROGRESS, S.ON_HOLD, S.REJECTED},
    "review": {S.SUBMITTED_FOR_REVIEW},
    "closed": {S.APPROVED, S.COMPLETED, S.CANCELLED},
}

_LOAD = (
    selectinload(WorkOrder.site),
    selectinload(WorkOrder.zone),
    selectinload(WorkOrder.assignee),
    selectinload(WorkOrder.reviewer),
    selectinload(WorkOrder.created_by),
    selectinload(WorkOrder.events).selectinload(WorkOrderEvent.actor),
)


# --- loading and serialising -----------------------------------------------------------------

def load_query():
    return select(WorkOrder).options(*_LOAD).execution_options(populate_existing=True)


async def load_work_order(db: AsyncSession, wo_id: uuid.UUID, org_id: uuid.UUID) -> WorkOrder:
    wo = await db.scalar(load_query().where(WorkOrder.id == wo_id, WorkOrder.organisation_id == org_id))
    if wo is None:
        raise not_found("Work order")
    return wo


def _event_out(e: WorkOrderEvent) -> WorkOrderEventOut:
    return WorkOrderEventOut(
        id=e.id, action=e.action, from_status=e.from_status, to_status=e.to_status, note=e.note,
        actor=PersonRef.model_validate(e.actor), device_recorded_at=e.device_recorded_at,
        server_received_at=e.server_received_at,
    )


def work_order_out(wo: WorkOrder, detail: bool = False) -> WorkOrderOut | WorkOrderDetailOut:
    reviews = [e for e in wo.events if e.action in ("approve", "reject")]
    data = dict(
        id=wo.id, number=wo.number, title=wo.title, description=wo.description,
        safety_instructions=wo.safety_instructions, priority=wo.priority, status=wo.status, version=wo.version,
        site=SiteRef.model_validate(wo.site), zone=ZoneRef.model_validate(wo.zone) if wo.zone else None,
        assignee=PersonRef.model_validate(wo.assignee),
        reviewer=PersonRef.model_validate(wo.reviewer) if wo.reviewer else None,
        created_by=PersonRef.model_validate(wo.created_by), due_at=wo.due_at,
        created_at=wo.created_at, updated_at=wo.updated_at, acknowledged_at=wo.acknowledged_at,
        started_at=wo.started_at, submitted_at=wo.submitted_at, approved_at=wo.approved_at,
        completed_at=wo.completed_at, cancelled_at=wo.cancelled_at,
        latest_review=_event_out(reviews[-1]) if reviews else None,
    )
    if detail:
        return WorkOrderDetailOut(**data, events=[_event_out(e) for e in wo.events])
    return WorkOrderOut(**data)


# --- shared helpers ---------------------------------------------------------------------------

def _stamp(wo: WorkOrder, status: WorkOrderStatus, at: datetime) -> None:
    if status == S.ACKNOWLEDGED:
        wo.acknowledged_at = at
    elif status == S.IN_PROGRESS and wo.started_at is None:
        wo.started_at = at
    elif status == S.SUBMITTED_FOR_REVIEW:
        wo.submitted_at = at
    elif status == S.APPROVED:
        wo.approved_at = at
    elif status == S.COMPLETED:
        wo.completed_at = at
    elif status == S.CANCELLED:
        wo.cancelled_at = at


async def _next_number(db: AsyncSession, org_id: uuid.UUID) -> str:
    return await next_number(db, org_id, "work_order", "WO")


async def _active_user_in_org(db: AsyncSession, user_id: uuid.UUID, org_id: uuid.UUID, field: str) -> User:
    user = await db.get(User, user_id)
    if user is None or user.organisation_id != org_id:
        raise field_error(field, "Person not found in your organisation.")
    if user.status != UserStatus.ACTIVE:
        raise field_error(field, "This person's account is not active.")
    return user


async def _require_site_assignment(db: AsyncSession, user_id: uuid.UUID, site_id: uuid.UUID) -> None:
    ok = await db.scalar(
        select(WorkerSiteAssignment.id).where(
            WorkerSiteAssignment.user_id == user_id, WorkerSiteAssignment.site_id == site_id
        )
    )
    if ok is None:
        raise field_error("assignee_id", "This worker is not assigned to the work order's site.")


async def _validate_reviewer(db, reviewer_id: uuid.UUID, org_id: uuid.UUID, assignee_id: uuid.UUID) -> None:
    reviewer = await _active_user_in_org(db, reviewer_id, org_id, "reviewer_id")
    if reviewer.role not in REVIEWER_ROLES:
        raise field_error("reviewer_id", "The reviewer must be a supervisor or administrator.")
    if reviewer.id == assignee_id:
        raise field_error("reviewer_id", "A worker cannot review their own work order.")


async def _validate_zone(db, zone_id: uuid.UUID | None, site_id: uuid.UUID) -> None:
    if zone_id is None:
        return
    zone = await db.get(Zone, zone_id)
    if zone is None or zone.site_id != site_id:
        raise field_error("zone_id", "This zone is not part of the work order's site.")


def _audit(db, ctx: AuthContext, request: Request, action: str, wo: WorkOrder, details: dict | None = None):
    audit.record(
        db, action=action, entity_type="work_order", entity_id=wo.id, organisation_id=ctx.org_id,
        actor_user_id=ctx.user.id, details={"number": wo.number, **(details or {})}, request=request,
    )


def _notify_wo(db, wo: WorkOrder, user_id: uuid.UUID, category: NotificationCategory, title: str, body: str):
    notify(db, organisation_id=wo.organisation_id, user_id=user_id, category=category, title=title, body=body,
           entity_type="work_order", entity_id=wo.id)


# --- worker actions ---------------------------------------------------------------------------

async def worker_action(
    db: AsyncSession, ctx: AuthContext, wo_id: uuid.UUID, body: WorkOrderActionIn, request: Request
) -> tuple[WorkOrder, bool]:
    existing = await db.get(WorkOrderEvent, body.event_id)
    if existing is not None:
        if existing.actor_id != ctx.user.id or existing.work_order_id != wo_id:
            raise AppError(409, "EVENT_ID_CONFLICT", "This event id has already been used.")
        return await load_work_order(db, wo_id, ctx.org_id), True

    wo = await db.scalar(
        select(WorkOrder)
        .where(WorkOrder.id == wo_id, WorkOrder.organisation_id == ctx.org_id, WorkOrder.assignee_id == ctx.user.id)
        .with_for_update()
    )
    if wo is None:
        raise not_found("Work order")
    check_device_time(body.device_recorded_at)

    allowed, result = WORKER_TRANSITIONS[body.action]
    if wo.status not in allowed:
        changed = wo.version != body.base_version
        message = (f"This work order is {STATUS_TEXT[wo.status]}" + (" (it was changed on the server)" if changed else "")
                   + f"; '{body.action}' is not possible now.")
        if changed:
            raise await record_conflict(
                db, ctx, entity_type="work_order", entity_id=wo.id, entity_number=wo.number, action=body.action,
                body=body, event_id=body.event_id, base_version=body.base_version, server_version=wo.version,
                server_status=wo.status.value, device_recorded_at=body.device_recorded_at, message=message,
            )
        raise AppError(409, "INVALID_TRANSITION", message)
    if body.action in NOTE_REQUIRED and not body.note:
        raise field_error("note", "Add a note explaining this.")
    if body.action == "start" and wo.safety_instructions and not body.safety_instructions_acknowledged:
        raise field_error(
            "safety_instructions_acknowledged", "Confirm you have read the safety instructions before starting."
        )

    from_status = wo.status
    if result is not None:
        wo.status = result
        _stamp(wo, result, body.device_recorded_at)
    wo.version += 1
    db.add(
        WorkOrderEvent(
            id=body.event_id, organisation_id=ctx.org_id, work_order_id=wo.id, actor_id=ctx.user.id,
            action=body.action, from_status=from_status.value, to_status=result.value if result else None,
            note=body.note, base_version=body.base_version, device_recorded_at=body.device_recorded_at,
        )
    )
    if body.action == "submit":
        reviewer = wo.reviewer_id or wo.created_by_id
        if reviewer != ctx.user.id:
            _notify_wo(db, wo, reviewer, NotificationCategory.WORK_ORDER_SUBMITTED,
                       f"{wo.number} submitted for review", f"{ctx.user.full_name} submitted “{wo.title}”.")
    _audit(db, ctx, request, f"WORK_ORDER_{body.action.upper()}", wo,
           {"event_id": str(body.event_id), "safety_ack": body.safety_instructions_acknowledged})
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        existing = await db.get(WorkOrderEvent, body.event_id)
        if existing is not None and existing.actor_id == ctx.user.id:
            return await load_work_order(db, wo_id, ctx.org_id), True
        raise
    return await load_work_order(db, wo_id, ctx.org_id), False


# --- supervisor actions -----------------------------------------------------------------------

async def create_work_order(db: AsyncSession, ctx: AuthContext, body: WorkOrderCreate, request: Request) -> WorkOrder:
    site = await db.get(Site, body.site_id)
    if site is None or site.organisation_id != ctx.org_id or site.status != RecordStatus.ACTIVE:
        raise field_error("site_id", "Active site not found in your organisation.")
    await _validate_zone(db, body.zone_id, site.id)
    assignee = await _active_user_in_org(db, body.assignee_id, ctx.org_id, "assignee_id")
    await _require_site_assignment(db, assignee.id, site.id)

    reviewer_id = body.reviewer_id
    if reviewer_id is None:
        # Default: the assignee's supervisor, otherwise whoever creates it (never the assignee).
        candidates = [assignee.supervisor_id, ctx.user.id]
        reviewer_id = next((c for c in candidates if c is not None and c != assignee.id), None)
    if reviewer_id is not None:
        await _validate_reviewer(db, reviewer_id, ctx.org_id, assignee.id)

    wo = WorkOrder(
        id=uuid.uuid4(), organisation_id=ctx.org_id, number=await _next_number(db, ctx.org_id),
        site_id=site.id, zone_id=body.zone_id, title=body.title, description=body.description,
        safety_instructions=body.safety_instructions, priority=body.priority, status=S.ASSIGNED,
        assignee_id=assignee.id, reviewer_id=reviewer_id, created_by_id=ctx.user.id, due_at=body.due_at,
    )
    db.add(wo)
    db.add(WorkOrderEvent(organisation_id=ctx.org_id, work_order_id=wo.id, actor_id=ctx.user.id,
                          action="create", to_status=S.ASSIGNED.value))
    _notify_wo(db, wo, assignee.id, NotificationCategory.WORK_ORDER_ASSIGNED,
               f"New work order {wo.number}", f"“{wo.title}” at {site.name} has been assigned to you.")
    _audit(db, ctx, request, "WORK_ORDER_CREATED", wo, {"assignee_id": str(assignee.id)})
    await db.commit()
    return await load_work_order(db, wo.id, ctx.org_id)


async def update_work_order(
    db: AsyncSession, ctx: AuthContext, wo_id: uuid.UUID, body: WorkOrderUpdate, request: Request
) -> WorkOrder:
    wo = await db.scalar(
        select(WorkOrder).where(WorkOrder.id == wo_id, WorkOrder.organisation_id == ctx.org_id).with_for_update()
    )
    if wo is None:
        raise not_found("Work order")
    if wo.status in TERMINAL_STATUSES:
        raise AppError(409, "WORK_ORDER_CLOSED", f"This work order is {STATUS_TEXT[wo.status]} and cannot be changed.")
    changes = body.model_dump(exclude_unset=True)
    for f in ("title", "description", "priority"):
        if f in changes and changes[f] is None:
            raise field_error(f, "This field cannot be empty.")
    if not changes:
        return await load_work_order(db, wo.id, ctx.org_id)

    if "zone_id" in changes:
        await _validate_zone(db, changes["zone_id"], wo.site_id)
    if "safety_instructions" in changes and not changes["safety_instructions"]:
        changes["safety_instructions"] = None

    old_assignee = wo.assignee_id
    new_assignee = changes.get("assignee_id") or old_assignee
    if "assignee_id" in changes:
        if changes["assignee_id"] is None:
            raise field_error("assignee_id", "A work order must have an assignee.")
        await _active_user_in_org(db, new_assignee, ctx.org_id, "assignee_id")
        await _require_site_assignment(db, new_assignee, wo.site_id)
    reviewer = changes.get("reviewer_id", wo.reviewer_id)
    if reviewer is not None and ("reviewer_id" in changes or new_assignee != old_assignee):
        await _validate_reviewer(db, reviewer, ctx.org_id, new_assignee)

    for k, v in changes.items():
        setattr(wo, k, v)
    wo.version += 1
    from_status = wo.status

    if new_assignee != old_assignee:
        # Work restarts with the new person; the previous assignee keeps no access.
        wo.status = S.ASSIGNED
        db.add(WorkOrderEvent(organisation_id=ctx.org_id, work_order_id=wo.id, actor_id=ctx.user.id,
                              action="reassign", from_status=from_status.value, to_status=S.ASSIGNED.value))
        _notify_wo(db, wo, old_assignee, NotificationCategory.WORK_ORDER_REASSIGNED,
                   f"{wo.number} reassigned", f"“{wo.title}” is no longer assigned to you.")
        _notify_wo(db, wo, new_assignee, NotificationCategory.WORK_ORDER_ASSIGNED,
                   f"Work order {wo.number} assigned to you", f"“{wo.title}” has been assigned to you.")
    else:
        fields = ", ".join(sorted(k.replace("_id", "").replace("_", " ") for k in changes))
        db.add(WorkOrderEvent(organisation_id=ctx.org_id, work_order_id=wo.id, actor_id=ctx.user.id,
                              action="update", from_status=from_status.value, note=f"Changed: {fields}"))
        _notify_wo(db, wo, wo.assignee_id, NotificationCategory.WORK_ORDER_UPDATED,
                   f"{wo.number} updated", f"Your supervisor changed: {fields}.")
    _audit(db, ctx, request, "WORK_ORDER_UPDATED", wo, {k: str(v) for k, v in changes.items()})
    await db.commit()
    return await load_work_order(db, wo.id, ctx.org_id)


async def review_work_order(
    db: AsyncSession, ctx: AuthContext, wo_id: uuid.UUID, body: ReviewIn, request: Request
) -> WorkOrder:
    wo = await db.scalar(
        select(WorkOrder).where(WorkOrder.id == wo_id, WorkOrder.organisation_id == ctx.org_id).with_for_update()
    )
    if wo is None:
        raise not_found("Work order")
    allowed, result = REVIEW_TRANSITIONS[body.action]
    if wo.status not in allowed:
        raise AppError(409, "INVALID_TRANSITION",
                       f"This work order is {STATUS_TEXT[wo.status]}; '{body.action}' is not possible now.")
    if body.action != "cancel" and wo.assignee_id == ctx.user.id:
        raise AppError(403, "SELF_REVIEW", "You cannot review your own work.")
    if body.action in NOTE_REQUIRED and not body.note:
        raise field_error("note", "Add a note explaining this decision.")

    from_status = wo.status
    wo.status = result
    _stamp(wo, result, utcnow())
    wo.version += 1
    db.add(WorkOrderEvent(organisation_id=ctx.org_id, work_order_id=wo.id, actor_id=ctx.user.id,
                          action=body.action, from_status=from_status.value, to_status=result.value, note=body.note))
    titles = {
        "approve": (NotificationCategory.WORK_ORDER_REVIEWED, f"{wo.number} approved"),
        "reject": (NotificationCategory.WORK_ORDER_REVIEWED, f"{wo.number} returned for rework"),
        "complete": (NotificationCategory.WORK_ORDER_REVIEWED, f"{wo.number} closed as completed"),
        "cancel": (NotificationCategory.WORK_ORDER_CANCELLED, f"{wo.number} cancelled"),
    }
    category, title = titles[body.action]
    if wo.assignee_id != ctx.user.id:
        _notify_wo(db, wo, wo.assignee_id, category, title, body.note or f"“{wo.title}”")
    _audit(db, ctx, request, f"WORK_ORDER_{body.action.upper()}", wo)
    await db.commit()
    return await load_work_order(db, wo.id, ctx.org_id)
