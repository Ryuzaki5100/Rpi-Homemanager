import type { ComponentType } from "react";
import { type CalculateMetadataFunction, Composition } from "remotion";
import { Callout, calloutDefaults } from "./Callout";
import { Counter, counterDefaults } from "./Counter";
import { FontGate } from "./Font";
import { Smash, smashDefaults } from "./Smash";

const gated = (Shot: ComponentType<any>) => (props: any) => (
  <FontGate>
    <Shot {...props} />
  </FontGate>
);

// Every shot has a transparent background. Props may override seconds, fps,
// width and height. Add a project's own shots to this list.
const list: [string, ComponentType<any>, Record<string, any>, number][] = [
  ["Callout", Callout, calloutDefaults, 2.5],
  ["Counter", Counter, counterDefaults, 2.5],
  ["Smash", Smash, smashDefaults, 3],
];
const shots = list.map(([id, shot, ...rest]) => [id, gated(shot), ...rest] as const);

const metadata: CalculateMetadataFunction<any> = ({ props }) => ({
  fps: props.fps,
  width: props.width,
  height: props.height,
  durationInFrames: Math.round(props.seconds * props.fps),
});

export const Root = () => (
  <>
    {shots.map(([id, component, defaults, seconds]) => (
      <Composition
        key={id}
        id={id}
        component={component}
        durationInFrames={60}
        fps={60}
        width={1920}
        height={1080}
        defaultProps={{ seconds, fps: 60, width: 1920, height: 1080, ...defaults }}
        calculateMetadata={metadata}
      />
    ))}
  </>
);
