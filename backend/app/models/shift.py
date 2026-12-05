import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import CheckConstraint, Enum, ForeignKey, Index, String, func, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, Timestamps, UUIDPk
from app.models.organisation import Site
from app.models.position import PositionFields


class ShiftAssignment(UUIDPk, Timestamps, Base):
    """A planned shift, set by a supervisor: who should work where, and when."""

    __tablename__ = "shift_assignments"
    __table_args__ = (
        CheckConstraint("planned_end > planned_start", name="planned_window"),
        Index("ix_shift_assignments_user_start", "user_id", "planned_start"),
    )

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    site_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sites.id"))
    planned_start: Mapped[datetime]
    planned_end: Mapped[datetime]
    notes: Mapped[str | None] = mapped_column(String(500))
    created_by_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    cancelled_at: Mapped[datetime | None]

    site: Mapped[Site] = relationship()


class ShiftStatus(StrEnum):
    ACTIVE = "ACTIVE"
    ON_BREAK = "ON_BREAK"
    ENDED = "ENDED"


class Shift(Timestamps, Base):
    """A worked shift. Its id is the id of the check-in event, so a device can refer to the shift
    (e.g. to check out) before the check-in has reached the server."""

    __tablename__ = "shifts"
    __table_args__ = (
        # At most one open shift per worker.
        Index("uq_shifts_one_open_per_user", "user_id", unique=True, postgresql_where=text("status <> 'ENDED'")),
        Index("ix_shifts_user_check_in", "user_id", "check_in_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    site_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sites.id"))
    shift_assignment_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("shift_assignments.id"))
    status: Mapped[ShiftStatus] = mapped_column(
        Enum(ShiftStatus, native_enum=False, length=16, create_constraint=True, name="status")
    )
    check_in_at: Mapped[datetime]  # device time of check-in, as recorded
    check_out_at: Mapped[datetime | None]  # device time of check-out, as recorded

    site: Mapped[Site] = relationship()
    events: Mapped[list["ShiftEvent"]] = relationship(order_by="ShiftEvent.device_recorded_at")


class ShiftEventType(StrEnum):
    CHECK_IN = "CHECK_IN"
    BREAK_START = "BREAK_START"
    BREAK_END = "BREAK_END"
    CHECK_OUT = "CHECK_OUT"


class ShiftEvent(PositionFields, Base):
    """One shift action exactly as the device recorded it. The id comes from the device and is the
    idempotency key: sending the same event twice never records it twice."""

    __tablename__ = "shift_events"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    shift_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("shifts.id"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    site_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sites.id"))
    event_type: Mapped[ShiftEventType] = mapped_column(
        Enum(ShiftEventType, native_enum=False, length=16, create_constraint=True, name="event_type")
    )
    device_recorded_at: Mapped[datetime]
    server_received_at: Mapped[datetime] = mapped_column(server_default=func.now())
    device_session_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("device_sessions.id"))
    note: Mapped[str | None] = mapped_column(String(500))
