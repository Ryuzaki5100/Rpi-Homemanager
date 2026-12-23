import { useThree } from "@react-three/fiber";
import { Physics, useRapier } from "@react-three/rapier";
import { ThreeCanvas } from "@remotion/three";
import { type ReactNode, Suspense, useLayoutEffect, useRef, useState } from "react";
import { continueRender, delayRender, useCurrentFrame, useVideoConfig } from "remotion";

// Rapier normally runs on wall-clock time, which would differ on every render.
// Here the world is paused and stepped exactly once per video frame, catching
// up from frame 0 when a render worker starts in the middle.
const Stepper = ({ onReady }: { onReady: () => void }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { step } = useRapier();
  const advance = useThree((s) => s.advance);
  const done = useRef(0);
  useLayoutEffect(() => {
    while (done.current < frame) {
      step(1 / fps);
      done.current++;
    }
    advance(performance.now());
    onReady();
  }, [frame, fps, step, advance, onReady]);
  return null;
};

export const PhysicsStage = ({ children, gravity = [0, -9.81, 0], camera }: {
  children: ReactNode; gravity?: [number, number, number]; camera?: { position: [number, number, number]; fov: number };
}) => {
  const { width, height, fps } = useVideoConfig();
  const frame = useCurrentFrame();
  const [handle] = useState(() => delayRender("physics"));
  const [ready] = useState(() => () => continueRender(handle));
  const last = useRef(0);
  const epoch = useRef(0);
  if (frame < last.current) epoch.current++; // scrubbing back restarts the world
  last.current = frame;
  return (
    <ThreeCanvas width={width} height={height} camera={camera ?? { position: [0, 2, 12], fov: 40 }} shadows gl={{ alpha: true }}>
      <Suspense fallback={null}>
        <Physics key={epoch.current} paused gravity={gravity} timeStep={1 / fps} interpolate={false}>
          {children}
          <Stepper onReady={ready} />
        </Physics>
      </Suspense>
    </ThreeCanvas>
  );
};
