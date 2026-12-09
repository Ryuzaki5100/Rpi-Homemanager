# Building a handmade Go TUI

The guide for `go-tui-handmade`. Read `SKILL.md` first for the ten invariants; this file is
the build order, the decision at each step, and the test that proves the step worked.

The stack is two dependencies:

| Dependency | Version | What you use from it |
|---|---|---|
| `github.com/gdamore/tcell/v2` | v2.9+ | The terminal, styles, keys, mouse, paste, simulation screen |
| `go.mau.fi/mauview` | v0.3+ | Only `Screen`, `ProxyScreen`, `Component`, `Focusable`, the three event interfaces, `AlignLeft`/`AlignRight` |

That is deliberate. **You are not buying a widget kit.** `mauview` is tview's drawing model
without the retained widget tree, and this style hand-rolls everything above it. If you find
yourself reaching for `mauview.NewFlex`, stop and read `references/layout.md`.

---

## §0 Mental model and house style

Three sentences that explain the whole architecture:

1. Backend state lives in a store; the store emits change notifications; the UI sets one
   boolean `NeedsRender`.
2. A single goroutine owns the screen. It draws the whole tree into an in-memory grid, diffs
   that grid against what the terminal already shows, and writes only the differences.
3. Widgets are pure projections: `Draw(screen)` reads current state and writes cells. They
   own no data and never talk to the backend synchronously.

**House style** — generated code that doesn't match this reads as alien:

- One concern per file, 50–200 lines is the norm. Files are named after the concern
  (`drafts.go`, `retry.go`, `ticks.go`), not after the layer (`utils.go`, `helpers.go`).
  A 20k-line UI is ~130 such files, not 6 big ones.
- One UI package, flat. Subpackages only for genuinely separable domains: `messages` (item
  rendering), `widget` (cell writers), `config`, `debug`, `termapp` (terminal plumbing).
- Comments explain **why**, and record measurements: `// tcell marks a cell dirty by
  comparing with the just-cleared buffer, so every frame rewrote the screen (~17 KB per
  keystroke)`. They are never API documentation restating the signature.
- Every `go func` opens with `defer debug.Recover()`. A recovered panic restores the terminal
  and exits; it never unwinds into a half-drawn screen.
- Tests are in-package, build objects as struct literals rather than via constructors, and
  loop over anonymous struct slices rather than using subtests.
- Commit messages are full sentences naming the effect and the reason:
  *"Faster redraws in long chats: reuse each message's layout"*.
- No `log.Print` to stdout ever. Logs go to a file through the logger.

---

## §1 Module and entry point

```bash
mkdir mytui && cd mytui
go mod init example.com/mytui
go get github.com/gdamore/tcell/v2@latest go.mau.fi/mauview@latest
```

`main.go` should do four things and nothing else: parse flags, redirect panics/logs away from
stdout (the alternate screen swallows them), construct the app, and call `Run()`.

**Acceptance:** `go build ./...` passes; running it replaces the screen and `Ctrl+C` restores
the shell.

### The skeleton, file by file

`scripts/new-tui.sh` writes this tree; each file is a worked example of one invariant. Keep the
infrastructure, rewrite the domain (see `templates/project/README.md` for the keep/rewrite
split).

| File | Demonstrates |
|---|---|
| `go.mod.txt` | The two dependencies; rendered to `go.mod` by the script |
| `main.go` | Flag → config → app → `Run`, and nothing else |
| `app.go` | `Render` / `SetRoot` / `Quit` — the only surface views use |
| `debug.go` | `Recover()` wired to terminal restore |
| `termapp/application.go` | The four-channel loop, paste assembly, motion inference, suspend |
| `framebuffer.go` | `frameBuffer` + diff flush + `paintBackground` |
| `framebuffer_test.go` | The 5 / 0 / 1 write-count regression test |
| `theme.go` | Colour variables + `themedOn` |
| `widget/widget.go` | The complete writer API |
| `config/config.go` | `Keybind`, embedded YAML, one normaliser for tables and events |
| `config/keybindings.yaml` | Four tables, action names only |
| `store.go` | State with one lock and one change hook |
| `view.go` | Layout ledger, key routing, opaque help overlay |
| `view_test.go` | Draw at every size, overlay open/close, type/send, typing suppression, paste |
| `README.md` | What to keep, what to rewrite, what is deliberately absent |

---

## §2 The event loop

`termapp/application.go`. One goroutine, one `select` over four channels:

| Channel | Carries |
|---|---|
| `events chan tcell.Event` | keys, mouse, paste, resize — pushed by `screen.ChannelEvents` |
| `redrawTicker.C` | "time passed" — relative timestamps, spinners |
| `app.updates` | `redraw`, `setRoot`, `suspend` — sent by other goroutines |
| `app.stop` | shutdown |

Rules for this file:

- The loop is the **only** place that calls `screen.Clear`, `root.Draw`, `screen.Show`.
- `redraw` starts `false` and is assigned from the handler's return value. A handler that
  returns `true` means "the frame changed".
- `clear` is separate and rare: resize, root swap, resume from suspend. Everything else relies
  on the diff renderer.
- `Stop()` sends on `stop` and waits on `waitForStop` (closed by `Start`'s `defer`) so the
  terminal is restored before the process exits. `os.Exit` happens after that, never before.
- `Suspend(fn)` is the handoff to external programs: keys off → `screen.Suspend()` → `fn()` →
  `screen.Resume()` → keys on → `onResume()` → full clear + repaint.

**Acceptance:** `SIGTERM` mid-draw leaves the terminal usable. `Suspend` around a `less`
invocation returns to a clean screen with no residue.

Details, including the exact ordering of `Fini`/`waitForStop` and the concurrency table:
`references/event-loop.md`.

---

## §3 The frame buffer

`framebuffer.go`. This is the file that makes the UI fast and the cursor stable, and it is
about 150 lines. Two types:

- `frameBuffer` implements `mauview.Screen` over `[]frameCell{main rune; comb []rune; style
  tcell.Style}`, plus a parallel `bg []tcell.Color` layer for panel fills.
- `bufferedRoot` wraps the real root component: `begin` the frame, let the tree draw into the
  buffer, `flush` the diff, then `Screen()` only if a full repaint was requested.

The flush comparison is against `screen.GetContent`, not a private shadow copy. That is what
makes a terminal-side clear (resume, resize, an external program) self-healing: the next diff
simply sees blank cells and repaints them, with no invalidation bookkeeping anywhere.

Do this now, before any layout. If you add it later, every widget you wrote will have been
written against the wrong contract.

**Acceptance — three tests on a counting fake screen:**

| Frame | Expected `SetContent` calls |
|---|---|
| first draw of `"hello"` | 5 |
| identical redraw (component still calls `Clear`) | 0 |
| one rune changed | 1 |

Wide-cell handling, sanitising, and `paintBackground`: `references/framebuffer.md`.

---

## §4 Layout

One root view with a vertical ledger. Read `screen.Size()`, then commit to every band in one
function before drawing anything:

```go
func (v *RootView) Draw(screen mauview.Screen) {
    width, height := screen.Size()
    if width < 20 || height < 5 {
        v.drawTooSmall(screen)          // guard first, always
        return
    }
    listHeight := height - statusHeight - composerHeight
    v.listPane.Draw(&mauview.ProxyScreen{Parent: screen, Width: listWidth, Height: listHeight})
    v.detailPane.Draw(&mauview.ProxyScreen{Parent: screen, OffsetX: listWidth,
        Width: width - listWidth, Height: listHeight})
    v.status.Draw(&mauview.ProxyScreen{Parent: screen, OffsetY: listHeight, Height: statusHeight})
    v.composer.Draw(&mauview.ProxyScreen{Parent: screen, OffsetY: listHeight + statusHeight,
        Height: composerHeight})
}
```

Two habits that prevent 90% of layout bugs:

- **Chain from the previous band**, don't re-derive: `composerTop := statusBottom`, so a
  change to one band cannot desynchronise the rest.
- **A content-sized band is measured before the ledger is fixed.** Grow the composer with
  `input.PrepareDraw(width); h := input.GetTextHeight()` *before* computing what's left for
  the list. Measuring after drawing is how you get a pane that overlaps by one row.

`Flex` is legitimate in exactly one place: splitting a fixed sidebar from a proportional main
area at the root. Everything below that is arithmetic.

**Acceptance:** resize to 1×1, 20×5, 300×90, and back to 80×24 with no panic, no residue, and
no clipped-by-one content. Then click every band and check the hit test lands where it was
drawn.

Full ledger worked example and centring idioms: `references/layout.md`.

---

## §5 Components

Every widget is a struct implementing four methods, and optionally `Focus()/Blur()`:

```go
type Component interface {
    Draw(Screen)
    OnKeyEvent(KeyEvent) bool
    OnPasteEvent(PasteEvent) bool
    OnMouseEvent(MouseEvent) bool
}
```

There is no base class and no lifecycle. A widget that doesn't care about paste returns
`false`; one that can't take focus has empty `Focus()/Blur()`. That is the whole ceremony —
don't invent a `BaseWidget`.

Structure the app as: a root view that owns the layout and the modal slot; panes that own
their own key handling; one modal registered at a time (`ShowModal`/`HideModal`), drawn last
and given keys first.

Overlays come in two tiers:

| Tier | How | Use for |
|---|---|---|
| Registered modal | `root.ShowModal(c)`; keys + mouse route to it before anything else; drawn over everything | anything that owns the keyboard: pickers, confirms, prompts |
| Paint-order popup | the pane draws it after its content and checks `if v.popup != nil` at the top of its own key handler | anchored furniture: a reaction bar above a row, an inline info card |

Both are **opaque panels**, never a dimmed backdrop. Paint your rectangle with a solid
background colour; the rest of the screen stays exactly as it was.

**Acceptance:** Tab/Shift+Tab and mouse move focus predictably; `Esc` closes the top overlay
and restores focus to where it was; clicking outside a popup closes it.

The full contract, the opaque-panel recipe, and the writer API table:
`references/components.md`.

---

## §6 Input

Four binding tables in YAML, embedded into the binary, parsed to `map[Keybind]string`:

```yaml
main:
  'Ctrl+k': search
  'Ctrl+p': palette
  'F1': help
room:
  'Enter': send
  'Ctrl+U': scroll_up
modal:
  'Escape': cancel
  'Enter': confirm
```

Two functions, and everything else follows:

- `keyOf(event)` normalises a live event into the map key. Typed runes drop `Shift` (an `R`
  arrives as `R` either way). Control keys are rewritten to `Ctrl+<char>` regardless of how
  the terminal encoded them, so `Ctrl+e` matches whether it arrives as `KeyCtrlE` or rune
  `0x05`.
- `isTypedChar(event)` says whether the key should be typed instead of acting. A bound
  single character only fires when the user isn't writing in a text field.

Never compare `event.Rune() == 'k'` directly for a rebindable action. Never put a keystroke
handler in a widget that a user might want to remap — resolve the action in the view, then
call a named method (`v.ScrollUp()`).

**Acceptance:** rebinding `Ctrl+k` to `Ctrl+;` in the user config takes effect without a
restart of the build; typing `k` into the composer inserts `k` instead of triggering the
binding.

Kitty keyboard translation, paste reassembly, mouse-motion inference:
`references/input.md`.

---

## §7 Styling

Colours are package variables that default to `tcell.ColorDefault`, which means "whatever the
terminal uses". A theme overwrites them at load time; the UI code never asks where a colour
came from.

The rule that makes theming cheap: **`ColorDefault` means transparent, and it is resolved at
flush time**, not at draw time. Your widgets paint `tcell.StyleDefault`, and `themedOn`
substitutes the theme's foreground, then the panel background, then the screen background.
That is why no widget needs to know it is on a panel.

**Acceptance:** a light theme with a near-white background leaves no invisible text. Grep your
code for hardcoded `tcell.ColorWhite`/`ColorBlack` and replace every one that could end up on
a user-chosen background.

Layering order, `Follows` chains, derived surfaces, pills, toasts: `references/styling.md`.

---

## §8 Async work

One shape, no exceptions:

```go
func (v *RootView) Load() {
    go func() {
        defer debug.Recover()
        items, err := v.client.Items(ctx)
        if err != nil {
            v.toast("Couldn't load: " + err.Error())
            v.app.Render()          // hop back to the loop
            return
        }
        v.setItems(items)           // guarded by the model's own lock, or sent as an update
        v.app.Render()
    }()
}
```

Rules:

- `Render()` is a channel send, so it is safe from any goroutine. Touching a widget field is
  not.
- Work that can pile up goes behind a bounded channel with a `default:` drop. A slow OS prompt
  or a dead network must never queue unboundedly.
- Long external programs go through `app.Suspend(fn)`, never inline.
- Anything that changes wrap width or measured height must invalidate the layout explicitly
  (set the cached width to `-1`), because the cache key is width equality.

**Acceptance:** a 10-second backend call doesn't stop typing, scrolling, or `Ctrl+C`.

Concurrency table, worker queue, suspend: `references/event-loop.md`.

---

## §9 Tests

`tcell.NewSimulationScreen("")` is the harness:

```go
sim := tcell.NewSimulationScreen("")
_ = sim.Init()
sim.SetSize(80, 24)
view.Draw(sim)
lines := screenText(sim, 80, 24)     // []string, right-trimmed
```

Then assert at the coarsest level that can catch the bug:

1. Exact rows for small deterministic layouts.
2. `strings.Contains` on joined output for anything involving data.
3. `sim.GetContent(x, y)` + `style.Decompose()` when colour or attributes matter.
4. Renderer write counts (a counting fake screen) when the bug is about repainting.

Build the object under test as a struct literal with a real in-memory store. Do not call
constructors that start tickers and listeners; that is why this style keeps them separable.

**Acceptance:** `go test -race ./...` passes and no test sleeps for a redraw.

Harness variants, injection seams, fakes for external programs:
`references/testing.md`.

---

## §10 Review checklist

Before saying it's done:

- [ ] Only the loop touches `tcell.Screen`; grep for `screen.` outside `termapp/`.
- [ ] No `screen.Clear()` in a `Draw` path except the frame-buffer's own `begin`.
- [ ] No `len(s)` where `s` is user-visible text; all widths go through `runewidth`.
- [ ] Every `Draw` that positions itself has a minimum-size guard.
- [ ] Every cache has a key struct, and every field of that struct is actually compared.
- [ ] Every `go func` has `defer debug.Recover()`.
- [ ] Every user-rebindable action exists in the YAML table and the action registry, with a
      doc string and a default key.
- [ ] Resize-to-1×1 doesn't panic; resize-back doesn't leave residue.
- [ ] Light theme: no invisible text, no white-on-white selection.
- [ ] Pasted text with newlines doesn't trigger the submit action.

---

## §11 Growing past the skeleton

The skeleton stops at a scrollable list and a composer. The next layers, in the order that
keeps each one testable:

| Next | Read | Adds |
|---|---|---|
| Rich items | `references/messages.md` | A renderer interface with measure/paint phases, a per-line scroll buffer, HTML-ish flow layout, inline images |
| Rebindable keys with docs | `references/config.md` | Actions registry, generated schema, write-back of user overrides |
| Kitty keyboard | `references/input.md` | Distinguishing `Ctrl+m` from `Enter`, `Ctrl+;`, `Shift+Enter` |
| Kitty graphics | `references/messages.md` | Images addressed by placeholder cells instead of coordinates |
| External programs | `references/event-loop.md` | Suspend/resume handoff, image invalidation on resume |

When something renders wrong, go to `references/pitfalls.md` first — it is a symptom index,
not an essay.
