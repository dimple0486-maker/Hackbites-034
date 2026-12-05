import React, { useMemo, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Line } from "@react-three/drei";
import * as THREE from "three";
import { TUNNEL_NETWORK } from "@/data/tunnelGraph";
import { useAppStore } from "@/store/useAppStore";

const RotatingBlueprintWireframe: React.FC<{ isDark: boolean }> = ({ isDark }) => {
  const groupRef = useRef<THREE.Group>(null);

  useFrame((_, delta) => {
    if (groupRef.current) {
      groupRef.current.rotation.y += delta * 0.09;
    }
  });

  const segmentPairs = useMemo(() => {
    return TUNNEL_NETWORK.segments
      .map((seg) => {
        const a = TUNNEL_NETWORK.junctionMap[seg.fromId];
        const b = TUNNEL_NETWORK.junctionMap[seg.toId];
        if (!a || !b) return null;
        return {
          id: seg.id,
          widthType: seg.widthType,
          points: [
            [a.x * 0.08, a.y * 0.08, a.z * 0.08] as [number, number, number],
            [b.x * 0.08, b.y * 0.08, b.z * 0.08] as [number, number, number],
          ],
        };
      })
      .filter(Boolean) as Array<{
      id: string;
      widthType: "main" | "branch" | "ramp";
      points: [[number, number, number], [number, number, number]];
    }>;
  }, []);

  const helixPts = useMemo(
    () =>
      TUNNEL_NETWORK.rampHelixPoints.map(
        (p) => [p.x * 0.08, p.y * 0.08, p.z * 0.08] as [number, number, number]
      ),
    []
  );

  const lineColor = isDark ? "#38E1F5" : "#1B3A57";
  const accentColor = isDark ? "#F2B04A" : "#C97D0C";

  return (
    <group ref={groupRef} rotation={[0.25, 0.5, 0]}>
      {segmentPairs.map((seg) => (
        <Line
          key={seg.id}
          points={seg.points}
          color={seg.widthType === "ramp" ? accentColor : lineColor}
          lineWidth={seg.widthType === "main" ? 1.8 : 1.0}
          transparent
          opacity={seg.widthType === "main" ? 0.85 : 0.45}
        />
      ))}
      <Line
        points={helixPts}
        color={accentColor}
        lineWidth={1.6}
        transparent
        opacity={0.75}
      />
      {TUNNEL_NETWORK.chambers.map((ch) => (
        <mesh
          key={ch.id}
          position={[ch.x * 0.08, ch.y * 0.08, ch.z * 0.08]}
        >
          <boxGeometry args={[ch.width * 0.08, 0.16, ch.depth * 0.08]} />
          <meshBasicMaterial
            color={lineColor}
            wireframe
            transparent
            opacity={0.4}
          />
        </mesh>
      ))}
    </group>
  );
};

export const LoginWireframeCanvas: React.FC = () => {
  const theme = useAppStore((s) => s.theme);
  const isDark = theme === "dark";

  return (
    <div className="relative w-full h-full overflow-hidden blueprint-grid-bg">
      <Canvas
        camera={{ position: [12, 7.5, 13], fov: 40 }}
        dpr={[1, 1.5]}
        gl={{ antialias: true, alpha: true }}
      >
        <ambientLight intensity={0.7} />
        <RotatingBlueprintWireframe isDark={isDark} />
      </Canvas>
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background: isDark
            ? "radial-gradient(circle at 50% 50%, transparent 35%, #08111A 92%)"
            : "radial-gradient(circle at 50% 50%, transparent 40%, #E9F2F9 94%)",
        }}
      />
    </div>
  );
};
