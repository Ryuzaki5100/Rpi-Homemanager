import { type ReactNode, useEffect, useState } from "react";
import { continueRender, delayRender, staticFile } from "remotion";

const font = typeof document === "undefined" ? null : new FontFace("Montserrat Black", `url(${staticFile("Montserrat-Black.otf")})`);

// Canvas textures are drawn once, so nothing may render before the font is in.
export const FontGate = ({ children }: { children: ReactNode }) => {
  const [handle] = useState(() => delayRender("font"));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    font!.load().then((f) => {
      document.fonts.add(f);
      setReady(true);
    });
  }, []);
  useEffect(() => {
    if (ready) continueRender(handle);
  }, [ready, handle]);
  return ready ? children : null;
};
