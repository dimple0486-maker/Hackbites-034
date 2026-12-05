"""Checkpoint QR codes and scans.

QR payload: NAVISYNC-CP:1:<checkpoint id>:<token>. The token is an HMAC of the checkpoint id and its
token_version under NAVISYNC_CHECKPOINT_KEY, so codes cannot be forged, and reissuing a checkpoint
(token_version + 1) invalidates every earlier print. The app receives only SHA-256(token), enough to
check a scanned code offline but not to make one.
"""

import base64
import hashlib
import hmac
import io
import uuid
from html import escape

import segno
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AuthContext
from app.core.errors import AppError, not_found
from app.models import (
    Checkpoint,
    CheckpointScan,
    NotificationCategory,
    RecordStatus,
    Role,
    User,
    UserStatus,
    WorkerSiteAssignment,
    WorkerZoneAuthorisation,
    Zone,
)
from app.schemas.maps import CheckpointScanIn, CheckpointScanOut
from app.services.common import check_device_time
from app.services.notifications import notify

PAYLOAD_PREFIX = "NAVISYNC-CP:1:"


def checkpoint_token(key: str, checkpoint_id: uuid.UUID, version: int) -> str:
    mac = hmac.new(key.encode(), f"navisync-checkpoint|{checkpoint_id}|{version}".encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(mac).decode().rstrip("=")[:32]


def token_sha256(key: str, checkpoint_id: uuid.UUID, version: int) -> str:
    return hashlib.sha256(checkpoint_token(key, checkpoint_id, version).encode()).hexdigest()


def qr_payload(key: str, cp: Checkpoint) -> str:
    return f"{PAYLOAD_PREFIX}{cp.id}:{checkpoint_token(key, cp.id, cp.token_version)}"


def qr_svg(key: str, cp: Checkpoint, site_name: str) -> str:
    """A printable label: the QR code with the checkpoint's code, name and site underneath."""
    qr = segno.make(qr_payload(key, cp), error="m")
    buf = io.BytesIO()
    qr.save(buf, kind="svg", scale=10, border=4, xmldecl=False, svgns=True)
    inner = buf.getvalue().decode()
    size = qr.symbol_size(scale=10, border=4)[0]
    data_uri = "data:image/svg+xml;base64," + base64.b64encode(inner.encode()).decode()
    h = size + 90
    lines = [(f"{cp.code} · {cp.name}", 22, "bold"), (f"{site_name} · code version {cp.token_version}", 16, "normal")]
    text = "".join(
        f'<text x="{size / 2}" y="{size + 30 + i * 28}" font-family="sans-serif" font-size="{fs}" '
        f'font-weight="{fw}" text-anchor="middle">{escape(t)}</text>'
        for i, (t, fs, fw) in enumerate(lines)
    )
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{h}" viewBox="0 0 {size} {h}">'
            f'<rect width="100%" height="100%" fill="#fff"/><image href="{data_uri}" width="{size}" height="{size}"/>'
            f"{text}</svg>")


def _scan_out(s: CheckpointScan, cp: Checkpoint, zone: Zone | None, worker: User | None = None) -> CheckpointScanOut:
    return CheckpointScanOut(
        id=s.id, site_id=s.site_id, checkpoint_id=cp.id, checkpoint_code=cp.code, checkpoint_name=cp.name,
        zone_id=s.zone_id, zone_name=zone.name if zone else None, latitude=s.latitude, longitude=s.longitude,
        restricted_unauthorised=s.restricted_unauthorised, device_recorded_at=s.device_recorded_at,
        server_received_at=s.server_received_at,
        worker={"id": str(worker.id), "employee_id": worker.employee_id, "full_name": worker.full_name} if worker else None,
    )


async def scan_out(db: AsyncSession, s: CheckpointScan, with_worker: bool = False) -> CheckpointScanOut:
    cp = await db.get(Checkpoint, s.checkpoint_id)
    zone = await db.get(Zone, s.zone_id) if s.zone_id else None
    worker = await db.get(User, s.worker_id) if with_worker else None
    return _scan_out(s, cp, zone, worker)  # type: ignore[arg-type]


async def record_scan(db: AsyncSession, key: str, ctx: AuthContext, body: CheckpointScanIn) -> tuple[CheckpointScanOut, bool]:
    existing = await db.get(CheckpointScan, body.id)
    if existing is not None:
        if existing.worker_id != ctx.user.id or existing.checkpoint_id != body.checkpoint_id:
            raise AppError(409, "EVENT_ID_CONFLICT", "This scan id has already been used.")
        return await scan_out(db, existing), True
    check_device_time(body.device_recorded_at)

    cp = await db.get(Checkpoint, body.checkpoint_id)
    if cp is None or cp.organisation_id != ctx.org_id:
        raise not_found("Checkpoint")
    if ctx.user.role == Role.WORKER:
        assigned = await db.scalar(select(WorkerSiteAssignment.id).where(
            WorkerSiteAssignment.user_id == ctx.user.id, WorkerSiteAssignment.site_id == cp.site_id))
        if assigned is None:
            raise AppError(403, "SITE_NOT_ASSIGNED", "This checkpoint belongs to a site you are not assigned to.")
    if cp.status != RecordStatus.ACTIVE:
        raise AppError(400, "CHECKPOINT_WITHDRAWN", "This checkpoint has been withdrawn, so the scan was not recorded.")
    if not hmac.compare_digest(body.token, checkpoint_token(key, cp.id, cp.token_version)):
        raise AppError(400, "CHECKPOINT_CODE_REPLACED",
                       "This QR code has been replaced and is no longer valid. Tell your supervisor so it can be removed.")

    zone = await db.get(Zone, cp.zone_id) if cp.zone_id else None
    unauthorised = False
    if zone is not None and zone.is_restricted:
        unauthorised = await db.scalar(select(WorkerZoneAuthorisation.id).where(
            WorkerZoneAuthorisation.user_id == ctx.user.id, WorkerZoneAuthorisation.zone_id == zone.id)) is None
    scan = CheckpointScan(
        id=body.id, organisation_id=ctx.org_id, worker_id=ctx.user.id, site_id=cp.site_id, checkpoint_id=cp.id,
        zone_id=cp.zone_id, latitude=cp.latitude, longitude=cp.longitude, restricted_unauthorised=unauthorised,
        device_recorded_at=body.device_recorded_at,
    )
    db.add(scan)
    if unauthorised and zone is not None:
        recipients = set(await db.scalars(select(User.id).where(
            User.organisation_id == ctx.org_id, User.role == Role.SAFETY_OFFICER, User.status == UserStatus.ACTIVE)))
        if ctx.user.supervisor_id:
            recipients.add(ctx.user.supervisor_id)
        recipients.discard(ctx.user.id)
        for uid in recipients:
            notify(db, organisation_id=ctx.org_id, user_id=uid, category=NotificationCategory.RESTRICTED_ZONE_ENTRY,
                   title=f"Restricted zone entered: {zone.name}",
                   body=f"{ctx.user.full_name} ({ctx.user.employee_id}) scanned checkpoint {cp.code} in restricted "
                        f"zone {zone.code} without an authorisation for it. Phone time: "
                        f"{body.device_recorded_at.isoformat(timespec='minutes')}.",
                   entity_type="checkpoint_scan", entity_id=scan.id)
    await db.commit()
    await db.refresh(scan)
    return _scan_out(scan, cp, zone), False
