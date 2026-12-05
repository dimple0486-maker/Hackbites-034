import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import Enum, ForeignKey, Index, Integer, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, UUIDPk


class ConflictStatus(StrEnum):
    OPEN = "OPEN"
    RESOLVED = "RESOLVED"


class ConflictResolution(StrEnum):
    APPLIED = "APPLIED"  # the supervisor carried out what the worker intended, through the normal actions
    DISCARDED = "DISCARDED"  # the worker's change is no longer wanted; the server state stands


class SyncConflict(UUIDPk, Base):
    """A change made on a phone against a record that was changed on the server meanwhile.

    It is kept exactly as sent (never applied automatically, never dropped) together with what the
    server held at that moment, so a supervisor can decide. Unique by the device's event id, so retries
    of the same change do not create duplicates.
    """

    __tablename__ = "sync_conflicts"
    __table_args__ = (Index("ix_sync_conflicts_org_status", "organisation_id", "status"),)

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"))
    worker_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    event_id: Mapped[uuid.UUID] = mapped_column(unique=True)
    entity_type: Mapped[str] = mapped_column(String(32))  # work_order | inspection
    entity_id: Mapped[uuid.UUID]
    entity_number: Mapped[str | None] = mapped_column(String(32))
    action: Mapped[str] = mapped_column(String(32))
    payload: Mapped[dict] = mapped_column(JSONB)  # the worker's change, as sent
    base_version: Mapped[int] = mapped_column(Integer)
    server_version: Mapped[int] = mapped_column(Integer)
    server_status: Mapped[str] = mapped_column(String(32))
    message: Mapped[str] = mapped_column(Text)
    device_recorded_at: Mapped[datetime]
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    status: Mapped[ConflictStatus] = mapped_column(
        Enum(ConflictStatus, native_enum=False, length=16, create_constraint=True, name="conflict_status"),
        default=ConflictStatus.OPEN,
    )
    resolution: Mapped[ConflictResolution | None] = mapped_column(
        Enum(ConflictResolution, native_enum=False, length=16, create_constraint=True, name="conflict_resolution")
    )
    resolution_note: Mapped[str | None] = mapped_column(Text)
    resolved_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    resolved_at: Mapped[datetime | None]
