import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from app.schemas.common import ORM, Code, EmployeeId


class DeviceInfo(BaseModel):
    device_name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] | None = None
    platform: Literal["android", "ios", "web", "other"] = "other"
    app_version: Annotated[str, StringConstraints(strip_whitespace=True, max_length=32)] | None = None


class LoginRequest(BaseModel):
    organisation_code: Code
    employee_id: EmployeeId
    password: str = Field(min_length=1, max_length=256)
    device: DeviceInfo = DeviceInfo()


class TokenPair(BaseModel):
    token_type: Literal["bearer"] = "bearer"
    access_token: str
    access_expires_at: datetime
    refresh_token: str
    refresh_expires_at: datetime
    session_id: uuid.UUID
    must_change_password: bool


class RefreshRequest(BaseModel):
    refresh_token: str = Field(min_length=1, max_length=512)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=1, max_length=256)


class SessionOut(ORM):
    id: uuid.UUID
    device_name: str | None
    platform: str | None
    app_version: str | None
    created_at: datetime
    last_used_at: datetime
    expires_at: datetime
    revoked_at: datetime | None
    is_current: bool = False
