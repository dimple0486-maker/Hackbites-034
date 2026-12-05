"""Defect reporting and follow-up.

  REPORTED ──> ACKNOWLEDGED ──> ACTION_ASSIGNED ──> RESOLVED ──> CLOSED
      │              │                                   └──> ACTION_ASSIGNED (reopened)
      └──────────────┴──> REJECTED (not a defect; reason required)
"""

import uuid

from fastapi import Request
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import AuthContext
from app.core.errors import AppError, field_error, not_found
from app.models import (
    Defect,
    DefectCategory,
    DefectStatus,
    DefectStatusHistory,
    Inspection,
    NotificationCategory,
    RecordStatus,
    Role,
    SeverityLevel,
    User,
    UserStatus,
)
from app.schemas.operations import SiteRef, ZoneRef
from app.schemas.quality import (
    ChecklistItem,
    DefectCategoryOut,
    DefectCreate,
    DefectDetailOut,
    DefectHistoryOut,
    DefectOut,
    DefectStatusIn,
    SeverityLevelOut,
)
from app.schemas.worker import PersonRef
from app.services import audit
from app.services.common import check_device_time, next_number
from app.services.files import files_for, link_files
from app.services.inspections import _site_for_worker, _work_order_check, _zone_in_site
from app.services.notifications import notify

D = DefectStatus
TRANSITIONS: dict[DefectStatus, set[DefectStatus]] = {
    D.REPORTED: {D.ACKNOWLEDGED, D.ACTION_ASSIGNED, D.REJECTED},
    D.ACKNOWLEDGED: {D.ACTION_ASSIGNED, D.RESOLVED, D.REJECTED},
    D.ACTION_ASSIGNED: {D.RESOLVED},
    D.RESOLVED: {D.CLOSED, D.ACTION_ASSIGNED},
    D.CLOSED: set(),
    D.REJECTED: set(),
}
NOTE_REQUIRED = {D.REJECTED, D.RESOLVED}
REVIEWER_ROLES = {Role.SUPERVISOR, Role.ORG_ADMIN, Role.SAFETY_OFFICER}
STATUS_TEXT = {
    D.REPORTED: "reported", D.ACKNOWLEDGED: "acknowledged", D.ACTION_ASSIGNED: "assigned for action",
    D.RESOLVED: "resolved", D.CLOSED: "closed", D.REJECTED: "not accepted as a defect",
}

_LOAD = (
    selectinload(Defect.site),
    selectinload(Defect.zone),
    selectinload(Defect.category),
    selectinload(Defect.severity),
    selectinload(Defect.reported_by),
    selectinload(Defect.action_owner),
    selectinload(Defect.history).selectinload(DefectStatusHistory.actor),
)


def load_query():
    return select(Defect).options(*_LOAD).execution_options(populate_existing=True)


async def load_defect(db: AsyncSession, defect_id: uuid.UUID, org_id: uuid.UUID,
                      reporter_id: uuid.UUID | None = None) -> Defect:
    q = load_query().where(Defect.id == defect_id, Defect.organisation_id == org_id)
    if reporter_id is not None:
        q = q.where(Defect.reported_by_id == reporter_id)
    d = await db.scalar(q)
    if d is None:
        raise not_found("Defect")
    return d


def _base(d: Defect, file_ids: list[uuid.UUID]) -> dict:
    return dict(
        id=d.id, number=d.number, title=d.title, description=d.description, status=d.status, version=d.version,
        site=SiteRef.model_validate(d.site), zone=ZoneRef.model_validate(d.zone) if d.zone else None,
        category=DefectCategoryOut.model_validate(d.category), severity=SeverityLevelOut.model_validate(d.severity),
        reported_by=PersonRef.model_validate(d.reported_by), reported_at=d.reported_at,
        action_owner=PersonRef.model_validate(d.action_owner) if d.action_owner else None,
        inspection_id=d.inspection_id, inspection_item_key=d.inspection_item_key, work_order_id=d.work_order_id,
        position_source=d.position_source.value, file_ids=file_ids, created_at=d.created_at, updated_at=d.updated_at,
    )


async def defects_out(db: AsyncSession, defects: list[Defect]) -> list[DefectOut]:
    files = await files_for(db, "defect", [d.id for d in defects])
    return [DefectOut(**_base(d, files.get((d.id, None), []))) for d in defects]


async def defect_detail(db: AsyncSession, d: Defect) -> DefectDetailOut:
    files = await files_for(db, "defect", [d.id])
    history = [DefectHistoryOut(from_status=h.from_status, to_status=h.to_status, note=h.note,
                                actor=PersonRef.model_validate(h.actor), created_at=h.created_at) for h in d.history]
    return DefectDetailOut(**_base(d, files.get((d.id, None), [])), history=history)


def _notify(db, d: Defect, user_id: uuid.UUID, category: NotificationCategory, title: str, body: str):
    notify(db, organisation_id=d.organisation_id, user_id=user_id, category=category, title=title, body=body,
           entity_type="defect", entity_id=d.id)


# --- worker: report ------------------------------------------------------------------------------

async def report_defect(db: AsyncSession, ctx: AuthContext, body: DefectCreate, request: Request) -> tuple[Defect, bool]:
    existing = await db.get(Defect, body.id)
    if existing is not None:
        if existing.reported_by_id != ctx.user.id or existing.organisation_id != ctx.org_id:
            raise AppError(409, "EVENT_ID_CONFLICT", "This defect id has already been used.")
        return await load_defect(db, body.id, ctx.org_id), True
    check_device_time(body.device_recorded_at)

    site = await _site_for_worker(db, ctx.user, body.site_id)
    await _zone_in_site(db, body.zone_id, site.id)
    category = await db.get(DefectCategory, body.category_id)
    if category is None or category.organisation_id != ctx.org_id or category.status != RecordStatus.ACTIVE:
        raise field_error("category_id", "This category is not available.")
    severity = await db.get(SeverityLevel, body.severity_id)
    if severity is None or severity.organisation_id != ctx.org_id or severity.status != RecordStatus.ACTIVE:
        raise field_error("severity_id", "This severity level is not available.")
    await _work_order_check(db, body.work_order_id, ctx.org_id, site.id, ctx.user.id)
    if body.inspection_item_key and not body.inspection_id:
        raise field_error("inspection_item_key", "An item can only be given together with its inspection.")
    if body.inspection_id:
        insp = await db.scalar(select(Inspection).options(selectinload(Inspection.template_version)).where(
            Inspection.id == body.inspection_id, Inspection.organisation_id == ctx.org_id,
            Inspection.inspector_id == ctx.user.id))
        if insp is None or insp.site_id != site.id:
            raise field_error("inspection_id", "Inspection not found at this site.")
        keys = {ChecklistItem.model_validate(i).key for i in insp.template_version.items}
        if body.inspection_item_key and body.inspection_item_key not in keys:
            raise field_error("inspection_item_key", "This item is not part of the inspection's checklist.")

    pos = body.position
    d = Defect(
        id=body.id, organisation_id=ctx.org_id, number=await next_number(db, ctx.org_id, "defect", "DEF"),
        site_id=site.id, zone_id=body.zone_id, category_id=category.id, severity_id=severity.id, title=body.title,
        description=body.description, status=D.REPORTED, reported_by_id=ctx.user.id,
        reported_at=body.device_recorded_at, inspection_id=body.inspection_id,
        inspection_item_key=body.inspection_item_key, work_order_id=body.work_order_id,
        position_source=pos.source, latitude=pos.latitude, longitude=pos.longitude, accuracy_m=pos.accuracy_m,
        position_recorded_at=pos.recorded_at,
    )
    db.add(d)
    db.add(DefectStatusHistory(organisation_id=ctx.org_id, defect_id=d.id, to_status=D.REPORTED.value,
                               actor_id=ctx.user.id))
    await db.flush()
    await link_files(db, ctx, body.file_ids, "defect", d.id)

    recipients: set[uuid.UUID] = set()
    if ctx.user.supervisor_id:
        recipients.add(ctx.user.supervisor_id)
    if severity.requires_immediate_action:
        officers = await db.scalars(select(User.id).where(
            User.organisation_id == ctx.org_id, User.role == Role.SAFETY_OFFICER, User.status == UserStatus.ACTIVE))
        recipients.update(officers)
    recipients.discard(ctx.user.id)
    for uid in recipients:
        _notify(db, d, uid, NotificationCategory.DEFECT_REPORTED, f"{severity.name} defect {d.number} reported",
                f"{ctx.user.full_name} reported “{d.title}” at {site.name}.")
    audit.record(db, action="DEFECT_REPORTED", entity_type="defect", entity_id=d.id, organisation_id=ctx.org_id,
                 actor_user_id=ctx.user.id, details={"number": d.number, "severity": severity.code,
                                                    "files": len(body.file_ids)}, request=request)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        existing = await db.get(Defect, body.id)
        if existing is not None and existing.reported_by_id == ctx.user.id:
            return await load_defect(db, body.id, ctx.org_id), True
        raise
    return await load_defect(db, d.id, ctx.org_id), False


# --- reviewers: status changes -------------------------------------------------------------------

async def change_status(db: AsyncSession, ctx: AuthContext, defect_id: uuid.UUID, body: DefectStatusIn,
                        request: Request) -> Defect:
    d = await db.scalar(select(Defect).where(Defect.id == defect_id, Defect.organisation_id == ctx.org_id)
                        .with_for_update())
    if d is None:
        raise not_found("Defect")
    if body.status not in TRANSITIONS[d.status]:
        raise AppError(409, "INVALID_TRANSITION",
                       f"This defect is {STATUS_TEXT[d.status]}; it cannot become {STATUS_TEXT[body.status]}.")
    if body.status in NOTE_REQUIRED and not body.note:
        raise field_error("note", "Add a note explaining this.")
    if body.status == D.ACTION_ASSIGNED:
        if body.action_owner_id is None:
            raise field_error("action_owner_id", "Choose who will act on this defect.")
        owner = await db.get(User, body.action_owner_id)
        if owner is None or owner.organisation_id != ctx.org_id or owner.status != UserStatus.ACTIVE:
            raise field_error("action_owner_id", "Active person not found in your organisation.")
        d.action_owner_id = owner.id

    from_status = d.status
    d.status = body.status
    d.version += 1
    db.add(DefectStatusHistory(organisation_id=ctx.org_id, defect_id=d.id, from_status=from_status.value,
                               to_status=body.status.value, note=body.note, actor_id=ctx.user.id))
    if d.reported_by_id != ctx.user.id:
        _notify(db, d, d.reported_by_id, NotificationCategory.DEFECT_UPDATED,
                f"{d.number} {STATUS_TEXT[body.status]}", body.note or f"Your defect report is now {STATUS_TEXT[body.status]}.")
    if body.status == D.ACTION_ASSIGNED and d.action_owner_id and d.action_owner_id != ctx.user.id:
        _notify(db, d, d.action_owner_id, NotificationCategory.DEFECT_ACTION_ASSIGNED,
                f"Defect {d.number} assigned to you", f"Please act on “{d.title}”.")
    audit.record(db, action=f"DEFECT_{body.status.value}", entity_type="defect", entity_id=d.id,
                 organisation_id=ctx.org_id, actor_user_id=ctx.user.id,
                 details={"number": d.number, "from": from_status.value}, request=request)
    await db.commit()
    return await load_defect(db, d.id, ctx.org_id)
