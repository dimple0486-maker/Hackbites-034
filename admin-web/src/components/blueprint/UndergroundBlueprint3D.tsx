import React, { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { Html, Line, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { LEVEL_META, TUNNEL_NETWORK } from "@/data/tunnelGraph";
import { useAppStore } from "@/store/useAppStore";
import { hasKnownPosition } from "@/api/navisync";
import type { LevelId, LevelSelector, Worker, WorkerStatus, ZoneRisk } from "@/types/domain";
import { Compass, Globe, Layers, LocateFixed } from "lucide-react";
import { useElementWidth } from "@/utils/useElementWidth";

type LodStage = "far" | "mid" | "close";

function levelSelectorMatches(filter: LevelSelector, level: LevelId): boolean {
  if (filter === "ALL") return true;
  if (filter === "L1") return level === 1;
  if (filter === "L2") return level === 2;
  return level === 3;
}

function getZoneHex(risk: ZoneRisk, isDark: boolean): string {
  switch (risk) {
    case "Safe":
      return isDark ? "#3FD58B" : "#22A56A";
    case "Medium":
      return isDark ? "#F2B04A" : "#E09A1F";
    case "High risk":
      return isDark ? "#F2646A" : "#DC4A52";
    case "Restricted":
      return isDark ? "#7C8B97" : "#5E6D7A";
  }
}

function getWorkerHex(status: WorkerStatus, isDark: boolean): string {
  switch (status) {
    // Keep in sync with --status-* in src/styles/tokens.css
    case "Working":
      return isDark ? "#3DFF7A" : "#0E9F4A";
    case "Moving":
      return isDark ? "#4DA3FF" : "#1D63E0";
    case "Standby":
      return isDark ? "#FFE45C" : "#B07D00";
    case "Alert":
      return isDark ? "#FF3D5E" : "#E0203F";
    case "Signal lost":
      return isDark ? "#B98AFF" : "#7B3FE4";
    case "Assembled":
      return isDark ? "#FF6BD8" : "#C2189B";
  }
}

function createHatchTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, 64, 64);
    ctx.strokeStyle = "rgba(124, 139, 151, 0.45)";
    ctx.lineWidth = 3;
    for (let i = -64; i < 128; i += 12) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 64, 64);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  return tex;
}

interface BlueprintSceneProps {
  onLodChange: (lod: LodStage) => void;
  lod: LodStage;
  hoveredWorkerId: string | null;
  setHoveredWorkerId: (id: string | null) => void;
}

const BlueprintScene: React.FC<BlueprintSceneProps> = ({
  onLodChange,
  lod,
  hoveredWorkerId,
  setHoveredWorkerId,
}) => {
  const theme = useAppStore((s) => s.theme);
  const isDark = theme === "dark";
  const levelFilter = useAppStore((s) => s.levelFilter);
  const allWorkers = useAppStore((s) => s.workers);
  // Only workers with a known position in this drawing are shown as dots (never at an invented spot).
  const workers = useMemo(() => allWorkers.filter(hasKnownPosition), [allWorkers]);
  const zones = useAppStore((s) => s.zones);
  const selectedWorkerId = useAppStore((s) => s.selectedWorkerId);
  const selectWorker = useAppStore((s) => s.selectWorker);
  const cameraPresetTrigger = useAppStore((s) => s.cameraPresetTrigger);
  const incidents = useAppStore((s) => s.incidents);
  const activeIncidentId = useAppStore((s) => s.activeIncidentId);
  const evacuationActive = useAppStore((s) => s.evacuationActive);
  const sosModalOpen = useAppStore((s) => s.sosModalOpen);

  const controlsRef = useRef<OrbitControlsImpl>(null);
  const { camera } = useThree();
  const flyTargetRef = useRef<THREE.Vector3 | null>(null);
  const flyCamPosRef = useRef<THREE.Vector3 | null>(null);
  const lastLodRef = useRef<LodStage>("far");

  // Smoothly interpolated worker positions (60 fps glide between 1 Hz ticks)
  const renderedPositionsRef = useRef<Record<string, THREE.Vector3>>({});

  const hatchTexture = useMemo(() => createHatchTexture(), []);

  const segmentSpecs = useMemo(() => {
    return TUNNEL_NETWORK.segments.map((seg, segIdx) => {
      const a = TUNNEL_NETWORK.junctionMap[seg.fromId];
      const b = TUNNEL_NETWORK.junctionMap[seg.toId];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      const length = Math.hypot(dx, dy, dz);
      const mid = new THREE.Vector3((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
      const dir = new THREE.Vector3(dx, dy, dz).normalize();
      const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      const width = seg.widthType === "main" ? 4.4 : seg.widthType === "ramp" ? 3.4 : 2.6;

      const horizLen = Math.max(0.001, Math.hypot(dx, dz));
      const nx = (-dz / horizLen) * (width * 0.5);
      const nz = (dx / horizLen) * (width * 0.5);

      return {
        seg,
        segIdx,
        a,
        b,
        length,
        mid,
        quat,
        width,
        leftPts: [
          [a.x + nx, a.y + 0.08, a.z + nz] as [number, number, number],
          [b.x + nx, b.y + 0.08, b.z + nz] as [number, number, number],
        ],
        rightPts: [
          [a.x - nx, a.y + 0.08, a.z - nz] as [number, number, number],
          [b.x - nx, b.y + 0.08, b.z - nz] as [number, number, number],
        ],
        centerPts: [
          [a.x, a.y + 0.09, a.z] as [number, number, number],
          [b.x, b.y + 0.09, b.z] as [number, number, number],
        ],
        pipePts: [
          [a.x + nx * 0.78, a.y + 0.85, a.z + nz * 0.78] as [number, number, number],
          [b.x + nx * 0.78, b.y + 0.85, b.z + nz * 0.78] as [number, number, number],
        ],
        cablePts: [
          [a.x - nx * 0.78, a.y + 0.85, a.z - nz * 0.78] as [number, number, number],
          [b.x - nx * 0.78, b.y + 0.85, b.z - nz * 0.78] as [number, number, number],
        ],
      };
    });
  }, []);

  const selectedWorker = useMemo(
    () => workers.find((w) => w.id === selectedWorkerId) ?? null,
    [workers, selectedWorkerId]
  );

  const activeIncident = useMemo(
    () => incidents.find((inc) => inc.id === activeIncidentId) ?? null,
    [incidents, activeIncidentId]
  );

  useEffect(() => {
    if (selectedWorker) {
      const p = selectedWorker.position;
      flyTargetRef.current = new THREE.Vector3(p.x, p.y, p.z);
      flyCamPosRef.current = new THREE.Vector3(p.x + 30, p.y + 27, p.z + 33);
    }
  }, [selectedWorkerId]);

  useEffect(() => {
    if (activeIncident && activeIncident.state !== "Resolved" && hasKnownPosition(activeIncident)) {
      const p = activeIncident.position;
      flyTargetRef.current = new THREE.Vector3(p.x, p.y, p.z);
      flyCamPosRef.current = new THREE.Vector3(p.x + 26, p.y + 24, p.z + 28);
    }
  }, [activeIncidentId]);

  useEffect(() => {
    if (cameraPresetTrigger > 0) {
      const levelY =
        levelFilter === "L1"
          ? LEVEL_META[1].y
          : levelFilter === "L2"
          ? LEVEL_META[2].y
          : levelFilter === "L3"
          ? LEVEL_META[3].y
          : 0;
      flyTargetRef.current = new THREE.Vector3(0, levelY, 0);
      flyCamPosRef.current = new THREE.Vector3(112, levelY + 86, 122);
    }
  }, [cameraPresetTrigger, levelFilter]);

  useEffect(() => {
    if (levelFilter !== "ALL" && !selectedWorkerId) {
      const ly =
        levelFilter === "L1"
          ? LEVEL_META[1].y
          : levelFilter === "L2"
          ? LEVEL_META[2].y
          : LEVEL_META[3].y;
      flyTargetRef.current = new THREE.Vector3(0, ly, 0);
      flyCamPosRef.current = new THREE.Vector3(82, ly + 68, 92);
    }
  }, [levelFilter]);

  const workerMeshRef = useRef<THREE.InstancedMesh>(null);
  const workerHaloMeshRef = useRef<THREE.InstancedMesh>(null);
  const archMeshRef = useRef<THREE.InstancedMesh>(null);
  const lightMeshRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const tempColor = useMemo(() => new THREE.Color(), []);
  const dimColor = useMemo(() => new THREE.Color(isDark ? "#08111A" : "#E9F2F9"), [isDark]);

  // Screen-space label de-cluttering: every label registers here with a priority;
  // a few times per second, lower-priority labels that collide with a
  // higher-priority one are faded out so text never piles up on itself.
  const labelRegistry = useRef(new Map<string, { el: HTMLElement; priority: number }>());
  const labelCheckAccum = useRef(0);
  const registerLabel = useMemo(
    () => (id: string, priority: number) => (el: HTMLElement | null) => {
      if (el) labelRegistry.current.set(id, { el, priority });
      else labelRegistry.current.delete(id);
    },
    []
  );

  useEffect(() => {
    if (archMeshRef.current) {
      let idx = 0;
      for (const spec of segmentSpecs) {
        if (spec.seg.widthType === "ramp") continue;
        const count = Math.min(4, spec.seg.archCount);
        for (let k = 1; k <= count; k++) {
          if (idx >= 360) break;
          const t = k / (count + 1);
          const x = spec.a.x + (spec.b.x - spec.a.x) * t;
          const y = spec.a.y + (spec.b.y - spec.a.y) * t + 1.1;
          const z = spec.a.z + (spec.b.z - spec.a.z) * t;
          dummy.position.set(x, y, z);
          dummy.quaternion.copy(spec.quat);
          dummy.scale.set(spec.width * 0.48, 1.1, 0.22);
          dummy.updateMatrix();
          archMeshRef.current.setMatrixAt(idx++, dummy.matrix);
        }
      }
      archMeshRef.current.count = idx;
      archMeshRef.current.instanceMatrix.needsUpdate = true;
    }

    if (lightMeshRef.current) {
      let idx = 0;
      for (const spec of segmentSpecs) {
        for (let k = 1; k <= 3; k++) {
          if (idx >= 320) break;
          const t = k / 4;
          dummy.position.set(
            spec.a.x + (spec.b.x - spec.a.x) * t,
            spec.a.y + (spec.b.y - spec.a.y) * t + 1.6,
            spec.a.z + (spec.b.z - spec.a.z) * t
          );
          dummy.quaternion.identity();
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          lightMeshRef.current.setMatrixAt(idx++, dummy.matrix);
        }
      }
      lightMeshRef.current.count = idx;
      lightMeshRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [segmentSpecs, dummy]);

  useFrame((state, delta) => {
    // Camera fly-to interpolation
    if (flyTargetRef.current && flyCamPosRef.current && controlsRef.current) {
      const alpha = 1 - Math.exp(-delta * 6.5);
      controlsRef.current.target.lerp(flyTargetRef.current, alpha);
      camera.position.lerp(flyCamPosRef.current, alpha);
      controlsRef.current.update();
      if (
        camera.position.distanceTo(flyCamPosRef.current) < 0.6 &&
        controlsRef.current.target.distanceTo(flyTargetRef.current) < 0.4
      ) {
        flyTargetRef.current = null;
        flyCamPosRef.current = null;
      }
    }

    // Track LOD stage by camera distance
    if (controlsRef.current) {
      const dist = camera.position.distanceTo(controlsRef.current.target);
      const nextLod: LodStage = dist <= 58 ? "close" : dist <= 112 ? "mid" : "far";
      if (nextLod !== lastLodRef.current) {
        lastLodRef.current = nextLod;
        onLodChange(nextLod);
      }
    }

    // Label collision pass (~8x per second is plenty and keeps it cheap)
    labelCheckAccum.current += delta;
    if (labelCheckAccum.current > 0.12) {
      labelCheckAccum.current = 0;
      const entries = Array.from(labelRegistry.current.values()).sort(
        (a, b) => b.priority - a.priority
      );
      const placed: DOMRect[] = [];
      const pad = 3;
      for (const { el } of entries) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        const hit = placed.some(
          (p) =>
            r.left < p.right + pad &&
            r.right > p.left - pad &&
            r.top < p.bottom + pad &&
            r.bottom > p.top - pad
        );
        const visible = !hit;
        if (visible) placed.push(r);
        const next = visible ? "1" : "0";
        if (el.style.opacity !== next) el.style.opacity = next;
      }
    }

    // Update worker dot & collar ring instances at smooth 60fps
    if (workerMeshRef.current && workerHaloMeshRef.current) {
      const pulse = 1 + Math.sin(state.clock.elapsedTime * 5) * 0.2;
      const lerpAlpha = 1 - Math.exp(-delta * 6.0);

      for (let i = 0; i < workers.length; i++) {
        const w = workers[i];
        let rPos = renderedPositionsRef.current[w.id];
        if (!rPos) {
          rPos = new THREE.Vector3(w.position.x, w.position.y, w.position.z);
          renderedPositionsRef.current[w.id] = rPos;
        } else {
          rPos.x += (w.position.x - rPos.x) * lerpAlpha;
          rPos.y += (w.position.y - rPos.y) * lerpAlpha;
          rPos.z += (w.position.z - rPos.z) * lerpAlpha;
        }

        const levelActive = levelSelectorMatches(levelFilter, w.level);
        const isSelected = w.id === selectedWorkerId;
        const isHovered = w.id === hoveredWorkerId;
        const baseScale = isSelected
          ? 1.4
          : isHovered
          ? 1.38
          : w.status === "Alert"
          ? 1.35 * pulse
          : 1.15;
        const finalScale = levelActive ? baseScale : baseScale * 0.52;

        // Main bright sphere dot
        dummy.position.set(rPos.x, rPos.y + 1.05, rPos.z);
        dummy.rotation.set(0, w.heading, 0);
        dummy.scale.set(finalScale, finalScale, finalScale);
        dummy.updateMatrix();
        workerMeshRef.current.setMatrixAt(i, dummy.matrix);

        tempColor.set(isSelected ? "#F2B04A" : getWorkerHex(w.status, isDark));
        if (!levelActive) {
          tempColor.lerp(dimColor, 0.72);
        }
        workerMeshRef.current.setColorAt(i, tempColor);

        // Contrasting collar disc underneath for instant visual separation
        dummy.position.set(rPos.x, rPos.y + 0.35, rPos.z);
        dummy.rotation.set(-Math.PI / 2, 0, 0);
        dummy.scale.set(finalScale * 1.12, finalScale * 1.12, 1);
        dummy.updateMatrix();
        workerHaloMeshRef.current.setMatrixAt(i, dummy.matrix);
      }
      workerMeshRef.current.count = workers.length;
      workerMeshRef.current.instanceMatrix.needsUpdate = true;
      if (workerMeshRef.current.instanceColor) {
        workerMeshRef.current.instanceColor.needsUpdate = true;
      }

      workerHaloMeshRef.current.count = workers.length;
      workerHaloMeshRef.current.instanceMatrix.needsUpdate = true;
    }
  });

  const lineColor = isDark ? "#38E1F5" : "#1B3A57";
  const innerFloorColor = isDark ? "#040A11" : "#D3E4F2";
  const chamberFloorColor = isDark ? "#0E2233" : "#FFFFFF";
  const amberHex = isDark ? "#F2B04A" : "#C97D0C";

  const helixPoints = useMemo(
    () =>
      TUNNEL_NETWORK.rampHelixPoints.map(
        (p) => [p.x, p.y + 0.2, p.z] as [number, number, number]
      ),
    []
  );

  const handleWorkerClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (typeof e.instanceId === "number") {
      const w = workers[e.instanceId];
      if (w) selectWorker(w.id);
    }
  };

  const handleWorkerPointerMove = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (typeof e.instanceId === "number") {
      const w = workers[e.instanceId];
      if (w && w.id !== hoveredWorkerId) {
        setHoveredWorkerId(w.id);
        document.body.style.cursor = "pointer";
      }
    }
  };

  const handleWorkerPointerOut = () => {
    setHoveredWorkerId(null);
    document.body.style.cursor = "auto";
  };

  const hoveredWorker: Worker | null = useMemo(
    () => workers.find((w) => w.id === hoveredWorkerId) ?? null,
    [workers, hoveredWorkerId]
  );

  // Hide 3D HTML labels while SOS modal is open so focus stays 100% on emergency console
  const showLabels = !sosModalOpen;

  return (
    <>
      <color attach="background" args={[isDark ? "#060E16" : "#E9F2F9"]} />
      <ambientLight intensity={isDark ? 0.65 : 0.95} />
      <directionalLight position={[60, 120, 70]} intensity={isDark ? 0.5 : 0.7} />

      <OrbitControls
        ref={controlsRef}
        makeDefault
        enableDamping
        dampingFactor={0.07}
        minDistance={18}
        maxDistance={260}
        maxPolarAngle={Math.PI * 0.48}
        onStart={() => {
          flyTargetRef.current = null;
          flyCamPosRef.current = null;
        }}
      />

      {/* Architectural Grids + Elevation Tags */}
      {([1, 2, 3] as LevelId[]).map((lvl) => {
        const active = levelSelectorMatches(levelFilter, lvl);
        const y = LEVEL_META[lvl].y;
        return (
          <group key={`grid-${lvl}`}>
            <gridHelper
              args={[
                220,
                22,
                isDark ? "#133246" : "#B5CCE0",
                isDark ? "#0C1E2D" : "#D2E2F0",
              ]}
              position={[0, y - 0.18, 0]}
              material-transparent
              material-opacity={active ? (isDark ? 0.45 : 0.5) : 0.08}
            />
            {showLabels && active && lod !== "close" && (
              <Html
                position={[-98, y + 1.5, -50]}
                center
                zIndexRange={[1, 6]}
                style={{ pointerEvents: "none" }}
              >
                <div
                  ref={registerLabel(`level-${lvl}`, 80)}
                  className={`scene-label px-2 py-0.5 rounded text-[10px] font-mono font-semibold whitespace-nowrap border ${
                    isDark
                      ? "bg-[#08111A]/90 text-[#38E1F5] border-[#38E1F5]/35"
                      : "bg-white/95 text-[#1B3A57] border-[#1B3A57]/30"
                  }`}
                >
                  {LEVEL_META[lvl].code} · {LEVEL_META[lvl].label}
                </div>
              </Html>
            )}
          </group>
        );
      })}

      {/* Zone Floors */}
      {zones.map((zone) => {
        const active = levelSelectorMatches(levelFilter, zone.level);
        const opacity = active ? (isDark ? 0.14 : 0.16) : 0.03;
        const w = zone.bounds.maxX - zone.bounds.minX;
        const d = zone.bounds.maxZ - zone.bounds.minZ;
        const zoneHex = getZoneHex(zone.risk, isDark);

        return (
          <group key={zone.id} position={[zone.center.x, zone.center.y - 0.12, zone.center.z]}>
            <mesh rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[w, d]} />
              <meshBasicMaterial
                color={zoneHex}
                transparent
                opacity={opacity}
                depthWrite={false}
              />
            </mesh>
            {zone.risk === "Restricted" && active && (
              <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
                <planeGeometry args={[w, d]} />
                <meshBasicMaterial
                  map={hatchTexture}
                  transparent
                  opacity={0.48}
                  depthWrite={false}
                />
              </mesh>
            )}
            <Line
              points={[
                [-w / 2, 0.04, -d / 2],
                [w / 2, 0.04, -d / 2],
                [w / 2, 0.04, d / 2],
                [-w / 2, 0.04, d / 2],
                [-w / 2, 0.04, -d / 2],
              ]}
              color={zoneHex}
              lineWidth={active ? 1.1 : 0.5}
              transparent
              opacity={active ? 0.42 : 0.08}
            />
          </group>
        );
      })}

      {/* Tunnel Segments */}
      {segmentSpecs.map((spec) => {
        const active = levelSelectorMatches(levelFilter, spec.seg.level);
        const lineOpacity = active ? 0.72 : 0.16;
        const fillOpacity = active ? 0.94 : 0.18;
        const isRamp = spec.seg.widthType === "ramp";
        const color = isRamp ? amberHex : lineColor;

        return (
          <group key={spec.seg.id}>
            <mesh position={spec.mid} quaternion={spec.quat}>
              <boxGeometry args={[spec.width, 0.12, spec.length]} />
              <meshBasicMaterial
                color={innerFloorColor}
                transparent
                opacity={fillOpacity}
              />
            </mesh>

            <Line
              points={spec.leftPts}
              color={color}
              lineWidth={spec.seg.widthType === "main" ? 1.8 : 1.2}
              transparent
              opacity={lineOpacity}
            />
            <Line
              points={spec.rightPts}
              color={color}
              lineWidth={spec.seg.widthType === "main" ? 1.8 : 1.2}
              transparent
              opacity={lineOpacity}
            />

            {isDark && active && (
              <Line
                points={spec.centerPts}
                color={color}
                lineWidth={spec.seg.widthType === "main" ? 5 : 3}
                transparent
                opacity={0.09}
              />
            )}

            {active && lod !== "far" && spec.seg.hasFan && (
              <group position={[spec.mid.x, spec.mid.y + 0.65, spec.mid.z]}>
                <mesh rotation={[Math.PI / 2, 0, 0]}>
                  <torusGeometry args={[0.9, 0.12, 6, 16]} />
                  <meshBasicMaterial color={lineColor} transparent opacity={0.8} />
                </mesh>
              </group>
            )}

            {/* Chainage markers at Close zoom on alternating main ring segments so labels stay crisp */}
            {showLabels &&
              active &&
              lod === "close" &&
              spec.seg.widthType === "main" &&
              spec.segIdx % 2 === 0 &&
              spec.seg.lengthMeters >= 50 && (
                <Html
                  position={[spec.mid.x, spec.mid.y + 0.35, spec.mid.z]}
                  center
                  zIndexRange={[1, 6]}
                  style={{ pointerEvents: "none" }}
                >
                  <span
                    ref={registerLabel(`ch-${spec.segIdx}`, 20)}
                    className={`scene-label inline-block px-1.5 py-0.5 rounded text-[9px] font-mono whitespace-nowrap ${
                      isDark
                        ? "text-[#38E1F5]/85 bg-[#060E16]/85 border border-[#38E1F5]/20"
                        : "text-[#1B3A57]/85 bg-white/85 border border-[#1B3A57]/20"
                    }`}
                  >
                    CH {Math.round(spec.seg.lengthMeters / 50) * 50}m
                  </span>
                </Html>
              )}

            {active && lod === "close" && (
              <>
                {spec.seg.hasPipeTray && (
                  <>
                    <Line
                      points={spec.pipePts}
                      color={isDark ? "#59E8A8" : "#22A56A"}
                      lineWidth={1.1}
                      transparent
                      opacity={0.75}
                    />
                    <Line
                      points={spec.cablePts}
                      color={amberHex}
                      lineWidth={1.1}
                      transparent
                      opacity={0.75}
                    />
                  </>
                )}
                <Line
                  points={spec.centerPts}
                  color={lineColor}
                  lineWidth={0.8}
                  dashed
                  dashSize={1.4}
                  gapSize={1.2}
                  transparent
                  opacity={0.32}
                />
              </>
            )}
          </group>
        );
      })}

      {/* Spiral Ramp Helix + Ramp Arrows */}
      <Line
        points={helixPoints}
        color={amberHex}
        lineWidth={2.2}
        transparent
        opacity={levelFilter === "ALL" ? 0.85 : 0.45}
      />
      {lod !== "far" &&
        [10, 22, 34].map((ptIdx) => {
          const curr = TUNNEL_NETWORK.rampHelixPoints[ptIdx];
          const next = TUNNEL_NETWORK.rampHelixPoints[ptIdx + 1];
          if (!curr || !next) return null;
          const yaw = Math.atan2(next.x - curr.x, next.z - curr.z);
          return (
            <mesh
              key={`ramp-arrow-${ptIdx}`}
              position={[curr.x, curr.y + 0.45, curr.z]}
              rotation={[Math.PI / 2, 0, -yaw]}
            >
              <coneGeometry args={[0.65, 1.5, 8]} />
              <meshBasicMaterial color={amberHex} transparent opacity={0.9} />
            </mesh>
          );
        })}

      {/* Vertical Shafts */}
      {[
        { x: -26, z: 0, label: "LIFT SHAFT", color: lineColor },
        { x: 24, z: 0, label: "VENT SHAFT", color: amberHex },
      ].map((shaft) => (
        <group key={shaft.label} position={[shaft.x, 0, shaft.z]}>
          <mesh>
            <cylinderGeometry args={[2.1, 2.1, 52, 16, 1, true]} />
            <meshBasicMaterial
              color={shaft.color}
              wireframe
              transparent
              opacity={0.32}
            />
          </mesh>
          {lod === "close" && (
            <Line
              points={[
                [1.4, LEVEL_META[3].y, 0],
                [1.4, LEVEL_META[1].y, 0],
              ]}
              color={amberHex}
              lineWidth={1.5}
              dashed
              dashSize={0.9}
              gapSize={0.6}
            />
          )}
        </group>
      ))}

      {/* Chambers */}
      {TUNNEL_NETWORK.chambers.map((ch) => {
        const active = levelSelectorMatches(levelFilter, ch.level);
        const hw = ch.width / 2;
        const hd = ch.depth / 2;
        const opacity = active ? 0.82 : 0.16;

        return (
          <group key={ch.id} position={[ch.x, ch.y, ch.z]}>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.04, 0]}>
              <planeGeometry args={[ch.width, ch.depth]} />
              <meshBasicMaterial
                color={chamberFloorColor}
                transparent
                opacity={active ? 0.88 : 0.15}
              />
            </mesh>
            <Line
              points={[
                [-hw, 0.12, -hd],
                [hw, 0.12, -hd],
                [hw, 0.12, hd],
                [-hw, 0.12, hd],
                [-hw, 0.12, -hd],
              ]}
              color={lineColor}
              lineWidth={active ? 2.2 : 0.9}
              transparent
              opacity={opacity}
            />

            {showLabels && active && lod !== "far" && (
              <>
                <Html
                  position={[0, 1.8, 0]}
                  center
                  zIndexRange={[1, 6]}
                  style={{ pointerEvents: "none" }}
                >
                  <div
                    ref={registerLabel(`chamber-${ch.id}`, 60)}
                    className={`scene-label px-1.5 py-0.5 rounded text-[10px] font-medium whitespace-nowrap border ${
                      isDark
                        ? "bg-[#08111A]/90 text-[#E6F1F5] border-[#38E1F5]/30"
                        : "bg-white/95 text-[#0B1F2A] border-[#1B3A57]/30"
                    }`}
                  >
                    {ch.name}
                  </div>
                </Html>
                <mesh position={[0, 0.3, -hd]}>
                  <boxGeometry args={[2.2, 0.5, 0.4]} />
                  <meshBasicMaterial color={amberHex} transparent opacity={0.8} />
                </mesh>
              </>
            )}

            {active && lod === "close" && (
              <mesh position={[0, 0.6, 0]}>
                <boxGeometry
                  args={
                    ch.equipment === "vehicle" || ch.equipment === "drill_rig"
                      ? [3.6, 1.1, 1.8]
                      : [2.2, 1.2, 2.0]
                  }
                />
                <meshBasicMaterial
                  color={ch.equipment === "med_pod" ? "#3FD58B" : amberHex}
                  wireframe
                />
              </mesh>
            )}
          </group>
        );
      })}

      {/* Instanced Arches & Ceiling Lights */}
      <instancedMesh
        ref={archMeshRef}
        args={[undefined, undefined, 360]}
        visible={lod !== "far"}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial color={lineColor} wireframe transparent opacity={0.45} />
      </instancedMesh>

      <instancedMesh
        ref={lightMeshRef}
        args={[undefined, undefined, 320]}
        visible={lod === "close"}
      >
        <sphereGeometry args={[0.25, 6, 6]} />
        <meshBasicMaterial color="#FFF3C4" toneMapped={false} />
      </instancedMesh>

      {/* Junction Numbers + Gas Sensors / Emergency Phones */}
      {showLabels &&
        lod !== "far" &&
        TUNNEL_NETWORK.junctions.map((j) => {
          const active = levelSelectorMatches(levelFilter, j.level);
          if (!active) return null;
          const slotNum = Number(j.code.split("-")[1]);
          if (lod === "mid" && slotNum % 2 !== 0 && !j.isPortal && !j.isShaftNode) return null;

          return (
            <group key={j.id} position={[j.x, j.y, j.z]}>
              <Html
                position={[0, 0.65, 0]}
                center
                zIndexRange={[1, 6]}
                style={{ pointerEvents: "none" }}
              >
                <span
                  ref={registerLabel(`junction-${j.id}`, j.isPortal || j.isShaftNode ? 50 : 40)}
                  className={`scene-label inline-block px-1.5 py-0.5 rounded text-[9px] font-mono whitespace-nowrap ${
                    isDark ? "text-[#B8CAD4] bg-[#08111A]/85" : "text-[#1B3A57] bg-white/90"
                  }`}
                >
                  {j.code}
                </span>
              </Html>
              {lod === "close" && j.hasGasSensor && (
                <mesh position={[1.4, 0.9, 1.2]}>
                  <octahedronGeometry args={[0.42, 0]} />
                  <meshBasicMaterial color="#3FD58B" toneMapped={false} />
                </mesh>
              )}
              {lod === "close" && j.hasEmergencyPhone && (
                <mesh position={[-1.4, 0.85, -1.2]}>
                  <boxGeometry args={[0.5, 0.8, 0.4]} />
                  <meshBasicMaterial color="#F2B04A" toneMapped={false} />
                </mesh>
              )}
            </group>
          );
        })}

      {/* Facility Markers: Exits, Assembly Points, Medical Bays */}
      {TUNNEL_NETWORK.facilities
        .filter((f) => f.kind === "exit" || f.kind === "assembly" || f.kind === "medical")
        .map((fac) => {
          const active = levelSelectorMatches(levelFilter, fac.level);
          const color =
            fac.kind === "exit"
              ? evacuationActive
                ? "#3FD58B"
                : isDark
                ? "#38E1F5"
                : "#037690"
              : fac.kind === "assembly"
              ? "#22C58B"
              : "#F2646A";

          return (
            <group key={fac.id} position={[fac.x, fac.y + 0.5, fac.z]}>
              <mesh>
                <cylinderGeometry
                  args={[
                    evacuationActive && fac.kind === "exit" ? 2.4 : 1.5,
                    evacuationActive && fac.kind === "exit" ? 2.4 : 1.5,
                    0.35,
                    18,
                  ]}
                />
                <meshBasicMaterial
                  color={color}
                  transparent
                  opacity={active ? 0.85 : 0.2}
                  toneMapped={false}
                />
              </mesh>
              {showLabels && active && (
                <Html
                  position={[0, 2.1, 0]}
                  center
                  zIndexRange={[1, 6]}
                  style={{ pointerEvents: "none" }}
                >
                  <div
                    ref={registerLabel(`facility-${fac.id}`, 90)}
                    className="scene-label px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold whitespace-nowrap border shadow-sm"
                    style={{
                      color: isDark ? "#E6F1F5" : "#0B1F2A",
                      backgroundColor: isDark ? "rgba(8, 17, 26, 0.90)" : "rgba(255,255,255,0.94)",
                      borderColor: color,
                    }}
                  >
                    {fac.code}
                  </div>
                </Html>
              )}
            </group>
          );
        })}

      {/* Contrasting Dark/Light Collar Disc under each worker */}
      <instancedMesh
        ref={workerHaloMeshRef}
        args={[undefined, undefined, Math.max(1, workers.length)]}
      >
        <ringGeometry args={[1.05, 1.55, 20]} />
        <meshBasicMaterial
          color={isDark ? "#050B11" : "#FFFFFF"}
          side={THREE.DoubleSide}
          transparent
          opacity={0.85}
        />
      </instancedMesh>

      {/* Instanced Bright Worker Dots (toneMapped=false for crisp luminous color) */}
      <instancedMesh
        ref={workerMeshRef}
        args={[undefined, undefined, Math.max(1, workers.length)]}
        onClick={handleWorkerClick}
        onPointerMove={handleWorkerPointerMove}
        onPointerOut={handleWorkerPointerOut}
      >
        <sphereGeometry args={[1.25, 18, 18]} />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>

      {/* Selected Worker: Amber Ring, Dashed Live Trail, Heading Arrow */}
      {selectedWorker && (
        <group>
          <mesh
            position={[
              selectedWorker.position.x,
              selectedWorker.position.y + 0.35,
              selectedWorker.position.z,
            ]}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <ringGeometry args={[2.1, 2.95, 32]} />
            <meshBasicMaterial color="#F2B04A" side={THREE.DoubleSide} toneMapped={false} />
          </mesh>
          <mesh
            position={[
              selectedWorker.position.x + Math.sin(selectedWorker.heading) * 3.3,
              selectedWorker.position.y + 1.0,
              selectedWorker.position.z + Math.cos(selectedWorker.heading) * 3.3,
            ]}
            rotation={[Math.PI / 2, 0, -selectedWorker.heading]}
          >
            <coneGeometry args={[0.85, 2.0, 10]} />
            <meshBasicMaterial color="#F2B04A" toneMapped={false} />
          </mesh>
          {selectedWorker.trail.length >= 2 && (
            <Line
              points={[
                ...selectedWorker.trail.map(
                  (pt) => [pt.x, pt.y + 0.45, pt.z] as [number, number, number]
                ),
                [
                  selectedWorker.position.x,
                  selectedWorker.position.y + 0.45,
                  selectedWorker.position.z,
                ],
              ]}
              color="#F2B04A"
              lineWidth={2.4}
              dashed
              dashSize={1.2}
              gapSize={0.8}
            />
          )}
        </group>
      )}

      {/* Active Incident Escape/Medical Route Line */}
      {activeIncident &&
        activeIncident.state !== "Resolved" &&
        activeIncident.routeToTarget.length >= 2 && (
          <Line
            points={activeIncident.routeToTarget.map(
              (pt) => [pt.x, pt.y + 0.7, pt.z] as [number, number, number]
            )}
            color={isDark ? "#FF3D5E" : "#E0203F"}
            lineWidth={3.2}
            dashed
            dashSize={1.8}
            gapSize={0.9}
          />
        )}

      {/* Hovered Worker Floating Tooltip */}
      {showLabels && hoveredWorker && (
        <Html
          position={[
            hoveredWorker.position.x,
            hoveredWorker.position.y + 3.4,
            hoveredWorker.position.z,
          ]}
          center
          zIndexRange={[1, 8]}
          style={{ pointerEvents: "none" }}
        >
          <div className="glass-panel rounded-lg px-2.5 py-1.5 text-xs whitespace-nowrap">
            <div className="font-semibold text-ink">{hoveredWorker.name}</div>
            <div className="font-mono text-[10px] text-muted">
              {hoveredWorker.id} · {hoveredWorker.status}
            </div>
          </div>
        </Html>
      )}
    </>
  );
};

export const UndergroundBlueprint3D: React.FC<{
  surfaceMode: boolean;
  onSetSurfaceMode: (surface: boolean) => void;
}> = ({ surfaceMode, onSetSurfaceMode }) => {
  const levelFilter = useAppStore((s) => s.levelFilter);
  const setLevelFilter = useAppStore((s) => s.setLevelFilter);
  const triggerIsometricPreset = useAppStore((s) => s.triggerIsometricPreset);
  const evacuationActive = useAppStore((s) => s.evacuationActive);
  const [lod, setLod] = useState<LodStage>("far");
  const [hoveredWorkerId, setHoveredWorkerId] = useState<string | null>(null);
  const containerWidth = useElementWidth();
  // Below these widths the toolbar drops text labels instead of wrapping onto itself
  const compact = containerWidth.width > 0 && containerWidth.width < 720;
  const tight = containerWidth.width > 0 && containerWidth.width < 520;

  const levels: Array<{ id: LevelSelector; label: string; short: string }> = [
    { id: "ALL", label: "All Levels", short: "All" },
    { id: "L1", label: "L1 · 380", short: "L1" },
    { id: "L2", label: "L2 · 420", short: "L2" },
    { id: "L3", label: "L3 · 460", short: "L3" },
  ];

  const legendItems = [
    { label: "Working", color: "var(--status-working)" },
    { label: "Moving", color: "var(--status-moving)" },
    { label: "Standby", color: "var(--status-standby)" },
    { label: "Alert", color: "var(--status-alert)" },
    { label: "Assembled", color: "var(--status-assembled)" },
  ];

  return (
    <div
      ref={containerWidth.ref}
      className="relative isolate z-0 w-full h-full overflow-hidden rounded-2xl border border-border bg-[var(--bg-blueprint)]"
    >
      <Canvas
        camera={{ position: [112, 86, 122], fov: 42, near: 0.5, far: 700 }}
        dpr={[1, 2]}
        gl={{ antialias: true, powerPreference: "high-performance" }}
      >
        <BlueprintScene
          lod={lod}
          onLodChange={setLod}
          hoveredWorkerId={hoveredWorkerId}
          setHoveredWorkerId={setHoveredWorkerId}
        />
      </Canvas>

      {/* Top toolbar: one row that never wraps; labels shorten as space runs out */}
      <div
        className={`absolute top-3 left-3 right-3 flex items-center justify-between gap-2 z-10 pointer-events-none ${
          tight ? "flex-wrap" : ""
        }`}
      >
        <div className="flex items-center gap-2 pointer-events-auto">
          <div
            className="glass-panel rounded-xl p-1 flex items-center gap-0.5"
            role="group"
            aria-label="Underground level filter"
          >
            {!tight && (
              <Layers className="w-3.5 h-3.5 text-accent ml-1.5 mr-1 shrink-0" aria-hidden="true" />
            )}
            {levels.map((lvl) => {
              const active = levelFilter === lvl.id;
              return (
                <button
                  key={lvl.id}
                  type="button"
                  onClick={() => setLevelFilter(lvl.id)}
                  aria-pressed={active}
                  title={lvl.label}
                  className={`${tight ? "px-2" : "px-2.5"} py-1 rounded-lg text-xs font-mono font-medium whitespace-nowrap transition-colors duration-150 ${
                    active
                      ? "bg-accent text-[#06111A] shadow-sm"
                      : "text-muted hover:text-ink hover:bg-panel-elevated/60"
                  }`}
                >
                  {compact ? lvl.short : lvl.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={triggerIsometricPreset}
            aria-label="Reset camera to isometric view"
            title="Reset camera to isometric view"
            className="glass-panel rounded-xl h-[34px] px-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-ink hover:border-border-strong whitespace-nowrap transition-colors shrink-0"
          >
            <Compass className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" />
            {!compact && <span>Isometric</span>}
          </button>
        </div>

        {/* Underground / Surface Switch */}
        <div
          role="group"
          aria-label="View mode toggle"
          className="glass-panel rounded-xl p-1 flex items-center gap-0.5 pointer-events-auto shrink-0"
        >
          <button
            type="button"
            onClick={() => onSetSurfaceMode(false)}
            aria-pressed={!surfaceMode}
            aria-label="Underground view"
            title="Underground view"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors duration-150 ${
              !surfaceMode
                ? "bg-accent text-[#06111A] shadow-sm"
                : "text-muted hover:text-ink"
            }`}
          >
            <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            {!compact && <span>Underground</span>}
          </button>
          <button
            type="button"
            onClick={() => onSetSurfaceMode(true)}
            aria-pressed={surfaceMode}
            aria-label="Surface view"
            title="Surface view"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors duration-150 ${
              surfaceMode
                ? "bg-accent text-[#06111A] shadow-sm"
                : "text-muted hover:text-ink"
            }`}
          >
            <Globe className="w-3.5 h-3.5" aria-hidden="true" />
            {!compact && <span>Surface</span>}
          </button>
        </div>
      </div>

      {/* Bottom Floating Strip: LOD Detail + Worker Color Legend */}
      <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 z-10 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2">
          <div className="glass-panel rounded-lg px-2.5 py-1 text-[11px] font-mono text-muted flex items-center gap-2">
            <LocateFixed className="w-3 h-3 text-accent shrink-0" aria-hidden="true" />
            <span>DETAIL: {lod.toUpperCase()}</span>
            <span className="opacity-40 hidden sm:inline">|</span>
            <span className="hidden sm:inline">Click dot to focus · Drag to orbit</span>
          </div>
          {evacuationActive && (
            <div className="rounded-lg px-2.5 py-1 text-[11px] font-mono font-semibold bg-[var(--status-assembled)]/20 border border-[var(--status-assembled)] text-[var(--status-assembled)]">
              EVACUATION ROUTES ACTIVE
            </div>
          )}
        </div>

        <div className="glass-panel rounded-lg px-2.5 py-1 hidden md:flex items-center gap-3 text-[11px] text-muted">
          {legendItems.map((item) => (
            <span key={item.label} className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: item.color }}
                aria-hidden="true"
              />
              <span>{item.label}</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
};
