# Layout is arithmetic

Scope: how a screen is divided without a layout engine, how `ProxyScreen` works, and the
idioms that keep resize handling correct.

## The principle

A `Draw` receives a `mauview.Screen` whose `Size()` is the only input. It computes every
rectangle, then hands each child a translated viewport. Nothing is retained between frames;
nothing is negotiated between siblings.

This is a choice with consequences:

- **Resize is free.** There is no invalidation to miss — the next `Draw` recomputes from the
  new size.
- **The layout is readable in one place.** A reviewer can see the whole screen in one function
  and check the arithmetic against the picture.
- **There is no reflow.** A child cannot say "I need 3 more rows". If a band must grow with
  content, measure it before fixing the ledger.
- **Nothing is automatic.** No gaps, no padding, no alignment defaults. Every column is
  accounted for.

## `ProxyScreen` semantics

```go
type ProxyScreen struct {
    Parent                        Screen
    OffsetX, OffsetY              int
    Width, Height                 int
    Style                         tcell.Style   // default style for this viewport
}
```

- `Size()` returns `(Width, Height)`, so a child believes it owns that rectangle.
- `SetContent(x, y, …)` translates to `Parent.SetContent(x+OffsetX, y+OffsetY, …)` and clips:
  writes outside the viewport are dropped.
- `GetContent` translates back the same way.
- `Clear`/`Fill` apply to the viewport only.
- `Transform`/nesting: a `ProxyScreen` may sit on another `ProxyScreen`; clipping composes.

The clipping is the safety net. That is why writers can be written without bounds checks and
why a child drawing past its rectangle produces nothing instead of corrupting a neighbour.

Two helpers worth adding if you find yourself doing the arithmetic often:

```go
func (p *ProxyScreen) XEnd() int { return p.OffsetX + p.Width }
func (p *ProxyScreen) YEnd() int { return p.OffsetY + p.Height }
```

With them, bands chain: `next.OffsetY = prev.YEnd() + gap`.

## The vertical ledger

Worked example — a chat app, panels enabled:

```
row 0..0        optional topic bar            (topicBarHeight)
row 1..h-3      chat content                  (contentHeight)
row h-2..h-2    status line                   (StatusBarHeight = 1)
row h-1..h-1    composer                      (composerHeight)
```

```go
width, height := screen.Size()

// 1. Optional bands become zero, never "if drawn".
topicBarHeight := 0
if view.hasTopic { topicBarHeight = TopicBarHeight }

// 2. Content-sized bands are measured first.
view.input.PrepareDraw(width - inputOffsetX)
inputHeight := clamp(view.input.GetTextHeight(), 1, MaxInputHeight)
composerHeight := inputHeight + 2      // one padded row above and below
panelGap := boolInt(panels)

// 3. Everything left over belongs to the flexible band.
contentHeight := height - composerHeight - topicBarHeight - StatusBarHeight - panelGap

// 4. Assign by chaining, never by re-deriving.
view.topicScreen.OffsetY   = 0
view.topicScreen.Height    = topicBarHeight
view.contentScreen.OffsetY = view.topicScreen.YEnd()
view.contentScreen.Height  = contentHeight
view.statusScreen.OffsetY  = view.contentScreen.YEnd()
view.statusScreen.Height   = StatusBarHeight
composerTop                = view.statusScreen.YEnd() + panelGap
```

Why each rule exists:

| Rule | Failure it prevents |
|---|---|
| Optional bands are zero, not conditionally drawn | Off-by-one jumps when the band appears; two code paths computing the same total |
| Measure content-sized bands first | The flexible band is computed against a stale height, so content is clipped by exactly the rows the input grew |
| Chain with `YEnd()` | Two bands computed from independent subtractions drift apart after a change |
| One flexible band | Several proportional bands require integer distribution and rounding rules; a chat app never needs them |

`clamp` on the input height is not cosmetic: without an upper bound, a large paste makes the
composer taller than the screen and the flexible band goes negative.

**Negative dimensions must be handled.** A 1-row terminal makes `contentHeight` negative.
`ProxyScreen` with a negative height is a bug even if the child never writes: it will compute
row indices that wrap. Guard at the top:

```go
if width < MinWidth || height < MinHeight {
    drawTooSmall(screen, width, height)
    return
}
```

## Horizontal bands

The same arithmetic on the other axis, with one twist: fixed columns should be reserved
*first*, then the flexible pane gets the remainder.

```go
listW   := min(roomListWidth, width/3)          // never more than a third
detailW := width - listW - gap
```

`min(…, width/3)` is a cheap way to survive a narrow terminal without a second layout mode.

Panel mode is usually "reserve one column as the gap, one row as the title":

```go
if panels {
    paintBackground(screen, 0, 0, w-1, h, ColorPane)   // the panel rect
    drawPanelTitle(screen, 1, 0, w-2, "Chats", ColorDim)
    screen = &mauview.ProxyScreen{Parent: screen, OffsetY: 1, Width: w - 1, Height: h - 1}
}
```

Note the pattern: **reassign `screen`** to the inset viewport and let the rest of the function
believe the panel's chrome doesn't exist. It keeps the child's arithmetic identical in both
modes, which is what stops panel mode from becoming a second layout path.

## Centring

Two idioms, and the choice is about who owns the size.

**Fixed size, centred by the widget itself** — for dialogs:

```go
w := min(50, sw-4)
h := min(len(lines)+5, sh-2)
x, y := (sw-w)/2, (sh-h)/2
```

Integer division biases toward the top-left by one column on odd remainders. That is fine and
consistent; don't "fix" it with rounding, because the asymmetry is what makes successive
resizes stable.

**Variable size, centred by arithmetic** — for panels whose height depends on content:

```go
w = min(sw-4, 72)              // 4 cells of side margin max, 72 total
listH = max(1, min(len(rows), sh*3/5-5))
h = listH + 5                  // five rows of chrome
x, y = (sw-w)/2, sh/6          // top sixth, not vertically centred
```

Anchoring at `sh/6` rather than centring vertically is a deliberate UX choice for command
palettes: it keeps the list from jumping as it filters, and leaves room below for the prompt.

**Anchored to a point** — for a popup that belongs to a row:

```go
switch {
case top >= 0 && top-h >= 0:            y = top - h        // above
case bottom >= 0 && bottom+1+h <= sh:   y = bottom + 1     // below
default:                                 y = max(0, sh-h)   // clamp to the bottom
}
x = max(0, min(anchorX, sw-w))                             // never off the right edge
```

The order of the cases is the priority: prefer above, then below, then pinned. Deleting the
clamp produces a popup that is invisible when the anchor is near the right edge — a bug that
only shows up on narrow terminals.

## Hit-testing must mirror the ledger

Mouse events arrive in **screen coordinates**, not pane coordinates. The dangerous mistake is
letting each pane do its own translation, because then two panes can both claim a click.

Two workable strategies:

1. **Dispatch at the root**, using the same rectangles you drew with (keep them on the view):
   `if y < listBottom { list.HandleMouse(x, y) }`. Simple, and impossible to double-claim.
2. **Translate at the boundary** and trust the child: `child.HandleMouse(x-offsetX,
   y-offsetY)`. Requires the caller to clamp first, or the child sees negative coordinates.

Whichever you pick, the offsets must come from the same fields the draw used. A second copy of
`OffsetX` in the event path is a bug waiting for a resize.

## Mouse inside a scrollable list

The row under the cursor is:

```go
line := totalLines - scrollOffset - viewportHeight + y
if line < 0 || line >= totalLines { return false }
```

Note it uses `scrollOffset`, which for chat-style lists counts **up from the bottom**. If your
list counts from the top, the formula is `scrollOffset + y`; pick one convention and write it
down, because mixing them is the most common scroll bug in hand-written TUIs.

## Resize behaviour checklist

- [ ] `width < MinWidth || height < MinHeight` draws a hint and returns before any arithmetic.
- [ ] Every flexible dimension is `max(0, …)` after subtraction.
- [ ] Optional bands contribute 0 when absent, in one place.
- [ ] Content-sized bands are measured before the ledger is finalised.
- [ ] No retained sizes: nothing is stored from last frame and trusted this frame.
- [ ] Scroll offsets are clamped to the new content height after a resize.
- [ ] The cursor is hidden or repositioned when its pane shrinks below the cursor row.

## Anti-patterns

| Smell | Why it hurts |
|---|---|
| `Flex` nested three deep | You lose the single-function overview, and every child needs its own size protocol |
| Storing `lastWidth` and skipping layout when unchanged | Width isn't the only input; content changes too. Cache by *what the layout depends on*, not by size alone |
| Drawing during measurement | Measurement screens have no real geometry; any write-dependent logic (kitty, cursor) must be suppressed |
| Computing a child's height *after* drawing the next band | The next band was already positioned against the old height |
| Per-pane `Screen` wrappers created in the constructor | Offsets change every frame; create the `ProxyScreen` inside `Draw` |
