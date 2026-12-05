import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import Enum, ForeignKey, Index, String, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, Timestamps
from app.models.checklist import ChecklistTemplateVersion
from app.models.organisation import Site, Zone
from app.models.user import User


class InspectionStatus(StrEnum):
    ASSIGNED = "ASSIGNED"  # assigned by a supervisor, not started
    IN_PROGRESS = "IN_PROGRESS"  # a draft has been saved
    SUBMITTED = "SUBMITTED"
    ACCEPTED = "ACCEPTED"
    RETURNED = "RETURNED"  # sent back for corrections
    CANCELLED = "CANCELLED"


class ResponseValue(StrEnum):
    COMPLIANT = "COMPLIANT"
    NON_COMPLIANT = "NON_COMPLIANT"
    NOT_APPLICABLE = "NOT_APPLICABLE"


class Inspection(Timestamps, Base):
    """A checklist carried out at a site. Assigned inspections get a server id; inspections a worker
    starts on the device use the device's id, so they can be filled in offline."""

    __tablename__ = "inspections"
    __table_args__ = (
        UniqueConstraint("organisation_id", "number"),
        Index("ix_inspections_inspector_status", "inspector_id", "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    number: Mapped[str] = mapped_column(String(20))  # e.g. INS-000007
    template_version_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("checklist_template_versions.id"))
    site_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sites.id"))
    zone_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("zones.id"))
    work_order_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("work_orders.id"))
    inspector_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    assigned_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))  # null if self-started
    reviewer_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    status: Mapped[InspectionStatus] = mapped_column(
        Enum(InspectionStatus, native_enum=False, length=16, create_constraint=True, name="status")
    )
    instructions: Mapped[str | None] = mapped_column(Text)
    due_at: Mapped[datetime | None]
    version: Mapped[int] = mapped_column(default=1)
    started_at: Mapped[datetime | None]  # device time
    submitted_at: Mapped[datetime | None]  # device time
    reviewed_at: Mapped[datetime | None]

    template_version: Mapped[ChecklistTemplateVersion] = relationship()
    site: Mapped[Site] = relationship()
    zone: Mapped[Zone | None] = relationship()
    inspector: Mapped[User] = relationship(foreign_keys=[inspector_id])
    assigned_by: Mapped[User | None] = relationship(foreign_keys=[assigned_by_id])
    reviewer: Mapped[User | None] = relationship(foreign_keys=[reviewer_id])
    responses: Mapped[list["InspectionResponse"]] = relationship(back_populates="inspection")
    events: Mapped[list["InspectionEvent"]] = relationship(order_by="InspectionEvent.server_received_at")


class InspectionResponse(Base):
    """The answer to one checklist item. value is null until answered; it is never filled in by default."""

    __tablename__ = "inspection_responses"
    __table_args__ = (UniqueConstraint("inspection_id", "item_key"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    inspection_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("inspections.id"), index=True)
    item_key: Mapped[str] = mapped_column(String(64))
    value: Mapped[ResponseValue | None] = mapped_column(
        Enum(ResponseValue, native_enum=False, length=16, create_constraint=True, name="value")
    )
    note: Mapped[str | None] = mapped_column(Text)
    answered_at: Mapped[datetime | None]  # device time of the save that set it
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())

    inspection: Mapped[Inspection] = relationship(back_populates="responses")


class InspectionEvent(Base):
    """Append-only history. Worker events carry the device's id (idempotency key) and device time."""

    __tablename__ = "inspection_events"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    inspection_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("inspections.id"), index=True)
    actor_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    action: Mapped[str] = mapped_column(String(32))
    from_status: Mapped[str | None] = mapped_column(String(16))
    to_status: Mapped[str | None] = mapped_column(String(16))
    note: Mapped[str | None] = mapped_column(Text)
    base_version: Mapped[int | None]
    device_recorded_at: Mapped[datetime | None]
    server_received_at: Mapped[datetime] = mapped_column(server_default=func.now())

    actor: Mapped[User] = relationship()
