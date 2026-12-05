"""Route blocks and checkpoint scans for supervisors, safety officers and administrators."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import distinct_on

from app.api.deps import AuthContext, DbDep, require_roles
from app.core.errors import AppError, field_error, not_found
from app.core.security import utcnow
from app.models import (
    CheckpointScan,
    MapFeature,
    MapFeatureKind,
    NotificationCategory,
    Role,
    RouteBlock,
    User,
    UserStatus,
    WorkerSiteAssignment,
)
from app.schemas.maps import CheckpointScanOut, RouteBlockClear, RouteBlockCreate, RouteBlockOut
from app.services import audit
from app.services.checkpoints import scan_out
from app.services.notifications import notify
from app.services.site_maps import block_outs, current_map, site_for_viewer

router = APIRouter(prefix="/manage", tags=["supervision"])
SiteControlDep = Annotated[
    AuthContext, Depends(require_roles(Role.SUPERVISOR, Role.ORG_ADMIN, Role.SAFETY_OFFICER))
]


def _audit(db, ctx: AuthContext, request: Request, action: str, entity_id, details=None):
    audit.record(db, action=action, entity_type="route_block", entity_id=entity_id, organisation_id=ctx.org_id,
                 actor_user_id=ctx.user.id, details=details, request=request)


@router.get("/sites/{site_id}/route-blocks", response_model=list[RouteBlockOut])
async def list_blocks(site_id: uuid.UUID, ctx: SiteControlDep, db: DbDep,
                      include_cleared: bool = False) -> list[RouteBlockOut]:
    await site_for_viewer(db, ctx.user, site_id)
    return await block_outs(db, site_id, include_cleared)


@router.post("/sites/{site_id}/route-blocks", response_model=RouteBlockOut, status_code=201)
async def block_path(site_id: uuid.UUID, body: RouteBlockCreate, ctx: SiteControlDep, request: Request,
                     db: DbDep) -> RouteBlockOut:
    """Confirm a path as impassable. The app's routes avoid it, and workers at the site are notified."""
    site = await site_for_viewer(db, ctx.user, site_id)
    m = await current_map(db, site.id)
    path = None
    if m is not None:
        path = await db.scalar(select(MapFeature).where(MapFeature.map_id == m.id, MapFeature.kind == MapFeatureKind.PATH,
                                                        MapFeature.ref == body.path_ref))
    if path is None:
        raise field_error("path_ref", "No path with this reference on the current map of this site.")
    open_block = await db.scalar(select(RouteBlock.id).where(RouteBlock.site_id == site.id,
                                                             RouteBlock.path_ref == body.path_ref,
                                                             RouteBlock.cleared_at.is_(None)))
    if open_block is not None:
        raise AppError(409, "ALREADY_BLOCKED", "This path is already blocked.")
    b = RouteBlock(id=uuid.uuid4(), organisation_id=ctx.org_id, site_id=site.id, path_ref=body.path_ref,
                   reason=body.reason, blocked_by_id=ctx.user.id)
    db.add(b)
    label = path.name or body.path_ref
    workers = await db.scalars(select(User.id).join(WorkerSiteAssignment, WorkerSiteAssignment.user_id == User.id)
                               .where(WorkerSiteAssignment.site_id == site.id, User.status == UserStatus.ACTIVE))
    for uid in set(workers) - {ctx.user.id}:
        notify(db, organisation_id=ctx.org_id, user_id=uid, category=NotificationCategory.ROUTE_BLOCKED,
               title=f"Path blocked at {site.name}: {label}", body=f"{body.reason} Routes in the app now avoid it.",
               entity_type="site", entity_id=site.id)
    _audit(db, ctx, request, "ROUTE_BLOCKED", b.id, {"site_id": str(site.id), "path_ref": body.path_ref})
    await db.commit()
    return next(x for x in await block_outs(db, site.id) if x.id == b.id)


@router.post("/route-blocks/{block_id}/clear", response_model=RouteBlockOut)
async def clear_block(block_id: uuid.UUID, body: RouteBlockClear, ctx: SiteControlDep, request: Request,
                      db: DbDep) -> RouteBlockOut:
    b = await db.get(RouteBlock, block_id)
    if b is None or b.organisation_id != ctx.org_id:
        raise not_found("Route block")
    await site_for_viewer(db, ctx.user, b.site_id)
    if b.cleared_at is not None:
        raise AppError(409, "ALREADY_CLEARED", "This block has already been cleared.")
    b.cleared_at, b.cleared_by_id, b.clear_note = utcnow(), ctx.user.id, body.note
    _audit(db, ctx, request, "ROUTE_BLOCK_CLEARED", b.id, {"path_ref": b.path_ref})
    await db.commit()
    return next(x for x in await block_outs(db, b.site_id, include_cleared=True) if x.id == b.id)


@router.get("/checkpoint-scans", response_model=list[CheckpointScanOut])
async def list_scans(
    ctx: SiteControlDep,
    db: DbDep,
    site_id: uuid.UUID,
    worker_id: uuid.UUID | None = None,
    latest_per_worker: Annotated[bool, Query(description="Only each person's most recent scan at the site.")] = False,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
) -> list[CheckpointScanOut]:
    """Where people last confirmed their position. Only checkpoint scans are recorded; the app does not
    track locations continuously."""
    await site_for_viewer(db, ctx.user, site_id)
    q = select(CheckpointScan).where(CheckpointScan.organisation_id == ctx.org_id, CheckpointScan.site_id == site_id)
    if worker_id is not None:
        q = q.where(CheckpointScan.worker_id == worker_id)
    if latest_per_worker:
        q = q.ext(distinct_on(CheckpointScan.worker_id)).order_by(CheckpointScan.worker_id, CheckpointScan.device_recorded_at.desc())
    else:
        q = q.order_by(CheckpointScan.device_recorded_at.desc())
    rows = list(await db.scalars(q.limit(limit)))
    rows.sort(key=lambda s: s.device_recorded_at, reverse=True)
    return [await scan_out(db, s, with_worker=True) for s in rows]
