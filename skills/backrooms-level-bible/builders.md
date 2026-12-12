# Material builders

Source: `config/art/builders.json` (names) and the header of `assets/blender/lib/matlib.py` (params,
defaults). Use a name exactly as listed. `materials[].params` takes only the keys shown here.

| Builder | Use it for | Params (default) |
|---|---|---|
| `wallpaper_pattern` | Wallpaper: stripes, chevron or damask_dots motif. Walls. | `motif`, `repeat` (4), `rows` (6), `contrast` (0.7), `fibre` (1.0), `mottle` (0.5) |
| `carpet_loop` | Loop-pile carpet. Floors. | `loops`, `mottle` (0.5), `pile` (1.0), `speckle` (1.0) |
| `ceiling_tile` | Suspended acoustic drop-ceiling tiles. Ceilings. | `tiles` (1), `groove` (0.025), `fissures` (1.0) |
| `drywall_paint` | Painted drywall; with `coat` > 0 it reads as moulded plastic. Walls, trim, props. | `peel` (1.0), `gloss` (0.45), `coat` (0) |
| `concrete` | Bare poured concrete. Floors, walls, ceilings. | `roughness` (0.85), `pores` (1.0), `mottle` (1.0) |
| `ceramic_tile` | Glazed tile with grout. Floors, walls. | `tiles` (4), `grout` (0.03), `gloss` (0.12) |
| `metal_brushed` | Brushed metal. Trim, fittings, props. | `roughness` (0.32), `streak` (1.0) |
| `wet_concrete` | Concrete with damp micro-variation and standing puddles. Floors. | the `concrete` params, plus `puddles` (0.35, coverage 0..1) and `puddleScale` (14, studs per puddle blob) |
| `wood_planks` | Boards with seams, staggered butt joints and sparse knots. Floors, trim. | `planks` (4, integer boards per tile), `grain` (1.0) |

Rules for every builder:

- Puddles and large stains are world-space layers in the render, never part of the tile. For
  `wet_concrete`, `puddles` and `puddleScale` are read by `stage.py`; the baked tile holds only the
  damp variation.
- `wear.stain` is baked at 5% strength; the large stain is a world-space layer (run_level header).
  Keep `stain` low in the bible.
- `palette` is 1 to 5 sRGB hex strings: `[0]` is the base colour, `[1]` the pattern colour.
- Params that drive `fract()` (`repeat`, `rows`, `planks`, `tiles`) must be integers.
