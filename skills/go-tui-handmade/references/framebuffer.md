# The frame buffer: draw in memory, flush the difference

Scope: why the UI draws into its own grid, how the diff flush works, and the unicode rules
that keep cell widths agreeing with the terminal.

## The problem being solved

tview-style `Flex` clears the whole screen at the start of every frame. tcell decides whether a
cell is dirty by comparing it with the buffer it just cleared — so every cell is dirty, so every
frame rewrites the entire screen. Measured on a real app: **~17 KB of escape sequences per
keystroke** with images on screen. The cursor is hidden for the duration of that write, so the
terminal frequently presents frames without it. Users report it as "the cursor flickers".

The fix has two halves:

1. The tree draws into an in-memory grid, free to clear and overdraw as much as it likes.
2. Only the cells that differ from the terminal's current contents are written.

## Types

```go
type frameCell struct {
    main  rune
    comb  []rune       // combining marks
    style tcell.Style
}

type frameBuffer struct {
    real   mauview.Screen  // the real screen, for GetContent and Size
    cells  []frameCell     // w*h, row-major
    w, h   int
    style  tcell.Style     // style used by Clear/Fill
    bg     []tcell.Color   // per-cell panel background, see paintBackground
    cursorX, cursorY int
    cursorShown    bool
}
```

`frameBuffer` must implement the full `mauview.Screen` interface. That is not incidental
box-ticking: because it does, the entire component tree is testable, clip-aware, and
measurable without a terminal (`references/testing.md`).

```go
type bufferedRoot struct {
    inner mauview.Component
    buf   frameBuffer
}

func (r *bufferedRoot) Draw(screen mauview.Screen) {
    r.buf.begin(screen)
    r.inner.Draw(&r.buf)
    r.buf.flush(screen)
    if repaintNext.Swap(false) {
        if s, ok := screen.(interface{ Sync() }); ok { s.Sync() }
    }
}
```

`bufferedRoot` forwards the three event methods straight to `inner`, so it is invisible to
input handling.

## begin / draw / flush

`begin` sizes the grid to the screen (reallocating only on resize), resets `bg` to zero
(`tcell.ColorDefault` is 0, so `clear` is correct), and fills every cell with a space.

`flush` is the whole point:

```go
for y := 0; y < fb.h; y++ {
    for x := 0; x < fb.w; x++ {
        i := y*fb.w + x
        c := &fb.cells[i]
        style := themedOn(c.style, fb.bg[i])
        rm, rc, rs, _ := real.GetContent(x, y)
        if rm != c.main || rs != style || !slices.Equal(rc, c.comb) {
            real.SetContent(x, y, c.main, c.comb, style)
        }
    }
}
if fb.cursorShown { real.ShowCursor(fb.cursorX, fb.cursorY) } else { real.HideCursor() }
```

**Compare against the real screen, not a shadow copy.** This is the design decision that pays
for itself:

- After `Suspend`/`Resume`, the terminal shows something else. The diff sees the mismatch and
  repaints. No invalidation protocol, no "dirty everything" flag.
- After a resize, tcell's buffer is reallocated. Same story.
- If an external program scribbled on the terminal, the next frame fixes it.

A shadow copy would need every one of those cases handled explicitly, and would drift.

**The cursor is part of the frame.** `ShowCursor`/`HideCursor` are recorded in the buffer and
applied after the writes, so the cursor lands at the final position in the same frame rather
than moving around mid-paint.

## Requesting a full repaint

```go
var repaintNext atomic.Bool
func RequestRepaint() { repaintNext.Store(true) }
```

The diff renderer deliberately does not clean up after things tcell doesn't model: an
alternate-screen image viewer, a program that moved the cursor, hyperlink state. After those,
call `RequestRepaint()`; the next frame writes every cell and then calls `screen.Sync()` (which
tells tcell to redraw everything it thinks it knows).

Use it sparingly, and always **after** returning from a suspend — not on every frame, which
throws away the optimisation.

## Wide cells and combining marks

Three independent unicode problems, three separate mechanisms. Don't conflate them.

### 1. Zero-width and combining runes

`go-runewidth` reports width 0 for combining marks, so they must be appended to the previous
cell's `comb` slice, not written as their own cell:

```go
if chWidth == 0 { continue }   // in the writer; the mark goes in comb instead
```

Terminals that disagree (a Devanagari matra that runewidth measures as 1 but the terminal draws
with no advance) need a heuristic: if `unicode.Is(unicode.Mn, r) && runewidth.RuneWidth(r) == 1`,
attach it to the previous cell and leave its own column blank. Without this, every cell later on
the row lands one column off, and — because the diff renderer never cleans up after a wrong
width — the mistake persists for the rest of the session.

### 2. Emoji sequences wider or narrower than tcell thinks

tcell measures each codepoint on its own. Terminals join ZWJ sequences and honour the emoji
variation selector. So `🧍🏻‍♂️` is 5 columns to tcell and 2 on screen, and `⚜️` is 1 and 2.
Every later cell on the row is shifted by the difference.

The sanitising rule, applied in `SetContent` before storing:

```go
// Drop the joiners and the variation selector; blank skin-tone modifiers.
switch {
case isSkinTone(mainc):
    mainc, blankNext = ' ', true      // it was 2 columns; blank the next cell too
case mainc == '\u200d' || mainc == '\ufe0f':
    mainc = ' '
}
compact(combc)                        // same filter for combining runes
```

The result is a sequence of separate glyphs whose widths tcell and the terminal agree on. The
cost is that emoji lose their joined form; the benefit is that the row is not corrupted.

### 3. Heart-with-VS16 (`❤️`)

A special case worth documenting because it appears in reactions and looks like a bug: runewidth
says 1, Ghostty draws 2. Either draw it as the plain text heart coloured red, or use the
two-column protocol below.

## The two-column protocol (`WideTail`)

When a rune is known to be drawn two columns wide while runewidth says one, write a marker in
the second column:

```go
const WideTail = '\uE000'   // private use area
```

`frameBuffer.SetContent` intercepts the marker and sets `tail = true` on that cell. On flush:

```go
if c.tail && canLock {
    if !fb.locked[i] {
        real.SetContent(x, y, ' ', nil, style)
        locker.LockRegion(x, y, 1, 1, true)   // tcell must never draw over this column
        fb.locked[i] = true
    }
    continue
}
```

`LockRegion` is tcell's way of saying "this cell belongs to something else" — and it moves the
cursor explicitly to the next cell it draws, which is exactly what a wide glyph needs. Locks are
dropped on resize, so `fb.locked` must be re-derived (it is: the resize path reallocates and
re-locks on the next flush).

Where the method is unavailable (a test screen, a measuring screen), fall back to dropping the
variation selector on the left cell so both sides agree on a one-column glyph.

## Panel backgrounds without widget knowledge

```go
func paintBackground(screen mauview.Screen, x, y, w, h int, color tcell.Color)
```

A widget on a panel should not have to know it is on a panel. Instead, the parent stamps a
rectangle of `bg` before drawing children, and `themedOn` resolves it at flush:

```go
func themedOn(style tcell.Style, panel tcell.Color) tcell.Style {
    fg, bg, _ := style.Decompose()
    switch {
    case bg != tcell.ColorDefault:      // the widget chose a background: respect it
    case panel != tcell.ColorDefault:   // it sits on a painted rectangle
        style = style.Background(panel)
    case ColorBackground != tcell.ColorDefault:  // the theme's screen background
        style = style.Background(ColorBackground)
    }
    if fg == tcell.ColorDefault && ColorText != tcell.ColorDefault {
        style = style.Foreground(ColorText)
    }
    return style
}
```

`paintBackground` must walk `ProxyScreen`s down to the `frameBuffer`, clipping to each level:

```go
for {
    switch s := screen.(type) {
    case *mauview.ProxyScreen:
        x, y, w, h = clip(x, y, w, h, s.Width, s.Height)
        x, y, screen = x+s.OffsetX, y+s.OffsetY, s.Parent
    case *frameBuffer:
        for each cell in the clipped rect { s.bg[i] = color }
        return
    default:
        return   // measuring screen, test screen: nothing to do
    }
}
```

Two consequences worth stating: a later paint overwrites an earlier one (so nesting works), and
the operation is a no-op on any screen that isn't a frame buffer, which is what keeps
`Draw`-during-measure side-effect free.

## Writing text safely

Never `screen.SetContent` a string character by character. Use one writer:

```go
func WriteLine(screen mauview.Screen, align int, line string, x, y, maxWidth int, style tcell.Style)
```

Its three obligations:

1. Advance by `runewidth.RuneWidth`, write the rune into every column it occupies.
2. Stop once the accumulated width reaches `maxWidth` (this is the clip — no separate clipping
   logic in callers).
3. For right alignment, compute the offset from `runewidth.StringWidth(line)` and clamp at 0.

`WriteLinePadded` fills a whole rectangle with a style by padding the string to the width — the
idiom for "paint this row's background" (`WriteLinePadded(screen, AlignLeft, "", x, y, w, style)`).

## What belongs in the frame buffer and what doesn't

In: cell storage, diffing, theming resolution, wide-cell locking, cursor state, panel layer.

Out: layout (callers compute rectangles), scrolling (the view owns offsets), text measurement
(the writer measures, the view decides), animation (a clock function produces the frame; see
`references/styling.md`).

## Tests to write now

On a counting fake screen (a `frameBuffer` that increments a counter in `SetContent`):

| Check | Expected |
|---|---|
| content component that calls `Clear()` then writes 5 cells | 5 writes |
| identical second frame | 0 writes |
| change one rune | 1 write |
| `RequestRepaint` then identical frame | full width×height writes |
| combining mark | stored in `comb`, not a cell |
| `WideTail` on a lockable screen | `LockRegion` called once, cell not written twice |

If a change makes the "identical frame" test write anything, the renderer has regressed to a
full-screen painter.
