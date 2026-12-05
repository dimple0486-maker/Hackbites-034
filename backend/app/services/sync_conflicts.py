"""Keeping changes that clashed with a server-side change, for a supervisor to decide."""

import uuid
from datetime import datetime

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AuthContext
from app.core.errors import AppError, not_found
from app.core.security import utcnow
from app.models import ConflictResolution, ConflictStatus, NotificationCategory, SyncConflict, User
from app.services import audit
from app.services.notifications import notify

ENTITY_LABEL = {"work_order": "work order", "inspection": "inspection"}


async def record_conflict(
    db: AsyncSession,
    ctx: AuthContext,
    *,
    entity_type: str,
    entity_id: uuid.UUID,
    entity_number: str | None,
    action: str,
    body: BaseModel,
    event_id: uuid.UUID,
    base_version: int,
    server_version: int,
    server_status: str,
    device_recorded_at: datetime,
    message: str,
) -> AppError:
    """Store the clashing change and tell the supervisor. Returns the 409 for the caller to raise.

    Anything the request had started is rolled back first: the change is kept, not applied."""
    org_id, worker_id = ctx.org_id, ctx.user.id  # read before the rollback expires loaded objects
    await db.rollback()
    stmt = (
        pg_insert(SyncConflict)
        .values(
            id=uuid.uuid4(), organisation_id=org_id, worker_id=worker_id, event_id=event_id,
            entity_type=entity_type, entity_id=entity_id, entity_number=entity_number, action=action,
            payload=body.model_dump(mode="json"), base_version=base_version, server_version=server_version,
            server_status=server_status, message=message, device_recorded_at=device_recorded_at,
            status=ConflictStatus.OPEN,
        )
        .on_conflict_do_nothing(index_elements=["event_id"])
        .returning(SyncConflict.id)
    )
    new_id = await db.scalar(stmt)
    if new_id is not None:
        worker = await db.get(User, worker_id)
        if worker is not None and worker.supervisor_id:
            label = ENTITY_LABEL.get(entity_type, entity_type)
            notify(db, organisation_id=org_id, user_id=worker.supervisor_id,
                   category=NotificationCategory.SYNC_CONFLICT,
                   title=f"Offline change needs a decision: {entity_number or label}",
                   body=f"{worker.full_name} made a '{action}' on this {label} on their phone, but it had been changed "
                        f"on the server meanwhile. Review it under /manage/sync-conflicts.",
                   entity_type="sync_conflict", entity_id=new_id)
    await db.commit()
    return AppError(409, "CONFLICT", f"{message} Your change has been kept for your supervisor to review.")


def conflict_out(c: SyncConflict, names: dict[uuid.UUID, str]) -> dict:
    return {
        "id": c.id, "event_id": c.event_id, "entity_type": c.entity_type, "entity_id": c.entity_id,
        "entity_number": c.entity_number, "action": c.action, "payload": c.payload, "base_version": c.base_version,
        "server_version": c.server_version, "server_status": c.server_status, "message": c.message,
        "device_recorded_at": c.device_recorded_at, "created_at": c.created_at, "status": c.status,
        "resolution": c.resolution, "resolution_note": c.resolution_note,
        "worker": names.get(c.worker_id, ""), "resolved_by": names.get(c.resolved_by_id) if c.resolved_by_id else None,
        "resolved_at": c.resolved_at,
    }


async def names_for(db: AsyncSession, rows: list[SyncConflict]) -> dict[uuid.UUID, str]:
    ids = {c.worker_id for c in rows} | {c.resolved_by_id for c in rows if c.resolved_by_id}
    if not ids:
        return {}
    return {u.id: u.full_name for u in await db.scalars(select(User).where(User.id.in_(ids)))}


async def resolve(db: AsyncSession, ctx: AuthContext, conflict_id: uuid.UUID, resolution: ConflictResolution,
                  note: str, request) -> SyncConflict:
    c = await db.scalar(select(SyncConflict).where(SyncConflict.id == conflict_id,
                                                   SyncConflict.organisation_id == ctx.org_id).with_for_update())
    if c is None:
        raise not_found("Conflict")
    if c.status == ConflictStatus.RESOLVED:
        raise AppError(409, "ALREADY_RESOLVED", "This conflict has already been resolved.")
    if c.worker_id == ctx.user.id:
        raise AppError(403, "SELF_REVIEW", "Someone else must resolve a conflict with your own change.")
    c.status, c.resolution, c.resolution_note = ConflictStatus.RESOLVED, resolution, note
    c.resolved_by_id, c.resolved_at = ctx.user.id, utcnow()
    label = ENTITY_LABEL.get(c.entity_type, c.entity_type)
    outcome = "carried out by your supervisor" if resolution == ConflictResolution.APPLIED else "not applied"
    notify(db, organisation_id=ctx.org_id, user_id=c.worker_id, category=NotificationCategory.SYNC_CONFLICT_RESOLVED,
           title=f"Decision on your offline change: {c.entity_number or label}",
           body=f"Your '{c.action}' was {outcome}. {note}", entity_type=c.entity_type, entity_id=c.entity_id)
    audit.record(db, action="SYNC_CONFLICT_RESOLVED", entity_type="sync_conflict", entity_id=c.id,
                 organisation_id=ctx.org_id, actor_user_id=ctx.user.id,
                 details={"resolution": resolution.value}, request=request)
    await db.commit()
    return c
