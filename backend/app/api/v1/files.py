"""Evidence files (photos)."""

import uuid
from typing import Annotated

from fastapi import APIRouter, File, Form, Request, UploadFile
from fastapi.responses import FileResponse
from pydantic import AwareDatetime

from app.api.deps import AuthDep, DbDep, SettingsDep
from app.schemas.quality import FileOut, FileResult
from app.services.files import open_for_download, store_upload

router = APIRouter(prefix="/files", tags=["files"])


@router.post("", response_model=FileResult)
async def upload(
    ctx: AuthDep,
    db: DbDep,
    settings: SettingsDep,
    request: Request,
    id: Annotated[uuid.UUID, Form(description="Generated on the device; resending the same file is harmless.")],
    sha256: Annotated[str, Form(pattern=r"^[0-9a-fA-F]{64}$", description="SHA-256 of the file, hex.")],
    file: Annotated[UploadFile, File(description="JPEG or PNG photo.")],
    device_recorded_at: Annotated[AwareDatetime | None, Form()] = None,
) -> FileResult:
    """Upload a photo before the record that uses it. Type (from the content), size and checksum are verified."""
    f, replayed = await store_upload(db, ctx, settings, request, file_id=id, sha256=sha256, upload=file,
                                     device_recorded_at=device_recorded_at)
    return FileResult(file=FileOut.model_validate(f), replayed=replayed)


@router.get("/{file_id}", response_class=FileResponse)
async def download(file_id: uuid.UUID, ctx: AuthDep, db: DbDep, settings: SettingsDep) -> FileResponse:
    """The uploader, supervisors, administrators and safety officers of the organisation can open a file."""
    f, path = await open_for_download(db, ctx, settings, file_id)
    return FileResponse(path, media_type=f.mime_type)
