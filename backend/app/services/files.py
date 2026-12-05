"""Evidence files: upload with type, size and hash checks; linking to records; scoped download."""

import hashlib
import os
import uuid
from collections import defaultdict
from datetime import datetime
from pathlib import Path

from fastapi import Request, UploadFile
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AuthContext
from app.core.config import Settings
from app.core.errors import AppError, field_error, not_found
from app.models import EvidenceLink, Role, StoredFile
from app.services import audit
from app.services.common import check_device_time

# Identified from the file's first bytes, never from the name or the declared type.
_SIGNATURES: list[tuple[bytes, str, str]] = [
    (b"\xff\xd8\xff", "image/jpeg", "jpg"),
    (b"\x89PNG\r\n\x1a\n", "image/png", "png"),
]
_CHUNK = 256 * 1024
VIEW_ANY_ROLES = {Role.SUPERVISOR, Role.ORG_ADMIN, Role.SAFETY_OFFICER}


def sniff(head: bytes) -> tuple[str, str] | None:
    for sig, mime, ext in _SIGNATURES:
        if head.startswith(sig):
            return mime, ext
    return None


def _root(settings: Settings) -> Path:
    return Path(settings.file_storage_dir).resolve()


async def _replay(db: AsyncSession, ctx: AuthContext, file_id: uuid.UUID, sha256: str) -> StoredFile | None:
    existing = await db.get(StoredFile, file_id)
    if existing is None:
        return None
    if existing.uploaded_by_id != ctx.user.id or existing.sha256 != sha256:
        raise AppError(409, "EVENT_ID_CONFLICT", "This file id has already been used for a different file.")
    return existing


async def store_upload(
    db: AsyncSession,
    ctx: AuthContext,
    settings: Settings,
    request: Request,
    *,
    file_id: uuid.UUID,
    sha256: str,
    upload: UploadFile,
    device_recorded_at: datetime | None,
) -> tuple[StoredFile, bool]:
    sha256 = sha256.lower()
    if (existing := await _replay(db, ctx, file_id, sha256)) is not None:
        return existing, True
    if device_recorded_at is not None:
        check_device_time(device_recorded_at)

    digest = hashlib.sha256()
    data = bytearray()
    while chunk := await upload.read(_CHUNK):
        data.extend(chunk)
        if len(data) > settings.max_upload_bytes:
            raise AppError(
                413, "FILE_TOO_LARGE", f"The file is larger than {settings.max_upload_bytes // (1024 * 1024)} MB."
            )
        digest.update(chunk)
    if not data:
        raise field_error("file", "The file is empty.")
    if digest.hexdigest() != sha256:
        raise field_error("sha256", "The file did not arrive intact (its checksum does not match). It will be sent again.")
    kind = sniff(bytes(data[:16]))
    if kind is None:
        raise AppError(415, "UNSUPPORTED_FILE_TYPE", "Only JPEG and PNG photos are accepted.")
    mime, ext = kind

    key = f"{ctx.org_id}/{file_id}.{ext}"
    path = _root(settings) / key
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".part")
    tmp.write_bytes(data)
    os.replace(tmp, path)  # atomic: a half-written file is never visible under its final name

    f = StoredFile(
        id=file_id, organisation_id=ctx.org_id, uploaded_by_id=ctx.user.id, sha256=sha256, mime_type=mime,
        size_bytes=len(data), storage_key=key, device_recorded_at=device_recorded_at,
    )
    db.add(f)
    audit.record(db, action="FILE_UPLOADED", entity_type="file", entity_id=file_id, organisation_id=ctx.org_id,
                 actor_user_id=ctx.user.id, details={"size": len(data), "mime": mime}, request=request)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        if (existing := await _replay(db, ctx, file_id, sha256)) is not None:
            return existing, True
        raise
    return f, False


async def open_for_download(db: AsyncSession, ctx: AuthContext, settings: Settings, file_id: uuid.UUID):
    f = await db.get(StoredFile, file_id)
    if f is None or f.organisation_id != ctx.org_id:
        raise not_found("File")
    if f.uploaded_by_id != ctx.user.id and ctx.user.role not in VIEW_ANY_ROLES:
        raise not_found("File")
    path = _root(settings) / f.storage_key
    if not path.is_file():
        raise AppError(410, "FILE_MISSING", "This file is recorded but its content is not in storage.")
    return f, path


async def link_files(
    db: AsyncSession,
    ctx: AuthContext,
    file_ids: list[uuid.UUID],
    entity_type: str,
    entity_id: uuid.UUID,
    item_key: str | None = None,
    field: str = "file_ids",
) -> None:
    """Attach the caller's own uploaded files to a record. Files must have been uploaded first."""
    for fid in dict.fromkeys(file_ids):
        f = await db.get(StoredFile, fid)
        if f is None or f.organisation_id != ctx.org_id or f.uploaded_by_id != ctx.user.id:
            raise field_error(field, "A photo for this record has not been uploaded yet.")
        exists = await db.scalar(select(EvidenceLink.id).where(
            EvidenceLink.file_id == fid, EvidenceLink.entity_type == entity_type, EvidenceLink.entity_id == entity_id))
        if exists is None:
            db.add(EvidenceLink(organisation_id=ctx.org_id, file_id=fid, entity_type=entity_type,
                                entity_id=entity_id, item_key=item_key))


async def files_for(
    db: AsyncSession, entity_type: str, entity_ids: list[uuid.UUID]
) -> dict[tuple[uuid.UUID, str | None], list[uuid.UUID]]:
    """File ids per (entity id, item key)."""
    out: dict[tuple[uuid.UUID, str | None], list[uuid.UUID]] = defaultdict(list)
    if not entity_ids:
        return out
    rows = await db.execute(
        select(EvidenceLink.entity_id, EvidenceLink.item_key, EvidenceLink.file_id)
        .where(EvidenceLink.entity_type == entity_type, EvidenceLink.entity_id.in_(entity_ids))
        .order_by(EvidenceLink.created_at)
    )
    for eid, key, fid in rows:
        out[(eid, key)].append(fid)
    return out
