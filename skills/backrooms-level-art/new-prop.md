# New prop (Stage 4 detail)

1. Copy `assets/blender/l0/l0_prop_trash_bin_a.py` as the pattern: `MODULE_ID` (the file name),
   `make(name)` builds into the current scene (for placement), and `build(export=True, save=True)`
   builds from an empty scene. Running the script directly prints `RESULT <id> {dims, tris}` and
   also writes an FBX to `assets/exports/` (gitignored).
2. Use `assets/blender/lib/kit.py` and `assets/blender/lib/props.py`. Pivot at floor centre.
   Dims come from the bible's `objects[]`. Enforce the triangle budget with
   `props.tri_budget(objs, max_tris)`.
3. The bible object must name the module: `objects[].module` = the file's `MODULE_ID`. Without it
   the object is never placed in a render (run_level lists it under `unplaced`). A prop needs no
   catalog entry to appear in renders.
4. Add the catalog entry to `config/assets/catalog.json` (top-level `modules` array) with
   `"status": "modelled"` only when the prop is to ship (Stage 6). Copy the fields of an existing
   entry.
5. If `config/assets/materials.json` changed: `lune run scripts/gen-config.luau`.
6. Run `lune run tests/run.luau`.
