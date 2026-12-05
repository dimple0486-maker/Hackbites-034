import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import Enum, ForeignKey, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, Timestamps, UUIDPk
from app.models.organisation import Department, Organisation, Site, Team, Zone


class Role(StrEnum):
    ORG_ADMIN = "ORG_ADMIN"
    SUPERVISOR = "SUPERVISOR"
    SAFETY_OFFICER = "SAFETY_OFFICER"
    WORKER = "WORKER"


class UserStatus(StrEnum):
    ACTIVE = "ACTIVE"
    SUSPENDED = "SUSPENDED"
    DEACTIVATED = "DEACTIVATED"


class User(UUIDPk, Timestamps, Base):
    """An account in one organisation. Worker profile fields live here; the admin controls all of them."""

    __tablename__ = "users"
    __table_args__ = (UniqueConstraint("organisation_id", "employee_id"),)

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    employee_id: Mapped[str] = mapped_column(String(64))  # stored upper-case
    full_name: Mapped[str] = mapped_column(String(200))
    job_title: Mapped[str | None] = mapped_column(String(200))
    role: Mapped[Role] = mapped_column(
        Enum(Role, native_enum=False, length=32, create_constraint=True, name="role")
    )
    status: Mapped[UserStatus] = mapped_column(
        Enum(UserStatus, native_enum=False, length=16, create_constraint=True, name="status"),
        default=UserStatus.ACTIVE,
    )

    password_hash: Mapped[str] = mapped_column(String(255))
    must_change_password: Mapped[bool] = mapped_column(default=True)
    password_changed_at: Mapped[datetime | None]
    failed_login_count: Mapped[int] = mapped_column(default=0)
    locked_until: Mapped[datetime | None]
    last_login_at: Mapped[datetime | None]

    department_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("departments.id"))
    team_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("teams.id"))
    supervisor_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))

    organisation: Mapped[Organisation] = relationship()
    department: Mapped[Department | None] = relationship()
    team: Mapped[Team | None] = relationship()
    supervisor: Mapped["User | None"] = relationship(remote_side="User.id")
    site_assignments: Mapped[list["WorkerSiteAssignment"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    zone_authorisations: Mapped[list["WorkerZoneAuthorisation"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )


class WorkerSiteAssignment(UUIDPk, Base):
    __tablename__ = "worker_site_assignments"
    __table_args__ = (UniqueConstraint("user_id", "site_id"),)

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    site_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sites.id"), index=True)
    is_primary: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())

    user: Mapped[User] = relationship(back_populates="site_assignments")
    site: Mapped[Site] = relationship()


class WorkerZoneAuthorisation(UUIDPk, Base):
    __tablename__ = "worker_zone_authorisations"
    __table_args__ = (UniqueConstraint("user_id", "zone_id"),)

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    zone_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("zones.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())

    user: Mapped[User] = relationship(back_populates="zone_authorisations")
    zone: Mapped[Zone] = relationship()


class DeviceSession(UUIDPk, Base):
    """One signed-in device. Holds the hash of the current refresh token; revocable by the user or an admin."""

    __tablename__ = "device_sessions"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64))
    device_name: Mapped[str | None] = mapped_column(String(200))
    platform: Mapped[str | None] = mapped_column(String(32))
    app_version: Mapped[str | None] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    last_used_at: Mapped[datetime] = mapped_column(server_default=func.now())
    expires_at: Mapped[datetime]
    revoked_at: Mapped[datetime | None]
    revoked_reason: Mapped[str | None] = mapped_column(String(64))
