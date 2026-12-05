"""Schemas for checklists, inspections, defects and evidence files."""

import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, Field, StringConstraints, field_validator

from app.models import DefectStatus, InspectionStatus, RecordStatus, ResponseValue
from app.schemas.common import ORM, Code, Name
from app.schemas.operations import Note, PositionIn, SiteRef, ZoneRef
from app.schemas.worker import PersonRef

ItemKey = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_.-]+$")]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
LongText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=5000)]
FileIds = Annotated[list[uuid.UUID], Field(max_length=10)]


# --- checklist templates -------------------------------------------------------------------------

class ChecklistItem(BaseModel):
    key: ItemKey
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
    guidance: Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)] | None = None
    note_required_if_non_compliant: bool = True
    allow_not_applicable: bool = True


class ChecklistItems(BaseModel):
    items: Annotated[list[ChecklistItem], Field(min_length=1, max_length=200)]

    @field_validator("items")
    @classmethod
    def _unique_keys(cls, v: list[ChecklistItem]) -> list[ChecklistItem]:
        keys = [i.key for i in v]
        if len(keys) != len(set(keys)):
            raise ValueError("Item keys must be unique within a checklist")
        return v


class ChecklistTemplateCreate(ChecklistItems):
    code: Code
    name: Name
    description: LongText | None = None


class ChecklistTemplateUpdate(BaseModel):
    name: Name | None = None
    description: LongText | None = None
    status: RecordStatus | None = None


class ChecklistVersionOut(ORM):
    id: uuid.UUID
    version: int
    items: list[ChecklistItem]
    created_at: datetime


class ChecklistTemplateOut(BaseModel):
    """A template with its current version (null if none has been published)."""

    id: uuid.UUID
    code: str
    name: str
    description: str | None
    status: RecordStatus
    current: ChecklistVersionOut | None


# --- inspections ---------------------------------------------------------------------------------

class ResponseIn(BaseModel):
    item_key: ItemKey
    value: ResponseValue | None  # null = not answered (or answer cleared)
    note: Note | None = None
    file_ids: FileIds = []


class InspectionCreate(BaseModel):
    """An inspection the worker starts on the device (not assigned by a supervisor)."""

    id: uuid.UUID  # generated on the device; also the idempotency key
    template_version_id: uuid.UUID
    site_id: uuid.UUID
    zone_id: uuid.UUID | None = None
    work_order_id: uuid.UUID | None = None
    device_recorded_at: AwareDatetime


class InspectionSaveIn(BaseModel):
    event_id: uuid.UUID
    base_version: int
    device_recorded_at: AwareDatetime
    responses: Annotated[list[ResponseIn], Field(max_length=200)] = []


class InspectionSubmitIn(InspectionSaveIn):
    note: Note | None = None


class ResponseOut(BaseModel):
    item_key: str
    value: ResponseValue | None
    note: str | None
    answered_at: datetime | None
    file_ids: list[uuid.UUID]


class InspectionEventOut(BaseModel):
    id: uuid.UUID
    action: str
    from_status: str | None
    to_status: str | None
    note: str | None
    actor: PersonRef
    device_recorded_at: datetime | None
    server_received_at: datetime


class DefectRef(BaseModel):
    id: uuid.UUID
    number: str
    title: str
    status: DefectStatus
    inspection_item_key: str | None


class InspectionOut(BaseModel):
    id: uuid.UUID
    number: str
    status: InspectionStatus
    version: int
    template: ChecklistTemplateOut  # with the version this inspection uses as `current`
    site: SiteRef
    zone: ZoneRef | None
    work_order_id: uuid.UUID | None
    inspector: PersonRef
    assigned_by: PersonRef | None
    reviewer: PersonRef | None
    instructions: str | None
    due_at: datetime | None
    started_at: datetime | None
    submitted_at: datetime | None
    reviewed_at: datetime | None
    created_at: datetime
    updated_at: datetime
    answered_count: int
    item_count: int
    latest_review: InspectionEventOut | None


class InspectionDetailOut(InspectionOut):
    responses: list[ResponseOut]
    events: list[InspectionEventOut]
    defects: list[DefectRef]


class InspectionResult(BaseModel):
    inspection: InspectionDetailOut
    replayed: bool


class InspectionAssign(BaseModel):
    template_id: uuid.UUID
    site_id: uuid.UUID
    zone_id: uuid.UUID | None = None
    inspector_id: uuid.UUID
    reviewer_id: uuid.UUID | None = None
    work_order_id: uuid.UUID | None = None
    instructions: LongText | None = None
    due_at: AwareDatetime | None = None


class InspectionReviewIn(BaseModel):
    action: Literal["accept", "return", "cancel"]
    note: Note | None = None


# --- defects -------------------------------------------------------------------------------------

class DefectCategoryCreate(BaseModel):
    code: Code
    name: Name
    description: LongText | None = None


class DefectCategoryUpdate(BaseModel):
    name: Name | None = None
    description: LongText | None = None
    status: RecordStatus | None = None


class DefectCategoryOut(ORM):
    id: uuid.UUID
    code: str
    name: str
    description: str | None
    status: RecordStatus


class SeverityLevelCreate(BaseModel):
    code: Code
    name: Name
    description: LongText | None = None
    rank: int = Field(ge=1, le=100)
    requires_immediate_action: bool = False


class SeverityLevelUpdate(BaseModel):
    name: Name | None = None
    description: LongText | None = None
    rank: int | None = Field(default=None, ge=1, le=100)
    requires_immediate_action: bool | None = None
    status: RecordStatus | None = None


class SeverityLevelOut(ORM):
    id: uuid.UUID
    code: str
    name: str
    description: str | None
    rank: int
    requires_immediate_action: bool
    status: RecordStatus


class DefectOptions(BaseModel):
    """What a worker can choose from when reporting. Empty until an administrator configures them."""

    categories: list[DefectCategoryOut]
    severity_levels: list[SeverityLevelOut]


class DefectCreate(BaseModel):
    id: uuid.UUID  # generated on the device; also the idempotency key
    site_id: uuid.UUID
    zone_id: uuid.UUID | None = None
    category_id: uuid.UUID
    severity_id: uuid.UUID
    title: Title
    description: LongText
    device_recorded_at: AwareDatetime
    position: PositionIn = PositionIn()
    inspection_id: uuid.UUID | None = None
    inspection_item_key: ItemKey | None = None
    work_order_id: uuid.UUID | None = None
    file_ids: FileIds = []


class DefectHistoryOut(BaseModel):
    from_status: str | None
    to_status: str
    note: str | None
    actor: PersonRef
    created_at: datetime


class DefectOut(BaseModel):
    id: uuid.UUID
    number: str
    title: str
    description: str
    status: DefectStatus
    version: int
    site: SiteRef
    zone: ZoneRef | None
    category: DefectCategoryOut
    severity: SeverityLevelOut
    reported_by: PersonRef
    reported_at: datetime
    action_owner: PersonRef | None
    inspection_id: uuid.UUID | None
    inspection_item_key: str | None
    work_order_id: uuid.UUID | None
    position_source: str
    file_ids: list[uuid.UUID]
    created_at: datetime
    updated_at: datetime


class DefectDetailOut(DefectOut):
    history: list[DefectHistoryOut]


class DefectResult(BaseModel):
    defect: DefectDetailOut
    replayed: bool


class DefectStatusIn(BaseModel):
    status: DefectStatus
    note: Note | None = None
    action_owner_id: uuid.UUID | None = None


# --- files ---------------------------------------------------------------------------------------

class FileOut(ORM):
    id: uuid.UUID
    sha256: str
    mime_type: str
    size_bytes: int
    created_at: datetime


class FileResult(BaseModel):
    file: FileOut
    replayed: bool
