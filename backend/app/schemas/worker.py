import uuid
from datetime import datetime

from pydantic import BaseModel

from app.models import Role, UserStatus
from app.schemas.common import ORM


class OrganisationRef(ORM):
    id: uuid.UUID
    code: str
    name: str


class NamedRef(ORM):
    id: uuid.UUID
    name: str


class PersonRef(ORM):
    id: uuid.UUID
    employee_id: str
    full_name: str


class AssignedSite(BaseModel):
    id: uuid.UUID
    code: str
    name: str
    timezone: str
    is_primary: bool
    emergency_phone: str | None = None  # the site's emergency line, for calls and texts when offline


class AuthorisedZone(BaseModel):
    id: uuid.UUID
    site_id: uuid.UUID
    code: str
    name: str
    is_restricted: bool


class WorkerMe(BaseModel):
    """Everything the app needs to know about the signed-in worker. All values are set by the organisation."""

    id: uuid.UUID
    employee_id: str
    full_name: str
    job_title: str | None
    role: Role
    status: UserStatus
    must_change_password: bool
    organisation: OrganisationRef
    department: NamedRef | None
    team: NamedRef | None
    supervisor: PersonRef | None
    sites: list[AssignedSite]
    zones: list[AuthorisedZone]
    permissions: list[str]
    server_time: datetime
