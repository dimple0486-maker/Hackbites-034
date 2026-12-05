import uuid
from typing import Annotated

from fastapi import APIRouter, Query, Response
from sqlalchemy import func, select, update

from app.api.deps import AuthDep, AuthPendingOkDep, DbDep
from app.core.errors import not_found
from app.core.permissions import permissions_for
from app.core.security import utcnow
from app.models import Notification
from app.schemas.operations import NotificationOut, NotificationPage
from app.schemas.worker import OrganisationRef, WorkerMe
from app.services.workers import assigned_sites, authorised_zones, load_user_full, refs

router = APIRouter(prefix="/worker", tags=["worker"])


@router.get("/me", response_model=WorkerMe)
async def me(ctx: AuthPendingOkDep, db: DbDep) -> WorkerMe:
    """Allowed before a forced password change so the app can show who is signing in."""
    user = await load_user_full(db, ctx.user.id, ctx.org_id)
    return WorkerMe(
        id=user.id,
        employee_id=user.employee_id,
        full_name=user.full_name,
        job_title=user.job_title,
        role=user.role,
        status=user.status,
        must_change_password=user.must_change_password,
        organisation=OrganisationRef.model_validate(user.organisation),
        sites=assigned_sites(user),
        zones=authorised_zones(user),
        permissions=permissions_for(user.role),
        server_time=utcnow(),
        **refs(user),
    )


# --- notifications ----------------------------------------------------------------------------

@router.get("/notifications", response_model=NotificationPage)
async def notifications(
    ctx: AuthDep,
    db: DbDep,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    unread_only: bool = False,
) -> NotificationPage:
    q = select(Notification).where(Notification.user_id == ctx.user.id)
    if unread_only:
        q = q.where(Notification.read_at.is_(None))
    rows = await db.scalars(q.order_by(Notification.created_at.desc()).limit(limit))
    unread = await db.scalar(
        select(func.count()).select_from(Notification).where(
            Notification.user_id == ctx.user.id, Notification.read_at.is_(None)
        )
    )
    return NotificationPage(data=[NotificationOut.model_validate(n) for n in rows], unread_count=unread or 0)


@router.post("/notifications/{notification_id}/read", status_code=204)
async def mark_read(notification_id: uuid.UUID, ctx: AuthDep, db: DbDep) -> Response:
    n = await db.get(Notification, notification_id)
    if n is None or n.user_id != ctx.user.id:
        raise not_found("Notification")
    if n.read_at is None:
        n.read_at = utcnow()
        await db.commit()
    return Response(status_code=204)


@router.post("/notifications/read-all", status_code=204)
async def mark_all_read(ctx: AuthDep, db: DbDep) -> Response:
    await db.execute(
        update(Notification)
        .where(Notification.user_id == ctx.user.id, Notification.read_at.is_(None))
        .values(read_at=utcnow())
    )
    await db.commit()
    return Response(status_code=204)
