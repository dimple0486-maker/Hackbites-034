import {
  TUNNEL_NETWORK,
  findNearestFacility,
  findShortestPath,
  findZoneAtPosition,
  pathToVec3Points,
} from "@/data/tunnelGraph";
import type {
  AlertIncident,
  BroadcastMessage,
  BroadcastPriority,
  BroadcastTemplateId,
  DeliveryReceiptStatus,
  IncidentState,
  LevelId,
  SimulationTickEvent,
  SystemThresholds,
  Worker,
  WorkerStatus,
  WorkerTeam,
  Zone,
  ZoneRisk,
} from "@/types/domain";

const WORKER_NAMES: Array<{ name: string; role: string; team: WorkerTeam }> = [
  { name: "Arjun Hegde", role: "Lead Tunnel Engineer", team: "Excavation" },
  { name: "Karthik Shetty", role: "Shotcrete Specialist", team: "Structural" },
  { name: "Prakash Rao", role: "HV Substation Tech", team: "Electrical" },
  { name: "Deepak Kulkarni", role: "Ventilation Operator", team: "Ventilation" },
  { name: "Rohan Alva", role: "Haulage Coordinator", team: "Logistics" },
  { name: "Sneha Bhat", role: "Safety Inspector", team: "Safety & Med" },
  { name: "Vikram Kamath", role: "Jumbo Drill Operator", team: "Excavation" },
  { name: "Manoj Pai", role: "Rockbolt Technician", team: "Structural" },
  { name: "Nikhil Nayak", role: "PLC Controls Tech", team: "Electrical" },
  { name: "Suresh Bhandary", role: "Airflow Monitor", team: "Ventilation" },
  { name: "Anil D'Souza", role: "Loader Operator", team: "Logistics" },
  { name: "Meera Acharya", role: "Paramedic Lead", team: "Safety & Med" },
  { name: "Harish Poojary", role: "Blast Crew Lead", team: "Excavation" },
  { name: "Santosh Amin", role: "Formwork Supervisor", team: "Structural" },
  { name: "Chetan Salian", role: "Cable Splicing Tech", team: "Electrical" },
  { name: "Gaurav Suvarna", role: "Ducting Technician", team: "Ventilation" },
  { name: "Naveen Bangera", role: "Supply Shuttle Driver", team: "Logistics" },
  { name: "Kavya Shenoy", role: "Gas Monitoring Officer", team: "Safety & Med" },
  { name: "Rajesh Kotian", role: "Tunnel Boring Tech", team: "Excavation" },
  { name: "Pradeep Mallya", role: "Grouting Specialist", team: "Structural" },
  { name: "Ashwin Prabhu", role: "Transformer Maintainer", team: "Electrical" },
  { name: "Dinesh Mendon", role: "Booster Fan Tech", team: "Ventilation" },
  { name: "Rakesh Karkera", role: "Crane Rigging Lead", team: "Logistics" },
  { name: "Divya Kini", role: "First Response Medic", team: "Safety & Med" },
  { name: "Vinay Ullal", role: "Scaling Operator", team: "Excavation" },
  { name: "Mahesh Padival", role: "Steel Arch Fitter", team: "Structural" },
  { name: "Sandeep Rai", role: "Switchgear Technician", team: "Electrical" },
  { name: "Pavan Kumar", role: "Chiller Plant Operator", team: "Ventilation" },
  { name: "Yogesh Devadiga", role: "Forklift Operator", team: "Logistics" },
  { name: "Shruti Ballal", role: "Hazard Auditor", team: "Safety & Med" },
  { name: "Kiran Shenoy", role: "Surveyor", team: "Excavation" },
  { name: "Nitin Hegde", role: "Concrete Pump Tech", team: "Structural" },
  { name: "Tarun Bhat", role: "Lighting Grid Tech", team: "Electrical" },
  { name: "Varun Shetty", role: "Scrubber Technician", team: "Ventilation" },
  { name: "Ajay Rao", role: "Material Handler", team: "Logistics" },
  { name: "Pooja Kamath", role: "Egress Coordinator", team: "Safety & Med" },
  { name: "Girish Naik", role: "Mucking Operator", team: "Excavation" },
  { name: "Lokesh Alva", role: "Lining Inspector", team: "Structural" },
  { name: "Ramesh Pai", role: "Fiber Telemetry Tech", team: "Electrical" },
  { name: "Bhaskar Acharya", role: "Pump House Tech", team: "Ventilation" },
];

const TASK_POOL: Record<WorkerTeam, string[]> = {
  Excavation: [
    "Face scaling & arch check",
    "Heading advance survey",
    "Borehole alignment verification",
    "Muck clearance cycle",
  ],
  Structural: [
    "Shotcrete rib reinforcement",
    "Rockbolt tension test",
    "Arch support torque audit",
    "Waterproof membrane sealing",
  ],
  Electrical: [
    "11kV feeder thermal scan",
    "Smart-tag repeater calibration",
    "Emergency lighting loop test",
    "Transformer oil pressure check",
  ],
  Ventilation: [
    "Booster fan VFD balance",
    "Gas sensor zero-drift check",
    "Brattice duct pressure log",
    "Dewatering pump manifold check",
  ],
  Logistics: [
    "Aggregate haulage shuttle",
    "Segment ring supply run",
    "Refuge provisions restock",
    "Equipment bay staging",
  ],
  "Safety & Med": [
    "Refuge chamber oxygen check",
    "Portal egress drill inspection",
    "Atmospheric CO/CH4 sweep",
    "Medical bay kit verification",
  ],
};

function initialsFor(name: string): string {
  const parts = name.split(" ");
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function seededRand(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

type Listener = (event: SimulationTickEvent) => void;

class SimulationEngine {
  private workers: Worker[] = [];
  private zones: Zone[] = TUNNEL_NETWORK.zones.map((z) => ({ ...z }));
  private incidents: AlertIncident[] = [];
  private broadcasts: BroadcastMessage[] = [];
  private listeners = new Set<Listener>();
  private timer: number | null = null;
  private rand = seededRand(20261205);
  private evacuationActive = false;
  private evacuationAssemblyId: "AP-A" | "AP-B" | null = null;
  private shiftStartMs = Date.now() - 3.6 * 3600 * 1000; // ~45% through an 8h shift
  private thresholds: SystemThresholds = {
    lowBatteryPct: 22,
    signalTimeoutSec: 45,
    gasWarningPpm: 25,
    shiftDurationHours: 8,
  };
  private tickCounter = 0;

  constructor() {
    this.initializeState();
  }

  private initializeState() {
    const now = Date.now();
    const levelJunctions: Record<LevelId, string[]> = {
      1: TUNNEL_NETWORK.junctions.filter((j) => j.level === 1).map((j) => j.id),
      2: TUNNEL_NETWORK.junctions.filter((j) => j.level === 2).map((j) => j.id),
      3: TUNNEL_NETWORK.junctions.filter((j) => j.level === 3).map((j) => j.id),
    };

    this.workers = WORKER_NAMES.map((meta, idx) => {
      const level = ((idx % 3) + 1) as LevelId;
      const pool = levelJunctions[level];
      const jId = pool[(idx * 5) % pool.length];
      const j = TUNNEL_NETWORK.junctionMap[jId];
      const adj = TUNNEL_NETWORK.adjacency[jId];
      const nextJId = adj[0]?.toId ?? jId;
      const nextJ = TUNNEL_NETWORK.junctionMap[nextJId];
      const edgeProgress = 0.2 + (idx % 5) * 0.14;
      const px = j.x + (nextJ.x - j.x) * edgeProgress;
      const pz = j.z + (nextJ.z - j.z) * edgeProgress;
      const heading = Math.atan2(nextJ.x - j.x, nextJ.z - j.z);

      // Initial status distribution: majority Working/Moving/Standby
      const statusRoll = idx % 10;
      let status: WorkerStatus = "Working";
      if (statusRoll === 2 || statusRoll === 7) status = "Moving";
      else if (statusRoll === 4 || statusRoll === 9) status = "Standby";

      const zone = findZoneAtPosition(level, px, pz, this.zones);
      const tasks = TASK_POOL[meta.team];
      const taskName = tasks[idx % tasks.length];
      const taskProgress = 25 + ((idx * 17) % 68);
      const battery = idx === 14 ? 17 : 54 + ((idx * 11) % 45);

      // Seed 8-minute trail along preceding edge
      const trail = [];
      for (let t = 5; t >= 0; t--) {
        const backRatio = Math.max(0, edgeProgress - t * 0.04);
        trail.push({
          x: j.x + (nextJ.x - j.x) * backRatio,
          y: j.y,
          z: j.z + (nextJ.z - j.z) * backRatio,
          timestamp: now - t * 90_000,
        });
      }

      const workSec = Math.round(7200 + this.rand() * 4800);
      const standbySec = Math.round(1200 + this.rand() * 1800);

      return {
        id: `W-${1010 + idx}`,
        name: meta.name,
        role: meta.role,
        team: meta.team,
        initials: initialsFor(meta.name),
        zoneId: zone.id,
        level,
        position: { x: px, y: j.y, z: pz },
        heading,
        speed: status === "Moving" ? 1.35 : 0,
        status,
        statusSince: now - Math.round((4 + (idx % 18)) * 60_000),
        distanceWalkedMeters: Math.round(420 + idx * 38 + this.rand() * 180),
        workingSeconds: workSec,
        standbySeconds: standbySec,
        currentTask: {
          id: `TSK-${200 + idx}`,
          name: taskName,
          startTime: now - Math.round((40 + idx * 2) * 60_000),
          expectedEndTime: now + Math.round((45 + (100 - taskProgress)) * 60_000),
          progress: taskProgress,
        },
        tasksCompletedToday: 1 + (idx % 3),
        smartTagId: `TAG-${8800 + idx}`,
        tagBattery: battery,
        lastPing: now - (idx % 4) * 1000,
        positionConfidence: idx === 14 ? 88 : 94 + (idx % 6),
        trail,
        timeline: [
          {
            id: `TL-${idx}-1`,
            timestamp: now - 48 * 60_000,
            kind: "zone",
            summary: `Entered ${zone.code}`,
            detail: `${zone.name} (${zone.risk})`,
          },
          {
            id: `TL-${idx}-2`,
            timestamp: now - 22 * 60_000,
            kind: "task",
            summary: `Task active: ${taskName}`,
            detail: `Progress ${taskProgress}%`,
          },
          {
            id: `TL-${idx}-3`,
            timestamp: now - 5 * 60_000,
            kind: "status",
            summary: `Status set to ${status}`,
          },
        ],
        currentJunctionId: jId,
        targetJunctionId: nextJId,
        edgeProgress,
        routeQueue: [],
        stateTimerSec: 12 + (idx % 25),
      };
    });

    // Start mostly nominal with 2 active minor alerts (per Q4 answer)
    const lowBatWorker = this.workers[14];
    const gasWorker = this.workers[23];
    const exitA = findNearestFacility(lowBatWorker.currentJunctionId, "exit");
    const medA = findNearestFacility(lowBatWorker.currentJunctionId, "medical");
    const exitB = findNearestFacility(gasWorker.currentJunctionId, "exit");
    const medB = findNearestFacility(gasWorker.currentJunctionId, "medical");

    this.incidents = [
      {
        id: "INC-101",
        code: "ALT-0412",
        title: "Smart-Tag Low Battery Warning",
        description: `${lowBatWorker.name} (${lowBatWorker.id}) smart-tag ${lowBatWorker.smartTagId} battery at ${lowBatWorker.tagBattery}%.`,
        kind: "TagBattery",
        severity: "Warning",
        workerId: lowBatWorker.id,
        zoneId: lowBatWorker.zoneId,
        level: lowBatWorker.level,
        position: { ...lowBatWorker.position },
        state: "Raised",
        raisedAt: now - 4 * 60_000,
        transitions: [
          {
            state: "Raised",
            timestamp: now - 4 * 60_000,
            actor: "Telemetry Monitor",
            note: "Threshold below 22% battery",
          },
        ],
        nearestExitId: exitA.facility.id,
        nearestMedicalId: medA.facility.id,
        nearbyWorkerIds: this.findNearbyWorkerIds(lowBatWorker.position, lowBatWorker.id),
        routeToTarget: pathToVec3Points(exitA.path),
      },
      {
        id: "INC-102",
        code: "ALT-0413",
        title: "Elevated CO/NOx Sensor Reading",
        description: `Ventilation Spine sensor at J3-06 reports 26 ppm near ${gasWorker.zoneId}.`,
        kind: "Gas",
        severity: "Warning",
        workerId: gasWorker.id,
        zoneId: gasWorker.zoneId,
        level: gasWorker.level,
        position: { ...gasWorker.position },
        state: "Acknowledged",
        raisedAt: now - 9 * 60_000,
        transitions: [
          {
            state: "Raised",
            timestamp: now - 9 * 60_000,
            actor: "Atmospheric Array",
            note: "Reading 26 ppm (warn threshold 25 ppm)",
          },
          {
            state: "Acknowledged",
            timestamp: now - 6 * 60_000,
            actor: "Shift Supervisor",
            note: "Booster fan speed increased +15%",
          },
        ],
        nearestExitId: exitB.facility.id,
        nearestMedicalId: medB.facility.id,
        nearbyWorkerIds: this.findNearbyWorkerIds(gasWorker.position, gasWorker.id),
        routeToTarget: pathToVec3Points(exitB.path),
      },
    ];
  }

  private findNearbyWorkerIds(pos: { x: number; y: number; z: number }, excludeId?: string): string[] {
    return this.workers
      .filter((w) => w.id !== excludeId)
      .map((w) => ({
        id: w.id,
        dist: Math.hypot(w.position.x - pos.x, (w.position.y - pos.y) * 1.5, w.position.z - pos.z),
      }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 4)
      .map((item) => item.id);
  }

  public start() {
    if (this.timer !== null) return;
    this.timer = window.setInterval(() => {
      this.step();
    }, 1000);
  }

  public stop() {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getSnapshot() {
    return {
      workers: this.workers,
      zones: this.zones,
      incidents: this.incidents,
      broadcasts: this.broadcasts,
      evacuationActive: this.evacuationActive,
      evacuationAssemblyId: this.evacuationAssemblyId,
      thresholds: this.thresholds,
      shiftProgressPct: this.getShiftProgressPct(),
    };
  }

  public getShiftProgressPct(): number {
    const elapsedHrs = (Date.now() - this.shiftStartMs) / 3600_000;
    return Math.min(99, Math.max(8, Math.round((elapsedHrs / this.thresholds.shiftDurationHours) * 100)));
  }

  private emit() {
    const payload: SimulationTickEvent = {
      timestamp: Date.now(),
      workers: [...this.workers],
      incidents: [...this.incidents],
      evacuationActive: this.evacuationActive,
      shiftProgressPct: this.getShiftProgressPct(),
    };
    for (const listener of this.listeners) {
      listener(payload);
    }
  }

  private step() {
    this.tickCounter += 1;
    const now = Date.now();

    for (let i = 0; i < this.workers.length; i++) {
      const w = this.workers[i];

      // Update working/standby counters
      if (w.status === "Working" || w.status === "Moving") {
        w.workingSeconds += 1;
      } else if (w.status === "Standby") {
        w.standbySeconds += 1;
      }

      // Update task progress slowly
      if (w.status === "Working" && w.currentTask.progress < 100 && this.tickCounter % 3 === 0) {
        w.currentTask = {
          ...w.currentTask,
          progress: Math.min(100, w.currentTask.progress + 1),
        };
        if (w.currentTask.progress >= 100) {
          w.tasksCompletedToday += 1;
          const pool = TASK_POOL[w.team];
          const nextTask = pool[(w.tasksCompletedToday + i) % pool.length];
          w.currentTask = {
            id: `TSK-${300 + this.tickCounter + i}`,
            name: nextTask,
            startTime: now,
            expectedEndTime: now + 95 * 60_000,
            progress: 4,
          };
          w.timeline = [
            {
              id: `TL-${now}-${i}`,
              timestamp: now,
              kind: "task",
              summary: `Started task: ${nextTask}`,
            },
            ...w.timeline.slice(0, 24),
          ];
        }
      }

      // Ping & battery simulation
      if (w.status !== "Signal lost") {
        w.lastPing = now;
        if (this.tickCounter % 45 === 0 && w.tagBattery > 8) {
          w.tagBattery = Math.max(8, w.tagBattery - 1);
        }
      }

      // Movement along tunnel graph
      if (this.evacuationActive && w.status !== "Alert" && w.status !== "Assembled") {
        this.advanceWorkerMovement(w, now, 2.2);
        // Check if arrived at exit / assembly point
        const targetFacId = this.evacuationAssemblyId ?? w.assignedExitId;
        const fac = TUNNEL_NETWORK.facilities.find((f) => f.id === targetFacId);
        if (
          fac &&
          w.routeQueue.length === 0 &&
          w.currentJunctionId === fac.junctionId &&
          w.edgeProgress >= 0.85
        ) {
          w.status = "Assembled";
          w.statusSince = now;
          w.speed = 0;
          w.timeline = [
            {
              id: `TL-ASM-${now}-${i}`,
              timestamp: now,
              kind: "status",
              summary: `Assembled at ${fac.code}`,
              detail: fac.name,
            },
            ...w.timeline.slice(0, 24),
          ];
        }
      } else if (w.status === "Moving") {
        this.advanceWorkerMovement(w, now, 1.45);
      }

      // Cycle natural states (Working <-> Moving <-> Standby) when not in Evacuation / Alert
      if (!this.evacuationActive && w.status !== "Alert" && w.status !== "Signal lost" && w.status !== "Assembled") {
        w.stateTimerSec -= 1;
        if (w.stateTimerSec <= 0) {
          const r = this.rand();
          let nextStatus: WorkerStatus = w.status;
          if (w.status === "Working") {
            nextStatus = r < 0.62 ? "Moving" : "Standby";
          } else if (w.status === "Moving") {
            nextStatus = r < 0.7 ? "Working" : "Standby";
          } else {
            nextStatus = r < 0.65 ? "Working" : "Moving";
          }
          w.status = nextStatus;
          w.statusSince = now;
          w.stateTimerSec = nextStatus === "Moving" ? 14 + Math.floor(this.rand() * 18) : 18 + Math.floor(this.rand() * 28);
          w.speed = nextStatus === "Moving" ? 1.35 : 0;

          if (nextStatus === "Moving" && w.routeQueue.length === 0) {
            this.assignRandomWalkRoute(w);
          }

          w.timeline = [
            {
              id: `TL-ST-${now}-${i}`,
              timestamp: now,
              kind: "status",
              summary: `Status changed to ${nextStatus}`,
            },
            ...w.timeline.slice(0, 24),
          ];
        }
      }

      // Record trail point every 6 seconds (keep last 10 minutes = ~100 points)
      if (this.tickCounter % 6 === 0) {
        const cutoff = now - 10 * 60_000;
        const last = w.trail[w.trail.length - 1];
        const moved = !last || Math.hypot(w.position.x - last.x, w.position.y - last.y, w.position.z - last.z) > 0.4;
        if (moved) {
          w.trail = [
            ...w.trail.filter((pt) => pt.timestamp >= cutoff),
            { x: w.position.x, y: w.position.y, z: w.position.z, timestamp: now },
          ];
        }
      }
    }

    // Advance broadcast delivery receipts realistically
    for (const msg of this.broadcasts) {
      for (const rec of msg.receipts) {
        const ageSec = (now - msg.sentAt) / 1000;
        if (rec.status === "Sent" && ageSec > 1.5 && this.rand() < 0.65) {
          rec.status = "Delivered";
          rec.updatedAt = now;
        } else if (rec.status === "Delivered" && ageSec > 3.5 && this.rand() < 0.45) {
          rec.status = "Read";
          rec.updatedAt = now;
        } else if (rec.status === "Read" && ageSec > 6 && this.rand() < 0.28) {
          rec.status = "Acknowledged";
          rec.updatedAt = now;
        }
      }
    }

    // Periodic simulated worker-triggered alert (~every 55s if fewer than 2 open Critical/Emergency alerts)
    if (this.tickCounter > 0 && this.tickCounter % 55 === 0 && !this.evacuationActive) {
      const activeEmergency = this.incidents.filter(
        (inc) => inc.state !== "Resolved" && (inc.severity === "Emergency" || inc.severity === "Critical")
      );
      if (activeEmergency.length === 0) {
        const candidate = this.workers[(this.tickCounter / 55) * 7 % this.workers.length | 0];
        if (candidate && candidate.status !== "Alert") {
          this.triggerWorkerAlert(candidate.id, "Medical", "Worker Smart-Tag Emergency Triggered");
        }
      }
    }

    this.emit();
  }

  private assignRandomWalkRoute(w: Worker) {
    const levelNodes = TUNNEL_NETWORK.junctions.filter((j) => j.level === w.level);
    const dest = levelNodes[Math.floor(this.rand() * levelNodes.length)];
    if (!dest) return;
    const path = findShortestPath(w.targetJunctionId, dest.id);
    if (path.length > 1) {
      w.routeQueue = path.slice(1);
    }
  }

  private advanceWorkerMovement(w: Worker, now: number, speedMps: number) {
    const fromJ = TUNNEL_NETWORK.junctionMap[w.currentJunctionId];
    const toJ = TUNNEL_NETWORK.junctionMap[w.targetJunctionId];
    if (!fromJ || !toJ) return;

    const dx = toJ.x - fromJ.x;
    const dy = toJ.y - fromJ.y;
    const dz = toJ.z - fromJ.z;
    const segUnits = Math.max(1, Math.hypot(dx, dy, dz));
    const segMeters = segUnits * 2.4;

    const deltaProgress = speedMps / segMeters;
    w.edgeProgress += deltaProgress;
    w.distanceWalkedMeters += Math.round(speedMps);
    w.speed = speedMps;

    if (w.edgeProgress >= 1) {
      w.currentJunctionId = w.targetJunctionId;
      if (w.routeQueue.length > 0) {
        w.targetJunctionId = w.routeQueue.shift()!;
        w.edgeProgress = 0;
      } else if (!this.evacuationActive) {
        const adj = TUNNEL_NETWORK.adjacency[w.currentJunctionId].filter(
          (e) => TUNNEL_NETWORK.junctionMap[e.toId]?.level === w.level
        );
        const pick = adj[Math.floor(this.rand() * adj.length)];
        if (pick) {
          w.targetJunctionId = pick.toId;
          w.edgeProgress = 0;
        } else {
          w.edgeProgress = 1;
        }
      } else {
        w.edgeProgress = 1;
      }
    }

    const currFrom = TUNNEL_NETWORK.junctionMap[w.currentJunctionId];
    const currTo = TUNNEL_NETWORK.junctionMap[w.targetJunctionId];
    const t = Math.min(1, Math.max(0, w.edgeProgress));
    const nx = currFrom.x + (currTo.x - currFrom.x) * t;
    const ny = currFrom.y + (currTo.y - currFrom.y) * t;
    const nz = currFrom.z + (currTo.z - currFrom.z) * t;

    w.position = { x: nx, y: ny, z: nz };
    if (Math.hypot(currTo.x - currFrom.x, currTo.z - currFrom.z) > 0.01) {
      w.heading = Math.atan2(currTo.x - currFrom.x, currTo.z - currFrom.z);
    }

    if (currFrom.level !== w.level) {
      w.level = currFrom.level;
    }

    const newZone = findZoneAtPosition(w.level, nx, nz, this.zones);
    if (newZone.id !== w.zoneId) {
      w.zoneId = newZone.id;
      w.timeline = [
        {
          id: `TL-ZN-${now}-${w.id}`,
          timestamp: now,
          kind: "zone",
          summary: `Entered ${newZone.code}`,
          detail: `${newZone.name} (${newZone.risk})`,
        },
        ...w.timeline.slice(0, 24),
      ];
    }
  }

  // --- Admin / Operator Mutations ---

  public updateZoneRisk(zoneId: string, risk: ZoneRisk) {
    this.zones = this.zones.map((z) => (z.id === zoneId ? { ...z, risk } : z));
    this.emit();
  }

  public sendWorkerToExit(workerId: string, actor = "Control Room") {
    const now = Date.now();
    const w = this.workers.find((item) => item.id === workerId);
    if (!w) return;
    const nearest = findNearestFacility(w.targetJunctionId, "exit");
    w.routeQueue = nearest.path.slice(1);
    w.status = "Moving";
    w.statusSince = now;
    w.assignedExitId = nearest.facility.id;
    w.stateTimerSec = 90;
    w.timeline = [
      {
        id: `TL-EX-${now}`,
        timestamp: now,
        kind: "dispatch",
        summary: `Directed to ${nearest.facility.name}`,
        detail: `Issued by ${actor} (~${nearest.distanceMeters} m)`,
      },
      ...w.timeline.slice(0, 24),
    ];
    this.emit();
  }

  public reassignWorkerTask(workerId: string, taskName: string, actor = "Control Room") {
    const now = Date.now();
    const w = this.workers.find((item) => item.id === workerId);
    if (!w) return;
    w.currentTask = {
      id: `TSK-${now}`,
      name: taskName,
      startTime: now,
      expectedEndTime: now + 90 * 60_000,
      progress: 0,
    };
    w.status = "Working";
    w.statusSince = now;
    w.timeline = [
      {
        id: `TL-TSK-${now}`,
        timestamp: now,
        kind: "task",
        summary: `Reassigned: ${taskName}`,
        detail: `Assigned by ${actor}`,
      },
      ...w.timeline.slice(0, 24),
    ];
    this.emit();
  }

  public logWorkerComms(workerId: string, kind: "Message" | "Call", note: string) {
    const now = Date.now();
    const w = this.workers.find((item) => item.id === workerId);
    if (!w) return;
    w.timeline = [
      {
        id: `TL-COM-${now}`,
        timestamp: now,
        kind: "broadcast",
        summary: kind === "Call" ? "Voice link established" : "Direct message sent",
        detail: note,
      },
      ...w.timeline.slice(0, 24),
    ];
    this.emit();
  }

  public triggerWorkerAlert(
    workerId: string,
    kind: "SOS" | "Medical",
    customTitle?: string
  ): AlertIncident | null {
    const now = Date.now();
    const w = this.workers.find((item) => item.id === workerId) ?? this.workers[0];
    if (!w) return null;

    w.status = "Alert";
    w.statusSince = now;
    w.speed = 0;

    const nearestExit = findNearestFacility(w.currentJunctionId, "exit");
    const nearestMed = findNearestFacility(w.currentJunctionId, "medical");
    const targetRoute = kind === "Medical" ? nearestMed.path : nearestExit.path;

    const incident: AlertIncident = {
      id: `INC-${now}`,
      code: kind === "SOS" ? `SOS-${String(this.incidents.length + 101)}` : `MED-${String(this.incidents.length + 101)}`,
      title:
        customTitle ??
        (kind === "SOS"
          ? "SOS Distress Beacon Activated"
          : "Emergency Medical Assistance Requested"),
      description: `${w.name} (${w.id}) at ${w.zoneId}, ${w.level === 1 ? "Level 380" : w.level === 2 ? "Level 420" : "Level 460"}.`,
      kind,
      severity: "Emergency",
      workerId: w.id,
      zoneId: w.zoneId,
      level: w.level,
      position: { ...w.position },
      state: "Raised",
      raisedAt: now,
      transitions: [
        {
          state: "Raised",
          timestamp: now,
          actor: `${w.name} (${w.smartTagId})`,
          note: kind === "SOS" ? "SOS distress trigger active" : "Medical emergency alarm triggered",
        },
      ],
      nearestExitId: nearestExit.facility.id,
      nearestMedicalId: nearestMed.facility.id,
      nearbyWorkerIds: this.findNearbyWorkerIds(w.position, w.id),
      routeToTarget: pathToVec3Points(targetRoute),
    };

    w.timeline = [
      {
        id: `TL-AL-${now}`,
        timestamp: now,
        kind: "alert",
        summary: incident.title,
        detail: `Nearest medical: ${nearestMed.facility.code} (${nearestMed.distanceMeters}m)`,
      },
      ...w.timeline.slice(0, 24),
    ];

    this.incidents = [incident, ...this.incidents];
    this.emit();
    return incident;
  }

  public triggerControlRoomSOS(actor = "Control Room"): AlertIncident | null {
    const activeNonAlert = this.workers.find((w) => w.status === "Working") ?? this.workers[0];
    if (!activeNonAlert) return null;
    const inc = this.triggerWorkerAlert(
      activeNonAlert.id,
      "SOS",
      `Site SOS Emergency (${actor})`
    );
    return inc;
  }

  public advanceIncidentState(incidentId: string, nextState: IncidentState, actor: string, note?: string) {
    const now = Date.now();
    this.incidents = this.incidents.map((inc) => {
      if (inc.id !== incidentId) return inc;
      const updated: AlertIncident = {
        ...inc,
        state: nextState,
        resolvedAt: nextState === "Resolved" ? now : inc.resolvedAt,
        transitions: [
          ...inc.transitions,
          { state: nextState, timestamp: now, actor, note },
        ],
      };
      if (nextState === "Resolved" && inc.workerId) {
        const w = this.workers.find((item) => item.id === inc.workerId);
        if (w && w.status === "Alert") {
          w.status = "Standby";
          w.statusSince = now;
          w.timeline = [
            {
              id: `TL-RES-${now}`,
              timestamp: now,
              kind: "alert",
              summary: `Incident ${inc.code} resolved`,
              detail: `Cleared by ${actor}`,
            },
            ...w.timeline.slice(0, 24),
          ];
        }
      }
      return updated;
    });
    this.emit();
  }

  public sendBroadcast(params: {
    templateId: BroadcastTemplateId;
    title: string;
    body: string;
    priority: BroadcastPriority;
    targetType: "All" | "Zone" | "Team" | "Selected";
    targetIds: string[];
    targetLabel: string;
    senderName: string;
  }): BroadcastMessage {
    const now = Date.now();
    let targetWorkers = this.workers;
    if (params.targetType === "Zone") {
      targetWorkers = this.workers.filter((w) => params.targetIds.includes(w.zoneId));
    } else if (params.targetType === "Team") {
      targetWorkers = this.workers.filter((w) => params.targetIds.includes(w.team));
    } else if (params.targetType === "Selected") {
      targetWorkers = this.workers.filter((w) => params.targetIds.includes(w.id));
    }

    const msg: BroadcastMessage = {
      id: `BC-${now}`,
      templateId: params.templateId,
      title: params.title,
      body: params.body,
      priority: params.priority,
      targetType: params.targetType,
      targetLabel: params.targetLabel,
      senderName: params.senderName,
      sentAt: now,
      receipts: targetWorkers.map((w) => ({
        workerId: w.id,
        status: "Sent" as DeliveryReceiptStatus,
        updatedAt: now,
      })),
    };

    this.broadcasts = [msg, ...this.broadcasts];

    for (const w of targetWorkers) {
      w.timeline = [
        {
          id: `TL-BC-${now}-${w.id}`,
          timestamp: now,
          kind: "broadcast",
          summary: `Broadcast [${params.priority}]: ${params.title}`,
          detail: params.body,
        },
        ...w.timeline.slice(0, 24),
      ];
    }

    if (params.templateId === "evacuate" || params.templateId === "assemble_a" || params.templateId === "assemble_b") {
      const assemblyId =
        params.templateId === "assemble_a"
          ? "AP-A"
          : params.templateId === "assemble_b"
          ? "AP-B"
          : null;
      this.activateEvacuation(assemblyId);
    } else if (params.templateId === "all_clear") {
      this.clearEvacuation();
    }

    this.emit();
    return msg;
  }

  public activateEvacuation(assemblyId: "AP-A" | "AP-B" | null = null) {
    const now = Date.now();
    this.evacuationActive = true;
    this.evacuationAssemblyId = assemblyId;

    for (const w of this.workers) {
      if (w.status === "Alert" || w.status === "Signal lost") continue;
      const targetFac = assemblyId
        ? TUNNEL_NETWORK.facilities.find((f) => f.id === assemblyId)
        : findNearestFacility(w.targetJunctionId, "exit").facility;

      if (targetFac) {
        const path = findShortestPath(w.targetJunctionId, targetFac.junctionId);
        w.routeQueue = path.slice(1);
        w.assignedExitId = targetFac.kind === "exit" ? targetFac.id : undefined;
        w.assignedAssemblyId = targetFac.kind === "assembly" ? targetFac.id : undefined;
        w.status = "Moving";
        w.statusSince = now;
        w.speed = 2.2;
      }
    }
    this.emit();
  }

  public clearEvacuation() {
    const now = Date.now();
    this.evacuationActive = false;
    this.evacuationAssemblyId = null;
    for (const w of this.workers) {
      if (w.status === "Assembled" || w.status === "Moving") {
        w.status = "Standby";
        w.statusSince = now;
        w.speed = 0;
        w.routeQueue = [];
        w.assignedExitId = undefined;
        w.assignedAssemblyId = undefined;
      }
    }
    this.emit();
  }

  public updateThresholds(next: Partial<SystemThresholds>) {
    this.thresholds = { ...this.thresholds, ...next };
    this.emit();
  }
}

export const simulationEngine = new SimulationEngine();
