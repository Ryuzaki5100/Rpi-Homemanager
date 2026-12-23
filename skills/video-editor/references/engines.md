# Engines

Every overlay ends as a transparent `.mov` in `work/`, whichever engine made it. Look at stills before
rendering, on top of the real frame (a draft render does this). First runs are slower: npm packages and
Remotion's own headless browser are downloaded once.

**pixelfx** (MIT, 244 effects). `vedit fx "impact" --search`, then
`vedit fx impacts/crit-hit -o work/hit.mov [--scale 6] [--loops 2] [--opts '{"palette":[...]}']`.
Printed `pivot` is the effect's origin in unscaled pixels: place that point, not the clip's centre, on the
contact point. New effects: `$VIDEO_PIXELFX/skills/pixelfx/SKILL.md`, in a writable copy.

**remotion / r3f / rapier.** The project's `motion/` folder.
`vedit motion motion Counter -o work/deaths.mov --props '{"to":47,"label":"DEATHS"}'`; add `--still 90` with a
`.png` output for a storyboard frame.
- Ready shots: `Callout`, `Counter`, `Smash` (stack, then wrecked at `hit` seconds). Common props: `seconds`,
  `fps`, `width`, `height` (1080x1920 for Shorts).
- New shot: add `motion/src/Name.tsx` and one line in the list in `Root.tsx`. Drive everything from
  `useCurrentFrame()`; no `Math.random()`, CSS transitions, `useFrame` or timers.
- Physics goes inside `PhysicsStage`, which steps the world once per video frame. Do not use rapier's bare
  `<Physics>`: it follows the wall clock and every render differs. Keep words readable about 0.6 s before
  the wreck.
- Before writing a shot, look for a ready one: `vedit remocn "glitch text" --search`, then
  `vedit remocn rgb-glitch-text --into motion` copies it (MIT, 935 components) into `motion/src/components/remocn/`.
  Register it in `Root.tsx`, importing from `@/components/remocn/...`. Many load Google Fonts over the network
  when rendering. They often paint an opaque `background`: delete it in your copy, or it hides the footage. Restyle it: a stock component left as it came looks stock.
- Shot ideas: `$VIDEO_SHOTCRAFT/references/shots/**` (124 cards, mostly in Chinese; each names its source
  under `demos/`). Read the card and its source, take the timing and easing, restyle to this video. Best
  here: `effects/impact-feedback`, `camera/crash-zoom-punch`, `typography/*`, `rhythm/speed-ramp-freeze`.
  Skip its product-promo workflow. Remotion is free for individuals and companies up to three people.

**manim.** Scene in `shots/x.py`, then `vedit manim shots/x.py Name -o work/x.mov [--size 1080x1920]`.
`BLACK` is a colour; use `weight="HEAVY"`. Give lines `stroke_width` 8 or more, or they vanish over gameplay.
No `MathTex` for plain words.

**blender.** The Blender MCP drives the user's open Blender: check with `get_addon_status`, work in a new file,
never save over theirs. Set film to transparent, output PNG with RGBA, render frames to `work/x/`, then
`vedit frames work/x -o work/x.mov --fps 30`. Preview stills first. Realistic work: the `blender-realism` skill.

**opuscar** (99 styles). Opaque full-frame scenes: lay one over a stretch of footage as a full-width
overlay, and add its sound as an `audio` item at the same moment. Read
`$VIDEO_OPUSCAR/AGENTS.md` and `styles/<name>/STYLE.md`; `backrooms`, `newsreel`, `news-package`, `security-xray`,
`pixel-rpg` and `telestrator` suit games. It needs a writable copy with its own packages:
`sh $VIDEO_OPUSCAR/plugin/skills/lemo-opuscar/scripts/setup.sh deps` installs it to `~/lemo-opuscar`; ask first.
Films made with it are the user's, commercial included; its guides may not be redistributed.

**Tape and CRT looks** over real footage: `retrocrt` (already installed) processes a whole clip; use the result as the source.

**meme.** From `memes/`. Keep `memes/index.json`: `[{"file","what","use_when","rights"}]`. If a clip is not
tagged, look at it, tag it, and show the user. Green screen: `"key": "0x00FF00"`.
