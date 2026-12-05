"""Supervision of inspections and defects. Until a portal exists, used through /docs.

Inspections: SUPERVISOR and ORG_ADMIN. Defects: SUPERVISOR, ORG_ADMIN and SAFETY_OFFICER.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request

from app.api.deps import AuthContext, DbDep, require_roles
from app.models import Defect, DefectStatus, Inspection, InspectionStatus, Role
from app.schemas.quality import (
    DefectDetailOut,
    DefectOut,
    DefectStatusIn,
    InspectionAssign,
    InspectionDetailOut,
    InspectionOut,
    InspectionReviewIn,
)
from app.services import defects as defect_svc
from app.services import inspections as insp_svc

router = APIRouter(prefix="/manage", tags=["supervision"])
SupervisorDep = Annotated[AuthContext, Depends(require_roles(Role.SUPERVISOR, Role.ORG_ADMIN))]
DefectReviewerDep = Annotated[
    AuthContext, Depends(require_roles(Role.SUPERVISOR, Role.ORG_ADMIN, Role.SAFETY_OFFICER))
]
Limit = Annotated[int, Query(ge=1, le=200)]
Offset = Annotated[int, Query(ge=0)]


# --- inspections ---------------------------------------------------------------------------------

@router.post("/inspections", response_model=InspectionDetailOut, status_code=201)
async def assign(body: InspectionAssign, ctx: SupervisorDep, request: Request, db: DbDep) -> InspectionDetailOut:
    """Assign an inspection using the checklist's current version."""
    insp = await insp_svc.assign_inspection(db, ctx, body, request)
    return await insp_svc.inspection_detail(db, insp)


@router.get("/inspections", response_model=list[InspectionOut])
async def list_inspections(
    ctx: SupervisorDep,
    db: DbDep,
    status: Annotated[list[InspectionStatus] | None, Query()] = None,
    site_id: uuid.UUID | None = None,
    inspector_id: uuid.UUID | None = None,
    limit: Limit = 100,
    offset: Offset = 0,
) -> list[InspectionOut]:
    q = insp_svc.load_query().where(Inspection.organisation_id == ctx.org_id)
    if status:
        q = q.where(Inspection.status.in_(status))
    if site_id:
        q = q.where(Inspection.site_id == site_id)
    if inspector_id:
        q = q.where(Inspection.inspector_id == inspector_id)
    rows = await db.scalars(q.order_by(Inspection.updated_at.desc()).limit(limit).offset(offset))
    return [insp_svc.inspection_summary(i) for i in rows]


@router.get("/inspections/{inspection_id}", response_model=InspectionDetailOut)
async def get_inspection(inspection_id: uuid.UUID, ctx: SupervisorDep, db: DbDep) -> InspectionDetailOut:
    return await insp_svc.inspection_detail(db, await insp_svc.load_inspection(db, inspection_id, ctx.org_id))


@router.post("/inspections/{inspection_id}/review", response_model=InspectionDetailOut)
async def review_inspection(
    inspection_id: uuid.UUID, body: InspectionReviewIn, ctx: SupervisorDep, request: Request, db: DbDep
) -> InspectionDetailOut:
    """accept | return (note required) | cancel (note required)."""
    insp = await insp_svc.review_inspection(db, ctx, inspection_id, body, request)
    return await insp_svc.inspection_detail(db, insp)


# --- defects -------------------------------------------------------------------------------------

@router.get("/defects", response_model=list[DefectOut])
async def list_defects(
    ctx: DefectReviewerDep,
    db: DbDep,
    status: Annotated[list[DefectStatus] | None, Query()] = None,
    site_id: uuid.UUID | None = None,
    severity_id: uuid.UUID | None = None,
    limit: Limit = 100,
    offset: Offset = 0,
) -> list[DefectOut]:
    q = defect_svc.load_query().where(Defect.organisation_id == ctx.org_id)
    if status:
        q = q.where(Defect.status.in_(status))
    if site_id:
        q = q.where(Defect.site_id == site_id)
    if severity_id:
        q = q.where(Defect.severity_id == severity_id)
    rows = await db.scalars(q.order_by(Defect.reported_at.desc()).limit(limit).offset(offset))
    return await defect_svc.defects_out(db, list(rows))


@router.get("/defects/{defect_id}", response_model=DefectDetailOut)
async def get_defect(defect_id: uuid.UUID, ctx: DefectReviewerDep, db: DbDep) -> DefectDetailOut:
    return await defect_svc.defect_detail(db, await defect_svc.load_defect(db, defect_id, ctx.org_id))


@router.post("/defects/{defect_id}/status", response_model=DefectDetailOut)
async def set_status(
    defect_id: uuid.UUID, body: DefectStatusIn, ctx: DefectReviewerDep, request: Request, db: DbDep
) -> DefectDetailOut:
    """Move a defect on. REJECTED and RESOLVED need a note; ACTION_ASSIGNED needs action_owner_id."""
    d = await defect_svc.change_status(db, ctx, defect_id, body, request)
    return await defect_svc.defect_detail(db, d)
