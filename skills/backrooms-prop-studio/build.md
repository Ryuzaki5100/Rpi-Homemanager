# Build: the script, the libraries, the commands

All commands run from the project root. `BLENDER=/Applications/Blender.app/Contents/MacOS/Blender`.
Blender is Z-up: X width, Y depth, Z height. The front of a prop faces +Y.

## 1. The script

One file, `assets/blender/<kit>/<kit>_prop_<name>_<variant>.py`, for example
`assets/blender/l0/l0_prop_filing_cabinet_a.py`. Copy the nearest finished prop and keep its
skeleton exactly:

```python
"""<id>: <one line>. <the reference study from realism.md section 1>

Run: blender -b --factory-startup --python assets/blender/<kit>/<id>.py [-- --bake]
Axes (Blender): X width, Y depth, Z height. Pivot at <pivot>. Front faces +Y (Roblox -Z).
Target <w> x <h> x <d> studs. Slots: <slot name> (<material key>), ...
Unbranded, no logos, no text.
"""
# imports and sys.path set-up copied from an existing prop: kit, propgen, props (reloaded)

MODULE_ID = "<id>"                      # must equal the file name
SLOTS = ["l0.paint_cream", "l0.plastic_black", "l0.fixture_metal"]   # bible material ids
PRIMARY = SLOTS[0]                      # the one slot left in the baked FBX
MAT_OPTS = {"l0.paint_cream": {"color": "#A39F8B", "rough_scale": 0.85, "dust": 0.12, "chip": 1.4}}
HAS_METAL = True                        # False: no metalness map is baked
BODY, TRIM, METAL = 0, 1, 2             # indices into SLOTS
MAX_TRIS = 2400

def parts(p):
    ...                                 # only geometry calls

def make(name=MODULE_ID):
    p = props.Parts(SLOTS)
    parts(p)
    obj = p.finish(name, fan="canon")   # always fan="canon"
    props.ground(obj)                   # lowest vertex to Z = 0 (floor pivots)
    return obj

def build(export=True, save=True, bake=False):
    return propgen.build(globals(), export, save, bake)

propgen.main(globals())                 # last line; importing the file must not build or print
```

`propgen.main` makes the file do nothing when imported (the preview and lineup tools import it)
and build when run. Wall-mounted props use `props.seat_on_wall(obj)` instead of `props.ground`;
copy `l0_prop_payphone_a.py` (back_centre) or `l0_prop_radiator_a.py` (back_foot).

## 2. Geometry calls (`props.Parts`)

| Call | Use for |
|---|---|
| `p.box(size, center, mat, rot=None, bevel=0.0, bevel_segments=1)` | panels, carcasses, drawers, slabs. `size` and `center` are (x, y, z) |
| `p.cylinder(r1, r2, height, center, mat, sides=8, rot=None)` | legs, knobs, casters, cones (r1 != r2) |
| `p.lathe(profile, center, mat, sides=16)` | turned shapes: vases, pedestals, bottles. `profile` is a list of (radius, z) |
| `p.loft(sections, mat, ...)` | any body whose cross-section changes: skins a list of equal-length point loops |
| `p.tube(path, radius, mat, closed=False, sides=4)` | bent tube and wire along a list of points: chair frames, cart baskets, cables |
| `p.aim(a, b, r1, r2, mat, sides=4)` | one straight rod from point a to point b |
| `p.slab(outline, thickness, matrix, mat)` | a flat plate with an arbitrary outline |
| `p.solid(points, faces, mat)` | hand-listed vertices and faces, for odd shapes |
| `p.text(body, width, height, matrix, mat)` | raised lettering; only when the text is the object |
| `propgen.oval(hx, hy, z, cx, cy, n=20, power=2.0)` | a superellipse loop for `loft`; power 2 is an ellipse, higher is squarer |
| `propgen.bowl(p, rows, mat, n=20, power=2.0)` | a hollow vessel with wall thickness: basins, tubs, bowls, buckets |
| `propgen.front_cyl(p, x, y, z, r, depth, mat, sides=10)` | a cylinder standing out of a front face: dials, knobs, lenses |
| `propgen.rail(p, a, b, r, mat, sides=4)` | a thin straight tube |
| `props.rr_loop(w, h, rc, ...)` | a rounded-rectangle loop for lofting soft boxes (cushions, appliance shells) |

Habits that keep props clean:

- Write dimensions as named numbers at the top of `parts` (W, D, H, T for thickness) and derive
  the rest, so a proportion fix is one edit.
- Use loops for anything repeated (drawers, slats, buttons, wires).
- Let parts overlap by 0.005 to 0.02 studs rather than touch exactly. Coplanar faces flicker in
  renders and in the game.
- No n-gons reach the export (`propgen.build` raises on them).
- Keep every part inside the stated dims; an output tray or a cord that sticks out changes the
  catalogue footprint. If an extra must stick out, the dims include it.

## 3. Materials

`SLOTS` lists bible material ids (`l0.<key>`). The kinds `propmats` can build today: plastic,
terracotta, glass, fabric, soil, leaf, cardboard, tape, paint, wood, metal (see `KINDS` and
`BUILD` in `lib/propmats.py` for the keys). Per-prop look is set by `MAT_OPTS`:
`color`, `dust`, `fade`, `stains`, `quilt`, `rings`, `paint_spots`, `scratches`, `dull`, `chip`,
`rough_scale`, `weave_amp`. What each should carry is in `texture-detail.md`.

## 4. Commands and what they write

| Command | Writes | Read |
|---|---|---|
| `$BLENDER -b --factory-startup --python assets/blender/<kit>/<id>.py` | FBX in `assets/exports/` (gitignored), multi-slot | `RESULT <id> {ok, dims, tris, export}` |
| the same with `-- --bake` | the four maps in `build/art/<slug>/props/textures/`, the atlas `<id>_uv.npz`, a one-slot FBX, an entry in `config/art/<slug>/prop-textures.json` | RESULT also has `textures` |
| `$BLENDER -b --factory-startup --python assets/blender/tools/prop_preview.py -- <id> [<id> ...]` | `build/art/<slug>/props/<id>.png`, 1280 x 960, Cycles, in a small lit set | the image |
| `$BLENDER -b --factory-startup --python assets/blender/tools/prop_lineup.py -- <id> ... [--per 7] [--flat] [--tag sheet]` | `build/art/<slug>/props/sheet_<n>.png`: props at common scale with the office chair and a 6-stud bar | the image |

`dims` in RESULT are Blender axes; the catalogue stores `[x width, height, depth]`. A run without
`--bake` takes seconds; a bake takes about a minute per prop. Iterate on geometry without
`--bake`, then bake once the forms pass.

The preview and lineup tools know how to hang wall-mounted props. If a new wall-mounted prop sits
on the floor in the sheet, add its id where `wall_clock`, `payphone` and `radiator` are handled in
`assets/blender/tools/prop_preview.py`.

## 5. MCP or headless

Use the Blender MCP (`execute_blender_code`, `look`) to try a shape or inspect a material
interactively, with code that calls the script's `make()`. Exports, bakes and saves run headless
only. Never export over MCP, never send the factory-reset call text over MCP (the add-on refuses
it and disconnects), and write files only when `bpy.app.background` is true.

## 6. Repeatability check

Before recording dims and tris, run the script twice without `--bake`. Both RESULT lines must be
identical. If they differ, something depends on scene state or an unordered set: fix it before
going on.
