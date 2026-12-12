# The generator: where things go and what must stay true

Facts about Noclip Protocol's generator as built for Level 0. Module names can move: before
writing a brief, confirm each path you cite still exists (`ls`, `grep`), and read the "Far-band
architecture" section of `docs/art/framework.md`, which is the current truth and wins over this
file.

## 1. How a level is generated

- A level is `config/levels/<slug>/level.json`, validated by `config/schema.json`, compiled by
  `lune run scripts/gen-config.luau` into `src/config/levels/`. Luau is `--!strict`, formatted with
  StyLua (tabs, 100 columns), linted with selene.
- A **strategy** lays out each chunk (Level 0: `open_additive`, in
  `src/shared/procgen/strategies/OpenAdditive.luau`). The world is chunks of cells; storeys stack
  at a fixed pitch. Layout produces walls, floors, a walk graph and reserved cells.
- **Features** place lore set pieces, connectors and templates
  (`src/shared/procgen/features/`). **Fields** are pure functions of seed and world position
  (`src/shared/procgen/field/`): zones, decay, light health, strangeness.
- **Systems** (`src/shared/procgen/level/systems/`) are the optional sections of a level config.
  Each one validates its section and applies itself to a layout. A level without a section is
  untouched by that system.
- The **renderer** (`src/shared/procgen/grid/ChunkRenderer.luau`, with
  `grid/CompositionParts.luau`) turns a layout into part specs: position, size, yaw, kind,
  surface record. `Build` on the server (`src/server/procgen/Build.luau`) makes Parts from them and
  clones prop templates.
- The same code runs under `lune` for tests, sweeps and exports, and in Roblox.

## 2. Regular architecture: norms

The bible's `norms[]` are the level's ordinary rules, each with an evidence class and often a
`param` (a number the config must match). The generator meets a norm in one of three ways:

| Way | Where | Example |
|---|---|---|
| A strategy parameter | the level's `strategy` and `generate` sections | bay size, wall run length, hall share, ceiling height and bands |
| A system | `experience`, `details`, `lighting`, `style`, `templates` | light spacing and failure clusters, skirting, vents, wear |
| A feeling band checked by the sweep | the bible's `feeling.bands`, `backrooms-level-feel` | sightline length, enclosure, repetition, novelty spacing |

Norms audit: for each norm, find the config value or system that implements it and the test or
sweep metric that would fail if it broke. A norm with no implementation is "missing"; one with an
implementation and no check is "weak". Fixing a norm is ordinary generator work and follows the
same pins (section 5). Tuning bands is `backrooms-level-feel`'s job: hand over to it rather than
duplicating it.

A level whose typology has no strategy yet (anything that is not an open plate) needs a new
strategy before any weird architecture: that is a separate, larger task. Say so to the user; do
not force the level into `open_additive`. `docs/art/framework.md` section 6 lists the typologies
and the strategies planned for them.

## 3. Weird architecture: the three sections

All three are optional level sections handled by one system. Level 0's values are the worked
example in `config/levels/level-0/level.json`.

### `distance`: strangeness

`field/Strangeness.luau`. Effective distance in chunks from the spawn chunk, plus a small capped
amount per storey; a piecewise-linear `curve` maps it to strangeness s (0 near the spawn, about 1
far out); `bands` name the ranges (Level 0: familiar, off, wrong, unreadable). A world field
jitters band edges so they are ragged. `offStoreyChance` gives storeys other than the spawn's a
small flat chance of one mild composition. Everything else reads s.

### `compositions`: the grammar

`field/Compositions.luau` (planning, sunken and raised spaces, edges),
`field/CompositionFamilies.luau` (families standing on the floor or cut into solid cells),
`field/CompositionKit.luau` (shared builders), `field/Operators.luau` (scale, stretch, rotate,
lean, raise, repeat).

- A chunk draws a number of compositions that grows with s (`count.gain`, `count.max`).
- A composition = one primary family drawn by weight from `forms` + 1 to `extras` pieces from
  `pieces`, placed round the primary's anchor. Each entry is
  `{ "weight": n, "minStrangeness": s, ...ranges }`.
- `railShare`: the share of compositions that use steel railings. Everything else draws other edge
  treatments.
- `props`: the catalogue props the grammar may place, `{ id, weight, tags, minStrangeness }`.
  Unknown ids are skipped, never an error.
- `exceptions`: the only surfaces that are not the zone's own wall, floor or ceiling record.
- `zones`: the only zones compositions may stand in.

### `laws`: regional rules

`field/Laws.luau`. The world is cut into regions of `regionChunks` squared chunks; a region draws
laws from `kinds` by weight, more of them as s grows. A law changes a rule for every chunk in its
region (`applyBefore` layout-level changes, `applyAfter` part-level changes such as painting
props in the wall surface).

### The form grammar (when the repo has it)

If `src/shared/procgen/field/FormGrammar.luau` and `docs/art/form-grammar.md` exist, new forms are
added as grammar productions and tuned through the level's grammar parameters, not as new
families; `lune run scripts/forms.luau range` measures the variety. Read `docs/art/form-grammar.md`
first: it is the reference for the productions and the per-level parameters. The family table
below then describes the older, hand-written forms.

## 4. Where a new idea goes

| The idea is... | Add it as... | In... |
|---|---|---|
| A form standing on the floor, or cut into a solid block, on one storey | a family: `Families.<name>(ctx, anchor, salt) -> record or nil` | `CompositionFamilies.luau`, plus a `forms` and/or `pieces` entry, schema, level config |
| A sunken or raised space with stairs and edges | a shape or variant of the court, trench, mezzanine or causeway | `Compositions.luau` |
| A new way to treat the edge of a drop | an edge treatment builder and an entry in the treatment pools | `CompositionKit.luau` (like `parapet`, `edgeWall`, `colonnade`, `kerb`, `counter`, `planters`), pools in `Compositions.luau` |
| A new way to arrange objects | an arrangement in `Kit.propGroup` and `Kit.arrangement` | `CompositionKit.luau` |
| A new object to arrange | a prop made with `backrooms-prop-studio`, then a `compositions.props` entry with tags | level config only |
| A rule that holds over a region | a law kind | `Laws.luau`, `laws.kinds`, schema |
| A transformation applied to parts | an operator | `Operators.luau`, `compositions.operators` |
| A form spanning storeys | a reserved column (section 6) | strategy plumbing, `Compositions.luau`, renderer |
| A whole new kind of system | a new optional section with its own system module | `level/systems/`, schema, a spec |

A family's contract: pick a site among cells near `anchor` that `ctx.free` accepts; draw with the
Kit (every Kit call registers parts with the right role so the blend rule holds); return
`{ kind, id, i0, j0, i1, j1, params, cells }` or nil when no site fits; use only the hashed
randoms the context gives (`u(ctx, what, i, j)`), never `math.random`; widen ranges with `ctx.s`;
keep off everything reserved. It must not change the walk graph unless it adds real floor, in
which case the floor joins the graph and the chunk must stay joined.

Every new part kind keeps the system's prefix (`composition...`, `law...`) and carries the
composition id as its `feature`, so other systems can recognise and avoid it.

## 5. Pins: what every change must keep

Each of these has, or must get, a test. A brief names the pins its change touches.

1. **Absent section, identical output.** With the section removed the layouts, the rendered plan
   and the level fingerprint are byte-identical to before the change.
2. **Purity.** The same seed, config and coordinates give the same result in any chunk order and
   any storey order.
3. **Seam rule.** Nothing a form builds or carves touches the chunk's edge ring, so neighbouring
   chunks agree without reading each other.
4. **Reservations.** Never on or through set pieces (and their door ring), connectors,
   transitions, wall holes, pits, voids, the spawn, lore zones, or zones not listed in the
   section's `zones`. Changed cells have no doorway, arch or hanging wall on any face.
5. **Walk graph.** The chunk stays one component; new floors are in the graph; slopes and steps
   are climbable by the character.
6. **Collision.** Sunken sides collide from the sunken floor to the rim on every side,
   independently of other storeys. No gap a player can fall through. Hung objects have no
   collision. Barriers are invisible and continuous where a form is "look, do not enter".
7. **Cross-storey agreement.** A storey below caps its ceiling under every sunken floor above,
   computed from a pure plan of the storey above (never from its built result), through the
   cross-storey cache.
8. **Traps are flagged.** Pit and pocket parts are never ground a player may be rescued onto;
   pockets are listed in the layout.
9. **Blend rule.** Every part takes the zone's own record for its role, except the named
   exceptions.
10. **Device shares.** Any device the user asked to limit has a measured share and a test bound
    (Level 0: railings on at most a quarter of compositions with a drop).
11. **Variety.** The grammar test counts distinct families, shapes, stairs, arrangements and
    modules over a far scan; a new family raises the counts.
12. **Familiar band.** On the spawn storey near the spawn: no composition, no law.
13. **Lore zones.** The level's lore zones and lore rooms never receive compositions or laws, and
    other lore systems (Level 0: the red rooms entrance, the blackout zone) keep off composition
    and law surfaces.
14. **Budget.** Parts per chunk and generation time stay within the project's budgets
    (`src/shared/procgen/Budget.luau`); a multi-storey form's extra layouts are cached.

## 6. Multi-storey forms

A form that removes or changes floor on several storeys cannot be decided by one storey alone,
and set-piece positions are only known after a storey's own layout. The pattern that works:

1. **Reservation from the seed alone.** The column's outline (which chunk, which cells, which
   storeys) is a pure function of seed, chunk and config, decided before any layout, the way
   `Voids.reservation` does it. Every storey it spans computes the same answer.
2. **Carve per storey from that storey's base layout.** Each storey builds its ordinary layout
   without compositions, then carves the column's cells, leaving standing anything it must keep:
   set-piece envelopes with their door ring, connectors, lore rooms. This keeps the result pure
   and order-independent.
3. **Neighbours read base layouts through the cache**, never built results.
4. **Incorporate, do not skip.** A set piece inside the outline stays in place, unchanged, and the
   form is built round it (a room standing alone on a ledge in a shaft is a good result). The one
   existing exception is narrow and user-approved: void chunks may skip set pieces on their
   storeys so the void is full size. Do not widen it.
5. **Never overlap** another reservation (voids, pits, other columns), a connector's shaft, or the
   spawn.
6. **Safety on every storey**: collidable edges or barriers at every floor the column cuts; the
   bottom is either reachable and joined, or a flagged look-only void with a barrier.
7. **Streaming.** Parts of a tall form belong to the chunk-storey that renders them; the form must
   look right when only some storeys are streamed in (distant storeys as lit, simplified rooms).

## 7. Commands

```sh
lune run scripts/gen-config.luau                 # after any config or schema change
lune run scripts/gen-config.luau --check
lune run scripts/level.luau check <slug>
lune run scripts/level.luau sweep <slug> --seeds 40            # 0 FAIL required
lune run scripts/level.luau sweep <slug> --seeds 10 --band wrong   # per band; also --at <chunkX,chunkZ>
lune run scripts/level.luau gallery <slug> --seed 1 --count 10 [--band <id>] [--storey 0] [--json]
lune run scripts/level.luau plan-export <slug> --seed 1 [--window 3]
lune run tools/art/BibleCheckCli <slug>
lune run tests/run.luau
selene src && stylua --check src scripts tests
```

The gallery lists compositions with their chunk, band, world position, an eye position with a
clear line of sight, and the share of the form visible from it. Use its positions for Studio
captures.

Single spec while iterating (create, run, delete; never commit it):

```sh
cat > tests/_one.luau <<'EOF'
--!strict
local process = require("@lune/process")
local H = require("./harness")
for _, a in process.args do
	require("./" .. a .. ".spec")
end
process.exit(H.run())
EOF
lune run tests/_one.luau procgen/compositions; rm tests/_one.luau
```
