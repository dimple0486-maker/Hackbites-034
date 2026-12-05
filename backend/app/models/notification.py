import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import ForeignKey, Index, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDPk


class NotificationCategory(StrEnum):
    WORK_ORDER_ASSIGNED = "WORK_ORDER_ASSIGNED"
    WORK_ORDER_REASSIGNED = "WORK_ORDER_REASSIGNED"
    WORK_ORDER_UPDATED = "WORK_ORDER_UPDATED"
    WORK_ORDER_SUBMITTED = "WORK_ORDER_SUBMITTED"
    WORK_ORDER_REVIEWED = "WORK_ORDER_REVIEWED"
    WORK_ORDER_CANCELLED = "WORK_ORDER_CANCELLED"
    SHIFT_ASSIGNED = "SHIFT_ASSIGNED"
    SHIFT_CANCELLED = "SHIFT_CANCELLED"
    INSPECTION_ASSIGNED = "INSPECTION_ASSIGNED"
    INSPECTION_SUBMITTED = "INSPECTION_SUBMITTED"
    INSPECTION_REVIEWED = "INSPECTION_REVIEWED"
    INSPECTION_CANCELLED = "INSPECTION_CANCELLED"
    DEFECT_REPORTED = "DEFECT_REPORTED"
    DEFECT_UPDATED = "DEFECT_UPDATED"
    DEFECT_ACTION_ASSIGNED = "DEFECT_ACTION_ASSIGNED"
    RESTRICTED_ZONE_ENTRY = "RESTRICTED_ZONE_ENTRY"
    ROUTE_BLOCKED = "ROUTE_BLOCKED"
    SYNC_CONFLICT = "SYNC_CONFLICT"
    SYNC_CONFLICT_RESOLVED = "SYNC_CONFLICT_RESOLVED"
    EMERGENCY_SOS = "EMERGENCY_SOS"
    EMERGENCY_UPDATE = "EMERGENCY_UPDATE"
    EMERGENCY_RESPONSE = "EMERGENCY_RESPONSE"
    SAFETY_ALERT = "SAFETY_ALERT"
    HEALTH_ALARM = "HEALTH_ALARM"


class Notification(UUIDPk, Base):
    """An in-app notification, created in the same transaction as the event that caused it."""

    __tablename__ = "notifications"
    __table_args__ = (Index("ix_notifications_user_created", "user_id", "created_at"),)

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    category: Mapped[str] = mapped_column(String(48))
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text)
    entity_type: Mapped[str | None] = mapped_column(String(32))
    entity_id: Mapped[uuid.UUID | None]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    read_at: Mapped[datetime | None]
