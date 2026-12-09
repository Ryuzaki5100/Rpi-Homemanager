---
name: go-tui-handmade
description: Builds or extends hand-laid-out Go terminal UIs on tcell + mauview in the tuimessenger style — one goroutine owns the terminal, a cell-diffing framebuffer owns the pixels, arithmetic owns the layout, and a config table owns the keys. Use when the user wants a Go TUI, terminal app, curses-style interface, or a custom scroll viewport; mentions tcell, mauview, tview, screen flicker, cell-level repaints, runewidth, emoji column drift, the kitty keyboard protocol, or kitty graphics; or asks to add a pane, panel, modal, overlay, chat/message renderer, or keybinding to such a UI. Also use when debugging a TUI that repaints the whole screen, drops the cursor, draws off-screen, or renders emoji at the wrong width.
---

# go-tui-handmade

A TUI is a projection of state: redrawn from scratch into memory, diffed onto the terminal,
discarded. Nothing is retained — no virtual DOM, no reactive graph, no widget owns data.

## Step 0 — Read the guide first (mandatory)

`read <skill-base-dir>/GUIDE.md` before writing code. It carries the build order, the
per-step acceptance test, and the house style. The rules below are inlined so a skipped
reference still produces correct architecture; the depth is only in `references/`.

## Core rules (always apply)

1. **One goroutine owns the terminal.** All drawing and all widget mutation happens on the
   event-loop goroutine. Other goroutines redraw by sending a message (`App.Render()`), never
   by touching `tcell.Screen` or widget fields.
2. **Draw into memory, flush the diff.** Implement `mauview.Screen` as a frame buffer; after
   the tree draws, write only the cells whose rune, combining runes, or style differ from
   `screen.GetContent`. Clearing the real screen first defeats the entire point.
3. **Layout is arithmetic, not containers.** Compute every rectangle from `screen.Size()`
   inside `Draw`, and hand each child a `ProxyScreen{Parent, OffsetX, OffsetY, Width,
   Height}`. Never build a container tree to get vertical stacking.
4. **Widgets project state; they never own it.** `Draw` reads the current store/config and
   renders it. There is no delta-application step and no mirrored copy of backend state.
5. **Keys map to named actions through a config table** (`main`/`room`/`visual`/`modal`),
   normalised through one `keyOf` function. No scattered `switch event.Rune()` for anything
   a user might rebind.
6. **Event handlers return `true` only when the frame changed.** That return value is the
   entire redraw signal — there is no dirty registry.
7. **Every width is `runewidth`, never `len`.** All text goes through a width-aware writer
   clipped to `maxWidth`; wide runes fill every column they occupy; zero-width runes skip.
8. **Anything that can block runs on a goroutine** with `defer debug.Recover()`, and returns
   to the loop through `Render()`. Anything that can pile up goes behind a bounded channel
   with an explicit drop policy.
9. **Caches are keyed by a struct that names every input.** If an input is missing from the
   key, that is a stale-render bug — add the field, don't widen the predicate.
10. **Overlays are opaque panels, not dimmed backdrops.** No scrim, no shadow. Every
    self-positioned `Draw` starts with a minimum-size guard and clamps to the screen.

## Files & routing

| When you need to… | Read | Purpose |
|---|---|---|
| Build the app end to end | `GUIDE.md` | Ordered build path; each step compiles and has an acceptance test |
| Write or debug the event loop, root swap, suspend/resume, or a worker | `references/event-loop.md` | Loop body, update kinds, concurrency contract, bounded-queue pattern |
| Stop full-screen repaints, cursor flicker, or emoji column drift | `references/framebuffer.md` | Frame buffer, flush diff, wide-cell locking, sanitising, panel backgrounds |
| Lay out a screen, handle resize, centre a panel, fix off-screen draws | `references/layout.md` | Vertical ledger math, ProxyScreen chaining, guards, centring idioms |
| Add a widget, dialog or popup, or fix focus routing | `references/components.md` | Component/Focusable contract, focus policy, overlay tiers, writer API |
| Render a scrollable list of rich items (chat, log, feed) | `references/messages.md` | Renderer/measure/paint phases, per-line buffer, scroll anchoring, HTML flow, inline images |
| Add or remap a key, handle paste/mouse, fix a mangled `Ctrl+;` | `references/input.md` | Binding tables at runtime, `keyOf`, Kitty keyboard translation, paste assembly |
| Add a preference, colour or action, or keep docs honest | `references/config.md` | File precedence, validation, action registry, generated schema/docs |
| Theme it, add a colour role, or build a status pill | `references/styling.md` | Colour layering, theme-at-flush, panel fills, pills, toasts |
| Write tests, or make something testable | `references/testing.md` | SimulationScreen harness, cell assertions, injection seams |
| Something renders wrong, is slow, or races | `references/pitfalls.md` | Symptom → cause → fix catalogue |
| Start a new project | `templates/project/`, `scripts/new-tui.sh` | Compiling skeleton you rewrite, not keep |

## Workflow

1. **Decide the scope.** A new project, or one file inside an existing one?
2. **Read `GUIDE.md`.** Its order is not negotiable: each step's acceptance test needs the
   step before it.
3. **New project only:** `bash <skill-base-dir>/scripts/new-tui.sh <target-dir>
   <module-path>`. It copies `templates/project/`, substitutes the module path, and builds;
   a broken skeleton fails immediately instead of three files later.
4. **Implement in this order:** loop → framebuffer → layout → components → input → styling
   → async. Skipping ahead produces code you cannot test.
5. **Add each feature as a slice:** one file per concern in the UI package, named after the
   concern (`drafts.go`, `retry.go`, `ticks.go`), plus its `_test.go`. Keep constructors
   side-effect-free enough that a test can use a struct literal instead.
6. **Validate:** `gofmt -l .` clean, `go vet ./...`, `go test -race ./...`, then run it in a
   real terminal: resize to 1×1 and back, scroll while data arrives, open and close every
   panel, paste, and press every bound key.

## Output location / deployment

The skill lives in `~/dotfiles/skills/go-tui-handmade/`; `home-manager switch` in `~/dotfiles`
deploys that one tree to every agent harness (OpenCode and Claude Code). Generated TUIs go
where the user asks, defaulting to the current directory.

## Tools

`read` (references, templates), `write`/`edit` (authoring), `bash` (scaffold, build, test),
`glob`/`grep` (find the existing pattern before inventing one), `question` (intake).
