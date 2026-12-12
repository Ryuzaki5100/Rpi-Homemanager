# Design language: familiar, nostalgic, uncanny

Read this before designing. It is the creative half of the skill: how to think of forms that feel
wrong, and how to write them down so a coder can build them.

## 1. Where the feelings come from

**Familiar.** The player recognises the kind of building within seconds: an office floor, a
school corridor, a hotel landing, a car park, a swimming-pool hall, a shopping arcade, a stairwell.
Recognition comes from the typology's norms: the module (bay width, door spacing), the ceiling
height, the fittings (light type and spacing, vents, skirting), and the way spaces join.

**Nostalgic.** The building is from the player's childhood, not their present: finishes and
fittings a decade or three out of date, institutional rather than domestic, a place where you once
waited for an adult. Nostalgia needs restraint: patterned wallpaper, carpet tile, fluorescent
troffers, a drinking fountain. One period detail repeated beats ten different ones.

**Liminal.** A place for passing through, with nobody passing through. Corridors, lobbies,
landings, waiting areas, loading bays. Emptied of people and of the things people leave. Lit as if
open, silent as if closed.

**Uncanny.** The building is built wrong, with total confidence. Not damaged, not haunted, not
decorated. Someone followed the drawings, and the drawings were wrong. The player's reaction
should be "why would anyone build this?", never "a monster did this".

The uncanny has a dose. Too little and the level is a maze of identical rooms. Too much and it
is a funhouse, where nothing is strange because everything is. Near the spawn: almost none. It
should take minutes of walking before the first clear wrongness, and the wrongness should then
change in kind as the player goes on, not only in amount.

## 2. Principles for a weird form

1. **It breaks exactly one or two norms and keeps all the others.** A stair that ends at the
   ceiling still has correct risers, a handrail at the right height, the level's carpet on its
   treads. The more correct the rest is, the more wrong the one thing is.
2. **It is built from the level's own surfaces** (the blend rule). Wallpaper on vertical faces,
   carpet on anything walked on, ceiling tile on undersides.
3. **It is a composition**: a main form plus two to five parts that belong together (a sunken
   court, its stair, its edge treatment, a group of furniture in it, a tunnel leaving it). A lone
   part is an object; a composition is a place.
4. **It implies a purpose that does not exist.** A queue of chairs facing a blank wall. A counter
   with no room behind it. A balcony overlooking nothing. A doorway whose door opens on wallpaper.
5. **It can be read from a distance and rewards walking up to it.** There is something to see from
   30 studs (a change of level, a lit opening, a dark mouth) and something more at 5 studs.
6. **It is safe or deliberately unsafe**, and you know which (section 5).
7. **It has ranges, not values.** Depth 3 to 7, 2 to 5 parts, one of six stair types. The same
   family should not be recognisable as "that thing again" within ten minutes of play.

## 3. Technique catalogue

Use these as generators of ideas. For each level, restate each technique in the level's own
typology (a pool hall's version of "level change" is a drained pool; a car park's is a ramp to a
deck that is not there).

### A. Level change

Sunken courts and conversation pits, split levels, raised platforms and mezzanines, causeways,
trenches one cell wide, terraces stepping down, amphitheatre steps, a floor that tilts so gently
the player doubts it, a ceiling that drops to crawl height and then opens up tall.

### B. Circulation that fails

Stairs into a wall, into the ceiling, to a ledge in mid-air, upside down on the ceiling; a ramp
spiralling round a column to nothing; a corridor narrowing until it is too small to enter; a
bridge with no far side; a landing with five flights leaving it and all returning to it; an
escalator pit with no escalator.

### C. Enclosure in the wrong place

A room inside a room; a room behind a horizontal slot that can be seen and never entered; a
corridor running inside a thick wall; a windowed booth in open floor; a walled courtyard with no
door (visible over a parapet); a door frame standing free; a wall of doorways onto a wall.

### D. Openings and voids

A pit behind a low wall with furniture at the bottom; a multi-storey shaft with the other floors'
rooms visible across it, lit, empty; a bridge over darkness; a window onto another identical
corridor; a tunnel bored into a solid block that ends in black; a hole in the ceiling showing the
underside of another ceiling.

### E. Scale and repetition

One element far too big (a column four cells wide, a door three storeys tall) or far too small (a
door at knee height, a corridor of normal doors one stud apart); a grid of the same thing (forty
plinths, a forest of thin columns); a row that repeats past the point of sense (twelve identical
doorways, the same room six times in a line, each with one thing different).

### F. Arrangement of ordinary things

Everyday objects placed as architecture, never as clutter: a circle of chairs facing outward; a
row of appliances facing a wall at reading distance; furniture half sunk in the floor; a stack of
tables to the ceiling; a bed in the exact centre of a hall; washing machines in a pit; a clock
on the floor; one object at three times its size; furniture on the ceiling, complete and tidy.
Objects in the level's wall surface (a table made of wallpaper) are stronger than real ones once
the player has seen real ones.

### G. Edges and thresholds

The boundary of a drop is a design choice, and a different one each time: a wallpaper parapet, a
full wall with a slot to look through, a colonnade, a kerb, a row of planters, a counter, a
terrace, a steel railing (rarely), or nothing where a stair leads out. Thresholds: a doorway with
a step up of one stud for no reason, an arch too low, a lintel in open space.

### H. Laws: a region where a rule is different

Not an object but a rule that holds for a whole region of several chunks: every ceiling here is
low; every column is doubled; everything is mirrored about an axis; all furniture is wall-coloured;
door heights drift; the grid is skewed by a few degrees; one room repeats. The player crosses an
invisible border and the building's habits change. Laws are the strongest tool for "the rules
change with distance".

### I. Light as architecture

A lit room seen across a dark gap; a single working light at the end of a dead run; a pool of
light with nothing in it; a region where every light is on the floor. Light draws the player:
use it to show them the form you built. Keep to the level's lighting rules from the bible and
never use a dark zone or a lore zone that the level reserves for something else.

### J. Vertical scale (multi-storey forms)

An atrium rising through several floors with balconies and no way to them; a stair hall whose
flights do not meet; a shaft with rooms opening onto it at every level; a floor missing from the
stack so the storey is twice as tall; a tower of stacked identical rooms seen in section. Deep in
the level, a form spanning many storeys is worth more than the ordinary floors it replaces.

## 4. Nostalgia sources by typology

When a level has a typology the generator does not yet handle, start from the real building's
plan logic, then break it:

| Typology | Its norms | Its natural violations |
|---|---|---|
| Open office floor | column grid, suspended ceiling, partitions, carpet tile | partitions enclosing nothing, a sunken meeting pit, a mezzanine with no stair |
| Hotel or apartment corridor | doors at fixed pitch, numbered, a lift lobby per run | doors too close, a corridor that loops to the same numbers, a door on the ceiling |
| School | double-loaded corridor, classrooms, lockers, hall | a classroom of desks facing a window onto another classroom |
| Car park | ramps, bays, low slab, columns | ramps to missing decks, a bay with a living room in it |
| Pool or bath hall | tiled basins, changing cubicles, gutters | drained basins that join into corridors, stairs descending into a dry pool |
| Shopping arcade | shopfronts, atrium, escalators | shopfronts onto wallpaper, an atrium with no upper floors |
| Stairwell or service core | flights, landings, risers, pipes | landings with no doors for twenty floors |
| Warehouse | racking aisles, high bay, loading docks | racking that holds rooms |

## 5. Safety classes

Every idea is one of these. The class decides the tests it needs (`generator.md` section 5).

| Class | Meaning | Requirements |
|---|---|---|
| **Scenery** | changes nothing the player can walk on | keeps clearance round it; no collision surprises |
| **Walkable** | adds floor the player can reach | joined to the walk graph; slopes and steps climbable; edges treated; collidable sides |
| **Look, do not enter** | a pit, a slotted room, a sealed court | an invisible barrier or a real wall; never counted as safe ground |
| **Trap, by design** | a pocket the player can drop into and leave only with the escape mechanic | flagged in the layout; never placed where the escape mechanic is unavailable; rescue never returns the player into it |
| **Multi-storey** | removes or changes floor on more than one storey | a reservation both storeys can compute from the seed; collision on every side on every storey; never across a connector, a lore room or another reservation |

## 6. The idea card

Write every idea in this form before it goes into a brief. If you cannot fill a line, the idea is
not ready.

```
NAME            sunken waiting room
TECHNIQUE       A level change + F arrangement
NORM BROKEN     the floor is one level; seating faces something
FORM            a 2x3 to 4x5 cell rectangle sunk 3-6 studs; one stair (straight, fan or L);
                edge: parapet on 2 sides, counter on 1, open at the stair; 6-14 chairs in rows
                facing the blank long wall
SURFACES        floor record on the sunk floor and treads, wall record on the sides and the
                chairs, ceiling untouched
SEEN FROM       the rim at 20+ studs (the drop and the chair backs); from inside, the wall the
                chairs face
REACHED BY      the stair; walkable, joined to the walk graph
SAFETY CLASS    walkable
BAND            from "off" (strangeness 0.1); rows widen and depth grows with strangeness
VARIATION       shape (rect, L), depth, stair type, edge mix, chair count, one chair turned round
KNOBS           weight, minStrangeness, depth range, max cells
NEVER           on a set piece, connector, lore zone, void, the chunk edge ring
TEST            the sunk floor is in the walk graph; sides collide from floor to rim; chairs keep
                2.5 studs clear; absent section => identical output
EVIDENCE        creative: "<the user's words>" (date) / or cite to the lore note
```

## 7. Getting enough ideas

1. For each technique group A to J, write two ideas in the level's typology. That is twenty.
2. Cross two groups: a law applied to a level change, an arrangement inside a void.
3. Take each existing family and ask what its opposite is (sunken to raised, solid to hollow,
   inside to outside, floor to ceiling, one to many, big to small).
4. Take each norm in the bible and break only that norm.
5. Look at what the user shared. Name the logic ("a subfloor with a tunnel beyond, wall-coloured
   furniture grouped on a raised platform, a rounded stair down"), then write three forms that use
   that logic and look nothing like the picture.

Then cut. Remove any idea that is: a single object; a different texture and nothing else; only
frightening; only possible by hand placement; unsafe without a named class; or a near copy of a
family that exists. Remove any that depends on text, faces or gore. Check the bible's
`feeling.never`.

## 8. Ordering a round

Rank by effect per risk. Scenery and walkable forms on one storey are cheap and safe; laws are
cheap and strong; multi-storey forms are expensive and need reservations. A good round has one
strong new form the user asked for, two or three cheap families or shapes that widen variety, and
one change that makes an existing family less repetitive. Never put two expensive changes in one
round: you will not know which one broke the pins.

## 9. Kinds must be open-ended: a grammar, not a list

A list of named families is finite however long it gets, and players learn it. The user's
direction (2026-12-11): "the kinds are finite, that's the real problem, make it so that the kinds
are almost infinite ... as well as stay meaningful", for every level, with "a set of tunable
parameters per level that can be adjusted accordingly based on lore and preference".

So design forms as **derivations of a grammar**, and add productions, not families:

| Layer | Productions (each weighted, gated by strangeness, with ranges) |
|---|---|
| Purpose | the pretend use that gives the form meaning: waiting, assembly, passage, display, storage, washing, sleeping, working, teaching, dining, service |
| Mass | level (sink or raise), terrace, slope, split, inset (ring and core), repeat, solid, hollow, lid, void (through storeys below), shaft (through storeys above), stack, none |
| Join | stair (straight, L, switchback, fan, spiral, wide, narrow, uneven), ramp, stepped terrace, bridge, tunnel, none, false (built but leads nowhere) |
| Edge | parapet, wall with slot, wall with doorway, colonnade, kerb, planters, counter, terrace ledge, rail (rare), open |
| Fill | empty (weighted high), one coherent prop set with a layout, wall-surface furniture |
| Twist | scale, invert, bury, lean, off-grid, one-different, wrong-height, blank, surplus |

Mass productions recurse into the sub-regions they create, so the number of distinct forms grows
with depth instead of with the amount of code. Every old family is one derivation among many (a
conversation pit is level + stair + edge + a waiting set).

Four things keep an open-ended grammar meaningful. Design them before adding productions:

1. **Hard validity.** Reachability, guards on every drop, headroom, clearances, reservations.
   A derivation that fails is discarded, never repaired by hand.
2. **A norm budget.** Each derivation may break one to three norms (more with distance); every
   twist, false join and out-of-range value costs one. Everything unspent stays strictly inside
   the level's norms. Mostly correct, wrong in a few chosen ways.
3. **A purpose.** The pretend use selects the mass, the joins and the prop set, so parts belong
   together. Props are placed by context: one region, one set (a laundry, a bedroom, a classroom),
   never a washing machine beside a bed. The wrongness is where and how the set stands.
4. **Perceptual variety, measured.** Many mathematically different results can look the same (the
   "10,000 bowls of oatmeal" problem). Give each derivation a coarse signature (what a player
   would call a kind), avoid repeating a neighbour's signature, give each region of the world its
   own palette of favoured productions, and measure the expressive range (distinct signatures,
   share of the commonest, histograms) so variety is a number with a test, not a hope.

A new level then needs no new code for its weirdness: it overrides weights, ranges, norms and prop
sets in its config from its lore (a pool hall weights sink and terrace and the bathroom set; a car
park weights slope, ramp, stack and void). New code is only needed for a new production, and a
new production multiplies with all the others.

Real lore connectors (lifts, escalators, lore stairs) are never faked or imitated as scenery.

Background reading: Müller, Wonka et al., "Procedural Modeling of Buildings" (2006, CGA shape and
split grammars); Wonka et al., "Instant Architecture" (2003); Smith and Whitehead, "Analyzing the
Expressive Range of a Level Generator" (2010); Compton, "So you want to build a generator" (the
oatmeal problem); Merrell et al., "Interactive Furniture Layout Using Interior Design Guidelines"
(2011) and Yu et al., "Make it Home" (2011) for placing related furniture; Gravina et al.,
"Procedural Content Generation through Quality Diversity" (2019) for searching a design space for
varied, valid results.
