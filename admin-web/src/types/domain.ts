export type ThemeMode = "dark" | "light";

export type UserRole = "Admin" | "Supervisor";

export type LevelId = 1 | 2 | 3;

export type LevelCode = "L1" | "L2" | "L3";

export type LevelSelector = "ALL" | LevelCode;

export type ZoneRisk = "Safe" | "Medium" | "High risk" | "Restricted";

export type WorkerStatus =
  | "Working"
  | "Moving"
  | "Standby"
  | "Alert"
  | "Signal lost"
  | "Assembled";

export type WorkerTeam =
  | "Excavation"
  | "Structural"
  | "Electrical"
  | "Ventilation"
  | "Logistics"
  | "Safety & Med";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface TunnelJunction {
  id: string;
  code: string; // e.g., J1-01
  level: LevelId;
  x: number;
  y: number;
  z: number;
  isPortal?: boolean;
  isRampNode?: boolean;
  isShaftNode?: boolean;
  hasEmergencyPhone?: boolean;
  hasGasSensor?: boolean;
  gasReadingPpm?: number;
}

export interface TunnelSegment {
  id: string;
  level: LevelId;
  fromId: string;
  toId: string;
  widthType: "main" | "branch" | "ramp";
  lengthMeters: number;
  zoneId: string;
  hasFan?: boolean;
  hasPipeTray?: boolean;
  archCount: number;
}

export type ChamberType =
  | "Control room"
  | "Pump house"
  | "Storage cavern"
  | "Refuge chamber"
  | "Electrical bay"
  | "Workshop";

export interface Chamber {
  id: string;
  name: string;
  type: ChamberType;
  level: LevelId;
  zoneId: string;
  junctionId: string;
  x: number;
  y: number;
  z: number;
  width: number;
  depth: number;
  equipment?: "vehicle" | "drill_rig" | "transformer" | "pump_unit" | "med_pod";
}

export interface Zone {
  id: string;
  code: string;
  name: string;
  level: LevelId;
  risk: ZoneRisk;
  center: Vec3;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  polygon: Array<[number, number]>; // [x, z]
  workerLimit: number;
}

export interface FacilityFeature {
  id: string;
  kind: "exit" | "assembly" | "medical" | "lift_shaft" | "vent_shaft";
  name: string;
  code: string;
  level: LevelId;
  junctionId: string;
  x: number;
  y: number;
  z: number;
}

export interface WorkerTask {
  id: string;
  name: string;
  startTime: number;
  expectedEndTime: number;
  progress: number; // 0..100
}

export interface TrailPoint {
  x: number;
  y: number;
  z: number;
  timestamp: number;
}

export interface TimelineEntry {
  id: string;
  timestamp: number;
  kind: "status" | "zone" | "task" | "alert" | "dispatch" | "broadcast";
  summary: string;
  detail?: string;
}

export interface Worker {
  id: string; // e.g., W-1042
  name: string;
  role: string;
  team: WorkerTeam;
  initials: string;
  zoneId: string;
  level: LevelId;
  position: Vec3;
  heading: number; // radians
  speed: number; // m/s
  status: WorkerStatus;
  statusSince: number;
  distanceWalkedMeters: number;
  workingSeconds: number;
  standbySeconds: number;
  currentTask: WorkerTask;
  tasksCompletedToday: number;
  smartTagId: string;
  tagBattery: number; // 0..100
  lastPing: number;
  positionConfidence: number; // 0..100
  trail: TrailPoint[]; // last 10 minutes
  timeline: TimelineEntry[];
  // Internal graph routing fields
  currentJunctionId: string;
  targetJunctionId: string;
  edgeProgress: number; // 0..1
  routeQueue: string[];
  stateTimerSec: number;
  // Broadcast / Evacuation tracking
  assignedExitId?: string;
  assignedAssemblyId?: string;
}

export type IncidentState =
  | "Raised"
  | "Acknowledged"
  | "Responder dispatched"
  | "On site"
  | "Resolved";

export type AlertSeverity = "Info" | "Warning" | "Critical" | "Emergency";

export interface IncidentTransition {
  state: IncidentState;
  timestamp: number;
  actor: string;
  note?: string;
}

export interface AlertIncident {
  id: string;
  code: string;
  title: string;
  description: string;
  kind: "SOS" | "Medical" | "Gas" | "TagBattery" | "SignalLost" | "ZoneBreach";
  severity: AlertSeverity;
  workerId?: string;
  zoneId: string;
  level: LevelId;
  position: Vec3;
  state: IncidentState;
  raisedAt: number;
  resolvedAt?: number;
  transitions: IncidentTransition[];
  nearestExitId: string;
  nearestMedicalId: string;
  nearbyWorkerIds: string[];
  routeToTarget: Vec3[];
}

export type BroadcastTemplateId =
  | "evacuate"
  | "assemble_a"
  | "assemble_b"
  | "meeting"
  | "all_clear"
  | "custom";

export type BroadcastPriority = "Info" | "Important" | "Critical";

export type DeliveryReceiptStatus = "Sent" | "Delivered" | "Read" | "Acknowledged";

export interface WorkerDeliveryReceipt {
  workerId: string;
  status: DeliveryReceiptStatus;
  updatedAt: number;
}

export interface BroadcastMessage {
  id: string;
  templateId: BroadcastTemplateId;
  title: string;
  body: string;
  priority: BroadcastPriority;
  targetType: "All" | "Zone" | "Team" | "Selected";
  targetLabel: string;
  senderName: string;
  sentAt: number;
  receipts: WorkerDeliveryReceipt[];
}

export interface SystemThresholds {
  lowBatteryPct: number;
  signalTimeoutSec: number;
  gasWarningPpm: number;
  shiftDurationHours: number;
}

export interface SimulationTickEvent {
  timestamp: number;
  workers: Worker[];
  incidents: AlertIncident[];
  evacuationActive: boolean;
  shiftProgressPct: number;
}
