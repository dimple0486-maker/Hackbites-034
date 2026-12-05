import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import Boolean, Enum, ForeignKey, Index, String, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, Timestamps, UUIDPk
from app.models.organisation import RecordStatus, Site, Zone
from app.models.position import PositionFields
from app.models.user import User


class DefectCategory(UUIDPk, Timestamps, Base):
    """Configured by each organisation's administrator. None are created automatically."""

    __tablename__ = "defect_categories"
    __table_args__ = (UniqueConstraint("organisation_id", "code"),)

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    code: Mapped[str] = mapped_column(String(32))
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)
    status: Mapped[RecordStatus] = mapped_column(
        Enum(RecordStatus, native_enum=False, length=16, create_constraint=True, name="status"),
        default=RecordStatus.ACTIVE,
    )


class SeverityLevel(UUIDPk, Timestamps, Base):
    """Configured by each organisation. rank 1 is the most severe."""

    __tablename__ = "severity_levels"
    __table_args__ = (UniqueConstraint("organisation_id", "code"),)

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    code: Mapped[str] = mapped_column(String(32))
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)
    rank: Mapped[int]
    requires_immediate_action: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[RecordStatus] = mapped_column(
        Enum(RecordStatus, native_enum=False, length=16, create_constraint=True, name="status"),
        default=RecordStatus.ACTIVE,
    )


class DefectStatus(StrEnum):
    REPORTED = "REPORTED"
    ACKNOWLEDGED = "ACKNOWLEDGED"
    ACTION_ASSIGNED = "ACTION_ASSIGNED"
    RESOLVED = "RESOLVED"
    CLOSED = "CLOSED"
    REJECTED = "REJECTED"  # reviewed and found not to be a defect


class Defect(PositionFields, Timestamps, Base):
    """A defect reported by a worker. Its id comes from the device, so it can be reported offline."""

    __tablename__ = "defects"
    __table_args__ = (
        UniqueConstraint("organisation_id", "number"),
        Index("ix_defects_reporter_created", "reported_by_id", "created_at"),
        Index("ix_defects_org_status", "organisation_id", "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"))
    number: Mapped[str] = mapped_column(String(20))  # e.g. DEF-000003
    site_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sites.id"))
    zone_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("zones.id"))
    category_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("defect_categories.id"))
    severity_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("severity_levels.id"))
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text)
    status: Mapped[DefectStatus] = mapped_column(
        Enum(DefectStatus, native_enum=False, length=16, create_constraint=True, name="status"),
        default=DefectStatus.REPORTED,
    )
    reported_by_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    reported_at: Mapped[datetime]  # device time, as recorded
    action_owner_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    inspection_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("inspections.id"), index=True)
    inspection_item_key: Mapped[str | None] = mapped_column(String(64))
    work_order_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("work_orders.id"))
    version: Mapped[int] = mapped_column(default=1)

    site: Mapped[Site] = relationship()
    zone: Mapped[Zone | None] = relationship()
    category: Mapped[DefectCategory] = relationship()
    severity: Mapped[SeverityLevel] = relationship()
    reported_by: Mapped[User] = relationship(foreign_keys=[reported_by_id])
    action_owner: Mapped[User | None] = relationship(foreign_keys=[action_owner_id])
    history: Mapped[list["DefectStatusHistory"]] = relationship(order_by="DefectStatusHistory.created_at")


class DefectStatusHistory(UUIDPk, Base):
    __tablename__ = "defect_status_history"

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    defect_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("defects.id"), index=True)
    from_status: Mapped[str | None] = mapped_column(String(16))
    to_status: Mapped[str] = mapped_column(String(16))
    note: Mapped[str | None] = mapped_column(Text)
    actor_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())

    actor: Mapped[User] = relationship()
