"""Defects reported by the signed-in worker."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Query, Request
from sqlalchemy import select

from app.api.deps import AuthDep, DbDep
from app.models import Defect, DefectCategory, RecordStatus, SeverityLevel
from app.schemas.quality import (
    DefectCategoryOut,
    DefectCreate,
    DefectDetailOut,
    DefectOptions,
    DefectOut,
    DefectResult,
    SeverityLevelOut,
)
from app.services.defects import defect_detail, defects_out, load_defect, load_query, report_defect

router = APIRouter(prefix="/defects", tags=["defects"])


@router.get("/options", response_model=DefectOptions)
async def options(ctx: AuthDep, db: DbDep) -> DefectOptions:
    """Categories and severity levels configured by the organisation (empty until configured)."""
    cats = await db.scalars(select(DefectCategory).where(
        DefectCategory.organisation_id == ctx.org_id, DefectCategory.status == RecordStatus.ACTIVE
    ).order_by(DefectCategory.name))
    sev = await db.scalars(select(SeverityLevel).where(
        SeverityLevel.organisation_id == ctx.org_id, SeverityLevel.status == RecordStatus.ACTIVE
    ).order_by(SeverityLevel.rank))
    return DefectOptions(categories=[DefectCategoryOut.model_validate(c) for c in cats],
                         severity_levels=[SeverityLevelOut.model_validate(s) for s in sev])


@router.post("", response_model=DefectResult)
async def report(body: DefectCreate, ctx: AuthDep, request: Request, db: DbDep) -> DefectResult:
    """Report a defect. The id is generated on the device; resending it is harmless.
    Photos must be uploaded with POST /files first and listed in file_ids."""
    d, replayed = await report_defect(db, ctx, body, request)
    return DefectResult(defect=await defect_detail(db, d), replayed=replayed)


@router.get("/my-reports", response_model=list[DefectOut])
async def my_reports(
    ctx: AuthDep, db: DbDep, limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[DefectOut]:
    rows = await db.scalars(load_query().where(Defect.reported_by_id == ctx.user.id)
                            .order_by(Defect.reported_at.desc()).limit(limit).offset(offset))
    return await defects_out(db, list(rows))


@router.get("/{defect_id}", response_model=DefectDetailOut)
async def get_defect(defect_id: uuid.UUID, ctx: AuthDep, db: DbDep) -> DefectDetailOut:
    return await defect_detail(db, await load_defect(db, defect_id, ctx.org_id, ctx.user.id))
