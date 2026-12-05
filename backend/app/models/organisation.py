import uuid
from enum import StrEnum

from sqlalchemy import Enum, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, Timestamps, UUIDPk


class RecordStatus(StrEnum):
    ACTIVE = "ACTIVE"
    INACTIVE = "INACTIVE"


def _status_col() -> Mapped[RecordStatus]:
    return mapped_column(
        Enum(RecordStatus, native_enum=False, length=16, create_constraint=True, name="status"),
        default=RecordStatus.ACTIVE,
    )


class Organisation(UUIDPk, Timestamps, Base):
    __tablename__ = "organisations"

    code: Mapped[str] = mapped_column(String(32), unique=True)  # stored upper-case; typed at login
    name: Mapped[str] = mapped_column(String(200))
    status: Mapped[RecordStatus] = _status_col()


class Site(UUIDPk, Timestamps, Base):
    __tablename__ = "sites"
    __table_args__ = (UniqueConstraint("organisation_id", "code"),)

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    code: Mapped[str] = mapped_column(String(32))
    name: Mapped[str] = mapped_column(String(200))
    timezone: Mapped[str] = mapped_column(String(64))  # IANA name, e.g. "Asia/Kolkata"
    # The site's own emergency line (control room, gate house). The app offers to call or text it when
    # the server cannot be reached; it is shown exactly as the administrator entered it.
    emergency_phone: Mapped[str | None] = mapped_column(String(32))
    status: Mapped[RecordStatus] = _status_col()

    zones: Mapped[list["Zone"]] = relationship(back_populates="site", order_by="Zone.code")


class Zone(UUIDPk, Timestamps, Base):
    """A named work area within a site. Geometry is added with the map module."""

    __tablename__ = "zones"
    __table_args__ = (UniqueConstraint("site_id", "code"),)

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    site_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sites.id"), index=True)
    code: Mapped[str] = mapped_column(String(32))
    name: Mapped[str] = mapped_column(String(200))
    is_restricted: Mapped[bool] = mapped_column(default=False)
    status: Mapped[RecordStatus] = _status_col()

    site: Mapped[Site] = relationship(back_populates="zones")


class Department(UUIDPk, Timestamps, Base):
    __tablename__ = "departments"
    __table_args__ = (UniqueConstraint("organisation_id", "name"),)

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))


class Team(UUIDPk, Timestamps, Base):
    __tablename__ = "teams"
    __table_args__ = (UniqueConstraint("organisation_id", "name"),)

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    department_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("departments.id"))
    site_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("sites.id"))
