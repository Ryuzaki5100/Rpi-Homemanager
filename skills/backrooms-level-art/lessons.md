# Lessons from Level 0 (apply before critique round 1)

- Lights are physically cool white; `colorTempK` stays honest. The yellow comes from bounce off the
  surfaces and from `hazeEmission`. For a visibly coloured light, use `tintStrength`.
- Describe materials in neutral light. A photo's colour cast is not the material's colour.
- Wallpaper pattern columns are about a third of a stud wide (repeat 24 per 10 studs). Far finer
  than a first guess.
- Large stains and puddles are world-space layers, never baked into the tile.
- One exposure for the whole level: `run_level` solves it once on the first bible camera and reuses
  it for every shot (the `ev` value in the `RESULT` line). Do not expose a dark area brighter.
- A prop in an unlit corner renders as a silhouette. Shoot scenarios in lit, open bays.
- Emptiness is the subject. Do not add objects to fill a frame.
