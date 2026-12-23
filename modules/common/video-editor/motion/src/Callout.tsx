import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";

export const calloutDefaults = { text: "this guy", x: 0.62, y: 0.45, fromX: 0.35, fromY: 0.25, color: "#ffd400" };

// A hand-drawn circle and arrow around the thing the viewer should look at.
export const Callout = ({ text, x, y, fromX, fromY, color }: typeof calloutDefaults) => {
  const frame = useCurrentFrame();
  const { fps, width: W, height: H, durationInFrames: N } = useVideoConfig();
  const draw = (a: number, b: number) =>
    interpolate(frame / fps, [a, b], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const pop = spring({ frame, fps, config: { damping: 11, stiffness: 190 } });
  const out = interpolate(frame, [N - fps * 0.2, N - 1], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const [cx, cy, sx, sy, r] = [x * W, y * H, fromX * W, fromY * H, H * 0.11];
  const angle = Math.atan2(cy - sy, cx - sx);
  const [ex, ey] = [cx - Math.cos(angle) * r * 1.25, cy - Math.sin(angle) * r * 1.25];
  const wing = (d: number) => `L ${ex - Math.cos(angle + d) * r * 0.4} ${ey - Math.sin(angle + d) * r * 0.4}`;
  // Redraws at 8 fps so the line wobbles like ink.
  const j = (i: number) => Math.sin(Math.floor((frame / fps) * 8) * 12.9 + i * 78.2) * H * 0.004;
  const ring = Array.from({ length: 41 }, (_, i) => {
    const t = (i / 40) * Math.PI * 2.15 - 1.2;
    return `${i ? "L" : "M"} ${cx + Math.cos(t) * r * (1.12 - i * 0.003) + j(i)} ${cy + Math.sin(t) * r * (0.92 + i * 0.003) + j(i + 9)}`;
  }).join(" ");
  const line = (d: string, off: number) => (
    <path d={d} pathLength={1} strokeDasharray={1} strokeDashoffset={off} fill="none" strokeLinecap="round" strokeLinejoin="round" opacity={off === 1 ? 0 : 1} />
  );
  const art = (
    <>
      {line(`M ${sx} ${sy + H * 0.05} Q ${(sx + ex) / 2} ${(sy + ey) / 2 + H * 0.09} ${ex} ${ey}`, draw(0.12, 0.35))}
      {line(`M ${ex} ${ey} ${wing(0.55)} M ${ex} ${ey} ${wing(-0.55)}`, draw(0.33, 0.45))}
      {line(ring, draw(0.4, 0.75))}
    </>
  );
  return (
    <AbsoluteFill style={{ opacity: out }}>
      <svg viewBox={`0 0 ${W} ${H}`}>
        <g stroke="#111" strokeWidth={H * 0.018}>{art}</g>
        <g stroke={color} strokeWidth={H * 0.01}>{art}</g>
      </svg>
      <div style={{ position: "absolute", left: sx, top: sy, transform: `translate(-50%,-60%) scale(${pop}) rotate(-4deg)`,
        font: `900 ${H * 0.075}px "Montserrat Black", Montserrat, sans-serif`, color, whiteSpace: "nowrap",
        WebkitTextStroke: `${H * 0.014}px #111`, paintOrder: "stroke fill" }}>{text}</div>
    </AbsoluteFill>
  );
};
