"""Site maps, assets and checkpoints (ORG_ADMIN). Nothing is created automatically: every map, asset and
checkpoint is entered by an authorised administrator from the organisation's own surveyed data."""

import json
import uuid
from typing import Annotated

from fastapi import APIRouter, File, Form, Request, UploadFile
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.api.deps import AuthContext, DbDep, OrgAdminDep, SettingsDep
from app.core.errors import AppError, field_error, not_found
from app.models import Asset, Checkpoint, MapFeature, RecordStatus, Site, SiteMap, Zone
from app.schemas.maps import (
    AssetCreate,
    AssetOut,
    AssetUpdate,
    CheckpointAdminOut,
    CheckpointCreate,
    CheckpointQrOut,
    CheckpointUpdate,
    SiteMapDetailOut,
    SiteMapOut,
)
from app.services import audit
from app.services.checkpoints import qr_payload, qr_svg
from app.services.site_maps import map_detail, next_map_version, parse_map

router = APIRouter(prefix="/admin", tags=["admin: maps"])


def _audit(db, ctx: AuthContext, request: Request, action: str, entity_type: str, entity_id, details=None):
    audit.record(db, action=action, entity_type=entity_type, entity_id=entity_id, organisation_id=ctx.org_id,
                 actor_user_id=ctx.user.id, details=details, request=request)


async def _site(db, site_id: uuid.UUID, org_id: uuid.UUID) -> Site:
    site = await db.get(Site, site_id)
    if site is None or site.organisation_id != org_id:
        raise not_found("Site")
    return site


async def _in_org(db, model, obj_id: uuid.UUID, org_id: uuid.UUID, what: str):
    obj = await db.get(model, obj_id)
    if obj is None or obj.organisation_id != org_id:
        raise not_found(what)
    return obj


async def _zone_check(db, zone_id: uuid.UUID | None, site_id: uuid.UUID) -> None:
    if zone_id is not None:
        zone = await db.get(Zone, zone_id)
        if zone is None or zone.site_id != site_id:
            raise field_error("zone_id", "This zone is not part of the site.")


async def _commit_unique(db, field: str, message: str) -> None:
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise field_error(field, message) from exc


def _changes(body, required: tuple[str, ...]) -> dict:
    changes = body.model_dump(exclude_unset=True)
    for k in required:
        if k in changes and changes[k] is None:
            raise field_error(k, "This field cannot be empty.")
    return changes


# --- site maps -----------------------------------------------------------------------------------

@router.post("/sites/{site_id}/maps", response_model=SiteMapOut, status_code=201)
async def publish_map(
    site_id: uuid.UUID,
    ctx: OrgAdminDep,
    request: Request,
    db: DbDep,
    settings: SettingsDep,
    file: Annotated[UploadFile, File(description="GeoJSON FeatureCollection in WGS 84. See the backend README for the properties.")],
    name: Annotated[str, Form(min_length=1, max_length=200, description="Where this map came from, e.g. drawing number and revision.")],
    note: Annotated[str | None, Form(max_length=2000)] = None,
) -> SiteMapOut:
    """Publish a new version of the site's authorised map. Earlier versions are kept; the newest is used."""
    site = await _site(db, site_id, ctx.org_id)
    raw = await file.read(settings.max_upload_bytes + 1)
    if len(raw) > settings.max_upload_bytes:
        raise AppError(413, "FILE_TOO_LARGE", f"The map file is larger than {settings.max_upload_bytes // (1024 * 1024)} MB.")
    try:
        data = json.loads(raw.decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise field_error("file", f"Not valid JSON: {exc}") from exc
    zones = {z.code: z for z in await db.scalars(select(Zone).where(Zone.site_id == site.id,
                                                                     Zone.status == RecordStatus.ACTIVE))}
    features, bbox, graph, summary = parse_map(data, zones)

    await db.execute(select(Site.id).where(Site.id == site.id).with_for_update())  # one publish at a time per site
    m = SiteMap(id=uuid.uuid4(), organisation_id=ctx.org_id, site_id=site.id, version=await next_map_version(db, site.id),
                name=name.strip(), note=(note or "").strip() or None, bbox=bbox, route_graph=graph, summary=summary,
                published_by_id=ctx.user.id)
    db.add(m)
    await db.flush()  # features reference the map
    for f in features:
        db.add(MapFeature(organisation_id=ctx.org_id, map_id=m.id, **f))
    _audit(db, ctx, request, "SITE_MAP_PUBLISHED", "site_map", m.id,
           {"site_id": str(site.id), "version": m.version, "name": m.name, "features": summary["features"]})
    await db.commit()
    await db.refresh(m)
    return SiteMapOut.model_validate(m)


@router.get("/sites/{site_id}/maps", response_model=list[SiteMapOut])
async def list_maps(site_id: uuid.UUID, ctx: OrgAdminDep, db: DbDep) -> list[SiteMap]:
    await _site(db, site_id, ctx.org_id)
    return list(await db.scalars(select(SiteMap).where(SiteMap.site_id == site_id).order_by(SiteMap.version.desc())))


@router.get("/maps/{map_id}", response_model=SiteMapDetailOut)
async def get_map(map_id: uuid.UUID, ctx: OrgAdminDep, db: DbDep) -> SiteMapDetailOut:
    m = await _in_org(db, SiteMap, map_id, ctx.org_id, "Map")
    return map_detail(m, list(await db.scalars(select(MapFeature).where(MapFeature.map_id == m.id))))


# --- assets --------------------------------------------------------------------------------------

@router.get("/sites/{site_id}/assets", response_model=list[AssetOut])
async def list_assets(site_id: uuid.UUID, ctx: OrgAdminDep, db: DbDep) -> list[Asset]:
    await _site(db, site_id, ctx.org_id)
    return list(await db.scalars(select(Asset).where(Asset.site_id == site_id).order_by(Asset.code)))


@router.post("/sites/{site_id}/assets", response_model=AssetOut, status_code=201)
async def create_asset(site_id: uuid.UUID, body: AssetCreate, ctx: OrgAdminDep, request: Request, db: DbDep) -> Asset:
    await _site(db, site_id, ctx.org_id)
    await _zone_check(db, body.zone_id, site_id)
    a = Asset(id=uuid.uuid4(), organisation_id=ctx.org_id, site_id=site_id, **body.model_dump())
    db.add(a)
    _audit(db, ctx, request, "ASSET_CREATED", "asset", a.id, {"code": a.code, "site_id": str(site_id)})
    await _commit_unique(db, "code", "An asset with this code already exists at this site.")
    await db.refresh(a)
    return a


@router.patch("/assets/{asset_id}", response_model=AssetOut)
async def update_asset(asset_id: uuid.UUID, body: AssetUpdate, ctx: OrgAdminDep, request: Request, db: DbDep) -> Asset:
    a = await _in_org(db, Asset, asset_id, ctx.org_id, "Asset")
    changes = _changes(body, ("name", "status"))
    if "zone_id" in changes:
        await _zone_check(db, changes["zone_id"], a.site_id)
    if ("latitude" in changes) != ("longitude" in changes):
        raise field_error("latitude", "Change latitude and longitude together.")
    for k, v in changes.items():
        setattr(a, k, v)
    _audit(db, ctx, request, "ASSET_UPDATED", "asset", a.id, {k: str(v) for k, v in changes.items()})
    await db.commit()
    await db.refresh(a)
    return a


# --- checkpoints ---------------------------------------------------------------------------------

@router.get("/sites/{site_id}/checkpoints", response_model=list[CheckpointAdminOut])
async def list_checkpoints(site_id: uuid.UUID, ctx: OrgAdminDep, db: DbDep) -> list[Checkpoint]:
    await _site(db, site_id, ctx.org_id)
    return list(await db.scalars(select(Checkpoint).where(Checkpoint.site_id == site_id).order_by(Checkpoint.code)))


@router.post("/sites/{site_id}/checkpoints", response_model=CheckpointAdminOut, status_code=201)
async def create_checkpoint(site_id: uuid.UUID, body: CheckpointCreate, ctx: OrgAdminDep, request: Request,
                            db: DbDep) -> Checkpoint:
    """Register a surveyed checkpoint. Then print its code from `/admin/checkpoints/{id}/qr.svg`."""
    await _site(db, site_id, ctx.org_id)
    await _zone_check(db, body.zone_id, site_id)
    cp = Checkpoint(id=uuid.uuid4(), organisation_id=ctx.org_id, site_id=site_id, token_version=1, **body.model_dump())
    db.add(cp)
    _audit(db, ctx, request, "CHECKPOINT_CREATED", "checkpoint", cp.id, {"code": cp.code, "site_id": str(site_id)})
    await _commit_unique(db, "code", "A checkpoint with this code already exists at this site.")
    await db.refresh(cp)
    return cp


@router.patch("/checkpoints/{checkpoint_id}", response_model=CheckpointAdminOut)
async def update_checkpoint(checkpoint_id: uuid.UUID, body: CheckpointUpdate, ctx: OrgAdminDep, request: Request,
                            db: DbDep) -> Checkpoint:
    """Setting status INACTIVE withdraws the checkpoint: scans of it are refused."""
    cp = await _in_org(db, Checkpoint, checkpoint_id, ctx.org_id, "Checkpoint")
    changes = _changes(body, ("name", "status", "latitude", "longitude"))
    if "zone_id" in changes:
        await _zone_check(db, changes["zone_id"], cp.site_id)
    for k, v in changes.items():
        setattr(cp, k, v)
    _audit(db, ctx, request, "CHECKPOINT_UPDATED", "checkpoint", cp.id, {k: str(v) for k, v in changes.items()})
    await db.commit()
    await db.refresh(cp)
    return cp


@router.post("/checkpoints/{checkpoint_id}/reissue", response_model=CheckpointAdminOut)
async def reissue_checkpoint(checkpoint_id: uuid.UUID, ctx: OrgAdminDep, request: Request, db: DbDep) -> Checkpoint:
    """Make a new code for the checkpoint (e.g. a label was damaged or copied). Every earlier print stops working."""
    cp = await _in_org(db, Checkpoint, checkpoint_id, ctx.org_id, "Checkpoint")
    cp.token_version += 1
    _audit(db, ctx, request, "CHECKPOINT_REISSUED", "checkpoint", cp.id, {"token_version": cp.token_version})
    await db.commit()
    await db.refresh(cp)
    return cp


@router.get("/checkpoints/{checkpoint_id}/qr", response_model=CheckpointQrOut)
async def checkpoint_qr(checkpoint_id: uuid.UUID, ctx: OrgAdminDep, db: DbDep, settings: SettingsDep) -> CheckpointQrOut:
    cp = await _in_org(db, Checkpoint, checkpoint_id, ctx.org_id, "Checkpoint")
    return CheckpointQrOut(checkpoint_id=cp.id, code=cp.code, token_version=cp.token_version,
                           qr_payload=qr_payload(settings.checkpoint_key.get_secret_value(), cp))


@router.get("/checkpoints/{checkpoint_id}/qr.svg", response_class=Response,
            responses={200: {"content": {"image/svg+xml": {}}}})
async def checkpoint_qr_svg(checkpoint_id: uuid.UUID, ctx: OrgAdminDep, request: Request, db: DbDep,
                            settings: SettingsDep) -> Response:
    """Printable label with the QR code, code and name. Print it at 5 cm or larger."""
    cp = await _in_org(db, Checkpoint, checkpoint_id, ctx.org_id, "Checkpoint")
    site = await db.get(Site, cp.site_id)
    _audit(db, ctx, request, "CHECKPOINT_QR_PRINTED", "checkpoint", cp.id, {"token_version": cp.token_version})
    await db.commit()
    svg = qr_svg(settings.checkpoint_key.get_secret_value(), cp, site.name if site else "")
    return Response(svg, media_type="image/svg+xml",
                    headers={"Content-Disposition": f'inline; filename="checkpoint-{cp.code}.svg"',
                             "Cache-Control": "no-store"})
