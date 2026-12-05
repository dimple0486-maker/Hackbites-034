import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, Field, StringConstraints, model_validator

from app.models import PositionSource, ShiftEventType, ShiftStatus, WorkOrderPriority, WorkOrderStatus
from app.schemas.common import ORM
from app.schemas.worker import PersonRef

Note = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
ShortNote = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


# --- shared ------------------------------------------------------------------------------------

class SiteRef(ORM):
    id: uuid.UUID
    code: str
    name: str
    timezone: str


class ZoneRef(ORM):
    id: uuid.UUID
    code: str
    name: str
    is_restricted: bool


class PositionIn(BaseModel):
    """Where the device was, if it knew. Source NONE means no position: coordinates must then be empty."""

    source: PositionSource = PositionSource.NONE
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    accuracy_m: float | None = Field(default=None, ge=0, le=100_000)
    recorded_at: AwareDatetime | None = None

    @model_validator(mode="after")
    def _consistent(self) -> "PositionIn":
        has_coords = self.latitude is not None and self.longitude is not None
        if self.source == PositionSource.NONE and (self.latitude is not None or self.longitude is not None):
            raise ValueError("Coordinates given but source is NONE")
        if self.source in (PositionSource.GPS, PositionSource.LAST_KNOWN) and not (
            has_coords and self.accuracy_m is not None and self.recorded_at is not None
        ):
            raise ValueError("GPS positions need latitude, longitude, accuracy_m and recorded_at")
        return self


# --- shifts ------------------------------------------------------------------------------------

class ShiftEventIn(BaseModel):
    event_id: uuid.UUID  # generated on the device; idempotency key
    type: ShiftEventType
    device_recorded_at: AwareDatetime
    site_id: uuid.UUID | None = None  # required for CHECK_IN
    shift_id: uuid.UUID | None = None  # required for the other types
    shift_assignment_id: uuid.UUID | None = None
    note: ShortNote | None = None
    position: PositionIn = PositionIn()

    @model_validator(mode="after")
    def _refs(self) -> "ShiftEventIn":
        if self.type == ShiftEventType.CHECK_IN and self.site_id is None:
            raise ValueError("site_id is required to check in")
        if self.type != ShiftEventType.CHECK_IN and self.shift_id is None:
            raise ValueError("shift_id is required")
        return self


class ShiftEventOut(ORM):
    id: uuid.UUID
    event_type: ShiftEventType
    device_recorded_at: datetime
    server_received_at: datetime
    position_source: PositionSource
    note: str | None


class ShiftOut(BaseModel):
    id: uuid.UUID
    status: ShiftStatus
    site: SiteRef
    shift_assignment_id: uuid.UUID | None
    check_in_at: datetime
    check_out_at: datetime | None
    events: list[ShiftEventOut]


class CurrentShiftOut(BaseModel):
    shift: ShiftOut | None


class ShiftEventResult(BaseModel):
    shift: ShiftOut
    replayed: bool  # true when this event had already been received; nothing was recorded twice


class ShiftAssignmentOut(BaseModel):
    id: uuid.UUID
    user: PersonRef
    site: SiteRef
    planned_start: datetime
    planned_end: datetime
    notes: str | None
    cancelled_at: datetime | None


class ShiftAssignmentCreate(BaseModel):
    user_id: uuid.UUID
    site_id: uuid.UUID
    planned_start: AwareDatetime
    planned_end: AwareDatetime
    notes: ShortNote | None = None

    @model_validator(mode="after")
    def _window(self) -> "ShiftAssignmentCreate":
        if self.planned_end <= self.planned_start:
            raise ValueError("planned_end must be after planned_start")
        return self


class ShiftWithWorkerOut(ShiftOut):
    user: PersonRef


# --- work orders -------------------------------------------------------------------------------

WorkerAction = Literal["acknowledge", "start", "hold", "resume", "submit", "note"]
ReviewAction = Literal["approve", "reject", "complete", "cancel"]


class WorkOrderEventOut(BaseModel):
    id: uuid.UUID
    action: str
    from_status: str | None
    to_status: str | None
    note: str | None
    actor: PersonRef
    device_recorded_at: datetime | None
    server_received_at: datetime


class WorkOrderOut(BaseModel):
    id: uuid.UUID
    number: str
    title: str
    description: str
    safety_instructions: str | None
    priority: WorkOrderPriority
    status: WorkOrderStatus
    version: int
    site: SiteRef
    zone: ZoneRef | None
    assignee: PersonRef
    reviewer: PersonRef | None
    created_by: PersonRef
    due_at: datetime | None
    created_at: datetime
    updated_at: datetime
    acknowledged_at: datetime | None
    started_at: datetime | None
    submitted_at: datetime | None
    approved_at: datetime | None
    completed_at: datetime | None
    cancelled_at: datetime | None
    latest_review: WorkOrderEventOut | None  # the supervisor's most recent approve/reject, with feedback


class WorkOrderDetailOut(WorkOrderOut):
    events: list[WorkOrderEventOut]


class WorkOrderActionIn(BaseModel):
    event_id: uuid.UUID  # generated on the device; idempotency key
    action: WorkerAction
    base_version: int = Field(ge=1)  # the version the worker was looking at
    device_recorded_at: AwareDatetime
    note: Note | None = None
    safety_instructions_acknowledged: bool = False


class WorkOrderActionResult(BaseModel):
    work_order: WorkOrderDetailOut
    replayed: bool


class WorkOrderCreate(BaseModel):
    site_id: uuid.UUID
    zone_id: uuid.UUID | None = None
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    description: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=5000)]
    safety_instructions: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=5000)] | None = None
    priority: WorkOrderPriority = WorkOrderPriority.MEDIUM
    assignee_id: uuid.UUID
    reviewer_id: uuid.UUID | None = None
    due_at: AwareDatetime | None = None


class WorkOrderUpdate(BaseModel):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)] | None = None
    description: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=5000)] | None = None
    safety_instructions: Annotated[str, StringConstraints(strip_whitespace=True, max_length=5000)] | None = None
    priority: WorkOrderPriority | None = None
    zone_id: uuid.UUID | None = None
    assignee_id: uuid.UUID | None = None
    reviewer_id: uuid.UUID | None = None
    due_at: AwareDatetime | None = None


class ReviewIn(BaseModel):
    action: ReviewAction
    note: Note | None = None


# --- notifications -----------------------------------------------------------------------------

class NotificationOut(ORM):
    id: uuid.UUID
    category: str
    title: str
    body: str
    entity_type: str | None
    entity_id: uuid.UUID | None
    created_at: datetime
    read_at: datetime | None


class NotificationPage(BaseModel):
    data: list[NotificationOut]
    unread_count: int
