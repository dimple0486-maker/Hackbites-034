"""Inspection lifecycle. Every rule is decided here, on the server.

  (assigned) ASSIGNED ──save──> IN_PROGRESS ──submit──> SUBMITTED ──accept──> ACCEPTED
  (self-started) IN_PROGRESS                                       ──return──> RETURNED ──save/submit──> ...
  any open status ──cancel (supervisor)──> CANCELLED

Answers are never filled in by default: an unanswered item stays null and blocks submission.
"""

import uuid

from fastapi import Request
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import AuthContext
from app.core.errors import AppError, field_error, not_found
from app.core.security import utcnow
from app.models import (
    ChecklistTemplate,
    ChecklistTemplateVersion,
    Defect,
    Inspection,
    InspectionEvent,
    InspectionResponse,
    InspectionStatus,
    NotificationCategory,
    RecordStatus,
    ResponseValue,
    Role,
    Site,
    User,
    UserStatus,
    WorkerSiteAssignment,
    WorkOrder,
    Zone,
)
from app.schemas.operations import SiteRef, ZoneRef
from app.schemas.quality import (
    ChecklistItem,
    ChecklistTemplateOut,
    ChecklistVersionOut,
    DefectRef,
    InspectionAssign,
    InspectionCreate,
    InspectionDetailOut,
    InspectionEventOut,
    InspectionOut,
    InspectionReviewIn,
    InspectionSaveIn,
    InspectionSubmitIn,
    ResponseIn,
    ResponseOut,
)
from app.schemas.worker import PersonRef
from app.services import audit
from app.services.common import check_device_time, next_number
from app.services.files import files_for, link_files
from app.services.notifications import notify
from app.services.sync_conflicts import record_conflict

S = InspectionStatus
EDITABLE = {S.ASSIGNED, S.IN_PROGRESS, S.RETURNED}
GROUPS: dict[str, set[InspectionStatus]] = {
    "open": EDITABLE,
    "submitted": {S.SUBMITTED},
    "closed": {S.ACCEPTED, S.CANCELLED},
}
REVIEW: dict[str, tuple[set[InspectionStatus], InspectionStatus]] = {
    "accept": ({S.SUBMITTED}, S.ACCEPTED),
    "return": ({S.SUBMITTED}, S.RETURNED),
    "cancel": (EDITABLE | {S.SUBMITTED}, S.CANCELLED),
}
REVIEW_NOTE_REQUIRED = {"return", "cancel"}
REVIEWER_ROLES = {Role.SUPERVISOR, Role.ORG_ADMIN}
STATUS_TEXT = {
    S.ASSIGNED: "assigned", S.IN_PROGRESS: "in progress", S.SUBMITTED: "submitted", S.ACCEPTED: "accepted",
    S.RETURNED: "returned for corrections", S.CANCELLED: "cancelled",
}

_LOAD = (
    selectinload(Inspection.template_version).selectinload(ChecklistTemplateVersion.template),
    selectinload(Inspection.site),
    selectinload(Inspection.zone),
    selectinload(Inspection.inspector),
    selectinload(Inspection.assigned_by),
    selectinload(Inspection.reviewer),
    selectinload(Inspection.responses),
    selectinload(Inspection.events).selectinload(InspectionEvent.actor),
)


def load_query():
    return select(Inspection).options(*_LOAD).execution_options(populate_existing=True)


async def load_inspection(
    db: AsyncSession, insp_id: uuid.UUID, org_id: uuid.UUID, inspector_id: uuid.UUID | None = None
) -> Inspection:
    q = load_query().where(Inspection.id == insp_id, Inspection.organisation_id == org_id)
    if inspector_id is not None:
        q = q.where(Inspection.inspector_id == inspector_id)
    insp = await db.scalar(q)
    if insp is None:
        raise not_found("Inspection")
    return insp


# --- serialising ---------------------------------------------------------------------------------

def template_out(t: ChecklistTemplate, v: ChecklistTemplateVersion | None) -> ChecklistTemplateOut:
    return ChecklistTemplateOut(
        id=t.id, code=t.code, name=t.name, description=t.description, status=t.status,
        current=ChecklistVersionOut.model_validate(v) if v else None,
    )


def _items(insp: Inspection) -> list[ChecklistItem]:
    return [ChecklistItem.model_validate(i) for i in insp.template_version.items]


def _event_out(e: InspectionEvent) -> InspectionEventOut:
    return InspectionEventOut(
        id=e.id, action=e.action, from_status=e.from_status, to_status=e.to_status, note=e.note,
        actor=PersonRef.model_validate(e.actor), device_recorded_at=e.device_recorded_at,
        server_received_at=e.server_received_at,
    )


def _ref(u: User | None) -> PersonRef | None:
    return PersonRef.model_validate(u) if u else None


def _summary(insp: Inspection) -> dict:
    keys = {i.key for i in _items(insp)}
    reviews = [e for e in insp.events if e.action in ("accept", "return")]
    return dict(
        id=insp.id, number=insp.number, status=insp.status, version=insp.version,
        template=template_out(insp.template_version.template, insp.template_version),
        site=SiteRef.model_validate(insp.site), zone=ZoneRef.model_validate(insp.zone) if insp.zone else None,
        work_order_id=insp.work_order_id, inspector=PersonRef.model_validate(insp.inspector),
        assigned_by=_ref(insp.assigned_by), reviewer=_ref(insp.reviewer), instructions=insp.instructions,
        due_at=insp.due_at, started_at=insp.started_at, submitted_at=insp.submitted_at,
        reviewed_at=insp.reviewed_at, created_at=insp.created_at, updated_at=insp.updated_at,
        answered_count=sum(1 for r in insp.responses if r.value is not None and r.item_key in keys),
        item_count=len(keys), latest_review=_event_out(reviews[-1]) if reviews else None,
    )


def inspection_summary(insp: Inspection) -> InspectionOut:
    return InspectionOut(**_summary(insp))


async def inspection_detail(db: AsyncSession, insp: Inspection) -> InspectionDetailOut:
    files = await files_for(db, "inspection", [insp.id])
    defects = await db.scalars(
        select(Defect).where(Defect.inspection_id == insp.id).order_by(Defect.created_at)
    )
    by_key = {r.item_key: r for r in insp.responses}
    responses = [
        ResponseOut(item_key=i.key, value=by_key[i.key].value if i.key in by_key else None,
                    note=by_key[i.key].note if i.key in by_key else None,
                    answered_at=by_key[i.key].answered_at if i.key in by_key else None,
                    file_ids=files.get((insp.id, i.key), []))
        for i in _items(insp)
    ]
    return InspectionDetailOut(
        **_summary(insp), responses=responses, events=[_event_out(e) for e in insp.events],
        defects=[DefectRef(id=d.id, number=d.number, title=d.title, status=d.status,
                           inspection_item_key=d.inspection_item_key) for d in defects],
    )


# --- shared checks ------------------------------------------------------------------------------

async def _site_for_worker(db, user: User, site_id: uuid.UUID, field: str = "site_id") -> Site:
    site = await db.get(Site, site_id)
    if site is None or site.organisation_id != user.organisation_id or site.status != RecordStatus.ACTIVE:
        raise field_error(field, "Active site not found in your organisation.")
    ok = await db.scalar(select(WorkerSiteAssignment.id).where(
        WorkerSiteAssignment.user_id == user.id, WorkerSiteAssignment.site_id == site.id))
    if ok is None:
        raise field_error(field, "This person is not assigned to this site.")
    return site


async def _zone_in_site(db, zone_id: uuid.UUID | None, site_id: uuid.UUID) -> None:
    if zone_id is None:
        return
    zone = await db.get(Zone, zone_id)
    if zone is None or zone.site_id != site_id:
        raise field_error("zone_id", "This zone is not part of the site.")


async def _work_order_check(db, wo_id: uuid.UUID | None, org_id: uuid.UUID, site_id: uuid.UUID,
                            assignee_id: uuid.UUID | None) -> None:
    if wo_id is None:
        return
    wo = await db.get(WorkOrder, wo_id)
    ok = wo is not None and wo.organisation_id == org_id and wo.site_id == site_id
    if ok and assignee_id is not None:
        ok = wo.assignee_id == assignee_id  # type: ignore[union-attr]
    if not ok:
        raise field_error("work_order_id", "Work order not found at this site for this person.")


def _audit(db, ctx: AuthContext, request: Request, action: str, insp: Inspection, details: dict | None = None):
    audit.record(db, action=action, entity_type="inspection", entity_id=insp.id, organisation_id=ctx.org_id,
                 actor_user_id=ctx.user.id, details={"number": insp.number, **(details or {})}, request=request)


def _notify(db, insp: Inspection, user_id: uuid.UUID, category: NotificationCategory, title: str, body: str):
    notify(db, organisation_id=insp.organisation_id, user_id=user_id, category=category, title=title, body=body,
           entity_type="inspection", entity_id=insp.id)


async def _commit_or_replay(db: AsyncSession, ctx: AuthContext, event_id: uuid.UUID, insp_id: uuid.UUID) -> bool:
    """Commit; if a concurrent request already stored the same event, report a replay."""
    try:
        await db.commit()
        return False
    except IntegrityError:
        await db.rollback()
        existing = await db.get(InspectionEvent, event_id)
        if existing is not None and existing.actor_id == ctx.user.id and existing.inspection_id == insp_id:
            return True
        raise


# --- worker: start, save, submit -----------------------------------------------------------------

async def start_inspection(
    db: AsyncSession, ctx: AuthContext, body: InspectionCreate, request: Request
) -> tuple[Inspection, bool]:
    existing = await db.get(Inspection, body.id)
    if existing is not None:
        if existing.inspector_id != ctx.user.id or existing.organisation_id != ctx.org_id:
            raise AppError(409, "EVENT_ID_CONFLICT", "This inspection id has already been used.")
        return await load_inspection(db, body.id, ctx.org_id), True
    check_device_time(body.device_recorded_at)

    tv = await db.get(ChecklistTemplateVersion, body.template_version_id)
    template = await db.get(ChecklistTemplate, tv.template_id) if tv else None
    if tv is None or template is None or tv.organisation_id != ctx.org_id or template.status != RecordStatus.ACTIVE:
        raise field_error("template_version_id", "This checklist is not available.")
    site = await _site_for_worker(db, ctx.user, body.site_id)
    await _zone_in_site(db, body.zone_id, site.id)
    await _work_order_check(db, body.work_order_id, ctx.org_id, site.id, ctx.user.id)

    insp = Inspection(
        id=body.id, organisation_id=ctx.org_id, number=await next_number(db, ctx.org_id, "inspection", "INS"),
        template_version_id=tv.id, site_id=site.id, zone_id=body.zone_id, work_order_id=body.work_order_id,
        inspector_id=ctx.user.id, reviewer_id=ctx.user.supervisor_id, status=S.IN_PROGRESS,
        started_at=body.device_recorded_at,
    )
    db.add(insp)
    db.add(InspectionEvent(id=body.id, organisation_id=ctx.org_id, inspection_id=insp.id, actor_id=ctx.user.id,
                           action="start", to_status=S.IN_PROGRESS.value, device_recorded_at=body.device_recorded_at))
    _audit(db, ctx, request, "INSPECTION_STARTED", insp, {"template": template.code, "version": tv.version})
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        existing = await db.get(Inspection, body.id)
        if existing is not None and existing.inspector_id == ctx.user.id:
            return await load_inspection(db, body.id, ctx.org_id), True
        raise
    return await load_inspection(db, insp.id, ctx.org_id), False


async def _apply_responses(db, ctx: AuthContext, insp: Inspection, items: dict[str, ChecklistItem],
                           responses: list[ResponseIn], at) -> None:
    current = {r.item_key: r for r in (await db.scalars(
        select(InspectionResponse).where(InspectionResponse.inspection_id == insp.id))).all()}
    for r in responses:
        item = items.get(r.item_key)
        field = f"responses.{r.item_key}"
        if item is None:
            raise field_error(field, "This item is not part of the inspection's checklist.")
        if r.value == ResponseValue.NOT_APPLICABLE and not item.allow_not_applicable:
            raise field_error(field, "“Not applicable” is not allowed for this item.")
        row = current.get(r.item_key)
        if row is None:
            row = InspectionResponse(inspection_id=insp.id, item_key=r.item_key)
            db.add(row)
            current[r.item_key] = row
        row.value = r.value
        row.note = r.note
        row.answered_at = at if r.value is not None else None
        if r.file_ids:
            await link_files(db, ctx, r.file_ids, "inspection", insp.id, item_key=r.item_key, field=field)
    await db.flush()


def _missing_answers(items: list[ChecklistItem], rows: list[InspectionResponse]) -> dict[str, list[str]]:
    by_key = {r.item_key: r for r in rows}
    problems: dict[str, list[str]] = {}
    for i in items:
        r = by_key.get(i.key)
        if r is None or r.value is None:
            problems[f"responses.{i.key}"] = [f"“{i.text}” has not been answered."]
        elif r.value == ResponseValue.NON_COMPLIANT and i.note_required_if_non_compliant and not r.note:
            problems[f"responses.{i.key}"] = [f"“{i.text}” is non-compliant: describe what was found."]
    return problems


async def save_inspection(
    db: AsyncSession, ctx: AuthContext, insp_id: uuid.UUID, body: InspectionSaveIn, request: Request, *, submit: bool
) -> tuple[Inspection, bool]:
    existing = await db.get(InspectionEvent, body.event_id)
    if existing is not None:
        if existing.actor_id != ctx.user.id or existing.inspection_id != insp_id:
            raise AppError(409, "EVENT_ID_CONFLICT", "This event id has already been used.")
        return await load_inspection(db, insp_id, ctx.org_id), True

    insp = await db.scalar(
        select(Inspection)
        .where(Inspection.id == insp_id, Inspection.organisation_id == ctx.org_id, Inspection.inspector_id == ctx.user.id)
        .options(selectinload(Inspection.template_version))
        .with_for_update(of=Inspection)
    )
    if insp is None:
        raise not_found("Inspection")
    check_device_time(body.device_recorded_at)
    action = "submit" if submit else "save"
    if insp.status not in EDITABLE:
        changed = insp.version != body.base_version
        message = (f"This inspection is {STATUS_TEXT[insp.status]}"
                   + (" (it was changed on the server)" if changed else "") + f"; it cannot be {action}d now.")
        if changed:
            raise await record_conflict(
                db, ctx, entity_type="inspection", entity_id=insp.id, entity_number=insp.number, action=action,
                body=body, event_id=body.event_id, base_version=body.base_version, server_version=insp.version,
                server_status=insp.status.value, device_recorded_at=body.device_recorded_at, message=message,
            )
        raise AppError(409, "INVALID_TRANSITION", message)

    items_list = _items(insp)
    await _apply_responses(db, ctx, insp, {i.key: i for i in items_list}, body.responses, body.device_recorded_at)
    if submit:
        rows = (await db.scalars(select(InspectionResponse).where(InspectionResponse.inspection_id == insp.id))).all()
        problems = _missing_answers(items_list, list(rows))
        if problems:
            raise AppError(400, "INSPECTION_INCOMPLETE",
                           f"{len(problems)} checklist item(s) need an answer before submitting.", problems)

    from_status = insp.status
    to_status = S.SUBMITTED if submit else S.IN_PROGRESS
    insp.status = to_status
    if insp.started_at is None:
        insp.started_at = body.device_recorded_at
    if submit:
        insp.submitted_at = body.device_recorded_at
    insp.version += 1
    db.add(InspectionEvent(
        id=body.event_id, organisation_id=ctx.org_id, inspection_id=insp.id, actor_id=ctx.user.id, action=action,
        from_status=from_status.value, to_status=to_status.value,
        note=body.note if isinstance(body, InspectionSubmitIn) else None,
        base_version=body.base_version, device_recorded_at=body.device_recorded_at,
    ))
    if submit:
        reviewer = insp.reviewer_id or insp.assigned_by_id
        if reviewer and reviewer != ctx.user.id:
            _notify(db, insp, reviewer, NotificationCategory.INSPECTION_SUBMITTED,
                    f"{insp.number} submitted", f"{ctx.user.full_name} submitted an inspection for review.")
    _audit(db, ctx, request, f"INSPECTION_{action.upper()}", insp, {"event_id": str(body.event_id)})
    replayed = await _commit_or_replay(db, ctx, body.event_id, insp_id)
    return await load_inspection(db, insp_id, ctx.org_id), replayed


# --- supervisor: assign and review ---------------------------------------------------------------

async def assign_inspection(db: AsyncSession, ctx: AuthContext, body: InspectionAssign, request: Request) -> Inspection:
    template = await db.get(ChecklistTemplate, body.template_id)
    if template is None or template.organisation_id != ctx.org_id or template.status != RecordStatus.ACTIVE:
        raise field_error("template_id", "Active checklist not found in your organisation.")
    if template.current_version is None:
        raise field_error("template_id", "This checklist has no published version yet.")
    tv = await db.scalar(select(ChecklistTemplateVersion).where(
        ChecklistTemplateVersion.template_id == template.id, ChecklistTemplateVersion.version == template.current_version))
    inspector = await db.get(User, body.inspector_id)
    if inspector is None or inspector.organisation_id != ctx.org_id or inspector.status != UserStatus.ACTIVE:
        raise field_error("inspector_id", "Active person not found in your organisation.")
    site = await _site_for_worker(db, inspector, body.site_id, field="inspector_id")
    await _zone_in_site(db, body.zone_id, site.id)
    await _work_order_check(db, body.work_order_id, ctx.org_id, site.id, None)

    reviewer_id = body.reviewer_id or next(
        (c for c in (inspector.supervisor_id, ctx.user.id) if c is not None and c != inspector.id), None)
    if reviewer_id is not None:
        reviewer = await db.get(User, reviewer_id)
        if reviewer is None or reviewer.organisation_id != ctx.org_id or reviewer.role not in REVIEWER_ROLES:
            raise field_error("reviewer_id", "The reviewer must be a supervisor or administrator in your organisation.")
        if reviewer.id == inspector.id:
            raise field_error("reviewer_id", "A person cannot review their own inspection.")

    insp = Inspection(
        id=uuid.uuid4(), organisation_id=ctx.org_id, number=await next_number(db, ctx.org_id, "inspection", "INS"),
        template_version_id=tv.id, site_id=site.id, zone_id=body.zone_id,  # type: ignore[union-attr]
        work_order_id=body.work_order_id, inspector_id=inspector.id, assigned_by_id=ctx.user.id,
        reviewer_id=reviewer_id, status=S.ASSIGNED, instructions=body.instructions, due_at=body.due_at,
    )
    db.add(insp)
    db.add(InspectionEvent(organisation_id=ctx.org_id, inspection_id=insp.id, actor_id=ctx.user.id,
                           action="assign", to_status=S.ASSIGNED.value))
    _notify(db, insp, inspector.id, NotificationCategory.INSPECTION_ASSIGNED, f"New inspection {insp.number}",
            f"“{template.name}” at {site.name} has been assigned to you.")
    _audit(db, ctx, request, "INSPECTION_ASSIGNED", insp, {"inspector_id": str(inspector.id)})
    await db.commit()
    return await load_inspection(db, insp.id, ctx.org_id)


async def review_inspection(
    db: AsyncSession, ctx: AuthContext, insp_id: uuid.UUID, body: InspectionReviewIn, request: Request
) -> Inspection:
    insp = await db.scalar(select(Inspection).where(
        Inspection.id == insp_id, Inspection.organisation_id == ctx.org_id).with_for_update())
    if insp is None:
        raise not_found("Inspection")
    allowed, result = REVIEW[body.action]
    if insp.status not in allowed:
        raise AppError(409, "INVALID_TRANSITION",
                       f"This inspection is {STATUS_TEXT[insp.status]}; '{body.action}' is not possible.")
    if insp.inspector_id == ctx.user.id:
        raise AppError(403, "SELF_REVIEW", "You cannot review your own inspection.")
    if body.action in REVIEW_NOTE_REQUIRED and not body.note:
        raise field_error("note", "Add a note explaining this to the inspector.")

    from_status = insp.status
    insp.status = result
    if body.action in ("accept", "return"):
        insp.reviewed_at = utcnow()
    insp.version += 1
    db.add(InspectionEvent(organisation_id=ctx.org_id, inspection_id=insp.id, actor_id=ctx.user.id,
                           action=body.action, from_status=from_status.value, to_status=result.value, note=body.note))
    if body.action == "cancel":
        _notify(db, insp, insp.inspector_id, NotificationCategory.INSPECTION_CANCELLED,
                f"{insp.number} cancelled", body.note or "This inspection was cancelled.")
    else:
        text = "accepted" if body.action == "accept" else "returned for corrections"
        _notify(db, insp, insp.inspector_id, NotificationCategory.INSPECTION_REVIEWED, f"{insp.number} {text}",
                body.note or f"Your inspection was {text}.")
    _audit(db, ctx, request, f"INSPECTION_{body.action.upper()}", insp)
    await db.commit()
    return await load_inspection(db, insp.id, ctx.org_id)

