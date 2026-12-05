"""Organisation configuration for inspections and defects (ORG_ADMIN): checklists, defect categories,
severity levels. Nothing here is created automatically; every organisation enters its own."""

import uuid

from fastapi import APIRouter, Request
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.api.deps import AuthContext, DbDep, OrgAdminDep
from app.core.errors import field_error, not_found
from app.models import ChecklistTemplate, ChecklistTemplateVersion, DefectCategory, SeverityLevel
from app.schemas.quality import (
    ChecklistItems,
    ChecklistTemplateCreate,
    ChecklistTemplateOut,
    ChecklistTemplateUpdate,
    ChecklistVersionOut,
    DefectCategoryCreate,
    DefectCategoryOut,
    DefectCategoryUpdate,
    SeverityLevelCreate,
    SeverityLevelOut,
    SeverityLevelUpdate,
)
from app.services import audit
from app.services.inspections import template_out

router = APIRouter(prefix="/admin", tags=["admin"])


def _audit(db, ctx: AuthContext, request: Request, action: str, entity_type: str, entity_id, details=None):
    audit.record(db, action=action, entity_type=entity_type, entity_id=entity_id, organisation_id=ctx.org_id,
                 actor_user_id=ctx.user.id, details=details, request=request)


async def _commit_unique(db, field: str, message: str) -> None:
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise field_error(field, message) from exc


async def _in_org(db, model, obj_id: uuid.UUID, org_id: uuid.UUID, what: str):
    obj = await db.get(model, obj_id)
    if obj is None or obj.organisation_id != org_id:
        raise not_found(what)
    return obj


async def _current(db, t: ChecklistTemplate) -> ChecklistTemplateVersion | None:
    if t.current_version is None:
        return None
    return await db.scalar(select(ChecklistTemplateVersion).where(
        ChecklistTemplateVersion.template_id == t.id, ChecklistTemplateVersion.version == t.current_version))


def _apply(obj, changes: dict, required: tuple[str, ...]) -> None:
    for k, v in changes.items():
        if k in required and v is None:
            raise field_error(k, "This field cannot be empty.")
        setattr(obj, k, v)


# --- checklists ----------------------------------------------------------------------------------

@router.get("/checklist-templates", response_model=list[ChecklistTemplateOut])
async def list_templates(ctx: OrgAdminDep, db: DbDep) -> list[ChecklistTemplateOut]:
    rows = await db.scalars(select(ChecklistTemplate).where(ChecklistTemplate.organisation_id == ctx.org_id)
                            .order_by(ChecklistTemplate.name))
    return [template_out(t, await _current(db, t)) for t in rows]


@router.post("/checklist-templates", response_model=ChecklistTemplateOut, status_code=201)
async def create_template(body: ChecklistTemplateCreate, ctx: OrgAdminDep, request: Request,
                          db: DbDep) -> ChecklistTemplateOut:
    """Create a checklist and publish its first version."""
    t = ChecklistTemplate(id=uuid.uuid4(), organisation_id=ctx.org_id, code=body.code, name=body.name,
                          description=body.description, current_version=1)
    v = ChecklistTemplateVersion(organisation_id=ctx.org_id, template_id=t.id, version=1,
                                 items=[i.model_dump() for i in body.items], created_by_id=ctx.user.id)
    db.add(t)
    db.add(v)
    _audit(db, ctx, request, "CHECKLIST_CREATED", "checklist_template", t.id, {"code": body.code, "items": len(body.items)})
    await _commit_unique(db, "code", "A checklist with this code already exists.")
    return template_out(t, v)


@router.get("/checklist-templates/{template_id}/versions", response_model=list[ChecklistVersionOut])
async def list_versions(template_id: uuid.UUID, ctx: OrgAdminDep, db: DbDep) -> list[ChecklistTemplateVersion]:
    await _in_org(db, ChecklistTemplate, template_id, ctx.org_id, "Checklist")
    return list(await db.scalars(select(ChecklistTemplateVersion).where(
        ChecklistTemplateVersion.template_id == template_id).order_by(ChecklistTemplateVersion.version)))


@router.post("/checklist-templates/{template_id}/versions", response_model=ChecklistTemplateOut, status_code=201)
async def publish_version(template_id: uuid.UUID, body: ChecklistItems, ctx: OrgAdminDep, request: Request,
                          db: DbDep) -> ChecklistTemplateOut:
    """Publish new items. Inspections already started keep the version they were started with."""
    t = await db.scalar(select(ChecklistTemplate).where(
        ChecklistTemplate.id == template_id, ChecklistTemplate.organisation_id == ctx.org_id).with_for_update())
    if t is None:
        raise not_found("Checklist")
    t.current_version = (t.current_version or 0) + 1
    v = ChecklistTemplateVersion(organisation_id=ctx.org_id, template_id=t.id, version=t.current_version,
                                 items=[i.model_dump() for i in body.items], created_by_id=ctx.user.id)
    db.add(v)
    _audit(db, ctx, request, "CHECKLIST_VERSION_PUBLISHED", "checklist_template", t.id, {"version": t.current_version})
    await db.commit()
    return template_out(t, v)


@router.patch("/checklist-templates/{template_id}", response_model=ChecklistTemplateOut)
async def update_template(template_id: uuid.UUID, body: ChecklistTemplateUpdate, ctx: OrgAdminDep,
                          request: Request, db: DbDep) -> ChecklistTemplateOut:
    t = await _in_org(db, ChecklistTemplate, template_id, ctx.org_id, "Checklist")
    changes = body.model_dump(exclude_unset=True)
    _apply(t, changes, ("name", "status"))
    _audit(db, ctx, request, "CHECKLIST_UPDATED", "checklist_template", t.id, {k: str(v) for k, v in changes.items()})
    await db.commit()
    return template_out(t, await _current(db, t))


# --- defect categories and severity levels -------------------------------------------------------

@router.get("/defect-categories", response_model=list[DefectCategoryOut])
async def list_categories(ctx: OrgAdminDep, db: DbDep) -> list[DefectCategory]:
    return list(await db.scalars(select(DefectCategory).where(DefectCategory.organisation_id == ctx.org_id)
                                 .order_by(DefectCategory.name)))


@router.post("/defect-categories", response_model=DefectCategoryOut, status_code=201)
async def create_category(body: DefectCategoryCreate, ctx: OrgAdminDep, request: Request, db: DbDep) -> DefectCategory:
    c = DefectCategory(id=uuid.uuid4(), organisation_id=ctx.org_id, **body.model_dump())
    db.add(c)
    _audit(db, ctx, request, "DEFECT_CATEGORY_CREATED", "defect_category", c.id, {"code": c.code})
    await _commit_unique(db, "code", "A category with this code already exists.")
    return c


@router.patch("/defect-categories/{category_id}", response_model=DefectCategoryOut)
async def update_category(category_id: uuid.UUID, body: DefectCategoryUpdate, ctx: OrgAdminDep, request: Request,
                          db: DbDep) -> DefectCategory:
    c = await _in_org(db, DefectCategory, category_id, ctx.org_id, "Defect category")
    changes = body.model_dump(exclude_unset=True)
    _apply(c, changes, ("name", "status"))
    _audit(db, ctx, request, "DEFECT_CATEGORY_UPDATED", "defect_category", c.id, {k: str(v) for k, v in changes.items()})
    await db.commit()
    return c


@router.get("/severity-levels", response_model=list[SeverityLevelOut])
async def list_severity(ctx: OrgAdminDep, db: DbDep) -> list[SeverityLevel]:
    return list(await db.scalars(select(SeverityLevel).where(SeverityLevel.organisation_id == ctx.org_id)
                                 .order_by(SeverityLevel.rank)))


@router.post("/severity-levels", response_model=SeverityLevelOut, status_code=201)
async def create_severity(body: SeverityLevelCreate, ctx: OrgAdminDep, request: Request, db: DbDep) -> SeverityLevel:
    s = SeverityLevel(id=uuid.uuid4(), organisation_id=ctx.org_id, **body.model_dump())
    db.add(s)
    _audit(db, ctx, request, "SEVERITY_LEVEL_CREATED", "severity_level", s.id, {"code": s.code})
    await _commit_unique(db, "code", "A severity level with this code already exists.")
    return s


@router.patch("/severity-levels/{level_id}", response_model=SeverityLevelOut)
async def update_severity(level_id: uuid.UUID, body: SeverityLevelUpdate, ctx: OrgAdminDep, request: Request,
                          db: DbDep) -> SeverityLevel:
    s = await _in_org(db, SeverityLevel, level_id, ctx.org_id, "Severity level")
    changes = body.model_dump(exclude_unset=True)
    _apply(s, changes, ("name", "rank", "requires_immediate_action", "status"))
    _audit(db, ctx, request, "SEVERITY_LEVEL_UPDATED", "severity_level", s.id, {k: str(v) for k, v in changes.items()})
    await db.commit()
    return s
