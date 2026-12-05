import type {
  Chamber,
  ChamberType,
  FacilityFeature,
  LevelId,
  TunnelJunction,
  TunnelSegment,
  Vec3,
  Zone,
  ZoneRisk,
} from "@/types/domain";

export const LEVEL_META: Record<
  LevelId,
  { code: "L1" | "L2" | "L3"; label: string; depthLabel: string; y: number }
> = {
  1: { code: "L1", label: "Level 380", depthLabel: "380 mRL", y: 24 },
  2: { code: "L2", label: "Level 420", depthLabel: "420 mRL", y: 0 },
  3: { code: "L3", label: "Level 460", depthLabel: "460 mRL", y: -24 },
};

// Base 24-junction blueprint template per level (x, z in meters relative to site center)
interface JunctionBlueprint {
  slot: string;
  x: number;
  z: number;
  isPortal?: boolean;
  isRampNode?: boolean;
  isShaftNode?: boolean;
  hasEmergencyPhone?: boolean;
  hasGasSensor?: boolean;
  zoneSlot: number; // 0..5
}

const JUNCTION_TEMPLATE: JunctionBlueprint[] = [
  // Outer Ring Road (12 nodes clockwise starting North-West)
  { slot: "01", x: -56, z: -36, zoneSlot: 0, hasGasSensor: true },
  { slot: "02", x: -22, z: -42, zoneSlot: 0, isPortal: true, hasEmergencyPhone: true },
  { slot: "03", x: 18, z: -42, zoneSlot: 1, hasGasSensor: true },
  { slot: "04", x: 56, z: -34, zoneSlot: 1 },
  { slot: "05", x: 66, z: -12, zoneSlot: 1, hasEmergencyPhone: true },
  { slot: "06", x: 66, z: 14, zoneSlot: 5, isPortal: true, hasGasSensor: true },
  { slot: "07", x: 54, z: 36, zoneSlot: 5 },
  { slot: "08", x: 18, z: 42, zoneSlot: 4, hasEmergencyPhone: true },
  { slot: "09", x: -20, z: 42, zoneSlot: 4, hasGasSensor: true },
  { slot: "10", x: -54, z: 36, zoneSlot: 4 },
  { slot: "11", x: -66, z: 14, zoneSlot: 3, hasEmergencyPhone: true },
  { slot: "12", x: -66, z: -14, zoneSlot: 0, isRampNode: true, hasGasSensor: true },

  // Inner Cross-Tunnel & Shaft Nodes (8 nodes)
  { slot: "13", x: -22, z: -16, zoneSlot: 2, hasGasSensor: true },
  { slot: "14", x: 18, z: -16, zoneSlot: 2 },
  { slot: "15", x: -22, z: 16, zoneSlot: 3, hasEmergencyPhone: true },
  { slot: "16", x: 18, z: 16, zoneSlot: 3, hasGasSensor: true },
  { slot: "17", x: -26, z: 0, zoneSlot: 2, isShaftNode: true, hasEmergencyPhone: true }, // Lift Shaft
  { slot: "18", x: 24, z: 0, zoneSlot: 3, isShaftNode: true, hasGasSensor: true }, // Ventilation Shaft
  { slot: "19", x: 0, z: -16, zoneSlot: 2 },
  { slot: "20", x: 0, z: 16, zoneSlot: 3 },

  // Chamber Spurs & 2 Dead-end Branches (4 nodes)
  { slot: "21", x: -88, z: -14, zoneSlot: 0, hasGasSensor: true }, // West dead-end survey drift
  { slot: "22", x: 88, z: 14, zoneSlot: 5, hasGasSensor: true }, // East dead-end bore branch
  { slot: "23", x: 0, z: -32, zoneSlot: 1 }, // North Refuge spur
  { slot: "24", x: 0, z: 32, zoneSlot: 4 }, // South Workshop spur
];

interface SegmentBlueprint {
  from: string;
  to: string;
  widthType: "main" | "branch";
  hasFan?: boolean;
  hasPipeTray?: boolean;
}

// 30 tunnel segments per level: main ring (12) + 4 cross tunnels (12) + 2 dead-end branches (2) + 4 internal connectors/spurs
const SEGMENT_TEMPLATE: SegmentBlueprint[] = [
  // Main Ring Road (12)
  { from: "01", to: "02", widthType: "main", hasPipeTray: true },
  { from: "02", to: "03", widthType: "main", hasFan: true, hasPipeTray: true },
  { from: "03", to: "04", widthType: "main", hasPipeTray: true },
  { from: "04", to: "05", widthType: "main", hasPipeTray: true },
  { from: "05", to: "06", widthType: "main", hasFan: true, hasPipeTray: true },
  { from: "06", to: "07", widthType: "main", hasPipeTray: true },
  { from: "07", to: "08", widthType: "main", hasPipeTray: true },
  { from: "08", to: "09", widthType: "main", hasFan: true, hasPipeTray: true },
  { from: "09", to: "10", widthType: "main", hasPipeTray: true },
  { from: "10", to: "11", widthType: "main", hasPipeTray: true },
  { from: "11", to: "12", widthType: "main", hasFan: true, hasPipeTray: true },
  { from: "12", to: "01", widthType: "main", hasPipeTray: true },

  // Cross Tunnel 1 (North Horizontal: 12 - 13 - 19 - 14 - 05)
  { from: "12", to: "13", widthType: "main", hasPipeTray: true },
  { from: "13", to: "19", widthType: "main", hasFan: true },
  { from: "19", to: "14", widthType: "main" },
  { from: "14", to: "05", widthType: "main", hasPipeTray: true },

  // Cross Tunnel 2 (South Horizontal: 11 - 15 - 20 - 16 - 06)
  { from: "11", to: "15", widthType: "main", hasPipeTray: true },
  { from: "15", to: "20", widthType: "main" },
  { from: "20", to: "16", widthType: "main", hasFan: true },
  { from: "16", to: "06", widthType: "main", hasPipeTray: true },

  // Cross Tunnel 3 (West Vertical & Lift Shaft: 02 - 13 - 17 - 15 - 09)
  { from: "02", to: "13", widthType: "branch" },
  { from: "13", to: "17", widthType: "branch", hasPipeTray: true },
  { from: "17", to: "15", widthType: "branch", hasPipeTray: true },
  { from: "15", to: "09", widthType: "branch" },

  // Cross Tunnel 4 (East Vertical & Vent Shaft: 03 - 14 - 18 - 16 - 08)
  { from: "03", to: "14", widthType: "branch" },
  { from: "14", to: "18", widthType: "branch", hasFan: true },
  { from: "18", to: "16", widthType: "branch", hasFan: true },
  { from: "16", to: "08", widthType: "branch" },

  // Central Bridge + Spurs + 2 Dead-end Branches
  { from: "17", to: "18", widthType: "branch" },
  { from: "12", to: "21", widthType: "branch", hasPipeTray: true }, // Dead-end West
  { from: "06", to: "22", widthType: "branch", hasPipeTray: true }, // Dead-end East
  { from: "19", to: "23", widthType: "branch" }, // North spur
  { from: "20", to: "24", widthType: "branch" }, // South spur
];

const ZONE_TEMPLATES: Array<{
  code: string;
  name: string;
  riskByLevel: Record<LevelId, ZoneRisk>;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  limit: number;
}> = [
  {
    code: "NW",
    name: "North-West Heading",
    riskByLevel: { 1: "Safe", 2: "Medium", 3: "Medium" },
    bounds: { minX: -94, maxX: -8, minZ: -48, maxZ: -6 },
    limit: 10,
  },
  {
    code: "NE",
    name: "North-East Header",
    riskByLevel: { 1: "Safe", 2: "Safe", 3: "High risk" },
    bounds: { minX: -8, maxX: 74, minZ: -48, maxZ: -6 },
    limit: 10,
  },
  {
    code: "CW",
    name: "Central Lift Core",
    riskByLevel: { 1: "Safe", 2: "Safe", 3: "Safe" },
    bounds: { minX: -40, maxX: 0, minZ: -20, maxZ: 20 },
    limit: 12,
  },
  {
    code: "CE",
    name: "Ventilation Spine",
    riskByLevel: { 1: "Medium", 2: "Safe", 3: "Restricted" },
    bounds: { minX: 0, maxX: 40, minZ: -20, maxZ: 20 },
    limit: 8,
  },
  {
    code: "SW",
    name: "South-West Gallery",
    riskByLevel: { 1: "Safe", 2: "High risk", 3: "Medium" },
    bounds: { minX: -74, maxX: 26, minZ: 6, maxZ: 48 },
    limit: 10,
  },
  {
    code: "SE",
    name: "South-East Bore",
    riskByLevel: { 1: "Medium", 2: "Restricted", 3: "High risk" },
    bounds: { minX: 26, maxX: 94, minZ: 6, maxZ: 48 },
    limit: 8,
  },
];

const CHAMBER_TEMPLATES: Array<{
  type: ChamberType;
  label: string;
  junctionSlot: string;
  offsetX: number;
  offsetZ: number;
  width: number;
  depth: number;
  equipment: Chamber["equipment"];
}> = [
  {
    type: "Control room",
    label: "Control Room",
    junctionSlot: "13",
    offsetX: -12,
    offsetZ: -8,
    width: 14,
    depth: 10,
    equipment: "transformer",
  },
  {
    type: "Pump house",
    label: "Pump House",
    junctionSlot: "04",
    offsetX: 10,
    offsetZ: -8,
    width: 15,
    depth: 11,
    equipment: "pump_unit",
  },
  {
    type: "Storage cavern",
    label: "Storage Cavern",
    junctionSlot: "07",
    offsetX: 12,
    offsetZ: 9,
    width: 18,
    depth: 12,
    equipment: "vehicle",
  },
  {
    type: "Refuge chamber",
    label: "Refuge Chamber",
    junctionSlot: "23",
    offsetX: 0,
    offsetZ: -8,
    width: 14,
    depth: 10,
    equipment: "med_pod",
  },
  {
    type: "Electrical bay",
    label: "Electrical Bay",
    junctionSlot: "10",
    offsetX: -10,
    offsetZ: 8,
    width: 13,
    depth: 10,
    equipment: "transformer",
  },
  {
    type: "Workshop",
    label: "Workshop Cavern",
    junctionSlot: "24",
    offsetX: 0,
    offsetZ: 8,
    width: 17,
    depth: 11,
    equipment: "drill_rig",
  },
];

export interface TunnelNetwork {
  zones: Zone[];
  junctions: TunnelJunction[];
  segments: TunnelSegment[];
  chambers: Chamber[];
  facilities: FacilityFeature[];
  rampHelixPoints: Vec3[];
  adjacency: Record<string, Array<{ toId: string; cost: number; segmentId: string }>>;
  junctionMap: Record<string, TunnelJunction>;
}

function buildNetwork(): TunnelNetwork {
  const zones: Zone[] = [];
  const junctions: TunnelJunction[] = [];
  const segments: TunnelSegment[] = [];
  const chambers: Chamber[] = [];
  const facilities: FacilityFeature[] = [];
  const junctionMap: Record<string, TunnelJunction> = {};

  const levels: LevelId[] = [1, 2, 3];

  for (const level of levels) {
    const y = LEVEL_META[level].y;
    const levelCode = LEVEL_META[level].code;

    // 6 zones per level
    const levelZones: Zone[] = ZONE_TEMPLATES.map((zt, idx) => {
      const z: Zone = {
        id: `Z-${levelCode}-${zt.code}`,
        code: `${levelCode}-${zt.code}`,
        name: `${LEVEL_META[level].label} · ${zt.name}`,
        level,
        risk: zt.riskByLevel[level],
        center: {
          x: (zt.bounds.minX + zt.bounds.maxX) / 2,
          y,
          z: (zt.bounds.minZ + zt.bounds.maxZ) / 2,
        },
        bounds: zt.bounds,
        polygon: [
          [zt.bounds.minX, zt.bounds.minZ],
          [zt.bounds.maxX, zt.bounds.minZ],
          [zt.bounds.maxX, zt.bounds.maxZ],
          [zt.bounds.minX, zt.bounds.maxZ],
        ],
        workerLimit: zt.limit,
      };
      // Keep unused idx silence
      void idx;
      zones.push(z);
      return z;
    });

    // 24 junctions per level
    for (const jb of JUNCTION_TEMPLATE) {
      const id = `J${level}-${jb.slot}`;
      const j: TunnelJunction = {
        id,
        code: id,
        level,
        x: jb.x,
        y,
        z: jb.z,
        isPortal: jb.isPortal,
        isRampNode: jb.isRampNode,
        isShaftNode: jb.isShaftNode,
        hasEmergencyPhone: jb.hasEmergencyPhone,
        hasGasSensor: jb.hasGasSensor,
        gasReadingPpm: jb.hasGasSensor ? (level === 3 && jb.slot === "06" ? 19 : 7 + (Number(jb.slot) % 6)) : undefined,
      };
      junctions.push(j);
      junctionMap[id] = j;
    }

    // Tunnel segments per level
    for (let i = 0; i < SEGMENT_TEMPLATE.length; i++) {
      const sb = SEGMENT_TEMPLATE[i];
      const fromId = `J${level}-${sb.from}`;
      const toId = `J${level}-${sb.to}`;
      const a = junctionMap[fromId];
      const b = junctionMap[toId];
      const dist = Math.hypot(b.x - a.x, b.z - a.z);
      const midX = (a.x + b.x) / 2;
      const midZ = (a.z + b.z) / 2;

      const matchedZone =
        levelZones.find(
          (z) =>
            midX >= z.bounds.minX &&
            midX <= z.bounds.maxX &&
            midZ >= z.bounds.minZ &&
            midZ <= z.bounds.maxZ
        ) ?? levelZones[0];

      segments.push({
        id: `SEG-${levelCode}-${String(i + 1).padStart(2, "0")}`,
        level,
        fromId,
        toId,
        widthType: sb.widthType,
        lengthMeters: Math.round(dist * 2.4), // scaled meters for realistic chainage
        zoneId: matchedZone.id,
        hasFan: sb.hasFan,
        hasPipeTray: sb.hasPipeTray,
        archCount: Math.max(2, Math.floor(dist / 10)),
      });
    }

    // 6 chambers per level
    for (let cIdx = 0; cIdx < CHAMBER_TEMPLATES.length; cIdx++) {
      const ct = CHAMBER_TEMPLATES[cIdx];
      const jId = `J${level}-${ct.junctionSlot}`;
      const j = junctionMap[jId];
      const cx = j.x + ct.offsetX;
      const cz = j.z + ct.offsetZ;
      const matchedZone =
        levelZones.find(
          (z) =>
            cx >= z.bounds.minX &&
            cx <= z.bounds.maxX &&
            cz >= z.bounds.minZ &&
            cz <= z.bounds.maxZ
        ) ?? levelZones[cIdx % levelZones.length];

      chambers.push({
        id: `CH-${levelCode}-${cIdx + 1}`,
        name: `${ct.label} ${levelCode}`,
        type: ct.type,
        level,
        zoneId: matchedZone.id,
        junctionId: jId,
        x: cx,
        y,
        z: cz,
        width: ct.width,
        depth: ct.depth,
        equipment: ct.equipment,
      });
    }

    // Shaft markers per level
    const liftJ = junctionMap[`J${level}-17`];
    const ventJ = junctionMap[`J${level}-18`];
    facilities.push(
      {
        id: `FAC-LIFT-${levelCode}`,
        kind: "lift_shaft",
        name: `Main Lift Shaft (${levelCode})`,
        code: `LS-${levelCode}`,
        level,
        junctionId: liftJ.id,
        x: liftJ.x,
        y,
        z: liftJ.z,
      },
      {
        id: `FAC-VENT-${levelCode}`,
        kind: "vent_shaft",
        name: `Ventilation Shaft (${levelCode})`,
        code: `VS-${levelCode}`,
        level,
        junctionId: ventJ.id,
        x: ventJ.x,
        y,
        z: ventJ.z,
      }
    );
  }

  // Spiral Ramp connecting L1 (J1-12) -> L2 (J2-12) -> L3 (J3-12)
  segments.push(
    {
      id: "SEG-RAMP-1-2",
      level: 1,
      fromId: "J1-12",
      toId: "J2-12",
      widthType: "ramp",
      lengthMeters: 140,
      zoneId: "Z-L1-NW",
      hasPipeTray: true,
      archCount: 8,
    },
    {
      id: "SEG-RAMP-2-3",
      level: 2,
      fromId: "J2-12",
      toId: "J3-12",
      widthType: "ramp",
      lengthMeters: 140,
      zoneId: "Z-L2-NW",
      hasPipeTray: true,
      archCount: 8,
    },
    // Lift Shaft vertical connections so pathfinding can transition across levels cleanly
    {
      id: "SEG-LIFT-1-2",
      level: 1,
      fromId: "J1-17",
      toId: "J2-17",
      widthType: "ramp",
      lengthMeters: 40,
      zoneId: "Z-L1-CW",
      archCount: 3,
    },
    {
      id: "SEG-LIFT-2-3",
      level: 2,
      fromId: "J2-17",
      toId: "J3-17",
      widthType: "ramp",
      lengthMeters: 40,
      zoneId: "Z-L2-CW",
      archCount: 3,
    }
  );

  // Spiral helix visualization points centered around (-78, y, -14) looping down
  const rampHelixPoints: Vec3[] = [];
  const steps = 44;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const angle = Math.PI * 0.25 + t * Math.PI * 3.2;
    const radius = 12;
    const cx = -76;
    const cz = -14;
    const y = LEVEL_META[1].y - t * (LEVEL_META[1].y - LEVEL_META[3].y);
    rampHelixPoints.push({
      x: cx + Math.cos(angle) * radius,
      y,
      z: cz + Math.sin(angle) * radius,
    });
  }

  // 4 Exits total across the underground network
  const exitDefs: Array<{ id: string; code: string; name: string; level: LevelId; slot: string }> = [
    { id: "EX-01", code: "EX-01", name: "North Decline Portal", level: 1, slot: "02" },
    { id: "EX-02", code: "EX-02", name: "East Service Portal", level: 1, slot: "06" },
    { id: "EX-03", code: "EX-03", name: "West Shaft Surface Egress", level: 2, slot: "17" },
    { id: "EX-04", code: "EX-04", name: "South Ventilation Adit", level: 3, slot: "08" },
  ];
  for (const ex of exitDefs) {
    const j = junctionMap[`J${ex.level}-${ex.slot}`];
    facilities.push({
      id: ex.id,
      kind: "exit",
      name: ex.name,
      code: ex.code,
      level: ex.level,
      junctionId: j.id,
      x: j.x,
      y: j.y,
      z: j.z,
    });
  }

  // 2 Assembly Points
  const assemblyDefs: Array<{ id: string; code: string; name: string; level: LevelId; slot: string }> = [
    { id: "AP-A", code: "AP-A", name: "Assembly Point A (North Portal)", level: 1, slot: "02" },
    { id: "AP-B", code: "AP-B", name: "Assembly Point B (Central Refuge)", level: 2, slot: "23" },
  ];
  for (const ap of assemblyDefs) {
    const j = junctionMap[`J${ap.level}-${ap.slot}`];
    facilities.push({
      id: ap.id,
      kind: "assembly",
      name: ap.name,
      code: ap.code,
      level: ap.level,
      junctionId: j.id,
      x: j.x + (ap.id === "AP-A" ? 0 : 0),
      y: j.y,
      z: j.z + (ap.id === "AP-A" ? -6 : -4),
    });
  }

  // 3 Medical Bays (1 per level)
  const medDefs: Array<{ id: string; code: string; name: string; level: LevelId; slot: string }> = [
    { id: "MB-380", code: "MB-1", name: "Medical Bay L1 (380 mRL)", level: 1, slot: "23" },
    { id: "MB-420", code: "MB-2", name: "Medical Bay L2 (420 mRL)", level: 2, slot: "15" },
    { id: "MB-460", code: "MB-3", name: "Medical Bay L3 (460 mRL)", level: 3, slot: "13" },
  ];
  for (const mb of medDefs) {
    const j = junctionMap[`J${mb.level}-${mb.slot}`];
    facilities.push({
      id: mb.id,
      kind: "medical",
      name: mb.name,
      code: mb.code,
      level: mb.level,
      junctionId: j.id,
      x: j.x + 5,
      y: j.y,
      z: j.z - 5,
    });
  }

  // Build adjacency graph for Dijkstra/BFS routing
  const adjacency: TunnelNetwork["adjacency"] = {};
  for (const j of junctions) {
    adjacency[j.id] = [];
  }
  for (const seg of segments) {
    const a = junctionMap[seg.fromId];
    const b = junctionMap[seg.toId];
    if (!a || !b) continue;
    const dist = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    adjacency[seg.fromId].push({ toId: seg.toId, cost: dist, segmentId: seg.id });
    adjacency[seg.toId].push({ toId: seg.fromId, cost: dist, segmentId: seg.id });
  }

  return {
    zones,
    junctions,
    segments,
    chambers,
    facilities,
    rampHelixPoints,
    adjacency,
    junctionMap,
  };
}

export const TUNNEL_NETWORK: TunnelNetwork = buildNetwork();

export function findShortestPath(startJunctionId: string, goalJunctionId: string): string[] {
  if (startJunctionId === goalJunctionId) return [startJunctionId];
  const adj = TUNNEL_NETWORK.adjacency;
  if (!adj[startJunctionId] || !adj[goalJunctionId]) return [startJunctionId];

  const dist: Record<string, number> = { [startJunctionId]: 0 };
  const prev: Record<string, string | null> = { [startJunctionId]: null };
  const unvisited = new Set<string>(Object.keys(adj));

  while (unvisited.size > 0) {
    let curr: string | null = null;
    let best = Infinity;
    for (const id of unvisited) {
      const d = dist[id] ?? Infinity;
      if (d < best) {
        best = d;
        curr = id;
      }
    }
    if (!curr || best === Infinity) break;
    if (curr === goalJunctionId) break;
    unvisited.delete(curr);

    for (const edge of adj[curr]) {
      if (!unvisited.has(edge.toId)) continue;
      const alt = best + edge.cost;
      if (alt < (dist[edge.toId] ?? Infinity)) {
        dist[edge.toId] = alt;
        prev[edge.toId] = curr;
      }
    }
  }

  const path: string[] = [];
  let step: string | null = goalJunctionId;
  while (step) {
    path.unshift(step);
    step = prev[step] ?? null;
  }
  return path.length > 0 && path[0] === startJunctionId ? path : [startJunctionId];
}

export function findNearestFacility(
  fromJunctionId: string,
  kind: "exit" | "medical" | "assembly"
): { facility: FacilityFeature; path: string[]; distanceMeters: number } {
  const candidates = TUNNEL_NETWORK.facilities.filter((f) => f.kind === kind);
  let best = candidates[0];
  let bestPath: string[] = [fromJunctionId];
  let bestDist = Infinity;

  for (const cand of candidates) {
    const path = findShortestPath(fromJunctionId, cand.junctionId);
    let d = 0;
    for (let i = 0; i < path.length - 1; i++) {
      const a = TUNNEL_NETWORK.junctionMap[path[i]];
      const b = TUNNEL_NETWORK.junctionMap[path[i + 1]];
      if (a && b) {
        d += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) * 2.4;
      }
    }
    if (d < bestDist) {
      bestDist = d;
      best = cand;
      bestPath = path;
    }
  }

  return {
    facility: best,
    path: bestPath,
    distanceMeters: Math.round(bestDist),
  };
}

export function pathToVec3Points(junctionIds: string[]): Vec3[] {
  return junctionIds
    .map((id) => TUNNEL_NETWORK.junctionMap[id])
    .filter(Boolean)
    .map((j) => ({ x: j.x, y: j.y, z: j.z }));
}

export function findZoneAtPosition(level: LevelId, x: number, z: number, zones: Zone[]): Zone {
  const levelZones = zones.filter((zn) => zn.level === level);
  const found = levelZones.find(
    (zn) =>
      x >= zn.bounds.minX &&
      x <= zn.bounds.maxX &&
      z >= zn.bounds.minZ &&
      z <= zn.bounds.maxZ
  );
  return found ?? levelZones[0];
}
