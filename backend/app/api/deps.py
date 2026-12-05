import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.errors import AppError
from app.core.security import decode_access_token, utcnow
from app.models import DeviceSession, Organisation, RecordStatus, Role, User, UserStatus

_bearer = HTTPBearer(auto_error=False)


def get_settings_dep(request: Request) -> Settings:
    return request.app.state.settings


async def get_db(request: Request) -> AsyncIterator[AsyncSession]:
    async with request.app.state.sessionmaker() as session:
        yield session


SettingsDep = Annotated[Settings, Depends(get_settings_dep)]
DbDep = Annotated[AsyncSession, Depends(get_db)]


@dataclass
class AuthContext:
    user: User
    session: DeviceSession

    @property
    def org_id(self) -> uuid.UUID:
        return self.user.organisation_id


_UNAUTH = AppError(401, "UNAUTHORIZED", "You are not signed in.")


async def _load_auth(
    db: DbDep,
    settings: SettingsDep,
    creds: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> AuthContext:
    if creds is None or creds.scheme.lower() != "bearer":
        raise _UNAUTH
    claims = decode_access_token(settings, creds.credentials)
    try:
        user_id, session_id = uuid.UUID(claims["sub"]), uuid.UUID(claims["sid"])
    except ValueError as exc:
        raise _UNAUTH from exc

    # Checked on every request so revocation and deactivation take effect immediately.
    session = await db.get(DeviceSession, session_id)
    if session is None or session.user_id != user_id:
        raise _UNAUTH
    if session.revoked_at is not None:
        raise AppError(401, "SESSION_REVOKED", "This session has been signed out.")
    if session.expires_at <= utcnow():
        raise AppError(401, "SESSION_EXPIRED", "Your session has expired. Please sign in again.")

    user = await db.get(User, user_id)
    if user is None or str(user.organisation_id) != claims["org"]:
        raise _UNAUTH
    org = await db.get(Organisation, user.organisation_id)
    if user.status != UserStatus.ACTIVE or org is None or org.status != RecordStatus.ACTIVE:
        raise AppError(401, "ACCOUNT_INACTIVE", "This account is not active. Contact your supervisor.")
    return AuthContext(user=user, session=session)


async def get_auth_pending_ok(ctx: Annotated[AuthContext, Depends(_load_auth)]) -> AuthContext:
    """For the few endpoints usable before a required password change (change-password, logout, me)."""
    return ctx


async def get_auth(ctx: Annotated[AuthContext, Depends(_load_auth)]) -> AuthContext:
    if ctx.user.must_change_password:
        raise AppError(403, "PASSWORD_CHANGE_REQUIRED", "You must set a new password before continuing.")
    return ctx


AuthPendingOkDep = Annotated[AuthContext, Depends(get_auth_pending_ok)]
AuthDep = Annotated[AuthContext, Depends(get_auth)]


def require_roles(*roles: Role):
    async def _check(ctx: AuthDep) -> AuthContext:
        if ctx.user.role not in roles:
            raise AppError(403, "FORBIDDEN", "You do not have permission to do this.")
        return ctx

    return _check


OrgAdminDep = Annotated[AuthContext, Depends(require_roles(Role.ORG_ADMIN))]
