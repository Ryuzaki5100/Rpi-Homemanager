---
name: backrooms-level-bible
description: Use when the user wants to start art or generation work on a Backrooms level, write or update a Level Bible, or turn a Wikidot level page and reference media into a structured brief. Produces config/art/<slug>/bible.json.
---

# backrooms-level-bible

The Level Bible is the contract for one level. Feel bands, materials, lighting, objects, scenarios
and camera shots all come from it. Write it from the lore pack and the references, never from
memory. Shared facts (project root, vault, tools, git rules, evidence classes) are in `project.md`.
Read it first.

## Core rules

1. Lore before config. Build the lore pack before any bible value. Cite the note and revision.
2. References are looked at, never copied into an asset.
3. Every item carries `evidence`. `canonical`, `inferred` and `reference-supported` need a `cite`;
   `creative` needs a `rationale`.
4. Cite only `source.revision` (the pack's revision). If the pack is newer, re-check first.
5. Sparse levels stay sparse. Do not invent furniture, signs or people.
6. Write only `config/art/<slug>/bible.json`. Your own media goes in `assets/refs/<slug>/`.

## Files & routing

| When you need to… | Read | Purpose |
|---|---|---|
| Find the root, vault, tools, git rules | `project.md` | Shared facts |
| Write each section of the bible | `sections.md` | What goes in each section, with the rules and the metric list |
| Pick a material builder and its params | `builders.md` | Builder names, what each is for, params |
| Copy the shape of a finished bible | `config/art/level-0/bible.json` | Worked example (in the repo) |
| Check the field types | `config/art/bible.schema.json` | Schema (in the repo) |

## Stage 1: lore pack

```sh
node "$VAULT/tools/wikidot/lore-pack.mjs" <slug> --links
```

Add `--offline` without network, `--no-videos` to skip yt-dlp, and `--describe` when the note has
no Field description. Then read `$VAULT/.cache/wikidot/packs/<slug>/pack.md`, the Field
description and the Article in `$VAULT/60-lore/`. OPEN every image and every video frame. Alt text
and memory are not a substitute.

GATE: stop unless the Gaps section of the pack is `- none`, or every gap is waived as below. Check
with:

```sh
sed -n '/^## Gaps/,$p' "$VAULT/.cache/wikidot/packs/<slug>/pack.md"
```

Waiver (media only). A gap is waived only when BOTH hold:

- it is a media file that cannot be fetched (a malformed or dead Wikidot URL; the failures are
  listed in `$VAULT/.cache/wikidot/media-failures.txt`), and
- the note's text plus the other images cover the same subject.

Record each waiver as one line in `.cache/art/<slug>/gaps-waived.md` (file name, reason, date),
then tell the user which gaps you waived and why. Do not record a waiver in the bible.

Any other gap still stops the stage: no Field description (run `--describe`), a `needs-review`
flag, a revision mismatch, or a failed live fetch.

## Stage 2: reference sheet

Put your own images and videos in `assets/refs/<slug>/` (gitignored). Then:

```sh
node tools/art/ref-sheet.mjs <slug>
```

It writes `.cache/art/<slug>/sheet-1.jpg`, `sheet-2.jpg`, ... (24 cells per page),
`palette.json`, and `refs.md` (every input, its page, and any near-uniform frames it skipped).
Optional flags: `--vault <path>`, `--refs <dir>`.

Exclude what is not an environment reference. List entity portraits and title cards in
`assets/refs/<slug>/exclude.txt`, one filename or glob per line (it applies to vault media too).
Run the script again. Then open every remaining image at full size, not only the sheet, before
you write materials.

GATE: stop unless every pack image and every reference you were given is on a sheet page or is
listed in `exclude.txt`, and you have opened each remaining image at full size.

## Stage 3: write the bible

Write `config/art/<slug>/bible.json` section by section, using `sections.md`. The top level has
exactly these keys: `schema` (1), `id`, `title`, `source` (`note`, `revision`, optional
`wikidotRevid`), `typology`, `norms`, `violations`, `feeling`, `materials`, `lighting`, `objects`,
`scenarios`, `camera`. `sound` is optional. No other top-level keys are allowed.

Check that the file parses:

```sh
jq empty config/art/<slug>/bible.json
```

GATE: stop unless `jq` exits 0 and every section is filled or deliberately empty.

## Stage 4: lint

```sh
lune run tools/art/BibleCheckCli <slug>
```

It prints `file:pointer message` lines and ends with `config/art/<slug>/bible.json: ok`.

GATE: stop unless the last line ends with `: ok`. Fix each reported pointer and run it again.

## Common mistakes

- Palette copied from a yellow-lit photo. Describe the material in neutral light.
- Chevron or pattern scale guessed. Measure it against an object of known size in the image, or
  mark the scale `inferred` (see `sections.md`, Scale). Level 0 wallpaper columns are about a third
  of a stud wide.
- Violation rarity too high for a sparse level. Level 0 uses 8 to 40 expected per 100 chunks.
- Citing a revision other than `source.revision`.
- Metric names in `feeling.bands` that are not in `BibleCheck.METRICS`. The list is in `sections.md`.
- An object with no `module`. It is never placed in a render; run_level lists it under `unplaced`.
- Two sectors' palettes mixed into one material. Write the signature sector; see `sections.md`.
