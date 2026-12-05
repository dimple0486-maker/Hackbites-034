import uuid
from datetime import datetime
from typing import Annotated, Any

from pydantic import AwareDatetime, BaseModel, Field, StringConstraints, model_validator

from app.models import MapFeatureKind, RecordStatus
from app.schemas.common import ORM, Code, Name
from app.schemas.operations import ShortNote, SiteRef

Latitude = Annotated[float, Field(ge=-90, le=90)]
Longitude = Annotated[float, Field(ge=-180, le=180)]
Text2000 = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]
PathRef = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64,
                                           pattern=r"^[A-Za-z0-9_.-]+$")]


# --- site maps -----------------------------------------------------------------------------------

class MapSummary(BaseModel):
    features: dict[str, int]  # count per kind
    path_nodes: int
    path_edges: int
    path_networks: int  # separate connected path networks; more than one means some places cannot be reached
    warnings: list[str]


class SiteMapOut(ORM):
    id: uuid.UUID
    site_id: uuid.UUID
    version: int
    name: str
    note: str | None
    bbox: list[float]
    summary: MapSummary
    published_at: datetime


class MapFeatureOut(ORM):
    id: uuid.UUID
    kind: MapFeatureKind
    ref: str | None
    name: str | None
    zone_id: uuid.UUID | None
    geometry: dict[str, Any]  # GeoJSON geometry, WGS 84
    properties: dict[str, Any]


class RouteGraph(BaseModel):
    nodes: list[list[float]]  # [lon, lat]
    edges: list[list[Any]]  # [from, to, length_m, path_ref, zone_id | null]


class SiteMapDetailOut(SiteMapOut):
    features: list[MapFeatureOut]
    route_graph: RouteGraph


# --- assets --------------------------------------------------------------------------------------

class _Located(BaseModel):
    latitude: Latitude | None = None
    longitude: Longitude | None = None

    @model_validator(mode="after")
    def _both(self):
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Give both latitude and longitude, or neither")
        return self


class AssetCreate(_Located):
    code: Code
    name: Name
    zone_id: uuid.UUID | None = None
    asset_type: Annotated[str, StringConstraints(strip_whitespace=True, max_length=64)] | None = None
    description: Text2000 | None = None


class AssetUpdate(_Located):
    name: Name | None = None
    zone_id: uuid.UUID | None = None
    asset_type: Annotated[str, StringConstraints(strip_whitespace=True, max_length=64)] | None = None
    description: Text2000 | None = None
    status: RecordStatus | None = None


class AssetOut(ORM):
    id: uuid.UUID
    site_id: uuid.UUID
    zone_id: uuid.UUID | None
    code: str
    name: str
    asset_type: str | None
    description: str | None
    latitude: float | None
    longitude: float | None
    status: RecordStatus


# --- checkpoints ---------------------------------------------------------------------------------

class CheckpointCreate(BaseModel):
    code: Code
    name: Name
    zone_id: uuid.UUID | None = None
    description: Text2000 | None = None
    latitude: Latitude  # surveyed position of the printed code
    longitude: Longitude


class CheckpointUpdate(BaseModel):
    name: Name | None = None
    zone_id: uuid.UUID | None = None
    description: Text2000 | None = None
    latitude: Latitude | None = None
    longitude: Longitude | None = None
    status: RecordStatus | None = None


class CheckpointAdminOut(ORM):
    id: uuid.UUID
    site_id: uuid.UUID
    zone_id: uuid.UUID | None
    code: str
    name: str
    description: str | None
    latitude: float
    longitude: float
    token_version: int
    status: RecordStatus


class CheckpointQrOut(BaseModel):
    checkpoint_id: uuid.UUID
    code: str
    token_version: int
    qr_payload: str  # the exact text encoded in the QR code; treat it like a key


class CheckpointOut(BaseModel):
    """What the app keeps offline. token_sha256 lets the app check a scanned code without the secret."""

    id: uuid.UUID
    code: str
    name: str
    description: str | None
    zone_id: uuid.UUID | None
    latitude: float
    longitude: float
    token_sha256: str


class CheckpointScanIn(BaseModel):
    id: uuid.UUID  # generated on the device; idempotency key
    checkpoint_id: uuid.UUID
    token: Annotated[str, StringConstraints(min_length=1, max_length=128)]
    device_recorded_at: AwareDatetime


class CheckpointScanOut(BaseModel):
    id: uuid.UUID
    worker: dict[str, Any] | None = None  # {"id", "employee_id", "full_name"} in supervisor lists
    site_id: uuid.UUID
    checkpoint_id: uuid.UUID
    checkpoint_code: str
    checkpoint_name: str
    zone_id: uuid.UUID | None
    zone_name: str | None
    latitude: float
    longitude: float
    restricted_unauthorised: bool
    device_recorded_at: datetime
    server_received_at: datetime


class CheckpointScanResult(BaseModel):
    scan: CheckpointScanOut
    replayed: bool


# --- route blocks --------------------------------------------------------------------------------

class RouteBlockCreate(BaseModel):
    path_ref: PathRef
    reason: ShortNote


class RouteBlockClear(BaseModel):
    note: ShortNote


class RouteBlockOut(BaseModel):
    id: uuid.UUID
    path_ref: str
    reason: str
    blocked_by: str
    blocked_at: datetime
    cleared_by: str | None = None
    cleared_at: datetime | None = None
    clear_note: str | None = None


# --- what the app downloads for a site -----------------------------------------------------------

class SiteZoneOut(BaseModel):
    id: uuid.UUID
    code: str
    name: str
    is_restricted: bool
    authorised: bool  # whether the signed-in person may enter it


class SiteMapBundle(BaseModel):
    site: SiteRef
    map: SiteMapDetailOut | None  # null: no authorised map has been published for this site
    zones: list[SiteZoneOut]
    checkpoints: list[CheckpointOut]
    assets: list[AssetOut]
    route_blocks: list[RouteBlockOut]
    generated_at: datetime
