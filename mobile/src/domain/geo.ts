/**
 * Positions, zones and routes. Pure functions only, so they can be tested without a device.
 *
 * Every position says where it came from, when, and how uncertain it is. Nothing here invents a
 * position: with no source there is no position.
 */
import type { Geometry, Position as GeoPosition } from 'geojson';

export type FixSource = 'GPS' | 'CHECKPOINT' | 'PDR';
export type Confidence = 'HIGH' | 'MEDIUM' | 'LOW';

export type Fix = {
  source: FixSource;
  latitude: number;
  longitude: number;
  accuracyM: number; // radius within which the true position probably lies
  recordedAt: string; // when the device obtained it
  checkpointId?: string;
  label?: string; // e.g. the checkpoint's name
};

// Thresholds are deliberately conservative. They are not calibrated for any particular site.
export const GPS_STALE_AFTER_MS = 2 * 60_000;
export const CHECKPOINT_STALE_AFTER_MS = 30 * 60_000;
export const CHECKPOINT_ACCURACY_M = 5; // the code is fixed to a surveyed point; the worker stands near it

export function ageMs(fix: Fix, now: number = Date.now()): number {
  return Math.max(0, now - Date.parse(fix.recordedAt));
}

export function isStale(fix: Fix, now: number = Date.now()): boolean {
  const age = ageMs(fix, now);
  if (fix.source === 'GPS') return age > GPS_STALE_AFTER_MS;
  if (fix.source === 'CHECKPOINT') return age > CHECKPOINT_STALE_AFTER_MS;
  return false; // PDR is only computed live and labelled experimental
}

/** How far to trust a fix. Checkpoints decay with time since the scan; GPS follows its reported accuracy. */
export function confidenceOf(fix: Fix, now: number = Date.now()): Confidence {
  if (fix.source === 'PDR') return 'LOW';
  if (fix.source === 'CHECKPOINT') {
    const min = ageMs(fix, now) / 60_000;
    return min < 5 ? 'HIGH' : min < 15 ? 'MEDIUM' : 'LOW';
  }
  return fix.accuracyM <= 10 ? 'HIGH' : fix.accuracyM <= 30 ? 'MEDIUM' : 'LOW';
}

// --- distances ---------------------------------------------------------------------------------

const R = 6_371_008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export function distanceM(a: [number, number], b: [number, number]): number {
  const [lon1, lat1, lon2, lat2] = [rad(a[0]), rad(a[1]), rad(b[0]), rad(b[1])];
  const h = Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Move a point by metres east and north (small distances). */
export function offsetM(p: [number, number], eastM: number, northM: number): [number, number] {
  const dLat = northM / R;
  const dLon = eastM / (R * Math.cos(rad(p[1])));
  return [p[0] + (dLon * 180) / Math.PI, p[1] + (dLat * 180) / Math.PI];
}

/** A polygon approximating a circle, for drawing an uncertainty radius. */
export function circlePolygon(center: [number, number], radiusM: number, steps = 48): GeoPosition[][] {
  const ring: GeoPosition[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    ring.push(offsetM(center, radiusM * Math.sin(a), radiusM * Math.cos(a)));
  }
  return [ring];
}

// --- zones -------------------------------------------------------------------------------------

function inRing(p: [number, number], ring: GeoPosition[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as [number, number];
    const [xj, yj] = ring[j] as [number, number];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Whether a point lies inside a Polygon or MultiPolygon (holes respected). */
export function pointInGeometry(p: [number, number], g: Geometry): boolean {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  return polys.some((rings) => rings.length > 0 && inRing(p, rings[0]!) && !rings.slice(1).some((h) => inRing(p, h)));
}

// --- routes ------------------------------------------------------------------------------------

/** [from, to, length_m, path_ref, zone_id | null] as published by the server. */
export type Edge = [number, number, number, string, string | null];
export type RouteGraph = { nodes: number[][]; edges: unknown[][] };

export type RouteLimits = { blockedRefs: Set<string>; forbiddenZones: Set<string> };

export type RouteResult =
  | { ok: true; coordinates: [number, number][]; lengthM: number; pathRefs: string[] }
  | { ok: false; reason: 'NO_START' | 'NO_END' | 'BLOCKED' | 'RESTRICTED' | 'BLOCKED_AND_RESTRICTED' | 'DISCONNECTED' };

/** Nearest network node to a point, if it is within maxM metres. */
export function nearestNode(graph: RouteGraph, p: [number, number], maxM: number): number | null {
  let best: number | null = null;
  let bestD = Infinity;
  graph.nodes.forEach((n, i) => {
    const d = distanceM(p, [n[0]!, n[1]!]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return bestD <= maxM ? best : null;
}

function dijkstra(graph: RouteGraph, from: number, to: number, usable: (e: Edge) => boolean) {
  const adj: [number, number, Edge][][] = graph.nodes.map(() => []);
  for (const raw of graph.edges) {
    const e = raw as Edge;
    if (!usable(e)) continue;
    adj[e[0]]!.push([e[1], e[2], e]);
    adj[e[1]]!.push([e[0], e[2], e]);
  }
  const dist = new Float64Array(graph.nodes.length).fill(Infinity);
  const prev: ([number, Edge] | null)[] = graph.nodes.map(() => null);
  dist[from] = 0;
  // Binary heap of [distance, node].
  const heap: [number, number][] = [[0, from]];
  const push = (x: [number, number]) => {
    heap.push(x);
    let i = heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent]![0] <= heap[i]![0]) break;
      [heap[parent], heap[i]] = [heap[i]!, heap[parent]!];
      i = parent;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l;
        if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i]!, heap[m]!];
        i = m;
      }
    }
    return top;
  };
  while (heap.length) {
    const [d, u] = pop();
    if (u === to) break;
    if (d > dist[u]!) continue;
    for (const [v, w, e] of adj[u]!) {
      if (d + w < dist[v]!) {
        dist[v] = d + w;
        prev[v] = [u, e];
        push([d + w, v]);
      }
    }
  }
  if (!Number.isFinite(dist[to]!)) return null;
  const nodes = [to];
  const refs: string[] = [];
  for (let at = to; prev[at]; at = prev[at]![0]) {
    nodes.unshift(prev[at]![0]);
    const ref = prev[at]![1][3];
    if (refs[0] !== ref) refs.unshift(ref);
  }
  return { nodes, refs, lengthM: dist[to]! };
}

/**
 * Shortest route along the published paths that avoids blocked paths and restricted zones the
 * worker is not authorised for. When there is no such route, says which limit is the reason.
 */
export function findRoute(
  graph: RouteGraph,
  start: [number, number],
  end: [number, number],
  limits: RouteLimits,
  snapM = { start: 25, end: 50 },
): RouteResult {
  const a = nearestNode(graph, start, snapM.start);
  if (a === null) return { ok: false, reason: 'NO_START' };
  const b = nearestNode(graph, end, snapM.end);
  if (b === null) return { ok: false, reason: 'NO_END' };
  const allowed = (e: Edge) => !limits.blockedRefs.has(e[3]) && !(e[4] && limits.forbiddenZones.has(e[4]));
  const found = dijkstra(graph, a, b, allowed);
  if (found) {
    return {
      ok: true,
      coordinates: found.nodes.map((i) => [graph.nodes[i]![0]!, graph.nodes[i]![1]!]),
      lengthM: found.lengthM,
      pathRefs: found.refs,
    };
  }
  // Explain why: try again without each limit.
  const withoutBlocks = !!dijkstra(graph, a, b, (e) => !(e[4] && limits.forbiddenZones.has(e[4])));
  const withoutZones = !!dijkstra(graph, a, b, (e) => !limits.blockedRefs.has(e[3]));
  if (withoutBlocks && withoutZones) return { ok: false, reason: 'BLOCKED_AND_RESTRICTED' };
  if (withoutBlocks) return { ok: false, reason: 'BLOCKED' };
  if (withoutZones) return { ok: false, reason: 'RESTRICTED' };
  if (dijkstra(graph, a, b, () => true)) return { ok: false, reason: 'BLOCKED_AND_RESTRICTED' };
  return { ok: false, reason: 'DISCONNECTED' };
}

export const ROUTE_FAILURE: Record<Exclude<RouteResult, { ok: true }>['reason'], string> = {
  NO_START: 'Your position is not close enough to a mapped path. Scan a checkpoint near a path and try again.',
  NO_END: 'This destination is not close to any mapped path.',
  BLOCKED: 'Every route to this destination passes a path that has been reported blocked. Ask your supervisor.',
  RESTRICTED: 'The only routes pass through restricted zones you are not authorised to enter.',
  BLOCKED_AND_RESTRICTED:
    'Every route either passes a path reported blocked or goes through a restricted zone you are not authorised to enter. Ask your supervisor.',
  DISCONNECTED: 'The published paths do not connect your position to this destination.',
};

// --- turn-by-turn directions -------------------------------------------------------------------

/** Compass bearing from a to b in degrees (0 = north, 90 = east). */
export function bearingDeg(a: [number, number], b: [number, number]): number {
  const [lon1, lat1, lon2, lat2] = [rad(a[0]), rad(a[1]), rad(b[0]), rad(b[1])];
  const y = Math.sin(lon2 - lon1) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'] as const;
export const compassWord = (deg: number) => COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]!;

export type Turn = 'SLIGHT_LEFT' | 'LEFT' | 'SHARP_LEFT' | 'SLIGHT_RIGHT' | 'RIGHT' | 'SHARP_RIGHT' | 'U_TURN';
export type RouteStep =
  | { kind: 'DEPART'; headingDeg: number; distanceM: number }
  | { kind: 'TURN'; turn: Turn; at: [number, number]; landmark: string | null; distanceM: number; fromStartM: number }
  | { kind: 'ARRIVE'; at: [number, number]; fromStartM: number };
export type Landmark = { point: [number, number]; label: string };

/** Bends smaller than this are followed without an instruction (paths are drawn with gentle curves). */
export const TURN_THRESHOLD_DEG = 30;
/** A landmark (e.g. a checkpoint) names a turn when it is this close to the turn. */
export const LANDMARK_NEAR_M = 8;

function turnOf(delta: number): Turn {
  const a = Math.abs(delta);
  const side = delta < 0 ? 'LEFT' : 'RIGHT';
  if (a >= 160) return 'U_TURN';
  if (a < 55) return `SLIGHT_${side}`;
  if (a < 125) return side;
  return `SHARP_${side}`;
}

const nearestLandmark = (p: [number, number], landmarks: Landmark[]) => {
  let best: Landmark | null = null;
  let bestD = LANDMARK_NEAR_M;
  for (const l of landmarks) {
    const d = distanceM(p, l.point);
    if (d <= bestD) {
      best = l;
      bestD = d;
    }
  }
  return best?.label ?? null;
};

/**
 * Turn-by-turn steps along a route's coordinates: where to head, each real turn (named after a nearby
 * landmark when there is one) with the distance to walk after it, and the arrival. Distances come from
 * the published drawing only.
 */
export function routeSteps(coords: [number, number][], landmarks: Landmark[] = []): RouteStep[] {
  const pts = coords.filter((p, i) => i === 0 || distanceM(p, coords[i - 1]!) > 0.01);
  if (pts.length < 2) return pts.length ? [{ kind: 'ARRIVE', at: pts[0]!, fromStartM: 0 }] : [];
  const steps: RouteStep[] = [];
  let fromStart = 0;
  let legStart = 0; // index into steps of the step whose distance is being accumulated
  steps.push({ kind: 'DEPART', headingDeg: bearingDeg(pts[0]!, pts[1]!), distanceM: 0 });
  for (let i = 0; i < pts.length - 1; i++) {
    const seg = distanceM(pts[i]!, pts[i + 1]!);
    if (i > 0) {
      let delta = bearingDeg(pts[i]!, pts[i + 1]!) - bearingDeg(pts[i - 1]!, pts[i]!);
      delta = ((delta + 540) % 360) - 180;
      if (Math.abs(delta) >= TURN_THRESHOLD_DEG) {
        steps.push({ kind: 'TURN', turn: turnOf(delta), at: pts[i]!, landmark: nearestLandmark(pts[i]!, landmarks), distanceM: 0, fromStartM: fromStart });
        legStart = steps.length - 1;
      }
    }
    const s = steps[legStart]!;
    if (s.kind !== 'ARRIVE') s.distanceM += seg;
    fromStart += seg;
  }
  steps.push({ kind: 'ARRIVE', at: pts[pts.length - 1]!, fromStartM: fromStart });
  return steps;
}

/** Landmarks lying on the route (within LANDMARK_NEAR_M of a route point), in the order they are passed. */
export function landmarksAlong(coords: [number, number][], landmarks: Landmark[]): (Landmark & { fromStartM: number })[] {
  const found: (Landmark & { fromStartM: number })[] = [];
  const seen = new Set<string>();
  let fromStart = 0;
  coords.forEach((p, i) => {
    if (i > 0) fromStart += distanceM(coords[i - 1]!, p);
    for (const l of landmarks) {
      if (!seen.has(l.label) && distanceM(p, l.point) <= LANDMARK_NEAR_M) {
        seen.add(l.label);
        found.push({ ...l, fromStartM: fromStart });
      }
    }
  });
  return found;
}

// --- checkpoint codes --------------------------------------------------------------------------

export type ParsedCheckpointCode = { checkpointId: string; token: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** NAVISYNC-CP:1:<uuid>:<token>. Anything else is not a NAVI-SYNC checkpoint. */
export function parseCheckpointCode(text: string): ParsedCheckpointCode | null {
  const parts = text.trim().split(':');
  if (parts.length !== 4 || parts[0] !== 'NAVISYNC-CP' || parts[1] !== '1') return null;
  const [, , id, token] = parts as [string, string, string, string];
  if (!UUID.test(id) || !/^[A-Za-z0-9_-]{16,128}$/.test(token)) return null;
  return { checkpointId: id.toLowerCase(), token };
}

// --- experimental step-based estimate (PDR) ----------------------------------------------------

export const PDR_STEP_LENGTH_M = 0.7;

/** Advance an estimate by some steps in a compass heading (degrees, 0 = north). */
export function pdrStep(p: [number, number], steps: number, headingDeg: number, stepM = PDR_STEP_LENGTH_M): [number, number] {
  const d = steps * stepM;
  return offsetM(p, d * Math.sin(rad(headingDeg)), d * Math.cos(rad(headingDeg)));
}

/** Uncertainty grows with every metre walked: heading near steel and step length both drift. */
export function pdrUncertaintyM(startAccuracyM: number, walkedM: number): number {
  return startAccuracyM + 0.15 * walkedM;
}
