import type { SiteMapBundle } from '@/api/types';
import {
  circlePolygon,
  confidenceOf,
  distanceM,
  findRoute,
  landmarksAlong,
  isStale,
  offsetM,
  parseCheckpointCode,
  pdrStep,
  pdrUncertaintyM,
  pointInGeometry,
  routeSteps,
  type Fix,
  type RouteGraph,
} from '@/domain/geo';
import { checkScannedCode } from '@/services/positioning';

jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  // Test double: a recognisable "hash" so the comparison logic can be checked without native code.
  digestStringAsync: jest.fn(async (_alg: string, s: string) => `hash(${s})`),
  randomUUID: jest.fn(),
}));
jest.mock('expo-location', () => ({}));
jest.mock('@/database/repositories', () => ({ meta: {}, outbox: {} }));
jest.mock('@/api/queryClient', () => ({ queryClient: {} }));
jest.mock('@/services/synchronization/syncEngine', () => ({ syncNow: jest.fn() }));

// Made-up coordinates for tests only.
const O: [number, number] = [10, 20];
const at = (east: number, north: number) => offsetM(O, east, north);

/**
 *  A ── P1 ── B ── P2 ── C
 *  │                     │
 *  P3 ───── D ─── P4 ────┘     (the long way round, through zone Z)
 */
function graph(): RouteGraph {
  const A = at(0, 0), B = at(100, 0), C = at(200, 0), D = at(100, -100);
  return {
    nodes: [A, B, C, D],
    edges: [
      [0, 1, 100, 'P1', null],
      [1, 2, 100, 'P2', null],
      [0, 3, 141, 'P3', null],
      [3, 2, 141, 'P4', 'Z'],
    ],
  };
}
const none = { blockedRefs: new Set<string>(), forbiddenZones: new Set<string>() };

describe('routes', () => {
  it('takes the shortest published path', () => {
    const r = findRoute(graph(), at(2, 1), at(199, 0), none);
    expect(r).toMatchObject({ ok: true, pathRefs: ['P1', 'P2'] });
    if (r.ok) expect(r.lengthM).toBe(200);
  });

  it('goes round a blocked path, and says why when it cannot', () => {
    const r = findRoute(graph(), at(0, 0), at(200, 0), { ...none, blockedRefs: new Set(['P2']) });
    expect(r).toMatchObject({ ok: true, pathRefs: ['P3', 'P4'] });
    expect(findRoute(graph(), at(0, 0), at(200, 0), { blockedRefs: new Set(['P2']), forbiddenZones: new Set(['Z']) }))
      .toEqual({ ok: false, reason: 'BLOCKED_AND_RESTRICTED' });
    // Both ways in to C cross zone Z, and nothing is blocked: the zone is the only reason.
    const g = graph();
    g.edges[1] = [1, 2, 100, 'P2', 'Z'];
    expect(findRoute(g, at(0, 0), at(200, 0), { ...none, forbiddenZones: new Set(['Z']) }))
      .toEqual({ ok: false, reason: 'RESTRICTED' });
    expect(findRoute(graph(), at(0, 0), at(200, 0), { ...none, blockedRefs: new Set(['P2', 'P4']) }))
      .toEqual({ ok: false, reason: 'BLOCKED' });
  });

  it('does not invent a start or end far from the mapped paths', () => {
    expect(findRoute(graph(), at(0, 60), at(200, 0), none)).toEqual({ ok: false, reason: 'NO_START' });
    expect(findRoute(graph(), at(0, 0), at(200, 80), none)).toEqual({ ok: false, reason: 'NO_END' });
    const g = { nodes: [...graph().nodes, at(500, 500)], edges: graph().edges };
    expect(findRoute(g, at(0, 0), at(500, 500), none)).toEqual({ ok: false, reason: 'DISCONNECTED' });
  });
});

describe('turn-by-turn directions', () => {
  // An L-shaped route: 100 m north, a right turn, 50 m east, then a slight bend that is not a turn.
  const a = O;
  const b = offsetM(O, 0, 100);
  const c = offsetM(O, 50, 100);
  const d = offsetM(O, 100, 108); // about 9 degrees off east: followed without an instruction

  it('heads off, names real turns after a nearby landmark, and arrives', () => {
    const steps = routeSteps([a, b, c, d], [{ point: offsetM(b, 2, 0), label: 'J1-12' }]);
    expect(steps.map((s) => s.kind)).toEqual(['DEPART', 'TURN', 'ARRIVE']);
    const [dep, turn, arr] = steps as [Extract<(typeof steps)[0], { kind: 'DEPART' }>, Extract<(typeof steps)[0], { kind: 'TURN' }>, Extract<(typeof steps)[0], { kind: 'ARRIVE' }>];
    expect(Math.round(dep.headingDeg)).toBe(0);
    expect(Math.round(dep.distanceM)).toBe(100);
    expect(turn.turn).toBe('RIGHT');
    expect(turn.landmark).toBe('J1-12');
    expect(Math.round(turn.distanceM)).toBe(Math.round(distanceM(b, c) + distanceM(c, d)));
    expect(Math.round(arr.fromStartM)).toBe(Math.round(distanceM(a, b) + distanceM(b, c) + distanceM(c, d)));
  });

  it('turns left the other way and leaves a turn unnamed when no landmark is near', () => {
    const steps = routeSteps([a, b, offsetM(O, -50, 100)]);
    const turn = steps[1]!;
    expect(turn.kind === 'TURN' && turn.turn).toBe('LEFT');
    expect(turn.kind === 'TURN' && turn.landmark).toBeNull();
  });

  it('lists landmarks on the route in the order they are passed', () => {
    const along = landmarksAlong([a, b, c], [
      { point: c, label: 'last' },
      { point: offsetM(O, 200, 0), label: 'off the route' },
      { point: b, label: 'middle' },
    ]);
    expect(along.map((l) => l.label)).toEqual(['middle', 'last']);
    expect(Math.round(along[0]!.fromStartM)).toBe(100);
  });
});

describe('positions', () => {
  const fix = (over: Partial<Fix>): Fix => ({
    source: 'GPS', latitude: 20, longitude: 10, accuracyM: 8, recordedAt: new Date(0).toISOString(), ...over,
  });

  it('rates GPS by its reported accuracy and checkpoints by time since the scan', () => {
    expect(confidenceOf(fix({ accuracyM: 8 }), 0)).toBe('HIGH');
    expect(confidenceOf(fix({ accuracyM: 25 }), 0)).toBe('MEDIUM');
    expect(confidenceOf(fix({ accuracyM: 80 }), 0)).toBe('LOW');
    const cp = fix({ source: 'CHECKPOINT' });
    expect(confidenceOf(cp, 60_000)).toBe('HIGH');
    expect(confidenceOf(cp, 10 * 60_000)).toBe('MEDIUM');
    expect(confidenceOf(cp, 20 * 60_000)).toBe('LOW');
    expect(confidenceOf(fix({ source: 'PDR' }), 0)).toBe('LOW');
  });

  it('marks old positions as out of date', () => {
    expect(isStale(fix({}), 60_000)).toBe(false);
    expect(isStale(fix({}), 3 * 60_000)).toBe(true);
    expect(isStale(fix({ source: 'CHECKPOINT' }), 29 * 60_000)).toBe(false);
    expect(isStale(fix({ source: 'CHECKPOINT' }), 31 * 60_000)).toBe(true);
  });

  it('measures distances and draws uncertainty circles of the right size', () => {
    expect(distanceM(O, at(300, 400))).toBeCloseTo(500, 0);
    const ring = circlePolygon(O, 50)[0]!;
    for (const p of ring) expect(distanceM(O, p as [number, number])).toBeCloseTo(50, 0);
  });

  it('knows when a point is inside a zone, respecting holes', () => {
    const outer = [at(-50, -50), at(50, -50), at(50, 50), at(-50, 50), at(-50, -50)];
    const hole = [at(-10, -10), at(10, -10), at(10, 10), at(-10, 10), at(-10, -10)];
    const g = { type: 'Polygon' as const, coordinates: [outer, hole] };
    expect(pointInGeometry(at(30, 30), g)).toBe(true);
    expect(pointInGeometry(at(0, 0), g)).toBe(false);
    expect(pointInGeometry(at(80, 0), g)).toBe(false);
    expect(pointInGeometry(at(30, 30), { type: 'MultiPolygon', coordinates: [[outer]] })).toBe(true);
  });

  it('moves the step estimate in the compass direction and grows its uncertainty', () => {
    const north = pdrStep(O, 10, 0);
    expect(distanceM(O, north)).toBeCloseTo(7, 1);
    expect(north[1]).toBeGreaterThan(O[1]);
    const east = pdrStep(O, 10, 90);
    expect(east[0]).toBeGreaterThan(O[0]);
    expect(pdrUncertaintyM(5, 100)).toBe(20);
  });
});

describe('checkpoint codes', () => {
  const id = '3f2b8c1e-0a4d-4c6b-9e7f-1a2b3c4d5e6f';
  const token = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';

  it('accepts only the NAVI-SYNC checkpoint format', () => {
    expect(parseCheckpointCode(`NAVISYNC-CP:1:${id}:${token}`)).toEqual({ checkpointId: id, token });
    expect(parseCheckpointCode(`https://example.test/${id}`)).toBeNull();
    expect(parseCheckpointCode(`NAVISYNC-CP:2:${id}:${token}`)).toBeNull();
    expect(parseCheckpointCode(`NAVISYNC-CP:1:not-a-uuid:${token}`)).toBeNull();
  });

  const bundle = {
    site: { id: 's1', code: 'S1', name: 'Site one', timezone: 'UTC' },
    checkpoints: [{ id, code: 'CP-1', name: 'Shaft', description: null, zone_id: null, latitude: 20, longitude: 10, token_sha256: `hash(${token})` }],
  } as unknown as SiteMapBundle;

  it('recognises a genuine code offline from the downloaded hash, and rejects replaced or unknown ones', async () => {
    await expect(checkScannedCode(`NAVISYNC-CP:1:${id}:${token}`, [bundle])).resolves.toMatchObject({ ok: true, siteId: 's1' });
    await expect(checkScannedCode(`NAVISYNC-CP:1:${id}:${'z'.repeat(32)}`, [bundle])).resolves.toMatchObject({
      ok: false, title: 'Code no longer valid',
    });
    await expect(checkScannedCode(`NAVISYNC-CP:1:${id.replace('3f', '4f')}:${token}`, [bundle])).resolves.toMatchObject({
      ok: false, title: 'Checkpoint not recognised',
    });
    await expect(checkScannedCode('hello', [bundle])).resolves.toMatchObject({ ok: false, title: 'Not a checkpoint code' });
  });
});
