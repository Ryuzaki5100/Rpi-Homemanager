# Materials and textures that hold up close

Props are textured with procedural shader graphs built by `assets/blender/lib/propmats.py`, then
baked to one atlas per prop: colour, normal (OpenGL, +Y), roughness and, where the prop has bare
metal, metalness. In Roblox these become one SurfaceAppearance. Everything the player sees up close
is in these four maps, so this is where a prop is won or lost.

## 1. What each map must carry

| Map | Must show | Failure |
|---|---|---|
| Colour | The base colour of each material, plus slow variation (fading, yellowing, dirt in recesses, stains with a cause), plus edge wear. No baked lighting or shadows. | One flat colour per part; pure white; pure black; saturated paint-bucket colour |
| Roughness | The most important map. Variation in gloss: polished where hands touch, dull where dust lies, fingerprints and wipe marks on glossy faces, streaks under outlets. | A uniform grey. A prop with flat roughness looks like plastic whatever its colour |
| Normal | Detail smaller than the geometry: grain, weave, orange-peel paint, pressed seams, slots, screw heads, dents, scratches, moulding texture. | Empty blue; or noise so strong the object looks like stone |
| Metalness | 1 only on bare metal (chrome, steel wire, aluminium). Painted metal is 0. Binary: no greys except at worn edges. | Painted surfaces marked metallic; everything at 0.5 |

Albedo limits: keep colour values between about 0.04 and 0.85 linear. Nothing in a real room is
blacker than black rubber or whiter than fresh paper. White china is about 0.75, black plastic
about 0.05.

## 2. Layering: how to build one material

Every material is the same five layers, bottom to top. `propmats` gives you them as options; add a
new option to the library when a prop needs a layer that does not exist (see section 5).

1. **Base**: the material's colour and roughness under neutral light. Take colours from the
   bible's `materials[]` and the level palette, shifted per prop with `MAT_OPTS` `color`. Colours
   described in the lore are under the level's yellow light; the material itself is more neutral
   than it looks in a photo.
2. **Micro surface**: what the material is. Paint has a faint orange peel. Moulded plastic has a
   fine stipple. Wood has grain along the part's long axis (the `grain` argument: "X", "Y" or
   "Z"), with rings on end grain. Fabric has a weave whose thread count gives about 8 to 12
   threads per stud (`weave_amp`, `quilt`). Brushed metal has streaks along one axis. China is
   smooth with almost no normal detail and low roughness.
3. **Macro variation**: slow change across the whole object at a scale of 1 to 4 studs: fading
   towards the top (`fade`), yellowing of old plastic, a slightly different tone per panel. Keep
   it within 10% of the base value. Without it the object looks computer-made.
4. **Wear with a cause**: edge wear on convex edges where paint chips to primer or metal (`chip`);
   scuffs in a band near the floor (`scuff_z`); scratches on working surfaces (`scratches`); ring
   marks on tops (`rings`); stains running down from outlets (`stains`); paint spots
   (`paint_spots`); dulled, handled areas (`dull`). Each option is a strength: 0 is none, 1 is
   normal use, above 1.5 is neglect. A Backrooms prop is used but not ruined: most strengths sit
   between 0.6 and 1.4.
5. **Dust**: a pale, rough layer on upward faces and in recesses (`dust`, 0.05 to 0.2). Dust
   raises roughness and lightens colour slightly; it never appears on vertical glossy faces or
   under overhangs.

Roughness guide (0 mirror, 1 chalk): chrome 0.15-0.25; china and enamel 0.15-0.3; gloss paint
0.3-0.4; moulded plastic 0.4-0.5; satin paint and laminate 0.45-0.6; brushed steel 0.35-0.5;
varnished wood 0.4-0.55; raw wood 0.7-0.8; rubber 0.75-0.9; fabric 0.85-0.95; dust +0.15 on
whatever it covers. Use `rough_scale` to move a material's whole range for one prop.

## 3. Texel density: how sharp the texture is

The atlas is 1024 x 1024 per prop (`SIZE` in `lib/prop_bake.py`). Sharpness is pixels per stud:

- A prop with 30 square studs of surface gets about 150 pixels per stud: crisp at arm's length.
- A sofa or bathtub with 120 square studs gets about 75 pixels per stud: soft when the player's
  face is against it. Fine weave and thin scratches will blur.

What you can do, in order:

1. **Match detail to density.** On a large prop, make the weave or grain coarser so it survives
   (a feature must be at least 3 pixels wide to read). A blurred fine weave looks worse than a
   clean coarse one.
2. **Stop wasting atlas space.** Hidden faces (undersides resting on the floor, backs against a
   wall for `back_centre` props, faces inside a closed cabinet) can be deleted from the mesh. Less
   surface means more pixels for what is seen.
3. **Put detail in geometry and the normal map's large features**, which hold up better than
   colour detail at low density.
4. **Raise the atlas size.** This is a library change (`SIZE`) that affects every prop, the bake
   time and the upload size, and Roblox scales down images above its own limit. Do not change it
   on your own: tell the user the measured density of the props that need it, check the current
   Roblox image-size limit in the Roblox docs, and ask.

Report the density of any prop under 80 pixels per stud in your final report.

## 4. Checking a bake

Open each map as an image. Then check, in the preview render:

1. **Three distances.** The prop must read at 30 studs (silhouette and main colours), at 10 studs
   (parts, gaps, gloss differences) and at 3 studs (grain, wear, small parts).
2. **Highlights.** Move your eye along a glossy face in the preview: the highlight must break up
   (smudges, wipe marks, orange peel). An unbroken highlight means roughness is flat.
3. **Seams.** No visible atlas seam across a flat face, no colour bleeding at island edges, no
   black pixels at edges.
4. **Blotches.** Low-frequency noise that is too strong looks like camouflage or mould (the first
   sofa and armchair in the Level 0 set had this). If you can see cloud shapes in the colour map,
   halve the strength or raise the frequency.
5. **No baked light.** The colour map has no shadow under handles and no highlight. Ambient
   occlusion goes into recess dirt, lightly, not into a dark halo.
6. **Neutral-light check.** Look at the colour map alone: the object should look plausible in
   daylight. The level's yellow comes from its lighting, not from the prop.

## 5. When the library lacks a material or a layer

Add it to `assets/blender/lib/propmats.py` as a new kind or a new option, following the existing
builders (`_paint`, `_metal`, `_wood`, `_fabric`, `_plastic`): each returns colour, roughness,
metalness and a height signal through `g.finish(...)`. Rules:

- Find nodes by `type`, never by name. Read enum identifiers from `bl_rna`, do not hardcode them.
- Colours go on shader node inputs.
- A new option must default to "off" so every existing prop bakes exactly as before. Re-run one
  old prop with `--bake` and compare its preview to confirm.
- A new bible material (`config/art/<slug>/bible.json` `materials[]`) needs an evidence class and
  a cite or rationale, and `BibleCheckCli` must pass.

Per-prop colour and wear go in the script's `MAT_OPTS`, never in `config/assets/materials.json`.

## 6. Lessons already paid for

- Always finish with `p.finish(name, fan="canon")`. Blender's own n-gon triangulation is not
  repeatable and breaks the stored atlas.
- The atlas layout is stored beside the maps (`<id>_uv.npz`) because smart projection is not
  repeatable. If you change the geometry, the atlas is rebuilt: re-bake and re-preview, and if the
  prop was already uploaded, its maps must be uploaded again (ask first).
- Baking is not byte-repeatable; dims and tris are. Record dims and tris from a non-bake run.
- A prop in an unlit corner renders as a silhouette. Judge materials in the preview set, which is
  lit, not in a dark scene.
- Roblox shows the baked maps under its own lighting and tone curve, flatter than Cycles. A prop
  that is only just readable in Blender will be mud in the game: keep clear value separation
  between parts (at least 0.1 linear between neighbouring materials).
