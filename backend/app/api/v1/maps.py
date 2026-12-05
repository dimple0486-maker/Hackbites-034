"""What the app downloads for a site (map, zones, checkpoints, assets, route blocks) and checkpoint scans."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Query
from sqlalchemy import select

from app.api.deps import AuthDep, DbDep, SettingsDep
from app.models import CheckpointScan
from app.schemas.maps import CheckpointScanIn, CheckpointScanOut, CheckpointScanResult, SiteMapBundle
from app.services import checkpoints as cp_svc
from app.services.site_maps import site_bundle

router = APIRouter(tags=["maps and positioning"])


@router.get("/sites/{site_id}/map", response_model=SiteMapBundle)
async def get_site_map(site_id: uuid.UUID, ctx: AuthDep, db: DbDep, settings: SettingsDep) -> SiteMapBundle:
    """Everything the app keeps offline for a site. `map` is null when no authorised map has been published."""
    return await site_bundle(db, ctx.user, site_id, settings.checkpoint_key.get_secret_value())


@router.post("/positions/checkpoints", response_model=CheckpointScanResult)
async def scan_checkpoint(body: CheckpointScanIn, ctx: AuthDep, db: DbDep, settings: SettingsDep) -> CheckpointScanResult:
    """Record a checkpoint scan made on the device (possibly offline, earlier). Replays return `replayed: true`."""
    scan, replayed = await cp_svc.record_scan(db, settings.checkpoint_key.get_secret_value(), ctx, body)
    return CheckpointScanResult(scan=scan, replayed=replayed)


@router.get("/positions/checkpoint-scans", response_model=list[CheckpointScanOut])
async def my_scans(ctx: AuthDep, db: DbDep, limit: Annotated[int, Query(ge=1, le=100)] = 20) -> list[CheckpointScanOut]:
    rows = await db.scalars(select(CheckpointScan).where(CheckpointScan.worker_id == ctx.user.id)
                            .order_by(CheckpointScan.device_recorded_at.desc()).limit(limit))
    return [await cp_svc.scan_out(db, s) for s in rows]
