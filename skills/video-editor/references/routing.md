# Routing: what a moment gets

Go through the transcript beat by beat. For each beat, answer in order and stop at the first yes.

1. **Is the footage already funny, scary or clear?** Add nothing. This is the usual answer.
2. **Would a cut do it?** Cut to the face, cut away early, hold one second longer.
3. **Would a zoom, freeze or silence do it?** Those are plan fields and cost nothing.
4. **Does the viewer need to see something the footage does not show?** Only now pick an engine.

| The moment | Engine | Example |
|---|---|---|
| A hit, death, pickup, spell or spawn, in a pixel or arcade tone | `pixelfx` | crit burst on the frame the monster connects |
| A number, list, comparison, label or arrow | `remotion` | "death 47" counts up as it is said; a circle on the thing in the corner |
| A curve, formula, algorithm, map or diagram that must be *right* | `manim` | panic over time; how the level generator picks rooms |
| Words or objects that should have weight and get wrecked | `rapier` | SKILL ISSUE blocks stack, then a ball flattens them |
| A 3D object to look at, no collisions | `r3f` | the item turning slowly while it is described |
| The game's own assets, realistic light, or a shot the game cannot do | `blender` | slow orbit of the entity's model for a lore aside |
| A whole aside in another visual language, 5 to 30 s | `opuscar` | lore told as found footage; a mock news report |
| A shared reaction the audience knows | `meme` | from the user's tagged folder, 0.5 to 2 s |

When two fit, take the higher row for speed and the one whose *look matches the video*. One video uses two
or three engines, not eight. Pixel effects over realistic horror look like stickers; use them there only
as a deliberate joke.

## Limits

- At most about four of these a minute, never two at once, and four seconds of clean footage between them
  (`vedit check` enforces overlap and warns on the rest).
- Nothing over the build-up to a scare, over a sincere moment, or over a joke's punchline words.
- A meme answers something specific that was just said or done. Used once. If it needs explaining, drop it.
- Keep faces, captions, health bars and whatever the player is looking at uncovered.
- Costly shots (`blender`, `opuscar`) need the user's yes on a still first, and only for the best moments.

## By mood

| Mood | Lean on | Avoid |
|---|---|---|
| Chaotic, funny | punch zooms, freezes, `rapier`, `meme`, `pixelfx` | long set pieces, music that never stops |
| Horror, tense | held shots, silence, slow zoom, `opuscar` found footage | captions over the scare, memes before it |
| Devlog, explaining | `manim`, `remotion`, callouts | shake, meme reactions to your own explanation |
| Cinematic trailer | cuts on beats, `blender`, title cards | facecam, cartoon effects |
