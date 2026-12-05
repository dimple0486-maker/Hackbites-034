"""Emergencies (SOS), safety alerts and evacuations, and the health checks that raise alarms when a worker's
phone or a site device stops reporting.

NAVI-SYNC is not a certified safety system. These records complement, and never replace, the site's own
emergency procedures and communication equipment.
"""

import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import CheckConstraint, Enum, Float, ForeignKey, Index, Integer, String, Text, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, Timestamps, UUIDPk
from app.models.position import PositionFields


def _enum(cls, name: str, length: int = 24):
    return Enum(cls, native_enum=False, length=length, create_constraint=True, name=name)


# --- Emergencies (SOS) ---------------------------------------------------------------------------

class EmergencyKind(StrEnum):
    TRAPPED = "TRAPPED"  # cannot get out, e.g. in a tunnel or confined space
    INJURY = "INJURY"
    FIRE_SMOKE = "FIRE_SMOKE"
    GAS = "GAS"
    COLLAPSE = "COLLAPSE"
    OTHER = "OTHER"


class EmergencyStatus(StrEnum):
    OPEN = "OPEN"  # raised, nobody has responded yet
    ACKNOWLEDGED = "ACKNOWLEDGED"  # a responder has replied to the worker
    RESOLVED = "RESOLVED"  # closed by a responder
    CANCELLED = "CANCELLED"  # withdrawn by the worker who raised it


ACTIVE_EMERGENCY = (EmergencyStatus.OPEN, EmergencyStatus.ACKNOWLEDGED)


class Emergency(PositionFields, Base):
    """An SOS from a worker's phone. The id is made on the phone, so a retried send is never recorded twice.

    The device time is kept as sent even if the phone clock is wrong: an SOS is never refused for its clock.
    The position is the best the phone had (usually the last checkpoint scan) and says how old it is.
    """

    __tablename__ = "emergencies"
    __table_args__ = (
        CheckConstraint("people_count >= 1 AND people_count <= 500", name="people_count_range"),
        Index("ix_emergencies_org_status", "organisation_id", "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"))
    number: Mapped[str] = mapped_column(String(32))
    worker_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    site_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("sites.id"))
    shift_id: Mapped[uuid.UUID | None]  # the phone's open shift, if any (may not have reached the server yet)
    kind: Mapped[EmergencyKind] = mapped_column(_enum(EmergencyKind, "emergency_kind"))
    people_count: Mapped[int] = mapped_column(Integer, default=1)
    note: Mapped[str | None] = mapped_column(Text)
    checkpoint_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("checkpoints.id"))
    status: Mapped[EmergencyStatus] = mapped_column(_enum(EmergencyStatus, "emergency_status"),
                                                    default=EmergencyStatus.OPEN)
    device_recorded_at: Mapped[datetime]
    server_received_at: Mapped[datetime] = mapped_column(server_default=func.now())
    device_clock_suspect: Mapped[bool] = mapped_column(default=False)
    acknowledged_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    acknowledged_at: Mapped[datetime | None]
    response_message: Mapped[str | None] = mapped_column(Text)  # latest message to the worker
    closed_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    closed_at: Mapped[datetime | None]
    closing_note: Mapped[str | None] = mapped_column(Text)


class EmergencyEventType(StrEnum):
    RAISED = "RAISED"
    WORKER_UPDATE = "WORKER_UPDATE"
    RESPONSE = "RESPONSE"  # a responder's message to the worker
    CANCELLED = "CANCELLED"
    RESOLVED = "RESOLVED"


class EmergencyEvent(UUIDPk, Base):
    """The emergency's history. Worker updates carry the phone's event id (unique) for idempotency."""

    __tablename__ = "emergency_events"

    emergency_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("emergencies.id"), index=True)
    type: Mapped[EmergencyEventType] = mapped_column(_enum(EmergencyEventType, "emergency_event_type"))
    actor_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    client_event_id: Mapped[uuid.UUID | None] = mapped_column(unique=True)
    note: Mapped[str | None] = mapped_column(Text)
    people_count: Mapped[int | None] = mapped_column(Integer)
    device_recorded_at: Mapped[datetime | None]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


# --- Safety alerts and evacuations ---------------------------------------------------------------

class AlertSeverity(StrEnum):
    INFO = "INFO"
    WARNING = "WARNING"
    CRITICAL = "CRITICAL"


class SafetyAlert(UUIDPk, Base):
    """A message from supervisors or safety officers to the workers of one site (or every site). An evacuation
    alert also asks each worker to report SAFE or NEED_HELP, so responders can see who is unaccounted for."""

    __tablename__ = "safety_alerts"
    __table_args__ = (Index("ix_safety_alerts_org_active", "organisation_id", "ended_at"),)

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"))
    site_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("sites.id"))  # None: every site
    severity: Mapped[AlertSeverity] = mapped_column(_enum(AlertSeverity, "alert_severity", 16))
    is_evacuation: Mapped[bool] = mapped_column(default=False)
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text)
    assembly_point: Mapped[str | None] = mapped_column(String(200))
    created_by_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    ended_at: Mapped[datetime | None]
    ended_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    end_note: Mapped[str | None] = mapped_column(Text)


class AlertResponseStatus(StrEnum):
    ACKNOWLEDGED = "ACKNOWLEDGED"  # read it
    SAFE = "SAFE"  # at the assembly point / out of danger
    NEED_HELP = "NEED_HELP"


class AlertResponse(PositionFields, Base):
    """A worker's answer to an alert. Every answer is kept; the latest per worker is their current status."""

    __tablename__ = "alert_responses"
    __table_args__ = (Index("ix_alert_responses_alert_worker", "alert_id", "worker_id", "device_recorded_at"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)  # from the phone
    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"))
    alert_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("safety_alerts.id"))
    worker_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    status: Mapped[AlertResponseStatus] = mapped_column(_enum(AlertResponseStatus, "alert_response_status", 16))
    note: Mapped[str | None] = mapped_column(Text)
    device_recorded_at: Mapped[datetime]
    server_received_at: Mapped[datetime] = mapped_column(server_default=func.now())


# --- Health checks ---------------------------------------------------------------------------------

class NetworkKind(StrEnum):
    WIFI = "WIFI"
    CELLULAR = "CELLULAR"
    OTHER = "OTHER"
    UNKNOWN = "UNKNOWN"


class WorkerHeartbeat(Base):
    """The latest check-in from a worker's phone (one row per worker, overwritten). A phone on shift sends one
    every 5 minutes; if it stops, the monitor raises WORKER_CONTACT_LOST."""

    __tablename__ = "worker_heartbeats"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    shift_id: Mapped[uuid.UUID | None]
    last_seen_at: Mapped[datetime]  # server time
    device_recorded_at: Mapped[datetime]
    battery_level: Mapped[float | None] = mapped_column(Float)  # 0..1, as the phone reports it
    charging: Mapped[bool | None]
    network: Mapped[NetworkKind] = mapped_column(_enum(NetworkKind, "network_kind", 16))
    pending_uploads: Mapped[int] = mapped_column(Integer, default=0)
    app_version: Mapped[str | None] = mapped_column(String(32))


class DeviceKind(StrEnum):
    RADIO_REPEATER = "RADIO_REPEATER"
    NETWORK_GATEWAY = "NETWORK_GATEWAY"
    POWER_SUPPLY = "POWER_SUPPLY"
    GAS_DETECTOR = "GAS_DETECTOR"
    VENTILATION = "VENTILATION"
    CAMERA = "CAMERA"
    OTHER = "OTHER"


class PowerSource(StrEnum):
    MAINS = "MAINS"
    BATTERY = "BATTERY"  # running on backup: mains power has failed
    UNKNOWN = "UNKNOWN"


class MonitoredDevice(UUIDPk, Timestamps, Base):
    """A piece of site equipment (repeater, gateway, UPS...) that reports its own health to the server with a
    device token. NAVI-SYNC does not talk to equipment itself: the equipment, or a small script beside it,
    must call POST /devices/telemetry. If it stops, the monitor raises DEVICE_OFFLINE."""

    __tablename__ = "monitored_devices"
    __table_args__ = (CheckConstraint("expected_interval_s BETWEEN 30 AND 3600", name="interval_range"),)

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    site_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sites.id"))
    name: Mapped[str] = mapped_column(String(200))
    kind: Mapped[DeviceKind] = mapped_column(_enum(DeviceKind, "device_kind"))
    location_note: Mapped[str | None] = mapped_column(String(500))
    expected_interval_s: Mapped[int] = mapped_column(Integer, default=300)
    token_sha256: Mapped[str] = mapped_column(String(64))
    active: Mapped[bool] = mapped_column(default=True)
    last_seen_at: Mapped[datetime | None]
    last_ok: Mapped[bool | None]
    last_power_source: Mapped[PowerSource | None] = mapped_column(_enum(PowerSource, "power_source", 16))
    last_battery_pct: Mapped[float | None] = mapped_column(Float)
    last_detail: Mapped[str | None] = mapped_column(String(500))


class AlarmKind(StrEnum):
    WORKER_CONTACT_LOST = "WORKER_CONTACT_LOST"
    WORKER_LOW_BATTERY = "WORKER_LOW_BATTERY"
    DEVICE_OFFLINE = "DEVICE_OFFLINE"
    DEVICE_FAULT = "DEVICE_FAULT"
    DEVICE_ON_BATTERY = "DEVICE_ON_BATTERY"


class HealthAlarm(UUIDPk, Base):
    """Raised by the monitor; cleared by it when the condition ends. At most one open alarm per subject and kind.
    Acknowledging records who is checking; it does not clear the alarm."""

    __tablename__ = "health_alarms"
    __table_args__ = (
        Index("uq_health_alarms_open", "subject_id", "kind", unique=True, postgresql_where=text("cleared_at IS NULL")),
        Index("ix_health_alarms_org_open", "organisation_id", "cleared_at"),
    )

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"))
    site_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("sites.id"))
    kind: Mapped[AlarmKind] = mapped_column(_enum(AlarmKind, "alarm_kind", 32))
    subject_type: Mapped[str] = mapped_column(String(16))  # worker | device
    subject_id: Mapped[uuid.UUID]
    subject_name: Mapped[str] = mapped_column(String(200))
    message: Mapped[str] = mapped_column(Text)
    raised_at: Mapped[datetime] = mapped_column(server_default=func.now())
    cleared_at: Mapped[datetime | None]
    clear_reason: Mapped[str | None] = mapped_column(String(200))
    acknowledged_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    acknowledged_at: Mapped[datetime | None]
    acknowledge_note: Mapped[str | None] = mapped_column(Text)
