import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, StringConstraints, field_validator

from app.models import RecordStatus, Role, UserStatus
from app.schemas.common import ORM, Code, EmployeeId, Name
from app.schemas.worker import AssignedSite, AuthorisedZone, NamedRef, PersonRef

TimezoneName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
# Digits with optional leading +, spaces, brackets and dashes; short site numbers (e.g. 112, an extension) allowed.
# An empty string clears the number.
EmergencyPhone = Annotated[str, StringConstraints(strip_whitespace=True, max_length=32, pattern=r"^(\+?[0-9][0-9 ()-]{1,30})?$")]


def _check_tz(v: str) -> str:
    from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

    try:
        ZoneInfo(v)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise ValueError("Unknown IANA time zone, e.g. Asia/Kolkata") from exc
    return v


# --- Sites and zones ---

class SiteCreate(BaseModel):
    code: Code
    name: Name
    timezone: TimezoneName
    emergency_phone: EmergencyPhone | None = None

    _tz = field_validator("timezone")(_check_tz)


class SiteUpdate(BaseModel):
    name: Name | None = None
    timezone: TimezoneName | None = None
    emergency_phone: EmergencyPhone | None = None  # "" removes it
    status: RecordStatus | None = None

    @field_validator("timezone")
    @classmethod
    def _tz(cls, v: str | None) -> str | None:
        return None if v is None else _check_tz(v)


class SiteOut(ORM):
    id: uuid.UUID
    code: str
    name: str
    timezone: str
    emergency_phone: str | None
    status: RecordStatus
    created_at: datetime


class ZoneCreate(BaseModel):
    code: Code
    name: Name
    is_restricted: bool = False


class ZoneOut(ORM):
    id: uuid.UUID
    site_id: uuid.UUID
    code: str
    name: str
    is_restricted: bool
    status: RecordStatus


# --- Departments and teams ---

class DepartmentCreate(BaseModel):
    name: Name


class TeamCreate(BaseModel):
    name: Name
    department_id: uuid.UUID | None = None
    site_id: uuid.UUID | None = None


class DepartmentOut(ORM):
    id: uuid.UUID
    name: str


class TeamOut(ORM):
    id: uuid.UUID
    name: str
    department_id: uuid.UUID | None
    site_id: uuid.UUID | None


# --- Workers ---

class WorkerCreate(BaseModel):
    employee_id: EmployeeId
    full_name: Name
    job_title: Name | None = None
    role: Role = Role.WORKER
    department_id: uuid.UUID | None = None
    team_id: uuid.UUID | None = None
    supervisor_id: uuid.UUID | None = None


class WorkerUpdate(BaseModel):
    full_name: Name | None = None
    job_title: Name | None = None
    role: Role | None = None
    status: UserStatus | None = None
    department_id: uuid.UUID | None = None
    team_id: uuid.UUID | None = None
    supervisor_id: uuid.UUID | None = None


class SiteAssignmentsUpdate(BaseModel):
    site_ids: list[uuid.UUID]
    primary_site_id: uuid.UUID | None = None


class ZoneAuthorisationsUpdate(BaseModel):
    zone_ids: list[uuid.UUID]


class WorkerAdminOut(BaseModel):
    id: uuid.UUID
    employee_id: str
    full_name: str
    job_title: str | None
    role: Role
    status: UserStatus
    must_change_password: bool
    locked_until: datetime | None
    last_login_at: datetime | None
    department: NamedRef | None
    team: NamedRef | None
    supervisor: PersonRef | None
    sites: list[AssignedSite]
    zones: list[AuthorisedZone]
    created_at: datetime


class WorkerCredentialsOut(BaseModel):
    """Returned only by create and reset-password. The temporary password is shown once and never stored."""

    worker: WorkerAdminOut
    temporary_password: str


class AuditOut(ORM):
    id: uuid.UUID
    actor_user_id: uuid.UUID | None
    action: str
    entity_type: str
    entity_id: uuid.UUID | None
    details: dict
    request_id: str | None
    ip_address: str | None
    created_at: datetime
