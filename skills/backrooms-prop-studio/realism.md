# Realism: from a real object to forms

A prop reads as real when four things are true: its proportions are right, its parts look
assembled rather than carved from one block, its edges catch light, and its surfaces show how it
was used. Work in that order.

## 1. Reference study (write it before modelling)

Write the study as the script's docstring. Answer every line; "unknown" is allowed only with the
range you chose.

1. **What it is and who made it.** A generic mass-produced object from the level's era (read
   `typology.era` in the bible; Level 0 is a 1980s-90s office floor). Pick the plain, common
   version, not a designer one and not a modern one.
2. **Real dimensions** in millimetres: width, depth, height, and the two or three dimensions that
   people know with their body (seat height 430-460, desk top 720-760, counter 900, door handle
   1000, door leaf 2030 x 810, toilet seat 400-430, light switch 1200, handrail 900-1000). Convert
   at 1 stud = 305 mm and round to 0.05 studs. Compare against a 6-stud person: would a hand reach
   the handle, would knees fit under the top?
3. **Materials per part**, and how each was finished: pressed and painted steel, injection-moulded
   ABS, vitreous china, chromed tube, laminated chipboard, vinyl, woven upholstery, cast iron.
   The manufacturing process decides the shapes: pressed steel has rolled lips and shallow draws;
   moulded plastic has draft angles, soft radii and parting lines; china has thick walls and deep
   radii; tube is bent at a fixed radius and capped; wood has square stock and visible joints.
4. **Assembly.** List the separate parts and what joins them: screws, rivets, hinges, welds, snap
   tabs, a visible seam where two shells meet, a shadow gap round a door or drawer, feet or
   glides, a cable or pipe where it would connect to the building. These joins are most of what
   makes an object look built.
5. **Five wear facts**, each tied to a cause: where hands touch (polish, grime, worn paint), where
   feet and trolleys hit (scuffs low down, chipped corners), where dust settles (flat tops, ledges,
   recesses), where water ran or stood (streaks under outlets, rings, rust at the base), where the
   sun or heat reached (yellowed plastic, faded fabric). Wear without a cause looks like noise.
6. **Pivot and front.** Floor-standing: `floor_centre`. Wall-mounted: `back_centre` (back plane at
   Y = 0). Standing against a wall on feet: `back_foot`. The front faces Blender +Y, which becomes
   Roblox -Z.
7. **What is left blank**: every label, logo, dial face, screen and card.

If the user supplied reference images (`assets/refs/<slug>/`), open them. Use them for proportion,
construction and wear, never to copy a specific product.

## 2. Silhouette (primary forms)

Block the object from 3 to 8 primitives at the studied dimensions. Check it in the `--flat`
lineup. Pass when the object is nameable from its outline alone, from the front and from a three-
quarter view, and when it stands correctly next to the chair and the human bar.

Common failures:

- Too thick. Sheet metal is 1 mm, a table top 25-30 mm, a chair leg 25 mm tube. Thin things must
  be thin (0.03 to 0.1 studs); clumsy thickness is the main reason props look like toys.
- Too perfect a box. Real cabinets have a plinth set back from the front, a top that overhangs,
  doors that sit proud or recessed.
- Floating. Everything rests on feet, glides, casters, a plinth or a pedestal, and the lowest
  vertex is at Z = 0 (`props.ground`).

## 3. Secondary forms and tertiary detail

**Secondary forms** change the outline or cast a shadow from 20 studs away. Every prop needs at
least three: door and drawer fronts with shadow gaps, a kick plinth, an overhanging top, a control
panel set at an angle, a handle bar standing off the surface, a tank behind a bowl, arms and
cushions as separate volumes, shelves with visible thickness, a tray, a hopper, a hood.

**Tertiary detail** is seen within 8 studs. Every prop needs at least five, chosen from what the
real object has: handles and pulls, hinges, screw heads on a panel, a vent grille (slots, not a
texture, if it is bigger than 0.3 studs), rubber feet or casters, a cable with a plug or a pipe
stub, a keyhole, a coin slot, buttons and knobs, a rolled lip on pressed steel, a seam between
moulded shells, piping on a cushion, a label frame with a blank card, a drain and overflow, a
float valve, wire spacing on a basket.

Rules for detail:

- **Model what breaks the silhouette or catches a highlight; texture the rest.** A handle is
  geometry. A row of 2 mm ventilation slots is a normal-map and colour job.
- **Separate parts are separate meshes that overlap slightly**, not one extruded shell. Let a
  drawer front be its own box set 0.02 studs proud with a 0.02 gap round it. The gap is the
  detail.
- **Nothing is perfectly aligned.** Give one drawer 0.01 studs of sag, one cushion a slightly
  different height, a door a hair open. One imperfection per prop, small enough that you would not
  notice it unless you looked.
- **Repeat with variation.** Buttons in a grid, slats, wires and fins are what sell a machine. Use
  loops; never model one and leave the rest to a texture when they are large enough to see.

## 4. Edges

No real edge is sharp. Every box gets a bevel:

| Part | Bevel (studs) | Segments |
|---|---|---|
| Pressed steel panel, laminate edge | 0.02-0.03 | 1 |
| Moulded plastic shell | 0.04-0.08 | 2 |
| Upholstery, cushions | 0.15-0.3 | 3, plus a slight bulge |
| Vitreous china, enamel | 0.1-0.25 | 3 |
| Timber stock | 0.015-0.03 | 1 |
| Cast iron | 0.03-0.05 | 2 |

Curved bodies (bowls, tanks, tubs, pedestals) are lofted or lathed with at least 16 sides where
the curve is in the silhouette, 8 to 10 where it is not. Smooth-shade curves; keep panel faces
flat-shaded with a sharp angle limit (`p.finish` handles this).

## 5. Triangle budget

A prop is 500 to 3,000 triangles. Spend them on the silhouette and on curves seen in profile.
Typical: a box cabinet 600-900, an appliance with a panel 1,000-1,400, a curved fixture
1,100-1,500, wire or finned objects 1,200-2,200, upholstered seating 1,000-1,900. Set `MAX_TRIS`
about 15% above what the script produces so a later detail does not silently blow the budget.
If you are over, remove sides from hidden cylinders and segments from bevels the camera never
sees before you remove any tertiary detail.

## 6. The uncanny, for props

The prop itself is ordinary. The wrongness comes from where the generator puts it and from three
quiet choices you make here:

- It is **clean in the wrong way or worn in the wrong way**: used for years, yet nothing is on it.
  No papers, no cups, no personal things, no contents. Shelves are empty. The vending machine's
  window is dark.
- It is **blank where it should speak**: no brand, no numbers on the clock, no notice on the
  board, no label on the drawer.
- It is **slightly out of time**: a decade older than the building's light fittings.

Do not add horror: no blood, no damage that tells a story, no faces. The bible's `feeling.never`
list wins over any idea here.
