# Components, focus, and overlays

Scope: the four-method component contract, how focus and overlays are routed, and the small
writer API that every widget draws through.

## The contract

```go
type Component interface {
    Draw(screen Screen)
    OnKeyEvent(event KeyEvent) bool
    OnPasteEvent(event PasteEvent) bool
    OnMouseEvent(event MouseEvent) bool
}

type Focusable interface {
    Focus()
    Blur()
}
```

Four methods and no lifecycle. There is no `Init`, no `Mount`, no `SetBounds`, no retained
size. If a component needs a rectangle, it reads `screen.Size()` inside `Draw`.

The return values mean exactly one thing: **"the frame changed"**. Not "handled" — a handler
that consumes a key without changing anything returns `false`, and that is correct, because the
loop would otherwise repaint for nothing.

## There is no base class

A widget that doesn't care about paste writes:

```go
func (v *RoomList) OnPasteEvent(mauview.PasteEvent) bool { return false }
```

A widget that can't take focus writes:

```go
func (v *RoomList) Focus() {}
func (v *RoomList) Blur()  {}
```

Empty methods are the idiom, not a code smell. A `BaseComponent` embedding would create a
hierarchy where none is needed, and would hide which components actually handle input. When you
read a file and see `OnKeyEvent` returning `false` with no logic, that is documentation: *keys
do not reach here.*

Do not add a `Widget` struct with a bounds field. If several widgets genuinely share drawing
code, share a **function**, not a base type.

## Composition is one orchestrator

The root view owns:

- the layout ledger (`references/layout.md`),
- the focus target,
- the registered modal,
- overlays drawn in paint order.

```go
type MainView struct {
    flex      *mauview.Flex        // the one legitimate use: sidebar vs content
    sidebar   *RoomList
    content   *mauview.Box         // holds exactly one RoomView
    modal     mauview.Component    // registered overlay, at most one
    focused   mauview.Focusable
}
```

`mauview.Box` with `SetInnerComponent` is how a pane swaps its content without the parent
knowing what is inside: the panes' key/mouse handlers just forward to the box.

The root's key handler is a routing table, in this order:

1. Global keys that must work even with an overlay open (a hard "quit", a "mark unread").
2. Overlay-specific handling (`if v.modal != nil { return v.modal.OnKeyEvent(e) }`).
3. Global actions from the binding table (`switch v.mainAction(e) { … }`).
4. Forward to the focused pane.

The order is the policy. Writing it down in one function is what keeps "why doesn't `Esc` close
this dialog" from becoming an archaeology exercise.

## Two overlay tiers

| Tier | Mechanism | Keys | Use for |
|---|---|---|---|
| Registered modal | `ShowModal(c)` / `HideModal()`; root draws it last, routes keys/mouse to it first | Owned entirely by the modal | Anything that must capture the keyboard: pickers, prompts, confirms, command palettes |
| Paint-order popup | The pane draws it after its content; the pane's key handler starts with `if v.popup != nil { … }` | The pane dispatches | Anchored furniture: reaction bars, inline info cards, inline rename fields |

Registered modal:

```go
func (v *MainView) ShowModal(c mauview.Component) {
    v.modal = c
    if f, ok := c.(mauview.Focusable); ok {
        v.focused = f
        f.Focus()
    } else {
        v.focused = nil
    }
}

func (v *MainView) HideModal() {
    v.modal = nil
    v.focused = v.content        // restore the previous target explicitly
}
```

The explicit restore matters. Letting focus "fall back" to whatever was last focused produces
the classic bug where `Esc` closes a dialog and typing goes nowhere.

Paint-order popup:

```go
func (v *RoomView) Draw(screen mauview.Screen) {
    /* ... content ... */
    if v.picker != nil {
        v.picker.Draw(v.contentScreen, anchorX, selTop, selBottom)
    }
}

func (v *RoomView) OnKeyEvent(e mauview.KeyEvent) bool {
    if v.picker != nil { return v.picker.OnKeyEvent(e) }
    /* ... normal handling ... */
}
```

The popup is not a `Component` in the registered sense — it has no `Draw(screen)` because it
needs anchor coordinates. That is a legitimate deviation; keep the signature honest
(`Draw(screen, x, top, bottom)`).

## Opaque panels, never scrims

There is no backdrop dimming and no shadow in this style. Two reasons: a dimmed backdrop
requires compositing the whole screen twice, and it makes text contrast depend on what happens
to be underneath.

The recipe for an opaque panel — fill only the panel's own rectangle:

```go
// panelScreen paints bg wherever a cell would otherwise show the terminal's
// own background, leaving explicitly-set backgrounds alone.
type panelScreen struct {
    mauview.Screen
    bg tcell.Color
}

func (p *panelScreen) SetContent(x, y int, mainc rune, combc []rune, st tcell.Style) {
    if _, bg, _ := st.Decompose(); bg == tcell.ColorDefault {
        st = st.Background(p.bg)
    }
    p.Screen.SetContent(x, y, mainc, combc, st)
}

func (p *panelScreen) Clear() { p.Fill(' ', tcell.StyleDefault) }
```

Then hand that to the panel's content:

```go
panel := &panelScreen{Screen: screen, bg: ColorPanel}
inner := &mauview.ProxyScreen{Parent: panel, OffsetX: 1, OffsetY: 1, Width: w - 2, Height: h - 2}
```

`Clear` delegating to `Fill` is not optional: the component may call `Clear` and would
otherwise erase the panel background.

A **frame** for borderless panels (title in the top row, one column of inner padding):

```go
type panelFrame struct {
    inner mauview.Component
    title string
}

func (f *panelFrame) Draw(screen mauview.Screen) {
    w, h := screen.Size()
    panel := &panelScreen{Screen: screen, bg: ColorPanel}
    panel.Fill(' ', tcell.StyleDefault)

    tw := runewidth.StringWidth(f.title)
    if tw <= w {
        widget.WriteLine(panel, mauview.AlignLeft, f.title, (w-tw)/2, 0, tw,
            tcell.StyleDefault.Background(ColorTitlePill).Foreground(ColorOnTitlePill))
    }
    f.inner.Draw(&mauview.ProxyScreen{Parent: panel, OffsetX: 1, OffsetY: 1,
        Width: max(w-2, 0), Height: max(h-2, 0)})
}
```

The title is a **pill**: a run of cells with its own background, no box drawing characters. It
is cheap, it survives narrow widths, and it reads as a label rather than as chrome.

## Focus policy

Three policies, and each widget should be explicit about which it uses:

| Policy | Implementation | Where |
|---|---|---|
| Self-routing | Empty `Focus`/`Blur`; the widget consults bindings itself | Lists, panels that never contain a text field |
| Delegating | `Focus()` forwards to an inner component; constructor calls `Focus()` | Dialogs containing a form |
| Container | `SetAlwaysFocusChild(true)` (or your own equivalent) re-focuses the child on every show | Modal containers |

Two rules that prevent nearly all focus bugs:

1. **Focus has exactly one owner.** If a widget can be focused, its parent must know it is
   focused. Two `focused` fields in different structs will disagree.
2. **Closing something restores focus explicitly**, never by recomputation.

Click-to-close is a focus concern too:

```go
container.SetBlurCaptureFunc(func() bool {
    v.parent.HideModal()
    return true
})
```

## The writer API

Every widget draws through these; none of them call `screen.SetContent` on a string directly.
Build exactly this set — it is small enough to keep in one file and covers every case that
matters.

| Symbol | Signature | Purpose |
|---|---|---|
| `WriteLine` | `(screen Screen, align int, line string, x, y, maxWidth int, style tcell.Style)` | The workhorse: measures runes, writes wide runes into all their columns, stops at `maxWidth` |
| `WriteLinePadded` | `(screen Screen, align int, line string, x, y, maxWidth int, style tcell.Style)` | Pads to `maxWidth` then writes — the idiom for painting a row's background |
| `WriteLineSimple` | `(screen Screen, line string, x, y int)` | Left-aligned, default style, unbounded |
| `WriteLineSimpleColor` | `(screen Screen, line string, x, y int, color tcell.Color)` | Same, one colour |
| `WriteLineColor` | `(screen Screen, align int, line string, x, y, maxWidth int, color tcell.Color)` | Aligned, coloured |
| `WriteEmojiLine` | `(screen Screen, line string, x, y, maxWidth int, style tcell.Style) int` | Two-column aware; returns cells used |
| `WideTail` | `const WideTail = '\uE000'` | Marks the second column of a wide glyph |
| `WideEmoji` | `var WideEmoji bool` | Detected once: does this terminal draw `❤️` two columns wide |
| `GetHashColor` | `(val string) tcell.Color` | Stable accent colour per name, from a palette of 5–6 |

Notes that keep these correct:

- `WriteLine` must skip width-0 runes (they belong in `comb`, and the writer has no cell to
  attach them to — the caller that needs combining marks must build cells directly).
- `WriteLinePadded` implemented via `fmt.Sprintf("%-*s")` is fine for ASCII padding but wrong
  for wide runes: pad with spaces to `maxWidth` explicitly after measuring.
- `GetHashColor` should use the terminal's **palette** colours (`tcell.PaletteColor(1)` …),
  not hex, so names follow the user's terminal theme instead of fighting it.
- `AlignCenter` is usually not implemented in the writer (it costs one extra measurement per
  line). Centre at the call site: `x + (w-runewidth.StringWidth(s))/2`.

Everything else is a widget concern. Do not grow this package into a framework.

## Minimum-size guards

Every self-positioned `Draw` begins with a guard, and every panel clamps:

```go
const minW, minH = 24, 9

func (p *Palette) Draw(screen mauview.Screen) {
    sw, sh := screen.Size()
    if sw < minW || sh < minH { return }        // or draw a one-line hint
    p.w = min(sw-4, 72)
    p.y = sh / 6
    /* ... */
}
```

Guard rules:

- Return **before** computing anything that can go negative.
- Do not try to render a degraded version of every panel; a blank area is better than
  overlapping text.
- Record the drawn rectangle (`p.x, p.y, p.w, p.h`) during `Draw` and use it for hit-testing.
  It is the only authoritative record of where the panel ended up after clamping.

## Mouse in a component

```go
func (p *Palette) OnMouseEvent(e mauview.MouseEvent) bool {
    x, y := e.Position()
    if e.Buttons() == tcell.WheelUp   { p.move(-1); return true }
    if e.Buttons() == tcell.WheelDown { p.move(+1); return true }
    if e.Buttons() != tcell.Button1 || e.HasMotion() { return false }

    if x < p.x || x >= p.x+p.w || y < p.y || y >= p.y+p.h {
        p.cancel()                 // click outside closes
        return true
    }
    if row := y - p.listY; row >= 0 && row < len(p.visible) {
        p.selected = row
        p.run()
        return true
    }
    return false
}
```

`HasMotion` must be honoured: without it, dragging over a list fires a click on every cell the
pointer crosses.

## Common mistakes

| Mistake | Symptom |
|---|---|
| Constructing `ProxyScreen`s in a constructor | Offsets are last frame's; content appears shifted after resize |
| Storing `w, h` from `Draw` and using them in `OnKeyEvent` before the first frame | Zero sizes, inverted hit tests |
| Repainting inside `ShowModal` instead of in `Draw` | The panel appears one frame late |
| `Focus()` that focuses a child without the parent knowing | Two things receive keys, or nothing does |
| A modal that returns `false` from every key | Keys leak to the pane underneath and the app feels haunted |
| Drawing a dialog without a minimum-size guard | Panic on `w-4` negative, or text wrapped to one column |
