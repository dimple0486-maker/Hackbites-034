import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request
from sqlalchemy import case

from app.api.deps import AuthDep, DbDep
from app.core.errors import not_found
from app.models import WorkOrder, WorkOrderPriority
from app.schemas.operations import WorkOrderActionIn, WorkOrderActionResult, WorkOrderDetailOut, WorkOrderOut
from app.services.work_orders import GROUPS, load_query, work_order_out, worker_action

router = APIRouter(prefix="/work-orders", tags=["work orders"])

_PRIORITY_ORDER = case(
    {WorkOrderPriority.CRITICAL: 0, WorkOrderPriority.HIGH: 1, WorkOrderPriority.MEDIUM: 2, WorkOrderPriority.LOW: 3},
    value=WorkOrder.priority,
)


@router.get("/assigned", response_model=list[WorkOrderOut])
async def assigned(
    ctx: AuthDep,
    db: DbDep,
    group: Literal["open", "review", "closed"] = "open",
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
) -> list[WorkOrderOut]:
    """Work orders assigned to the signed-in worker. Only their own, never anyone else's."""
    q = load_query().where(
        WorkOrder.organisation_id == ctx.org_id,
        WorkOrder.assignee_id == ctx.user.id,
        WorkOrder.status.in_(GROUPS[group]),
    )
    if group == "closed":
        q = q.order_by(WorkOrder.updated_at.desc())
    else:
        q = q.order_by(_PRIORITY_ORDER, WorkOrder.due_at.asc().nulls_last(), WorkOrder.created_at)
    rows = await db.scalars(q.limit(limit))
    return [work_order_out(w) for w in rows]  # type: ignore[misc]


@router.get("/{work_order_id}", response_model=WorkOrderDetailOut)
async def get_work_order(work_order_id: uuid.UUID, ctx: AuthDep, db: DbDep) -> WorkOrderDetailOut:
    wo = await db.scalar(
        load_query().where(
            WorkOrder.id == work_order_id, WorkOrder.organisation_id == ctx.org_id, WorkOrder.assignee_id == ctx.user.id
        )
    )
    if wo is None:
        raise not_found("Work order")
    return work_order_out(wo, detail=True)  # type: ignore[return-value]


@router.post("/{work_order_id}/actions", response_model=WorkOrderActionResult)
async def act(
    work_order_id: uuid.UUID, body: WorkOrderActionIn, ctx: AuthDep, request: Request, db: DbDep
) -> WorkOrderActionResult:
    """acknowledge | start | hold | resume | submit | note. Safe to retry with the same event_id."""
    wo, replayed = await worker_action(db, ctx, work_order_id, body, request)
    return WorkOrderActionResult(work_order=work_order_out(wo, detail=True), replayed=replayed)  # type: ignore[arg-type]
