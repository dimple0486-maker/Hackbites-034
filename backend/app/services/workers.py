import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.errors import not_found
from app.models import User, WorkerSiteAssignment, WorkerZoneAuthorisation, Zone
from app.schemas.worker import AssignedSite, AuthorisedZone, NamedRef, PersonRef

_WORKER_LOAD = (
    selectinload(User.organisation),
    selectinload(User.department),
    selectinload(User.team),
    selectinload(User.supervisor),
    selectinload(User.site_assignments).selectinload(WorkerSiteAssignment.site),
    selectinload(User.zone_authorisations).selectinload(WorkerZoneAuthorisation.zone).selectinload(Zone.site),
)


async def load_user_full(db: AsyncSession, user_id: uuid.UUID, org_id: uuid.UUID) -> User:
    """Load a user with everything needed for profile responses, scoped to one organisation."""
    user = await db.scalar(
        select(User)
        .where(User.id == user_id, User.organisation_id == org_id)
        .options(*_WORKER_LOAD)
        .execution_options(populate_existing=True)
    )
    if user is None:
        raise not_found("Worker")
    return user


def assigned_sites(user: User) -> list[AssignedSite]:
    """Only active sites are returned to the worker."""
    rows = [a for a in user.site_assignments if a.site.status == "ACTIVE"]
    rows.sort(key=lambda a: (not a.is_primary, a.site.code))
    return [
        AssignedSite(id=a.site.id, code=a.site.code, name=a.site.name, timezone=a.site.timezone, is_primary=a.is_primary,
                     emergency_phone=a.site.emergency_phone)
        for a in rows
    ]


def authorised_zones(user: User) -> list[AuthorisedZone]:
    """A zone is authorised only while it is active AND the worker is still assigned to its (active) site."""
    site_ids = {s.id for s in assigned_sites(user)}
    zones = [
        z.zone
        for z in user.zone_authorisations
        if z.zone.status == "ACTIVE" and z.zone.site_id in site_ids
    ]
    zones.sort(key=lambda z: (z.site.code, z.code))
    return [
        AuthorisedZone(id=z.id, site_id=z.site_id, code=z.code, name=z.name, is_restricted=z.is_restricted)
        for z in zones
    ]


def refs(user: User) -> dict:
    return {
        "department": NamedRef.model_validate(user.department) if user.department else None,
        "team": NamedRef.model_validate(user.team) if user.team else None,
        "supervisor": PersonRef.model_validate(user.supervisor) if user.supervisor else None,
    }
