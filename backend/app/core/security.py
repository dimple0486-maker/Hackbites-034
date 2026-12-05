"""Password hashing (Argon2id), access tokens (JWT) and refresh tokens (opaque, hashed at rest)."""

import hashlib
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from functools import lru_cache

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

from app.core.config import Settings
from app.core.errors import AppError

_hasher = PasswordHasher()  # Argon2id with library-recommended parameters

PASSWORD_MIN_LENGTH = 10
PASSWORD_MAX_LENGTH = 128


def utcnow() -> datetime:
    return datetime.now(UTC)


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def password_needs_rehash(password_hash: str) -> bool:
    return _hasher.check_needs_rehash(password_hash)


@lru_cache
def _dummy_hash() -> str:
    return _hasher.hash(secrets.token_urlsafe(16))


def burn_verification_time(password: str) -> None:
    """Run one verification when the account does not exist, so response time does not reveal it."""
    verify_password(_dummy_hash(), password)


def password_policy_errors(password: str, employee_id: str) -> list[str]:
    errors: list[str] = []
    if len(password) < PASSWORD_MIN_LENGTH:
        errors.append(f"Use at least {PASSWORD_MIN_LENGTH} characters.")
    if len(password) > PASSWORD_MAX_LENGTH:
        errors.append(f"Use at most {PASSWORD_MAX_LENGTH} characters.")
    if employee_id and employee_id.lower() in password.lower():
        errors.append("The password must not contain your employee ID.")
    return errors


# Unambiguous characters only (no 0/O, 1/l/I) so a temporary password can be read aloud or copied by hand.
_TEMP_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"


def generate_temporary_password() -> str:
    groups = ["".join(secrets.choice(_TEMP_ALPHABET) for _ in range(4)) for _ in range(4)]
    return "-".join(groups)


# --- Access tokens ---------------------------------------------------------------------------

def create_access_token(
    settings: Settings, *, user_id: uuid.UUID, org_id: uuid.UUID, role: str, session_id: uuid.UUID
) -> tuple[str, datetime]:
    now = utcnow()
    expires = now + timedelta(minutes=settings.access_token_minutes)
    claims = {
        "iss": settings.jwt_issuer,
        "sub": str(user_id),
        "org": str(org_id),
        "role": role,
        "sid": str(session_id),
        "typ": "access",
        "iat": int(now.timestamp()),
        "exp": int(expires.timestamp()),
    }
    token = jwt.encode(claims, settings.jwt_secret.get_secret_value(), algorithm="HS256")
    return token, expires


def decode_access_token(settings: Settings, token: str) -> dict:
    try:
        claims = jwt.decode(
            token,
            settings.jwt_secret.get_secret_value(),
            algorithms=["HS256"],
            issuer=settings.jwt_issuer,
            options={"require": ["exp", "iat", "sub", "sid", "org", "iss"]},
        )
    except jwt.ExpiredSignatureError as exc:
        raise AppError(401, "TOKEN_EXPIRED", "Your session token has expired.") from exc
    except jwt.InvalidTokenError as exc:
        raise AppError(401, "UNAUTHORIZED", "You are not signed in.") from exc
    if claims.get("typ") != "access":
        raise AppError(401, "UNAUTHORIZED", "You are not signed in.")
    return claims


# --- Refresh tokens --------------------------------------------------------------------------
# Format: "<session uuid>.<random secret>". Only SHA-256(secret) is stored. Every refresh rotates the
# secret; presenting an old secret means the token was copied, so the whole session is revoked.

def new_refresh_secret() -> str:
    return secrets.token_urlsafe(48)


def hash_token(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


def format_refresh_token(session_id: uuid.UUID, secret: str) -> str:
    return f"{session_id}.{secret}"


def parse_refresh_token(token: str) -> tuple[uuid.UUID, str] | None:
    sid, sep, secret = token.partition(".")
    if not sep or not secret:
        return None
    try:
        return uuid.UUID(sid), secret
    except ValueError:
        return None
