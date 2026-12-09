# List items: measure, paint, scroll

Scope: rendering a long scrollable list of rich, heterogeneous items (a chat timeline, a log,
a feed) with the same discipline the frame buffer applies to cells.

## Three layers, one job each

```
ListView        owns: viewport width, scroll offset, line buffer, which items are visible
  └ Item        owns: composition — quote, reactions, selection highlight
      └ Renderer owns: content → wrapped lines
```

The split is what keeps a rich item from becoming a god object. In particular:

- The **renderer** knows nothing about timestamps, selection, grouping, or where it is drawn.
- The **item** knows nothing about the viewport, except the width it was handed.
- The **list** knows nothing about content types.

## The renderer contract

```go
type Renderer interface {
    CalculateBuffer(prefs Preferences, width int, item *Item)   // the only mutation
    Height() int                                              // O(1) read of the cache
    Draw(screen Screen, item *Item)                           // paints cached lines
    Clone() Renderer                                          // for quoted previews
    PlainText() string                                        // copy, search, plain mode
    NotificationContent() string                              // notifications
    String() string                                           // debugging
}
```

Three of these are the whole design:

- **`CalculateBuffer` is the only writer.** It wraps text and records the height. It takes no
  screen — it must be callable with no terminal present.
- **`Height()` is a read.** O(1), no layout.
- **`Draw()` is a read.** It assumes `CalculateBuffer(width)` already ran at the same width.
  Calling `Draw` first paints an empty or stale buffer. This is the number one bug in this
  layer.

Phase separation buys three things: measurement is possible off-screen, layout is testable
without rendering, and caching is trivial because "did anything change" is a width comparison.

## The width contract

Width comes from the viewport, never from the item, and it is cached:

```go
func (item *Item) CalculateBuffer(prefs Preferences, width int) {
    if item.bufferedWidth == width {
        return                              // idempotent for a given width
    }
    item.Renderer.CalculateBuffer(prefs, width, item)
    item.calculateQuoteBuffer(prefs, width-1)   // the quote bar eats one column
    item.bufferedWidth = width
    item.bufferGen++                            // the invalidation token
}
```

`bufferGen` exists because width equality is **not** a complete cache key. A preference change
(plain mode, image protocol, timestamp style) at a constant width must rewrap. Two mechanisms:

- `bufferedWidth = -1` forces a rewrap. Async work that changed layout calls this explicitly
  (an image finished decoding and now reserves 12 rows instead of 1 line).
- `bufferGen` is the value that downstream layout caches compare. It increments only on a real
  rewrap, so a cache keyed on it is invalidated exactly when needed.

If you add a cache of your own, its key includes `BufferGen()`. Do not include the item pointer
and call it a day — content can change under a stable pointer.

## The measurement screen

The renderer cannot know its own width until it is drawn. To find the width a bubble *wants*
(rather than the maximum it is allowed), measure it:

```go
type measureScreen struct {
    w, h  int
    right []int   // rightmost used column per row
}

func (s *measureScreen) SetContent(x, y int, mainc rune, _ []rune, style tcell.Style) {
    _, bg, _ := style.Decompose()
    if mainc != ' ' && mainc != 0 || bg != tcell.ColorDefault {
        s.mark(x, y, max(runewidth.RuneWidth(mainc), 1))
    }
}

func (s *measureScreen) Clear() {}                       // no-ops
func (s *measureScreen) Fill(rune, tcell.Style) {}
func (s *measureScreen) Size() (int, int) { return s.w, s.h }
/* ... the rest of Screen, all trivial ... */
```

Then:

```go
func (item *Item) Measure(width int) (widest, last int) {
    if item.measured.valid && item.measured.gen == item.bufferGen {
        return item.measured.content, item.measured.last
    }
    h := item.Height()
    if h <= 0 { return 0, 0 }
    screen := &measureScreen{w: width, h: h, right: make([]int, h)}

    selected := item.IsSelected
    item.IsSelected = false          // selection must not change the measured size
    measuring = true                 // suppress side effects (see below)
    item.Draw(screen)
    measuring = false
    item.IsSelected = selected

    /* widest = max(right); last = right[h-1] */
}
```

Three non-obvious requirements:

1. **The cache key is `bufferGen`, not width.** That is correct only because the caller must
   have called `CalculateBuffer(width)` first, which bumps the generation when the width
   changes. Document the coupling or someone will call `Measure` standalone and get stale
   numbers.
2. **Measurement must be side-effect free.** Anything that talks to the terminal — placing an
   image, moving the cursor, probing capabilities — must be skipped while `measuring` is true,
   or measurement corrupts the screen. A package-level flag is ugly and correct; a context
   threaded through `Draw` is cleaner and more work. Pick one and be consistent.
3. **Selection is forced off** because selected items often render emphasis (a spoiler is
   revealed, a reaction row shows actions). Otherwise the item jumps by a row when you move
   the cursor.

`Measure` is what lets a bubble be "75% max, but no wider than its longest line" — the layout
uses `widest` when the timestamp fits on the last line, and `max(widest, metaWidth)` with an
extra row when it doesn't.

## The line buffer

The list keeps `lines []*Item` with **one entry per rendered screen line** — a 40-line message
is the same pointer 40 times.

```go
for i := 0; i < item.Height(); i++ {
    lines = append(lines, item)
}
```

This looks wasteful and pays for itself three times:

- `TotalHeight()` is `len(lines)` — no summing.
- Hit-testing is `lines[line]` — O(1), and the offset within the item is "walk back while the
  pointer is equal".
- Scroll offsets can count lines, which is what a terminal actually has.

Because it is O(1) per line, it must be **rebuilt only when content changes**. A full rebuild of
2,000 lines per keystroke is the other performance trap; see the layout cache below.

## Scroll model

Choose the direction explicitly and write it down:

```go
// scrollOffset counts lines UP from the bottom, so new items arriving at the
// bottom do not move the viewport when the user is reading older ones.
type ListView struct {
    ScrollOffset atomic.Int32
    height       atomic.Uint32
    totalHeight  atomic.Uint32
}
```

Counting from the bottom is the right default for chat-like lists because it makes
"stay pinned to the newest item" the zero offset.

The arithmetic:

```go
func bottomVisibleLine(total, scroll int) int { return total - scroll - 1 }

func scrollForSpan(total, height, scroll, first, last int) int {
    top := total - scroll - height
    switch {
    case first < top:              scroll = total - height - first   // above: align top
    case last >= top+height:       scroll = total - 1 - last         // below: align bottom
    }
    if limit := total - height + paddingTop; scroll > limit { scroll = limit }
    if scroll < 0 { scroll = 0 }
    return scroll
}
```

`scrollForSpan` is the "move as little as possible" rule that makes keyboard navigation feel
like a text editor instead of a jump list. Note the clamp allows a few lines of padding above
the oldest item — that slack is where a loading hint goes.

`AddScrollOffset` has to special-case the top clamp, because adding when already at the top
must not accumulate into a value that has to be unwound later:

```go
func (v *ListView) AddScrollOffset(diff int) {
    total, height, scroll := v.TotalHeight(), v.Height(), int(v.ScrollOffset.Load())
    if diff >= 0 && scroll+diff >= total-height+paddingTop {
        scroll = total - height + paddingTop
    } else {
        scroll += diff
    }
    scroll = min(scroll, total-height+paddingTop)
    scroll = max(scroll, 0)
    v.ScrollOffset.Store(int32(scroll))
}
```

## Render loop

```go
indexOffset := total - scroll - height
viewStart := 0
if indexOffset < 0 { viewStart = -indexOffset }

for line := viewStart; line < height && indexOffset+line < len(lines); {
    index := indexOffset + line
    item := lines[index]

    if line == viewStart {
        // The viewport starts mid-item: draw it from its first line so the
        // renderer's internal row arithmetic stays valid, and let the proxy
        // clip the rows above the viewport.
        for i := index - 1; i >= 0 && lines[i] == item; i-- { line-- }
    }

    item.Draw(&mauview.ProxyScreen{Parent: screen, OffsetY: line, Height: item.Height()})
    line += item.Height()
}
```

`indexOffset < 0` means the content is shorter than the viewport; `viewStart` shifts it down so
the first line isn't drawn at a negative row.

The `line--` backtrack is the subtle part: partial items at the top of the viewport must be
drawn from their own row zero, not from the visible row, or the renderer's row indices are
wrong. `ProxyScreen` clips the overflow, so correctness costs nothing.

## Layout caching

Laying out every item on every frame is what makes a 2,000-message chat unusable. The cache key
must name **every input**, and the width is the least of them:

```go
type layoutKey struct {
    width        int
    gen          int    // the item's wrap generation
    isGrouped    bool   // affects name rows and gaps
    afterService bool   // grouping resets after a separator
    plain        bool   // preference that changes wrapping
    selected     bool
    prev         *Item  // grouping depends on the neighbour
    meta         string // rendered timestamp/"edited" text
}
```

Notes:

- `prev` is compared by pointer: grouping is a function of the previous item, so it belongs in
  the key.
- `meta` is the *rendered* text, not the timestamp, because relative times change ("5m" → "1h")
  without any data changing.
- Prune aggressively: keep entries for visible items plus a margin, drop the rest when
  `len(cache) > 2*len(visible)+64`. Without pruning, a long session grows without bound.

And for text that changes with wall-clock time, cache **until** rather than recomputing:

```go
func metaValidUntil(sent time.Time, style string, now time.Time) time.Time {
    if style == "absolute" { return now.Add(24 * time.Hour) }
    diff := now.Sub(sent)
    step := 24 * time.Hour
    switch {
    case diff < time.Hour:      step = time.Minute
    case diff < 24*time.Hour:   step = time.Hour
    }
    return sent.Add((diff/step + 1) * step)
}
```

Every spinner and relative timestamp then becomes a pure function of `time.Now()`, so all of
them agree and none needs a ticker of its own. One redraw ticker serves them all.

## Rich content: the two-pass tree

For structured content (HTML-ish markup, nested blocks), use a tree with a strict two-pass
protocol:

```go
type Entity interface {
    CalculateBuffer(width, startX int, ctx DrawContext) int   // returns the NEXT inline column
    getStartX() int
    Height() int
    Draw(screen Screen, ctx DrawContext)
}
```

Pass 1 stores each node's start column and height; pass 2 reads them and never recomputes.
**The two traversals must make identical decisions.** The container proves how:

```go
// CalculateBuffer
if child.IsBlock() || startX == 0 || height == 0 { height++ }
startX = child.CalculateBuffer(width-indent, startX, ctx)
height += child.Height() - 1
if prevBreak && isBreak { height++ }

// Draw
if i != 0 && child.getStartX() == 0 { proxy.OffsetY++ }
proxy.Height = child.Height()
child.Draw(proxy, ctx)
proxy.OffsetY += child.Height() - 1
if prevBreak && isBreak { proxy.OffsetY++ }
```

The `-1` is the inline-flow rule: the container already counted one row for the row itself, so
each child contributes only its *extra* rows. A block child forces `startX = 0`, which is what
adds the next row. A `<br>` node has height 0, so `+1` (row start) cancels `0-1`; two in a row
add a blank line.

Practical consequences:

- A new node type must implement both passes. Implementing only `Draw` produces overlaps.
- The root and its first block child are usually forced inline so a normal item starts after
  the gutter instead of on a new row. That is a deliberate hack; document it.
- Nodes that must not be recoloured (code blocks) ignore the "apply theme colour" pass
  explicitly, rather than relying on nobody calling it.

## Inline images: address cells, not coordinates

If the terminal supports the Kitty graphics protocol, the durable technique is **unicode
placeholder** placement:

1. Transmit the PNG once over the raw tty (`a=t,f=100,t=d`, chunked, `q=2` to suppress
   replies — a reply would be read as keypresses).
2. Draw a rectangle of `U+10EEEE` cells whose combining marks encode row and column and whose
   **foreground colour encodes the image ID**.
3. Let the terminal composite the pixels wherever those cells end up.

Why it matters: scrolling, clipping, and the diff renderer then work on images for free,
because images are cells. Placing an image at absolute terminal coordinates breaks on the first
scroll.

The other flags that matter: `U=1` (placeholder placement) and a fixed `p=1` placement ID per
image, so a resize *replaces* the placement instead of stacking a second copy.

Invalidation is a **mark, not a delete**:

```go
func ForgetImages() {
    for _, img := range images { img.transmitted, img.cols, img.rows = false, 0, 0 }
}
```

Wire it to the app's resume hook: external programs (a video player, a file picker) drop image
placements when they hand the terminal back. If the local PNG was already discarded, the draw
path notices `!transmitted` with no data, keeps the reserved rows, and re-downloads — no layout
jump.

When the protocol is unavailable, fall back to half-block characters (`▀` with fg/bg colours)
at one cell per two vertical pixels. Note the fallback once per session rather than silently
shipping blurry images.

Quoted previews should use the fallback even when the protocol works: a single image has one
placement geometry, so a small quote and the full-size message fight over it.

## Adding a new item kind

1. Implement all seven renderer methods. Start from plain text (`CalculateBuffer` wraps,
   `Height` returns `len(buffer)`, `Draw` writes lines).
2. Add a constructor returning the composed item; centralise msgtype fallback and colour there.
3. Dispatch in **one** place. Two closed switches is fine (event type → parser, subtype →
   renderer); a registry is only worth it when plugins exist.
4. Respect quoting: if the renderer can't render small (images, video), provide a text
   fallback and check the "is quote preview" flag.
5. For async data: parse synchronously, then a goroutine that calls `RequestRender()` and, if
   the layout changed, sets `bufferedWidth = -1`.
6. Test `CalculateBuffer` + `Height` for layout, and a simulation screen for `Draw`. Neither
   needs a real terminal.

## Gotchas

| Trap | Reality |
|---|---|
| `Draw` without `CalculateBuffer` | Empty or stale output — measure, then paint |
| Adding an entity with only `Draw` | Overlapping or gapped rows; both passes must agree |
| Expecting a preference change to rewrap | Same width ⇒ no rewrap; set `bufferedWidth = -1` |
| `Measure` before `CalculateBuffer` | Stale widths, because the cache key is the generation |
| Layout cache key without `prev` | Grouping glitches at run boundaries |
| Cache without pruning | Unbounded memory in a long session |
| Selection changing measured size | Items jump a row when the cursor moves |
| Drawing images during measurement | Terminal corruption; gate on the measuring flag |
| Counting scroll from the top in one place and the bottom in another | The one bug that makes every other scroll bug likely |
