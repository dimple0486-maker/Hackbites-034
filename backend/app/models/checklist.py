import uuid
from datetime import datetime

from sqlalchemy import Enum, ForeignKey, String, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, Timestamps, UUIDPk
from app.models.organisation import RecordStatus


class ChecklistTemplate(UUIDPk, Timestamps, Base):
    """A named checklist an organisation uses for inspections. Its items live in immutable versions,
    so an inspection always shows exactly the questions that were asked."""

    __tablename__ = "checklist_templates"
    __table_args__ = (UniqueConstraint("organisation_id", "code"),)

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    code: Mapped[str] = mapped_column(String(32))
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)
    status: Mapped[RecordStatus] = mapped_column(
        Enum(RecordStatus, native_enum=False, length=16, create_constraint=True, name="status"),
        default=RecordStatus.ACTIVE,
    )
    current_version: Mapped[int | None]  # null until the first version is published

    versions: Mapped[list["ChecklistTemplateVersion"]] = relationship(
        order_by="ChecklistTemplateVersion.version", back_populates="template"
    )


class ChecklistTemplateVersion(UUIDPk, Base):
    """One published, never-edited set of checklist items.

    items: [{"key", "text", "guidance", "note_required_if_non_compliant", "allow_not_applicable"}]
    """

    __tablename__ = "checklist_template_versions"
    __table_args__ = (UniqueConstraint("template_id", "version"),)

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    template_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("checklist_templates.id"), index=True)
    version: Mapped[int]
    items: Mapped[list[dict]] = mapped_column(JSONB)
    created_by_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())

    template: Mapped[ChecklistTemplate] = relationship(back_populates="versions")
