"""Inspections carried out by the signed-in worker."""

import uuid
from typing import Literal

from fastapi import APIRouter, Request
from sqlalchemy import select

from app.api.deps import AuthDep, DbDep
from app.models import ChecklistTemplate, ChecklistTemplateVersion, Inspection, RecordStatus
from app.schemas.quality import (
    ChecklistTemplateOut,
    InspectionCreate,
    InspectionDetailOut,
    InspectionOut,
    InspectionResult,
    InspectionSaveIn,
    InspectionSubmitIn,
)
from app.services.inspections import (
    GROUPS,
    inspection_detail,
    inspection_summary,
    load_inspection,
    load_query,
    save_inspection,
    start_inspection,
    template_out,
)

router = APIRouter(tags=["inspections"])


@router.get("/checklist-templates", response_model=list[ChecklistTemplateOut])
async def available_templates(ctx: AuthDep, db: DbDep) -> list[ChecklistTemplateOut]:
    """Checklists the worker can start an inspection with. Empty until an administrator publishes one."""
    rows = await db.execute(
        select(ChecklistTemplate, ChecklistTemplateVersion)
        .join(ChecklistTemplateVersion, (ChecklistTemplateVersion.template_id == ChecklistTemplate.id)
              & (ChecklistTemplateVersion.version == ChecklistTemplate.current_version))
        .where(ChecklistTemplate.organisation_id == ctx.org_id, ChecklistTemplate.status == RecordStatus.ACTIVE)
        .order_by(ChecklistTemplate.name)
    )
    return [template_out(t, v) for t, v in rows]


@router.get("/inspections/assigned", response_model=list[InspectionOut])
async def my_inspections(
    ctx: AuthDep, db: DbDep, group: Literal["open", "submitted", "closed"] = "open"
) -> list[InspectionOut]:
    q = load_query().where(Inspection.inspector_id == ctx.user.id, Inspection.status.in_(GROUPS[group]))
    if group == "open":
        q = q.order_by(Inspection.due_at.asc().nulls_last(), Inspection.created_at)
    else:
        q = q.order_by(Inspection.updated_at.desc()).limit(100)
    return [inspection_summary(i) for i in await db.scalars(q)]


@router.get("/inspections/{inspection_id}", response_model=InspectionDetailOut)
async def get_inspection(inspection_id: uuid.UUID, ctx: AuthDep, db: DbDep) -> InspectionDetailOut:
    return await inspection_detail(db, await load_inspection(db, inspection_id, ctx.org_id, ctx.user.id))


@router.post("/inspections", response_model=InspectionResult)
async def start(body: InspectionCreate, ctx: AuthDep, request: Request, db: DbDep) -> InspectionResult:
    """Start an inspection on the device. The id is generated on the device; resending it is harmless."""
    insp, replayed = await start_inspection(db, ctx, body, request)
    return InspectionResult(inspection=await inspection_detail(db, insp), replayed=replayed)


@router.put("/inspections/{inspection_id}/draft", response_model=InspectionResult)
async def save_draft(
    inspection_id: uuid.UUID, body: InspectionSaveIn, ctx: AuthDep, request: Request, db: DbDep
) -> InspectionResult:
    """Save answers so far. Only the items sent are changed; a null value clears an answer."""
    insp, replayed = await save_inspection(db, ctx, inspection_id, body, request, submit=False)
    return InspectionResult(inspection=await inspection_detail(db, insp), replayed=replayed)


@router.post("/inspections/{inspection_id}/submit", response_model=InspectionResult)
async def submit(
    inspection_id: uuid.UUID, body: InspectionSubmitIn, ctx: AuthDep, request: Request, db: DbDep
) -> InspectionResult:
    """Save the final answers and submit. Refused if any item is unanswered."""
    insp, replayed = await save_inspection(db, ctx, inspection_id, body, request, submit=True)
    return InspectionResult(inspection=await inspection_detail(db, insp), replayed=replayed)
