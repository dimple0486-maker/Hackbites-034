"""Site maps: GeoJSON checks, the route network, and what the app downloads for a site.

Map format (GeoJSON FeatureCollection, WGS 84 longitude/latitude as RFC 7946 requires). Every feature
needs `properties.navi_kind`:
  AREA            Polygon/MultiPolygon  outline of a building or structure; optional `name`
  ZONE            Polygon/MultiPolygon  boundary of an existing zone; `zone_code` must match it
  PATH            LineString            walkable corridor or tunnel; `ref` (unique, stable) required
  EMERGENCY_EXIT  Point                 `name` required
  ASSEMBLY_POINT  Point                 `name` required
Paths connect only where they share an exact vertex, so tunnels that cross at different depths are
not joined by accident. Nothing is inferred or added: the map shows only what was uploaded.
"""

import json
import math
import uuid
from datetime import UTC, datetime

from shapely.geometry import Point, shape
from shapely.prepared import prep
from shapely.validation import explain_validity
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError, not_found
from app.models import (
    Asset,
    Checkpoint,
    MapFeature,
    MapFeatureKind,
    RecordStatus,
    Role,
    RouteBlock,
    Site,
    SiteMap,
    User,
    WorkerSiteAssignment,
    WorkerZoneAuthorisation,
    Zone,
)
from app.schemas.maps import (
    AssetOut,
    CheckpointOut,
    MapFeatureOut,
    RouteBlockOut,
    SiteMapBundle,
    SiteMapDetailOut,
    SiteZoneOut,
)
from app.schemas.operations import SiteRef
from app.services.checkpoints import token_sha256

K = MapFeatureKind
MAX_FEATURES = 5000
MAX_VERTICES = 200_000
MAX_PROPERTIES_CHARS = 4000
PRECISION = 7  # ~1 cm; vertices equal at this precision are the same network node
GEOMETRY_FOR = {
    K.AREA: {"Polygon", "MultiPolygon"},
    K.ZONE: {"Polygon", "MultiPolygon"},
    K.PATH: {"LineString"},
    K.EMERGENCY_EXIT: {"Point"},
    K.ASSEMBLY_POINT: {"Point"},
}
RESERVED = {"navi_kind", "name", "ref", "zone_code"}


def haversine_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    lon1, lat1, lon2, lat2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * 6_371_008.8 * math.asin(math.sqrt(h))


def _round(coords):
    if isinstance(coords, (int, float)):
        return round(float(coords), PRECISION)
    return [_round(c) for c in coords]


def _positions(geom: dict) -> list:
    """Every [lon, lat] in a geometry."""
    out: list = []

    def walk(c):
        if c and isinstance(c[0], (int, float)):
            out.append(c)
        else:
            for x in c:
                walk(x)

    walk(geom.get("coordinates") or [])
    return out


class MapProblems:
    def __init__(self) -> None:
        self.items: list[str] = []

    def add(self, where: str, message: str) -> None:
        if len(self.items) < 25:
            self.items.append(f"{where}: {message}")

    def raise_if_any(self) -> None:
        if self.items:
            raise AppError(400, "MAP_INVALID", "The map was not published. Correct these problems and upload it again.",
                           {"file": self.items})


def parse_map(data: object, zones_by_code: dict[str, Zone]) -> tuple[list[dict], list[float], dict, dict]:
    """Validate an uploaded FeatureCollection. Returns (features, bbox, route_graph, summary).
    Rejects the whole upload on any problem, so a half-understood map is never published."""
    p = MapProblems()
    if not isinstance(data, dict) or data.get("type") != "FeatureCollection" or not isinstance(data.get("features"), list):
        p.add("file", "Not a GeoJSON FeatureCollection.")
        p.raise_if_any()
    raw = data["features"]  # type: ignore[index]
    if not raw:
        p.add("file", "The map has no features.")
    if len(raw) > MAX_FEATURES:
        p.add("file", f"The map has {len(raw)} features; at most {MAX_FEATURES} are accepted.")
    p.raise_if_any()

    features: list[dict] = []
    refs: set[str] = set()
    zone_codes: set[str] = set()
    vertices = 0
    for i, f in enumerate(raw):
        where = f"feature {i + 1}"
        if not isinstance(f, dict) or f.get("type") != "Feature" or not isinstance(f.get("geometry"), dict):
            p.add(where, "not a GeoJSON Feature with a geometry.")
            continue
        props = f.get("properties") or {}
        if not isinstance(props, dict):
            p.add(where, "properties must be an object.")
            continue
        name = props.get("name")
        where = f"feature {i + 1}" + (f" ({name})" if isinstance(name, str) and name else "")
        try:
            kind = K(str(props.get("navi_kind", "")).upper())
        except ValueError:
            p.add(where, f"properties.navi_kind must be one of {', '.join(k.value for k in K)}.")
            continue
        geom = f["geometry"]
        if geom.get("type") not in GEOMETRY_FOR[kind]:
            p.add(where, f"{kind.value} needs a {' or '.join(sorted(GEOMETRY_FOR[kind]))} geometry, not {geom.get('type')}.")
            continue
        try:
            pts = _positions(geom)
            if not pts or any(len(c) < 2 or not all(math.isfinite(float(v)) for v in c[:2]) for c in pts):
                raise ValueError("coordinates are missing or not numbers")
            if any(not (-180 <= c[0] <= 180 and -90 <= c[1] <= 90) for c in pts):
                raise ValueError("coordinates must be longitude, latitude in WGS 84 (EPSG:4326)")
            clean = {"type": geom["type"], "coordinates": _round([[c[0], c[1]] for c in pts] if geom["type"] == "LineString"
                                                                else _strip_z(geom["coordinates"]))}
            g = shape(clean)
            if g.is_empty:
                raise ValueError("geometry is empty")
            if kind in (K.AREA, K.ZONE) and not g.is_valid:
                raise ValueError(f"invalid outline ({explain_validity(g)})")
            if kind == K.PATH and len({tuple(c) for c in clean["coordinates"]}) < 2:
                raise ValueError("a path needs at least two different points")
        except (ValueError, TypeError, IndexError) as exc:
            p.add(where, str(exc))
            continue
        vertices += len(pts)

        name = name.strip()[:200] if isinstance(name, str) and name.strip() else None
        ref = props.get("ref")
        ref = str(ref).strip() if ref is not None and str(ref).strip() else None
        zone_id = None
        if kind == K.PATH:
            if not ref or len(ref) > 64 or not all(ch.isalnum() or ch in "_.-" for ch in ref):
                p.add(where, "a PATH needs properties.ref: up to 64 letters, digits, '_', '.' or '-'.")
                continue
            if ref in refs:
                p.add(where, f"ref '{ref}' is used by more than one path.")
                continue
            refs.add(ref)
        if kind in (K.EMERGENCY_EXIT, K.ASSEMBLY_POINT) and not name:
            p.add(where, f"{kind.value} needs properties.name.")
            continue
        if kind == K.ZONE:
            code = str(props.get("zone_code", "")).strip().upper()
            zone = zones_by_code.get(code)
            if zone is None:
                p.add(where, f"zone_code '{code}' is not an active zone of this site. Create the zone first.")
                continue
            if code in zone_codes:
                p.add(where, f"zone '{code}' has more than one boundary.")
                continue
            zone_codes.add(code)
            zone_id = zone.id
            name = name or zone.name
        extra = {k: v for k, v in props.items() if k not in RESERVED}
        if len(json.dumps(extra, default=str)) > MAX_PROPERTIES_CHARS:
            p.add(where, f"other properties exceed {MAX_PROPERTIES_CHARS} characters.")
            continue
        features.append({"kind": kind, "ref": ref if kind == K.PATH else None, "name": name, "zone_id": zone_id,
                         "geometry": clean, "properties": json.loads(json.dumps(extra, default=str)), "_shape": g})
    if vertices > MAX_VERTICES:
        p.add("file", f"The map has {vertices} points; at most {MAX_VERTICES} are accepted.")
    p.raise_if_any()

    minx = min(f["_shape"].bounds[0] for f in features)
    miny = min(f["_shape"].bounds[1] for f in features)
    maxx = max(f["_shape"].bounds[2] for f in features)
    maxy = max(f["_shape"].bounds[3] for f in features)
    zones = [(f["zone_id"], prep(f["_shape"]), zones_by_code_restricted(zones_by_code, f["zone_id"]))
             for f in features if f["kind"] == K.ZONE]
    graph, networks = build_route_graph([f for f in features if f["kind"] == K.PATH], zones)

    counts = {k.value: sum(1 for f in features if f["kind"] == k) for k in K}
    warnings: list[str] = []
    if counts[K.PATH.value] == 0:
        warnings.append("The map has no PATH features, so the app cannot show routes.")
    if networks > 1:
        warnings.append(f"The paths form {networks} separate networks; routes cannot be found between them. "
                        "Paths join only where they share an exact point.")
    bounded = {f["zone_id"] for f in features if f["kind"] == K.ZONE}
    for z in zones_by_code.values():
        if z.is_restricted and z.id not in bounded:
            warnings.append(f"Restricted zone {z.code} has no boundary on this map, so the app cannot warn "
                            "someone who is inside it by GPS.")
    summary = {"features": counts, "path_nodes": len(graph["nodes"]), "path_edges": len(graph["edges"]),
               "path_networks": networks, "warnings": warnings}
    for f in features:
        f.pop("_shape")
    return features, [minx, miny, maxx, maxy], graph, summary


def _strip_z(coords):
    if coords and isinstance(coords[0], (int, float)):
        return [coords[0], coords[1]]
    return [_strip_z(c) for c in coords]


def zones_by_code_restricted(zones_by_code: dict[str, Zone], zone_id) -> bool:
    return any(z.id == zone_id and z.is_restricted for z in zones_by_code.values())


def build_route_graph(paths: list[dict], zones: list[tuple]) -> tuple[dict, int]:
    """Nodes are distinct path vertices; edges join consecutive vertices of a path. Each edge carries
    the zone its midpoint lies in (a restricted zone wins), so the app can avoid restricted zones."""
    index: dict[tuple[float, float], int] = {}
    nodes: list[list[float]] = []
    edges: list[list] = []

    def node(c) -> int:
        key = (c[0], c[1])
        if key not in index:
            index[key] = len(nodes)
            nodes.append([c[0], c[1]])
        return index[key]

    for f in paths:
        coords = f["geometry"]["coordinates"]
        for a, b in zip(coords, coords[1:]):
            if a == b:
                continue
            mid = Point((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
            hits = [(restricted, zid) for zid, pz, restricted in zones if pz.contains(mid)]
            hits.sort(key=lambda h: not h[0])
            zone_id = str(hits[0][1]) if hits else None
            edges.append([node(a), node(b), round(haversine_m(a, b), 2), f["ref"], zone_id])

    parent = list(range(len(nodes)))

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for a, b, *_ in edges:
        parent[find(a)] = find(b)
    networks = len({find(i) for i in range(len(nodes))})
    return {"nodes": nodes, "edges": edges}, networks


# --- reading -------------------------------------------------------------------------------------

async def current_map(db: AsyncSession, site_id: uuid.UUID) -> SiteMap | None:
    return await db.scalar(select(SiteMap).where(SiteMap.site_id == site_id).order_by(SiteMap.version.desc()).limit(1))


async def site_for_viewer(db: AsyncSession, user: User, site_id: uuid.UUID) -> Site:
    """Workers see the sites they are assigned to; supervisors, safety officers and administrators
    see every site of their organisation."""
    site = await db.get(Site, site_id)
    if site is None or site.organisation_id != user.organisation_id or site.status != RecordStatus.ACTIVE:
        raise not_found("Site")
    if user.role == Role.WORKER:
        ok = await db.scalar(select(WorkerSiteAssignment.id).where(
            WorkerSiteAssignment.user_id == user.id, WorkerSiteAssignment.site_id == site.id))
        if ok is None:
            raise not_found("Site")
    return site


async def block_outs(db: AsyncSession, site_id: uuid.UUID, include_cleared: bool = False) -> list[RouteBlockOut]:
    q = select(RouteBlock).where(RouteBlock.site_id == site_id)
    if not include_cleared:
        q = q.where(RouteBlock.cleared_at.is_(None))
    blocks = list(await db.scalars(q.order_by(RouteBlock.blocked_at.desc())))
    ids = {b.blocked_by_id for b in blocks} | {b.cleared_by_id for b in blocks if b.cleared_by_id}
    names = {u.id: u.full_name for u in await db.scalars(select(User).where(User.id.in_(ids)))} if ids else {}
    return [RouteBlockOut(id=b.id, path_ref=b.path_ref, reason=b.reason, blocked_by=names.get(b.blocked_by_id, ""),
                          blocked_at=b.blocked_at, cleared_by=names.get(b.cleared_by_id) if b.cleared_by_id else None,
                          cleared_at=b.cleared_at, clear_note=b.clear_note) for b in blocks]


def map_detail(m: SiteMap, features: list[MapFeature]) -> SiteMapDetailOut:
    return SiteMapDetailOut(
        id=m.id, site_id=m.site_id, version=m.version, name=m.name, note=m.note, bbox=m.bbox, summary=m.summary,
        published_at=m.published_at, route_graph=m.route_graph,
        features=[MapFeatureOut.model_validate(f) for f in features],
    )


async def site_bundle(db: AsyncSession, user: User, site_id: uuid.UUID, checkpoint_key: str) -> SiteMapBundle:
    site = await site_for_viewer(db, user, site_id)
    m = await current_map(db, site.id)
    detail = None
    if m is not None:
        feats = list(await db.scalars(select(MapFeature).where(MapFeature.map_id == m.id).order_by(MapFeature.kind)))
        detail = map_detail(m, feats)
    zones = list(await db.scalars(select(Zone).where(Zone.site_id == site.id, Zone.status == RecordStatus.ACTIVE)
                                  .order_by(Zone.code)))
    allowed = set(await db.scalars(select(WorkerZoneAuthorisation.zone_id).where(
        WorkerZoneAuthorisation.user_id == user.id)))
    cps = await db.scalars(select(Checkpoint).where(Checkpoint.site_id == site.id,
                                                    Checkpoint.status == RecordStatus.ACTIVE).order_by(Checkpoint.code))
    assets = await db.scalars(select(Asset).where(Asset.site_id == site.id, Asset.status == RecordStatus.ACTIVE)
                              .order_by(Asset.code))
    return SiteMapBundle(
        site=SiteRef.model_validate(site),
        map=detail,
        zones=[SiteZoneOut(id=z.id, code=z.code, name=z.name, is_restricted=z.is_restricted,
                           authorised=(not z.is_restricted) or z.id in allowed) for z in zones],
        checkpoints=[CheckpointOut(id=c.id, code=c.code, name=c.name, description=c.description, zone_id=c.zone_id,
                                   latitude=c.latitude, longitude=c.longitude,
                                   token_sha256=token_sha256(checkpoint_key, c.id, c.token_version)) for c in cps],
        assets=[AssetOut.model_validate(a) for a in assets],
        route_blocks=await block_outs(db, site.id),
        generated_at=datetime.now(UTC),
    )


async def next_map_version(db: AsyncSession, site_id: uuid.UUID) -> int:
    return (await db.scalar(select(func.max(SiteMap.version)).where(SiteMap.site_id == site_id)) or 0) + 1
