"""Organisation administration (ORG_ADMIN only). Until an admin portal exists, these endpoints, used through
the interactive API docs at /docs, are how authorised administrators enter real sites, zones and workers."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Query, Request, Response
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError

from app.api.deps import AuthContext, DbDep, OrgAdminDep
from app.core.errors import AppError, field_error, not_found
from app.core.security import generate_temporary_password, hash_password, utcnow
from app.models import (
    AuditLog,
    Department,
    DeviceSession,
    Role,
    Site,
    Team,
    User,
    UserStatus,
    WorkerSiteAssignment,
    WorkerZoneAuthorisation,
    Zone,
)
from app.schemas.admin import (
    AuditOut,
    DepartmentCreate,
    DepartmentOut,
    SiteAssignmentsUpdate,
    SiteCreate,
    SiteOut,
    SiteUpdate,
    TeamCreate,
    TeamOut,
    WorkerAdminOut,
    WorkerCreate,
    WorkerCredentialsOut,
    WorkerUpdate,
    ZoneAuthorisationsUpdate,
    ZoneCreate,
    ZoneOut,
)
from app.schemas.auth import SessionOut
from app.schemas.common import Page, PageMeta
from app.services import audit
from app.services.workers import assigned_sites, authorised_zones, load_user_full, refs

router = APIRouter(prefix="/admin", tags=["admin"])

Limit = Annotated[int, Query(ge=1, le=200)]
Offset = Annotated[int, Query(ge=0)]

SUPERVISOR_ROLES = {Role.SUPERVISOR, Role.ORG_ADMIN}


def _audit(db, ctx: AuthContext, request: Request, action: str, entity_type: str, entity_id, details=None):
    audit.record(
        db, action=action, entity_type=entity_type, entity_id=entity_id,
        organisation_id=ctx.org_id, actor_user_id=ctx.user.id, details=details, request=request,
    )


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


async def _ref_in_org(db, model, obj_id: uuid.UUID | None, org_id: uuid.UUID, field: str, what: str):
    if obj_id is None:
        return None
    obj = await db.get(model, obj_id)
    if obj is None or obj.organisation_id != org_id:
        raise field_error(field, f"{what} not found in your organisation.")
    return obj


def _worker_out(user: User) -> WorkerAdminOut:
    return WorkerAdminOut(
        id=user.id,
        employee_id=user.employee_id,
        full_name=user.full_name,
        job_title=user.job_title,
        role=user.role,
        status=user.status,
        must_change_password=user.must_change_password,
        locked_until=user.locked_until,
        last_login_at=user.last_login_at,
        sites=assigned_sites(user),
        zones=authorised_zones(user),
        created_at=user.created_at,
        **refs(user),
    )


async def _revoke_all_sessions(db, user_id: uuid.UUID, reason: str) -> None:
    await db.execute(
        update(DeviceSession)
        .where(DeviceSession.user_id == user_id, DeviceSession.revoked_at.is_(None))
        .values(revoked_at=utcnow(), revoked_reason=reason)
    )


# --- Sites ------------------------------------------------------------------------------------

@router.get("/sites", response_model=list[SiteOut])
async def list_sites(ctx: OrgAdminDep, db: DbDep) -> list[Site]:
    return list(await db.scalars(select(Site).where(Site.organisation_id == ctx.org_id).order_by(Site.code)))


@router.post("/sites", response_model=SiteOut, status_code=201)
async def create_site(body: SiteCreate, ctx: OrgAdminDep, request: Request, db: DbDep) -> Site:
    data = body.model_dump()
    data["emergency_phone"] = data["emergency_phone"] or None
    site = Site(id=uuid.uuid4(), organisation_id=ctx.org_id, **data)
    db.add(site)
    _audit(db, ctx, request, "SITE_CREATED", "site", site.id, body.model_dump())
    await _commit_unique(db, "code", "A site with this code already exists.")
    await db.refresh(site)
    return site


@router.patch("/sites/{site_id}", response_model=SiteOut)
async def update_site(site_id: uuid.UUID, body: SiteUpdate, ctx: OrgAdminDep, request: Request, db: DbDep) -> Site:
    site = await _in_org(db, Site, site_id, ctx.org_id, "Site")
    changes = body.model_dump(exclude_unset=True, exclude_none=True)
    if "emergency_phone" in changes:
        changes["emergency_phone"] = changes["emergency_phone"] or None
    for k, v in changes.items():
        setattr(site, k, v)
    _audit(db, ctx, request, "SITE_UPDATED", "site", site.id, {k: str(v) for k, v in changes.items()})
    await db.commit()
    await db.refresh(site)
    return site


@router.get("/sites/{site_id}/zones", response_model=list[ZoneOut])
async def list_zones(site_id: uuid.UUID, ctx: OrgAdminDep, db: DbDep) -> list[Zone]:
    await _in_org(db, Site, site_id, ctx.org_id, "Site")
    return list(await db.scalars(select(Zone).where(Zone.site_id == site_id).order_by(Zone.code)))


@router.post("/sites/{site_id}/zones", response_model=ZoneOut, status_code=201)
async def create_zone(site_id: uuid.UUID, body: ZoneCreate, ctx: OrgAdminDep, request: Request, db: DbDep) -> Zone:
    await _in_org(db, Site, site_id, ctx.org_id, "Site")
    zone = Zone(id=uuid.uuid4(), organisation_id=ctx.org_id, site_id=site_id, **body.model_dump())
    db.add(zone)
    _audit(db, ctx, request, "ZONE_CREATED", "zone", zone.id, {**body.model_dump(), "site_id": str(site_id)})
    await _commit_unique(db, "code", "A zone with this code already exists at this site.")
    await db.refresh(zone)
    return zone


# --- Departments and teams --------------------------------------------------------------------

@router.get("/departments", response_model=list[DepartmentOut])
async def list_departments(ctx: OrgAdminDep, db: DbDep) -> list[Department]:
    return list(
        await db.scalars(select(Department).where(Department.organisation_id == ctx.org_id).order_by(Department.name))
    )


@router.post("/departments", response_model=DepartmentOut, status_code=201)
async def create_department(body: DepartmentCreate, ctx: OrgAdminDep, request: Request, db: DbDep) -> Department:
    dept = Department(id=uuid.uuid4(), organisation_id=ctx.org_id, name=body.name)
    db.add(dept)
    _audit(db, ctx, request, "DEPARTMENT_CREATED", "department", dept.id, {"name": body.name})
    await _commit_unique(db, "name", "A department with this name already exists.")
    return dept


@router.get("/teams", response_model=list[TeamOut])
async def list_teams(ctx: OrgAdminDep, db: DbDep) -> list[Team]:
    return list(await db.scalars(select(Team).where(Team.organisation_id == ctx.org_id).order_by(Team.name)))


@router.post("/teams", response_model=TeamOut, status_code=201)
async def create_team(body: TeamCreate, ctx: OrgAdminDep, request: Request, db: DbDep) -> Team:
    await _ref_in_org(db, Department, body.department_id, ctx.org_id, "department_id", "Department")
    await _ref_in_org(db, Site, body.site_id, ctx.org_id, "site_id", "Site")
    team = Team(id=uuid.uuid4(), organisation_id=ctx.org_id, **body.model_dump())
    db.add(team)
    _audit(db, ctx, request, "TEAM_CREATED", "team", team.id, body.model_dump(mode="json"))
    await _commit_unique(db, "name", "A team with this name already exists.")
    return team


# --- Workers ----------------------------------------------------------------------------------

async def _validate_supervisor(db, supervisor_id, org_id, self_id=None) -> None:
    if supervisor_id is None:
        return
    if supervisor_id == self_id:
        raise field_error("supervisor_id", "A worker cannot supervise themselves.")
    sup = await _ref_in_org(db, User, supervisor_id, org_id, "supervisor_id", "Supervisor")
    if sup.role not in SUPERVISOR_ROLES or sup.status != UserStatus.ACTIVE:
        raise field_error("supervisor_id", "The supervisor must be an active supervisor or administrator.")


async def _ensure_admin_remains(db, org_id: uuid.UUID, user: User) -> None:
    """Refuse a change that would leave the organisation without an active administrator."""
    others = await db.scalar(
        select(func.count()).select_from(User).where(
            User.organisation_id == org_id, User.role == Role.ORG_ADMIN,
            User.status == UserStatus.ACTIVE, User.id != user.id,
        )
    )
    if not others:
        raise AppError(409, "LAST_ADMIN", "The organisation must keep at least one active administrator.")


@router.get("/workers", response_model=Page[WorkerAdminOut])
async def list_workers(
    ctx: OrgAdminDep,
    db: DbDep,
    limit: Limit = 50,
    offset: Offset = 0,
    search: Annotated[str | None, Query(max_length=100)] = None,
    status: UserStatus | None = None,
) -> Page[WorkerAdminOut]:
    q = select(User.id).where(User.organisation_id == ctx.org_id)
    if search:
        like = f"%{search.strip()}%"
        q = q.where(User.full_name.ilike(like) | User.employee_id.ilike(like))
    if status:
        q = q.where(User.status == status)
    total = await db.scalar(select(func.count()).select_from(q.subquery())) or 0
    ids = list(await db.scalars(q.order_by(User.employee_id).limit(limit).offset(offset)))
    items = [_worker_out(await load_user_full(db, i, ctx.org_id)) for i in ids]
    return Page(data=items, meta=PageMeta(total=total, limit=limit, offset=offset))


@router.post("/workers", response_model=WorkerCredentialsOut, status_code=201)
async def create_worker(body: WorkerCreate, ctx: OrgAdminDep, request: Request, db: DbDep) -> WorkerCredentialsOut:
    await _ref_in_org(db, Department, body.department_id, ctx.org_id, "department_id", "Department")
    await _ref_in_org(db, Team, body.team_id, ctx.org_id, "team_id", "Team")
    await _validate_supervisor(db, body.supervisor_id, ctx.org_id)

    temp = generate_temporary_password()
    user = User(
        id=uuid.uuid4(),
        organisation_id=ctx.org_id,
        password_hash=hash_password(temp),
        must_change_password=True,
        **body.model_dump(),
    )
    db.add(user)
    _audit(db, ctx, request, "WORKER_CREATED", "user", user.id,
           {"employee_id": body.employee_id, "role": body.role.value})
    await _commit_unique(db, "employee_id", "A worker with this employee ID already exists.")
    full = await load_user_full(db, user.id, ctx.org_id)
    return WorkerCredentialsOut(worker=_worker_out(full), temporary_password=temp)


@router.get("/workers/{worker_id}", response_model=WorkerAdminOut)
async def get_worker(worker_id: uuid.UUID, ctx: OrgAdminDep, db: DbDep) -> WorkerAdminOut:
    return _worker_out(await load_user_full(db, worker_id, ctx.org_id))


@router.patch("/workers/{worker_id}", response_model=WorkerAdminOut)
async def update_worker(
    worker_id: uuid.UUID, body: WorkerUpdate, ctx: OrgAdminDep, request: Request, db: DbDep
) -> WorkerAdminOut:
    user = await _in_org(db, User, worker_id, ctx.org_id, "Worker")
    changes = body.model_dump(exclude_unset=True)
    for f in ("full_name", "role", "status"):
        if f in changes and changes[f] is None:
            raise field_error(f, "This field cannot be empty.")

    if "department_id" in changes:
        await _ref_in_org(db, Department, changes["department_id"], ctx.org_id, "department_id", "Department")
    if "team_id" in changes:
        await _ref_in_org(db, Team, changes["team_id"], ctx.org_id, "team_id", "Team")
    if "supervisor_id" in changes:
        await _validate_supervisor(db, changes["supervisor_id"], ctx.org_id, self_id=user.id)

    losing_admin = user.role == Role.ORG_ADMIN and (
        changes.get("role", Role.ORG_ADMIN) != Role.ORG_ADMIN
        or changes.get("status", UserStatus.ACTIVE) != UserStatus.ACTIVE
    )
    if losing_admin:
        if user.id == ctx.user.id:
            raise AppError(409, "SELF_LOCKOUT", "You cannot remove your own administrator access.")
        await _ensure_admin_remains(db, ctx.org_id, user)

    for k, v in changes.items():
        setattr(user, k, v)
    if changes.get("status") in (UserStatus.SUSPENDED, UserStatus.DEACTIVATED):
        await _revoke_all_sessions(db, user.id, f"ACCOUNT_{changes['status'].value}")
    _audit(db, ctx, request, "WORKER_UPDATED", "user", user.id,
           {k: (str(v) if v is not None else None) for k, v in changes.items()})
    await db.commit()
    return _worker_out(await load_user_full(db, user.id, ctx.org_id))


@router.put("/workers/{worker_id}/sites", response_model=WorkerAdminOut)
async def set_worker_sites(
    worker_id: uuid.UUID, body: SiteAssignmentsUpdate, ctx: OrgAdminDep, request: Request, db: DbDep
) -> WorkerAdminOut:
    user = await _in_org(db, User, worker_id, ctx.org_id, "Worker")
    site_ids = list(dict.fromkeys(body.site_ids))
    for sid in site_ids:
        await _ref_in_org(db, Site, sid, ctx.org_id, "site_ids", "Site")
    if body.primary_site_id is not None and body.primary_site_id not in site_ids:
        raise field_error("primary_site_id", "The primary site must be one of the assigned sites.")
    primary = body.primary_site_id or (site_ids[0] if len(site_ids) == 1 else None)

    await db.execute(delete(WorkerSiteAssignment).where(WorkerSiteAssignment.user_id == user.id))
    for sid in site_ids:
        db.add(WorkerSiteAssignment(user_id=user.id, site_id=sid, is_primary=sid == primary))
    # Zone access never outlives site access.
    stale = select(Zone.id).where(Zone.site_id.not_in(site_ids)) if site_ids else select(Zone.id)
    await db.execute(
        delete(WorkerZoneAuthorisation).where(
            WorkerZoneAuthorisation.user_id == user.id, WorkerZoneAuthorisation.zone_id.in_(stale)
        )
    )
    _audit(db, ctx, request, "WORKER_SITES_SET", "user", user.id,
           {"site_ids": [str(s) for s in site_ids], "primary_site_id": str(primary) if primary else None})
    await db.commit()
    return _worker_out(await load_user_full(db, user.id, ctx.org_id))


@router.put("/workers/{worker_id}/zones", response_model=WorkerAdminOut)
async def set_worker_zones(
    worker_id: uuid.UUID, body: ZoneAuthorisationsUpdate, ctx: OrgAdminDep, request: Request, db: DbDep
) -> WorkerAdminOut:
    user = await _in_org(db, User, worker_id, ctx.org_id, "Worker")
    assigned = set(
        await db.scalars(select(WorkerSiteAssignment.site_id).where(WorkerSiteAssignment.user_id == user.id))
    )
    zone_ids = list(dict.fromkeys(body.zone_ids))
    for zid in zone_ids:
        zone = await _ref_in_org(db, Zone, zid, ctx.org_id, "zone_ids", "Zone")
        if zone.site_id not in assigned:
            raise field_error("zone_ids", f"Zone {zone.code} belongs to a site this worker is not assigned to.")

    await db.execute(delete(WorkerZoneAuthorisation).where(WorkerZoneAuthorisation.user_id == user.id))
    for zid in zone_ids:
        db.add(WorkerZoneAuthorisation(user_id=user.id, zone_id=zid))
    _audit(db, ctx, request, "WORKER_ZONES_SET", "user", user.id, {"zone_ids": [str(z) for z in zone_ids]})
    await db.commit()
    return _worker_out(await load_user_full(db, user.id, ctx.org_id))


@router.post("/workers/{worker_id}/reset-password", response_model=WorkerCredentialsOut)
async def reset_password(worker_id: uuid.UUID, ctx: OrgAdminDep, request: Request, db: DbDep) -> WorkerCredentialsOut:
    user = await _in_org(db, User, worker_id, ctx.org_id, "Worker")
    temp = generate_temporary_password()
    user.password_hash = hash_password(temp)
    user.must_change_password = True
    user.failed_login_count = 0
    user.locked_until = None
    await _revoke_all_sessions(db, user.id, "PASSWORD_RESET_BY_ADMIN")
    _audit(db, ctx, request, "WORKER_PASSWORD_RESET", "user", user.id)
    await db.commit()
    full = await load_user_full(db, user.id, ctx.org_id)
    return WorkerCredentialsOut(worker=_worker_out(full), temporary_password=temp)


@router.get("/workers/{worker_id}/sessions", response_model=list[SessionOut])
async def worker_sessions(worker_id: uuid.UUID, ctx: OrgAdminDep, db: DbDep) -> list[DeviceSession]:
    await _in_org(db, User, worker_id, ctx.org_id, "Worker")
    return list(
        await db.scalars(
            select(DeviceSession)
            .where(DeviceSession.user_id == worker_id, DeviceSession.revoked_at.is_(None),
                   DeviceSession.expires_at > utcnow())
            .order_by(DeviceSession.last_used_at.desc())
        )
    )


@router.post("/workers/{worker_id}/revoke-sessions", status_code=204)
async def revoke_worker_sessions(worker_id: uuid.UUID, ctx: OrgAdminDep, request: Request, db: DbDep) -> Response:
    user = await _in_org(db, User, worker_id, ctx.org_id, "Worker")
    await _revoke_all_sessions(db, user.id, "REVOKED_BY_ADMIN")
    _audit(db, ctx, request, "WORKER_SESSIONS_REVOKED", "user", user.id)
    await db.commit()
    return Response(status_code=204)


# --- Audit ------------------------------------------------------------------------------------

@router.get("/audit", response_model=Page[AuditOut])
async def list_audit(
    ctx: OrgAdminDep,
    db: DbDep,
    limit: Limit = 50,
    offset: Offset = 0,
    entity_id: uuid.UUID | None = None,
    action: Annotated[str | None, Query(max_length=64)] = None,
) -> Page[AuditOut]:
    q = select(AuditLog).where(AuditLog.organisation_id == ctx.org_id)
    if entity_id:
        q = q.where(AuditLog.entity_id == entity_id)
    if action:
        q = q.where(AuditLog.action == action)
    total = await db.scalar(select(func.count()).select_from(q.subquery())) or 0
    rows = await db.scalars(q.order_by(AuditLog.created_at.desc()).limit(limit).offset(offset))
    return Page(data=[AuditOut.model_validate(r) for r in rows], meta=PageMeta(total=total, limit=limit, offset=offset))
