import uuid
from datetime import datetime
from typing import Annotated

from pydantic import AwareDatetime, BaseModel, Field, StringConstraints

from app.models import (
    AlarmKind,
    AlertResponseStatus,
    AlertSeverity,
    DeviceKind,
    EmergencyEventType,
    EmergencyKind,
    EmergencyStatus,
    NetworkKind,
    PositionSource,
    PowerSource,
)
from app.schemas.common import Name
from app.schemas.operations import Note, PositionIn, ShortNote
from app.schemas.worker import PersonRef

AppVersion = Annotated[str, StringConstraints(strip_whitespace=True, max_length=32)]


# --- Emergencies ------------------------------------------------------------------------------------

class SosIn(BaseModel):
    """Sent by the phone, possibly long after it was raised (it waits in the phone's queue while offline)."""

    id: uuid.UUID  # made on the phone; sending it again never raises a second emergency
    kind: EmergencyKind
    people_count: int = Field(default=1, ge=1, le=500)
    note: Note | None = None
    site_id: uuid.UUID | None = None
    shift_id: uuid.UUID | None = None
    checkpoint_id: uuid.UUID | None = None  # the checkpoint the position came from, if any
    position: PositionIn = PositionIn()
    device_recorded_at: AwareDatetime


class SosUpdateIn(BaseModel):
    event_id: uuid.UUID
    note: Note | None = None
    people_count: int | None = Field(default=None, ge=1, le=500)
    device_recorded_at: AwareDatetime


class SosCancelIn(BaseModel):
    event_id: uuid.UUID
    note: Note  # why: e.g. "Got out through exit B, nobody hurt"
    device_recorded_at: AwareDatetime


class RespondIn(BaseModel):
    message: Note  # shown to the worker on their phone


class CloseIn(BaseModel):
    note: Note


class EmergencyEventOut(BaseModel):
    type: EmergencyEventType
    actor: str
    note: str | None
    people_count: int | None
    device_recorded_at: datetime | None
    created_at: datetime


class EmergencyOut(BaseModel):
    id: uuid.UUID
    number: str
    kind: EmergencyKind
    status: EmergencyStatus
    people_count: int
    note: str | None
    worker: PersonRef
    site_id: uuid.UUID | None
    site_name: str | None
    site_emergency_phone: str | None
    shift_id: uuid.UUID | None
    checkpoint_code: str | None
    checkpoint_name: str | None
    position_source: PositionSource
    latitude: float | None
    longitude: float | None
    accuracy_m: float | None
    position_recorded_at: datetime | None
    device_recorded_at: datetime
    server_received_at: datetime
    device_clock_suspect: bool
    acknowledged_by: str | None
    acknowledged_at: datetime | None
    response_message: str | None
    closed_by: str | None
    closed_at: datetime | None
    closing_note: str | None
    events: list[EmergencyEventOut] = []
    replayed: bool = False


# --- Safety alerts ---------------------------------------------------------------------------------

class AlertCreate(BaseModel):
    site_id: uuid.UUID | None = None  # leave empty to send to every site
    severity: AlertSeverity
    title: Name
    body: Note
    is_evacuation: bool = False
    assembly_point: Name | None = None


class AlertResponseIn(BaseModel):
    id: uuid.UUID  # made on the phone
    status: AlertResponseStatus
    note: Note | None = None
    position: PositionIn = PositionIn()
    device_recorded_at: AwareDatetime


class MyAlertResponse(BaseModel):
    status: AlertResponseStatus
    note: str | None
    device_recorded_at: datetime
    server_received_at: datetime


class AlertOut(BaseModel):
    id: uuid.UUID
    site_id: uuid.UUID | None
    site_name: str | None
    severity: AlertSeverity
    is_evacuation: bool
    title: str
    body: str
    assembly_point: str | None
    created_by: str
    created_at: datetime
    ended_at: datetime | None
    ended_by: str | None
    end_note: str | None
    my_response: MyAlertResponse | None = None
    response_counts: dict[str, int] | None = None  # for responders only


class AlertResponseOut(BaseModel):
    id: uuid.UUID
    status: AlertResponseStatus
    replayed: bool


class BoardRow(BaseModel):
    worker: PersonRef
    on_site_during_alert: bool  # had a shift at the site while the alert was active
    status: AlertResponseStatus | None  # None: no answer yet
    note: str | None
    answered_at: datetime | None  # phone time
    position_source: PositionSource | None
    latitude: float | None
    longitude: float | None
    last_heartbeat_at: datetime | None


class AlertBoard(BaseModel):
    alert: AlertOut
    rows: list[BoardRow]
    unaccounted: int  # on site during the alert and not (yet) reported SAFE


# --- Heartbeats and devices -------------------------------------------------------------------------

class HeartbeatIn(BaseModel):
    shift_id: uuid.UUID | None = None
    battery_level: float | None = Field(default=None, ge=0, le=1)
    charging: bool | None = None
    network: NetworkKind = NetworkKind.UNKNOWN
    pending_uploads: int = Field(default=0, ge=0, le=1_000_000)
    app_version: AppVersion | None = None
    device_recorded_at: AwareDatetime


class HeartbeatOut(BaseModel):
    server_time: datetime
    interval_s: int
    contact_lost_after_s: int


class DeviceCreate(BaseModel):
    site_id: uuid.UUID
    name: Name
    kind: DeviceKind
    location_note: ShortNote | None = None
    expected_interval_s: int = Field(default=300, ge=30, le=3600)


class DeviceUpdate(BaseModel):
    name: Name | None = None
    location_note: ShortNote | None = None
    expected_interval_s: int | None = Field(default=None, ge=30, le=3600)
    active: bool | None = None


class DeviceOut(BaseModel):
    id: uuid.UUID
    site_id: uuid.UUID
    site_name: str
    name: str
    kind: DeviceKind
    location_note: str | None
    expected_interval_s: int
    active: bool
    last_seen_at: datetime | None
    last_ok: bool | None
    last_power_source: PowerSource | None
    last_battery_pct: float | None
    last_detail: str | None


class DeviceTokenOut(BaseModel):
    device: DeviceOut
    token: str  # shown once; give it to the equipment's reporting script as the X-Device-Token header


class TelemetryIn(BaseModel):
    ok: bool  # the device's own self-test
    power_source: PowerSource = PowerSource.UNKNOWN
    battery_pct: float | None = Field(default=None, ge=0, le=100)
    detail: ShortNote | None = None


class TelemetryOut(BaseModel):
    received_at: datetime
    next_report_within_s: int


class AlarmOut(BaseModel):
    id: uuid.UUID
    kind: AlarmKind
    site_id: uuid.UUID | None
    site_name: str | None
    subject_type: str
    subject_id: uuid.UUID
    subject_name: str
    message: str
    raised_at: datetime
    cleared_at: datetime | None
    clear_reason: str | None
    acknowledged_by: str | None
    acknowledged_at: datetime | None
    acknowledge_note: str | None


class AlarmAckIn(BaseModel):
    note: ShortNote  # e.g. "Radio check with team B, they are fine"


class ContactRow(BaseModel):
    worker: PersonRef
    site_id: uuid.UUID
    site_name: str
    shift_status: str
    checked_in_at: datetime
    last_heartbeat_at: datetime | None
    battery_level: float | None
    charging: bool | None
    network: NetworkKind | None
    pending_uploads: int | None
    contact_lost: bool


class SafetyConsole(BaseModel):
    """Everything a responder's phone polls in one request."""

    server_time: datetime
    emergencies: list[EmergencyOut]
    alarms: list[AlarmOut]
    alerts: list[AlertOut]
