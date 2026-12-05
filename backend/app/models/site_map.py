"""Authorised site maps, assets, checkpoints and route blocks.

Geometry is stored as validated GeoJSON (WGS 84, RFC 7946) in JSONB. A site map is small (hundreds
to a few thousand features), so spatial checks run in Python with Shapely; PostGIS is not required.
"""

import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import Enum, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, Timestamps, UUIDPk
from app.models.organisation import RecordStatus


def _status() -> Mapped[RecordStatus]:
    return mapped_column(
        Enum(RecordStatus, native_enum=False, length=16, create_constraint=True, name="status"),
        default=RecordStatus.ACTIVE,
    )


class MapFeatureKind(StrEnum):
    AREA = "AREA"  # building, structure or other outline (Polygon / MultiPolygon)
    ZONE = "ZONE"  # boundary of an existing zone, matched by zone_code (Polygon / MultiPolygon)
    PATH = "PATH"  # walkable corridor, tunnel or walkway used for routes (LineString)
    EMERGENCY_EXIT = "EMERGENCY_EXIT"  # Point
    ASSEMBLY_POINT = "ASSEMBLY_POINT"  # Point


class SiteMap(UUIDPk, Base):
    """One published, never-edited version of a site's authorised map. The highest version is current."""

    __tablename__ = "site_maps"
    __table_args__ = (UniqueConstraint("site_id", "version"),)

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    site_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sites.id"), index=True)
    version: Mapped[int] = mapped_column(Integer)
    name: Mapped[str] = mapped_column(String(200))  # where the map came from, e.g. the drawing reference
    note: Mapped[str | None] = mapped_column(Text)
    bbox: Mapped[list[float]] = mapped_column(JSONB)  # [min_lon, min_lat, max_lon, max_lat]
    # {"nodes": [[lon, lat], ...], "edges": [[from, to, length_m, path_ref, zone_id | null], ...]}
    route_graph: Mapped[dict] = mapped_column(JSONB)
    summary: Mapped[dict] = mapped_column(JSONB)  # counts per kind, path network checks
    published_by_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    published_at: Mapped[datetime] = mapped_column(server_default=func.now())


class MapFeature(UUIDPk, Base):
    __tablename__ = "map_features"

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    map_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("site_maps.id", ondelete="CASCADE"), index=True)
    kind: Mapped[MapFeatureKind] = mapped_column(
        Enum(MapFeatureKind, native_enum=False, length=24, create_constraint=True, name="map_feature_kind"))
    ref: Mapped[str | None] = mapped_column(String(64))  # stable id for PATH features (route blocks use it)
    name: Mapped[str | None] = mapped_column(String(200))
    zone_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("zones.id"))
    geometry: Mapped[dict] = mapped_column(JSONB)
    properties: Mapped[dict] = mapped_column(JSONB, default=dict)


class Asset(UUIDPk, Timestamps, Base):
    """Equipment or infrastructure registered by an administrator. Location is optional."""

    __tablename__ = "assets"
    __table_args__ = (UniqueConstraint("site_id", "code"),)

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    site_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sites.id"), index=True)
    zone_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("zones.id"))
    code: Mapped[str] = mapped_column(String(32))
    name: Mapped[str] = mapped_column(String(200))
    asset_type: Mapped[str | None] = mapped_column(String(64))
    description: Mapped[str | None] = mapped_column(Text)
    latitude: Mapped[float | None] = mapped_column(Float)
    longitude: Mapped[float | None] = mapped_column(Float)
    status: Mapped[RecordStatus] = _status()


class Checkpoint(UUIDPk, Timestamps, Base):
    """A surveyed point with a printed QR code. Scanning it is the reliable position fix underground.
    The QR's secret is derived from the server key and token_version; reissuing bumps the version,
    which makes every earlier print of that code invalid."""

    __tablename__ = "checkpoints"
    __table_args__ = (UniqueConstraint("site_id", "code"),)

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    site_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sites.id"), index=True)
    zone_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("zones.id"))
    code: Mapped[str] = mapped_column(String(32))
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)
    latitude: Mapped[float] = mapped_column(Float)
    longitude: Mapped[float] = mapped_column(Float)
    token_version: Mapped[int] = mapped_column(Integer, default=1)
    status: Mapped[RecordStatus] = _status()


class CheckpointScan(Base):
    """A worker scanned a checkpoint. The id is generated on the device (idempotency key)."""

    __tablename__ = "checkpoint_scans"
    __table_args__ = (Index("ix_checkpoint_scans_worker_time", "worker_id", "device_recorded_at"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    worker_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    site_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sites.id"), index=True)
    checkpoint_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("checkpoints.id"), index=True)
    zone_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("zones.id"))
    latitude: Mapped[float] = mapped_column(Float)  # the checkpoint's surveyed position at scan time
    longitude: Mapped[float] = mapped_column(Float)
    restricted_unauthorised: Mapped[bool] = mapped_column(default=False)
    device_recorded_at: Mapped[datetime]
    server_received_at: Mapped[datetime] = mapped_column(server_default=func.now())


class RouteBlock(UUIDPk, Base):
    """A path (by its stable ref) confirmed as impassable by a supervisor or safety officer.
    Routes avoid it until it is cleared. Blocks survive new map versions because they use the ref."""

    __tablename__ = "route_blocks"
    __table_args__ = (Index("ix_route_blocks_site_open", "site_id", "cleared_at"),)

    organisation_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("organisations.id"), index=True)
    site_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sites.id"))
    path_ref: Mapped[str] = mapped_column(String(64))
    reason: Mapped[str] = mapped_column(Text)
    blocked_by_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    blocked_at: Mapped[datetime] = mapped_column(server_default=func.now())
    cleared_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    cleared_at: Mapped[datetime | None]
    clear_note: Mapped[str | None] = mapped_column(Text)
