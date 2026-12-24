import { CuboidCollider, RigidBody } from "@react-three/rapier";
import { useMemo } from "react";
import { CanvasTexture, SRGBColorSpace } from "three";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { PhysicsStage } from "./PhysicsStage";

export const smashDefaults = { text: "SKILL ISSUE", color: "#ffb000", ballColor: "#d8262c", ball: true, hit: 1.6 };

const useFace = (ch: string, color: string) =>
  useMemo(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const x = c.getContext("2d")!;
    x.fillStyle = color;
    x.fillRect(0, 0, 256, 256);
    x.lineWidth = 18;
    x.strokeStyle = "rgba(0,0,0,.35)";
    x.strokeRect(9, 9, 238, 238);
    x.fillStyle = "#141414";
    x.font = "900 190px 'Montserrat Black', Montserrat, sans-serif";
    x.textAlign = "center";
    x.textBaseline = "middle";
    x.fillText(ch, 128, 140);
    const t = new CanvasTexture(c);
    t.colorSpace = SRGBColorSpace;
    return t;
  }, [ch, color]);

const Letter = ({ ch, x, y, i, color }: { ch: string; x: number; y: number; i: number; color: string }) => {
  const map = useFace(ch, color);
  return (
    <RigidBody position={[x, y + 3.5 + i * 0.1, 0]} rotation={[0, Math.sin(i * 7.3) * 0.08, Math.sin(i * 7.3) * 0.02]} restitution={0} friction={0.9}>
      <mesh castShadow receiveShadow>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial map={map} roughness={0.55} />
      </mesh>
    </RigidBody>
  );
};

const Fade = () => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames: N } = useVideoConfig();
  return interpolate(frame, [N - fps * 0.25, N - 1], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
};

// Letter blocks drop and stack into words, stay readable, then a ball wrecks
// them `hit` seconds in. Put the sound effect and any freeze on that moment.
export const Smash = ({ text, color, ballColor, ball, hit }: typeof smashDefaults) => {
  const rows = text.toUpperCase().split(" ");
  const widest = Math.max(...rows.map((r) => r.length));
  const order = (r: number, k: number) => rows.slice(r + 1).join("").length + k; // bottom row lands first
  return (
    <div style={{ opacity: Fade() }}>
      <PhysicsStage gravity={[0, -22, 0]} camera={{ position: [0, 2.4, Math.max(9, widest * 1.7)], fov: 42 }}>
        <ambientLight intensity={1.1} />
        <directionalLight position={[5, 9, 7]} intensity={2.6} castShadow />
        <CuboidCollider args={[40, 0.5, 40]} position={[0, -1, 0]} />
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.49, 0]} receiveShadow>
          <planeGeometry args={[80, 80]} />
          <shadowMaterial opacity={0.35} />
        </mesh>
        {rows.map((row, r) =>
          [...row].map((ch, k) => (
            <Letter key={`${r}-${k}`} ch={ch} i={order(r, k)} color={color} x={(k - (row.length - 1) / 2) * 1.08} y={(rows.length - 1 - r) * 2.2} />
          )),
        )}
        {ball && (
          <RigidBody colliders="ball" density={6} position={[-24 * hit - widest / 2, rows.length * 0.5, 0.25]} linearVelocity={[24, 0, 0]} gravityScale={0}>
            <mesh castShadow>
              <sphereGeometry args={[1, 48, 32]} />
              <meshStandardMaterial color={ballColor} roughness={0.25} metalness={0.2} />
            </mesh>
          </RigidBody>
        )}
      </PhysicsStage>
    </div>
  );
};
