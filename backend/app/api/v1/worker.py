from fastapi import APIRouter

from app.api.deps import AuthPendingOkDep, DbDep
from app.core.permissions import permissions_for
from app.core.security import utcnow
from app.schemas.worker import OrganisationRef, WorkerMe
from app.services.workers import assigned_sites, authorised_zones, load_user_full, refs

router = APIRouter(prefix="/worker", tags=["worker"])


@router.get("/me", response_model=WorkerMe)
async def me(ctx: AuthPendingOkDep, db: DbDep) -> WorkerMe:
    """Allowed before a forced password change so the app can show who is signing in."""
    user = await load_user_full(db, ctx.user.id, ctx.org_id)
    return WorkerMe(
        id=user.id,
        employee_id=user.employee_id,
        full_name=user.full_name,
        job_title=user.job_title,
        role=user.role,
        status=user.status,
        must_change_password=user.must_change_password,
        organisation=OrganisationRef.model_validate(user.organisation),
        sites=assigned_sites(user),
        zones=authorised_zones(user),
        permissions=permissions_for(user.role),
        server_time=utcnow(),
        **refs(user),
    )
