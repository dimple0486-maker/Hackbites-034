import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import Enum, ForeignKey, Index, String, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, Timestamps, UUIDPk
from app.models.organisation import Site, Zone
from app.models.user import User


class WorkOrderPriority(StrEnum):
    LOW = "LOW"
    MEDIUM = "MEDIUM"
    HIGH = "HIGH"
    CRITICAL = "CRITICAL"


class WorkOrderStatus(StrEnum):
    ASSIGNED = "ASSIGNED"
    ACKNOWLEDGED = "ACKNOWLEDGED"
    IN_PROGRESS = "IN_PROGRESS"
    ON_HOLD = "ON_HOLD"
    SUBMITTED_FOR_REVIEW = "SUBMITTED_FOR_REVIEW"
    APPROVED = "APPROVED"
    REJECTED = "REJECTED"
    COMPLETED = "COMPLETED"
    CANCELLED = "CANCELLED"


TERMINAL_STATUSES = {WorkOrderStatus.COMPLETED, WorkOrderStatus.CANCELLED}


class WorkOrder(UUIDPk, Timestamps, Base):
    __tablename__ = "work_orders"
    __table_args__ = (
        UniqueConstraint("organisation_id", "number"),
        Index("ix_work_orders_assignee_status", "assignee_id", "status"),
    )

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    number: Mapped[str] = mapped_column(String(20))  # e.g. WO-000042, unique per organisation
    site_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sites.id"))
    zone_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("zones.id"))
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text)
    safety_instructions: Mapped[str | None] = mapped_column(Text)
    priority: Mapped[WorkOrderPriority] = mapped_column(
        Enum(WorkOrderPriority, native_enum=False, length=16, create_constraint=True, name="priority")
    )
    status: Mapped[WorkOrderStatus] = mapped_column(
        Enum(WorkOrderStatus, native_enum=False, length=32, create_constraint=True, name="status"),
        default=WorkOrderStatus.ASSIGNED,
    )
    assignee_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    reviewer_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    created_by_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    due_at: Mapped[datetime | None]
    # Incremented on every change. Devices send the version they acted on, so changes made on the
    # server in the meantime are detected instead of silently overwritten.
    version: Mapped[int] = mapped_column(default=1)

    acknowledged_at: Mapped[datetime | None]
    started_at: Mapped[datetime | None]
    submitted_at: Mapped[datetime | None]
    approved_at: Mapped[datetime | None]
    completed_at: Mapped[datetime | None]
    cancelled_at: Mapped[datetime | None]

    site: Mapped[Site] = relationship()
    zone: Mapped[Zone | None] = relationship()
    assignee: Mapped[User] = relationship(foreign_keys=[assignee_id])
    reviewer: Mapped[User | None] = relationship(foreign_keys=[reviewer_id])
    created_by: Mapped[User] = relationship(foreign_keys=[created_by_id])
    events: Mapped[list["WorkOrderEvent"]] = relationship(
        order_by="WorkOrderEvent.server_received_at", back_populates="work_order"
    )


class WorkOrderEvent(Base):
    """Append-only history of a work order. Worker actions carry the device's event id (idempotency
    key) and the device time; supervisor actions are created on the server."""

    __tablename__ = "work_order_events"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    work_order_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("work_orders.id"), index=True)
    actor_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    action: Mapped[str] = mapped_column(String(32))
    from_status: Mapped[str | None] = mapped_column(String(32))
    to_status: Mapped[str | None] = mapped_column(String(32))
    note: Mapped[str | None] = mapped_column(Text)
    base_version: Mapped[int | None]
    device_recorded_at: Mapped[datetime | None]
    server_received_at: Mapped[datetime] = mapped_column(server_default=func.now())

    work_order: Mapped[WorkOrder] = relationship(back_populates="events")
    actor: Mapped[User] = relationship()


class OrgCounter(Base):
    """Per-organisation sequences (e.g. work order numbers). Incremented under a row lock."""

    __tablename__ = "org_counters"

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), primary_key=True)
    name: Mapped[str] = mapped_column(String(32), primary_key=True)
    value: Mapped[int] = mapped_column(default=0)
