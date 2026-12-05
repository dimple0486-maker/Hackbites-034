import hmac
import uuid
from datetime import timedelta

from fastapi import APIRouter, Request, Response
from sqlalchemy import select, update

from app.api.deps import AuthDep, AuthPendingOkDep, DbDep, SettingsDep
from app.core.config import Settings
from app.core.errors import AppError, field_error, not_found
from app.core.security import (
    burn_verification_time,
    create_access_token,
    format_refresh_token,
    hash_password,
    hash_token,
    new_refresh_secret,
    parse_refresh_token,
    password_needs_rehash,
    password_policy_errors,
    utcnow,
    verify_password,
)
from app.models import DeviceSession, Organisation, RecordStatus, User, UserStatus
from app.schemas.auth import ChangePasswordRequest, LoginRequest, RefreshRequest, SessionOut, TokenPair
from app.services import audit

router = APIRouter(prefix="/auth", tags=["auth"])

_INVALID = AppError(401, "INVALID_CREDENTIALS", "Organisation code, employee ID or password is incorrect.")


def _issue(settings: Settings, user: User, session: DeviceSession, secret: str) -> TokenPair:
    access, access_exp = create_access_token(
        settings, user_id=user.id, org_id=user.organisation_id, role=user.role.value, session_id=session.id
    )
    return TokenPair(
        access_token=access,
        access_expires_at=access_exp,
        refresh_token=format_refresh_token(session.id, secret),
        refresh_expires_at=session.expires_at,
        session_id=session.id,
        must_change_password=user.must_change_password,
    )


@router.post("/login", response_model=TokenPair)
async def login(body: LoginRequest, request: Request, db: DbDep, settings: SettingsDep) -> TokenPair:
    org = await db.scalar(select(Organisation).where(Organisation.code == body.organisation_code))
    user = None
    if org is not None and org.status == RecordStatus.ACTIVE:
        user = await db.scalar(
            select(User)
            .where(User.organisation_id == org.id, User.employee_id == body.employee_id)
            .with_for_update()
        )
    if user is None:
        burn_verification_time(body.password)
        raise _INVALID

    now = utcnow()
    if user.locked_until is not None and user.locked_until > now:
        raise AppError(
            423,
            "ACCOUNT_LOCKED",
            "Too many failed sign-in attempts. Try again later or ask your supervisor to reset your password.",
        )

    if not verify_password(user.password_hash, body.password):
        user.failed_login_count += 1
        locked = user.failed_login_count >= settings.login_max_failures
        if locked:
            user.locked_until = now + timedelta(minutes=settings.login_lockout_minutes)
            user.failed_login_count = 0
        audit.record(
            db, action="LOGIN_LOCKED" if locked else "LOGIN_FAILED", entity_type="user", entity_id=user.id,
            organisation_id=user.organisation_id, actor_user_id=None, request=request,
        )
        await db.commit()
        raise _INVALID

    # Only revealed after a correct password, so it cannot be used to discover accounts.
    if user.status != UserStatus.ACTIVE:
        raise AppError(403, "ACCOUNT_INACTIVE", "This account is not active. Contact your supervisor.")

    if password_needs_rehash(user.password_hash):
        user.password_hash = hash_password(body.password)
    user.failed_login_count = 0
    user.locked_until = None
    user.last_login_at = now

    secret = new_refresh_secret()
    session = DeviceSession(
        id=uuid.uuid4(),
        user_id=user.id,
        organisation_id=user.organisation_id,
        token_hash=hash_token(secret),
        device_name=body.device.device_name,
        platform=body.device.platform,
        app_version=body.device.app_version,
        last_used_at=now,
        expires_at=now + timedelta(days=settings.refresh_token_days),
    )
    db.add(session)
    audit.record(
        db, action="LOGIN_SUCCEEDED", entity_type="device_session", entity_id=session.id,
        organisation_id=user.organisation_id, actor_user_id=user.id,
        details={"platform": body.device.platform, "app_version": body.device.app_version}, request=request,
    )
    await db.commit()
    return _issue(settings, user, session, secret)


@router.post("/refresh", response_model=TokenPair)
async def refresh(body: RefreshRequest, request: Request, db: DbDep, settings: SettingsDep) -> TokenPair:
    parsed = parse_refresh_token(body.refresh_token)
    if parsed is None:
        raise AppError(401, "SESSION_INVALID", "Please sign in again.")
    session_id, secret = parsed

    session = await db.get(DeviceSession, session_id, with_for_update=True)
    if session is None:
        raise AppError(401, "SESSION_INVALID", "Please sign in again.")
    now = utcnow()
    if session.revoked_at is not None:
        raise AppError(401, "SESSION_REVOKED", "This session has been signed out. Please sign in again.")
    if session.expires_at <= now:
        raise AppError(401, "SESSION_EXPIRED", "Your session has expired. Please sign in again.")

    if not hmac.compare_digest(session.token_hash, hash_token(secret)):
        # An old refresh token was replayed: treat the session as compromised.
        session.revoked_at = now
        session.revoked_reason = "REFRESH_TOKEN_REUSE"
        audit.record(
            db, action="SESSION_REVOKED_TOKEN_REUSE", entity_type="device_session", entity_id=session.id,
            organisation_id=session.organisation_id, actor_user_id=None, request=request,
        )
        await db.commit()
        raise AppError(401, "SESSION_REVOKED", "This session has been signed out. Please sign in again.")

    user = await db.get(User, session.user_id)
    org = await db.get(Organisation, session.organisation_id)
    if user is None or user.status != UserStatus.ACTIVE or org is None or org.status != RecordStatus.ACTIVE:
        raise AppError(401, "ACCOUNT_INACTIVE", "This account is not active. Contact your supervisor.")

    new_secret = new_refresh_secret()
    session.token_hash = hash_token(new_secret)
    session.last_used_at = now
    session.expires_at = now + timedelta(days=settings.refresh_token_days)
    await db.commit()
    return _issue(settings, user, session, new_secret)


@router.post("/logout", status_code=204)
async def logout(ctx: AuthPendingOkDep, request: Request, db: DbDep) -> Response:
    session = await db.get(DeviceSession, ctx.session.id, with_for_update=True)
    if session is not None and session.revoked_at is None:
        session.revoked_at = utcnow()
        session.revoked_reason = "LOGOUT"
        audit.record(
            db, action="LOGOUT", entity_type="device_session", entity_id=session.id,
            organisation_id=ctx.org_id, actor_user_id=ctx.user.id, request=request,
        )
        await db.commit()
    return Response(status_code=204)


@router.post("/change-password", status_code=204)
async def change_password(body: ChangePasswordRequest, ctx: AuthPendingOkDep, request: Request, db: DbDep) -> Response:
    user = await db.get(User, ctx.user.id, with_for_update=True)
    assert user is not None
    if not verify_password(user.password_hash, body.current_password):
        raise field_error("current_password", "The current password is incorrect.")
    problems = password_policy_errors(body.new_password, user.employee_id)
    if verify_password(user.password_hash, body.new_password):
        problems.append("Choose a password different from the current one.")
    if problems:
        raise AppError(400, "VALIDATION_ERROR", "Please check the highlighted fields.", {"new_password": problems})

    now = utcnow()
    user.password_hash = hash_password(body.new_password)
    user.must_change_password = False
    user.password_changed_at = now
    # Sign out every other device; keep the one that made the change.
    await db.execute(
        update(DeviceSession)
        .where(DeviceSession.user_id == user.id, DeviceSession.id != ctx.session.id, DeviceSession.revoked_at.is_(None))
        .values(revoked_at=now, revoked_reason="PASSWORD_CHANGED")
    )
    audit.record(
        db, action="PASSWORD_CHANGED", entity_type="user", entity_id=user.id,
        organisation_id=ctx.org_id, actor_user_id=user.id, request=request,
    )
    await db.commit()
    return Response(status_code=204)


@router.get("/sessions", response_model=list[SessionOut])
async def list_sessions(ctx: AuthDep, db: DbDep) -> list[SessionOut]:
    rows = await db.scalars(
        select(DeviceSession)
        .where(DeviceSession.user_id == ctx.user.id, DeviceSession.revoked_at.is_(None), DeviceSession.expires_at > utcnow())
        .order_by(DeviceSession.last_used_at.desc())
    )
    out = []
    for s in rows:
        item = SessionOut.model_validate(s)
        item.is_current = s.id == ctx.session.id
        out.append(item)
    return out


@router.delete("/sessions/{session_id}", status_code=204)
async def revoke_session(session_id: uuid.UUID, ctx: AuthDep, request: Request, db: DbDep) -> Response:
    session = await db.get(DeviceSession, session_id, with_for_update=True)
    if session is None or session.user_id != ctx.user.id:
        raise not_found("Session")
    if session.revoked_at is None:
        session.revoked_at = utcnow()
        session.revoked_reason = "REVOKED_BY_USER"
        audit.record(
            db, action="SESSION_REVOKED", entity_type="device_session", entity_id=session.id,
            organisation_id=ctx.org_id, actor_user_id=ctx.user.id, request=request,
        )
        await db.commit()
    return Response(status_code=204)
