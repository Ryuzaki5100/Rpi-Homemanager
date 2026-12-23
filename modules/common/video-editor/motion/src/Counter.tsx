import { AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";

export const counterDefaults = { from: 0, to: 47, prefix: "", suffix: "", label: "DEATHS", color: "#ff3b3b" };

// A stat slams in, counts up, and lands with a kick on the final value.
export const Counter = ({ from, to, prefix, suffix, label, color }: typeof counterDefaults) => {
  const frame = useCurrentFrame();
  const { fps, height: H, durationInFrames: N } = useVideoConfig();
  const land = Math.round(fps * 1.1);
  const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
  const value = Math.round(interpolate(frame, [fps * 0.15, land], [from, to], { ...clamp, easing: Easing.out(Easing.cubic) }));
  const enter = spring({ frame, fps, config: { damping: 14, stiffness: 200 } });
  const kick = frame < land ? 0 : Math.exp(-(frame - land) / (fps * 0.09));
  const out = interpolate(frame, [N - fps * 0.2, N - 1], [1, 0], clamp);
  return (
    <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", opacity: out, color: "white",
      fontFamily: '"Montserrat Black", Montserrat, sans-serif', fontWeight: 900, textAlign: "center", paintOrder: "stroke fill",
      WebkitTextStroke: `${H * 0.02}px #111`, transform: `scale(${enter * (1 + kick * 0.22)}) rotate(${kick * -3}deg)` }}>
      <div style={{ fontSize: H * 0.3, lineHeight: 1, color: frame >= land ? color : "white", fontVariantNumeric: "tabular-nums" }}>{prefix}{value.toLocaleString("en")}{suffix}</div>
      <div style={{ fontSize: H * 0.075, letterSpacing: "0.08em" }}>{label}</div>
    </AbsoluteFill>
  );
};
