"""Offline changes that clashed with a server-side change: the worker's view and the supervisor's decision."""

import uuid
from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel
from sqlalchemy import select

from app.api.deps import AuthContext, AuthDep, DbDep, require_roles
from app.models import ConflictResolution, ConflictStatus, Role, SyncConflict
from app.schemas.operations import ShortNote
from app.services import sync_conflicts as svc

router = APIRouter(tags=["sync"])
SupervisorDep = Annotated[AuthContext, Depends(require_roles(Role.SUPERVISOR, Role.ORG_ADMIN))]


class SyncConflictOut(BaseModel):
    id: uuid.UUID
    event_id: uuid.UUID  # the id the phone gave the change
    entity_type: str
    entity_id: uuid.UUID
    entity_number: str | None
    action: str
    payload: dict[str, Any]
    base_version: int
    server_version: int
    server_status: str
    message: str
    device_recorded_at: datetime
    created_at: datetime
    status: ConflictStatus
    resolution: ConflictResolution | None
    resolution_note: str | None
    worker: str
    resolved_by: str | None
    resolved_at: datetime | None


class ResolveIn(BaseModel):
    resolution: ConflictResolution
    note: ShortNote


async def _out(db, rows: list[SyncConflict]) -> list[SyncConflictOut]:
    names = await svc.names_for(db, rows)
    return [SyncConflictOut(**svc.conflict_out(c, names)) for c in rows]


@router.get("/sync/conflicts", response_model=list[SyncConflictOut])
async def my_conflicts(ctx: AuthDep, db: DbDep, limit: Annotated[int, Query(ge=1, le=200)] = 50) -> list[SyncConflictOut]:
    """Your changes that are, or were, waiting for a supervisor's decision."""
    rows = list(await db.scalars(select(SyncConflict).where(SyncConflict.worker_id == ctx.user.id)
                                 .order_by(SyncConflict.created_at.desc()).limit(limit)))
    return await _out(db, rows)


@router.get("/manage/sync-conflicts", response_model=list[SyncConflictOut], tags=["supervision"])
async def list_conflicts(ctx: SupervisorDep, db: DbDep, status: ConflictStatus | None = ConflictStatus.OPEN,
                         limit: Annotated[int, Query(ge=1, le=200)] = 100) -> list[SyncConflictOut]:
    """Each shows the worker's change exactly as sent and what the server held when it arrived. Look at the
    record as it is now, carry out what is still wanted through the normal actions, then resolve."""
    q = select(SyncConflict).where(SyncConflict.organisation_id == ctx.org_id)
    if status is not None:
        q = q.where(SyncConflict.status == status)
    rows = list(await db.scalars(q.order_by(SyncConflict.created_at.desc()).limit(limit)))
    return await _out(db, rows)


@router.post("/manage/sync-conflicts/{conflict_id}/resolve", response_model=SyncConflictOut, tags=["supervision"])
async def resolve_conflict(conflict_id: uuid.UUID, body: ResolveIn, ctx: SupervisorDep, request: Request,
                           db: DbDep) -> SyncConflictOut:
    """APPLIED: you carried out the worker's intended change yourself. DISCARDED: it is no longer wanted.
    Nothing is applied automatically; the worker is notified of your decision and note."""
    c = await svc.resolve(db, ctx, conflict_id, body.resolution, body.note, request)
    return (await _out(db, [c]))[0]
