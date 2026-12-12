# Blender rules for the level art track

From `docs/BLENDER.md` and the Blender MCP instructions. Read before any Blender step.

1. Generator scripts are the source of truth. Anything built by hand that no script captures does
   not exist.
2. MCP builds and inspects (`look`, dims, tri counts). Exports and saves run headless:
   `Blender -b --factory-startup --python <script>`.
3. Never export over MCP. The add-on's context has no selected objects, and a retry once crashed
   the user's Blender (task 0085). `kit.export_fbx` and `kit.save_blend` do nothing unless
   `bpy.app.background` is true. Do not add a `temp_override` export path.
4. File writes only when `bpy.app.background` is true.
5. Never put the factory-reset call text in code sent over MCP, comments included. The add-on
   refuses such code, and the refusal disconnects the add-on for good.
6. Look shader nodes up by `type`, never by name. Names are localized:
   `next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")`.
7. Do not hardcode enum identifiers. Read them from `bl_rna`. For `scene.render.engine`, read the
   current value and assign inside `try/except TypeError`; the message lists the valid engines.
8. Material colours go on shader node inputs. `material.diffuse_color` only affects the viewport.
9. Baked textures go to `build/art/<slug>/`, never to `assets/textures/`. Promotion is a
   deliberate step.
10. `.blend` files are Git LFS with a 1 GB quota. Do not save or stage them casually.
11. 1 Blender unit = 1 stud. Blender is Z-up. The FBX export scale (`global_scale=0.01`) is set in
   `kit.export_fbx`; do not change it.
12. `config/assets/materials.json` colours are float lists (linear) or sRGB hex strings. `kit.parse_color`
   converts hex.
13. Generated and imported models (`generate_3d`, `search_assets`, `import_asset`) arrive at
   arbitrary scale. Size them from the reported bounding box before use.
14. Call `generate_image`, `generate_video` or `generate_3d` only when the user asks. They cost the
   user money or credits.
