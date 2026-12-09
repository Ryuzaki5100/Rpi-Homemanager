# Styling: one registry, resolved once, at flush

Scope: how colours, panels, pills and transient messages are expressed so a theme can be
swapped without touching a single widget.

## The contract that makes theming cheap

**`tcell.ColorDefault` means "whatever the terminal or theme says".** Widgets paint
`tcell.StyleDefault` and never ask which theme is active. Resolution happens in exactly one
place, at flush time — the `themedOn` function in `references/framebuffer.md`.

That single decision has three payoffs:

1. A theme can cover the whole screen without every widget knowing it exists.
2. The default theme can be transparent (the terminal's own colours) with no special case.
3. Panel backgrounds work without widgets knowing they are on a panel.

The rule for authors: **never write `tcell.ColorWhite`, `ColorBlack`, or a raw hex into the
draw path.** If you need "the text colour", use `ColorDefault`; if you need a semantic role,
add a variable.

## One registry

```go
var (
    ColorBackground  tcell.Color = tcell.ColorDefault
    ColorText        tcell.Color = tcell.ColorDefault
    ColorAccent      tcell.Color = tcell.NewHexColor(0xa8a9eb)
    ColorSelection   tcell.Color = tcell.NewHexColor(0x8d70c2)
    ColorSelectionText tcell.Color = tcell.ColorWhite
    ColorPanel       tcell.Color = tcell.NewHexColor(0x0e0e13)
    ColorPane        tcell.Color = tcell.NewHexColor(0x16161d)
    ColorMessage     tcell.Color = tcell.NewHexColor(0x22222c)
    ColorOwnMessage  tcell.Color = tcell.NewHexColor(0x2b2a3f)
    ColorBorder      tcell.Color = tcell.NewHexColor(0x54546d)
    ColorDim         tcell.Color = tcell.NewHexColor(0x8a8a94)
    ColorBar         tcell.Color = tcell.NewHexColor(0x1f1f28)
    ColorBarText     tcell.Color = tcell.NewHexColor(0xc8c9c5)
)
```

Two properties matter more than the values:

- **Every colour is a package variable**, never a constant and never inline. A theme writes to
  these; `const` would make that impossible.
- **The set is small and semantic** (`accent`, `dim`, `selection`, `panel`), not literal
  (`blue`, `grey`). A theme maps *meaning*, not a palette position.

Colours defined in a subpackage (message rendering, code blocks) must be reachable from the
registry too; export them as variables and let the theme setter write into them. The
alternative — the renderer asking the theme — inverts the dependency and shows up as
`import cycle` the moment the registry wants to know about selection colours.

## Layer order

```
built-in defaults
  → theme file
  → user colour overrides
  → "Follows" chains
  → derived surfaces (only where not explicitly set)
```

Implementation shape:

```go
func applyColors(theme map[string]string, user map[string]string) {
    set := map[string]tcell.Color{}

    apply := func(values map[string]string) {
        for key, raw := range values {
            if c, err := parseColor(raw); err == nil && targets[key] != nil {
                set[key] = c
            }
        }
    }
    apply(theme)
    apply(user)                                  // user wins over theme

    for key, builtin := range builtinColors {    // start from scratch each time
        v, ok := set[key]
        if !ok { v = builtin }
        for _, target := range targets[key] { *target = v }
    }

    for _, opt := range colorOptions {           // "Follows" chains
        if _, ok := set[opt.Key]; ok || opt.Follows == "" { continue }
        if parent, ok := set[opt.Follows]; ok { set[opt.Key] = parent; /* assign */ }
    }

    deriveSurfaces(set)
}
```

Key points:

- **Start from scratch on every theme change.** Mutating in place accumulates: a theme that
  omits `panel` would inherit the previous theme's panel instead of the built-in.
- **`Follows` is applied after the built-ins**, so `tick` follows `dim_text` only when the
  theme or user actually set `dim_text`. That gives coherent themes for free.
- **One config key can drive several variables.** `selection` should set both the message
  selection background and the emoji highlight; `selection_text` both foregrounds. Users think
  in roles, not variables.
- **Failures are silent at apply time** because the parser already reported them (see
  `references/config.md`). Reporting twice means two warnings for one typo.

## Derived surfaces

If the theme sets a screen background but not panel colours, panels painted with fixed dark
hexes will look wrong on a light theme. Derive them:

```go
var surfaceShares = []struct {
    key    string
    target *tcell.Color
    share  int    // percent from background toward text
}{
    {"pane_background",        &ColorPane,       5},
    {"message_background",     &ColorMessage,   11},
    {"own_message_background", &ColorOwnMessage, 18},
}

func deriveSurfaces(set map[string]tcell.Color) {
    if !ColorBackground.Valid() { return }       // terminal's own bg: keep built-ins
    text := ColorText
    if !text.Valid() {
        text = tcell.ColorWhite
        if luminance(ColorBackground) > 0.5 { text = tcell.ColorBlack }
    }
    for _, s := range surfaceShares {
        if _, ok := set[s.key]; ok { continue }  // theme chose it
        *s.target = mix(ColorBackground, text, s.share)
    }
}
```

This is what lets a theme author write `background: "#faf4ed"` and get working panels, cards, and
own-message cards without specifying four more colours.

The `!ColorBackground.Valid()` early return is the transparent-theme case: if the screen is the
terminal's, "5% toward text" is undefined, so the built-ins stay.

## Two panel colours, on purpose

| Colour | Used by | Why separate |
|---|---|---|
| `ColorPanel` | Popups and dialogs (registered modals) | Sits over arbitrary content; needs to read as a floating surface |
| `ColorPane` | In-window panels (sidebar, member list, composer) | Sits beside content; must not compete with it |

Using one colour for both produces either popups that blend into panels or panels that look
like floating windows. Keep them distinct, and let a theme set both.

## Pills

A pill is a run of cells with its own background, usually an icon plus a label:

```
[ icon ] label
 ^coloured block^
```

```go
func pillWidth(icon, label string) int {
    w := runewidth.StringWidth(icon) + 2      // one space each side of the block
    if label != "" { w += runewidth.StringWidth(label) + 1 }
    return w
}

func drawPill(screen Screen, x, y int, icon, label string, color tcell.Color) int {
    block := tcell.StyleDefault.Background(color).Foreground(ColorOnPill)
    widget.WriteLinePadded(screen, AlignLeft, " "+icon+" ", x, y, runewidth.StringWidth(icon)+2, block)
    if label != "" {
        widget.WriteLine(screen, AlignLeft, " "+label, x+pillWidth(icon, ""), y, /* … */, tcell.StyleDefault.Foreground(color))
    }
    return pillWidth(icon, label)
}
```

Details:

- **Width is computed by the same function that draws**, or right-aligned pill rows drift.
- `ColorOnPill` is a *dark* foreground chosen to contrast the pill colours, not `ColorText`:
  pills are saturated, body text is not.
- Pills are the right vehicle for status ("3 of 7", "peek") and for key hints ("esc close"),
  because they read as chips rather than as prose.
- Right-align a row of pills by summing their widths **right to left**, then drawing forward.
  Drop leading hints when the space is too small rather than truncating mid-pill.

## Toasts and transient messages

A toast is a small, self-positioned, self-expiring message. Rules:

- **Top-right, right-aligned**, sized to content, capped (`maxWidth`, `maxLines`).
- **No box.** A coloured bar glyph on the left and a background-free body reads better than a
  bordered box and costs no layout.
- **A kind determines the colour**: info / success / warning / error, four registry variables.
- **Queue, don't overwrite.** A toast shown while another is being read waits. Enforce a
  minimum display time; otherwise a burst of errors flashes past unread.
- **Sticky status is separate from transient toasts.** Connection state ("Reconnecting…") is a
  status line pinned above the queue, cleared when the condition clears, not timed.
- **A hit rectangle for dismissal.** Store `x, y, w, h` during `Draw` and compare in the mouse
  handler; it is the same rule as panels (`references/components.md`).

Time-based behaviour must be injectable:

```go
var (
    toastNow   = time.Now
    toastAfter = time.AfterFunc
)
```

Tests can then advance time instead of sleeping, which is the difference between a 3-second
test suite and a 30-second one.

## Animation without state

A spinner should be a **pure function of wall-clock time**:

```go
var spinnerFrames = []string{"⠶⠂⠀⠀", "⠴⠆⠀⠀", /* … */}

func spinnerFrame(now time.Time) string {
    return spinnerFrames[int(now.UnixMilli()/70)%len(spinnerFrames)]
}
```

Every frame string has the **same cell width**, so text after it doesn't jitter. Every spinner
on screen agrees. No widget owns a ticker, so a paused or backgrounded view cannot leak one.

The only stateful part is the redraw ticker: run it fast (~70–100 ms) while an animation is
active, and restore it to a slow tick (a minute) afterwards. Forgetting the restore is a
battery bug that is invisible on a desktop and obvious on a laptop.

## Contrast checklist

Before shipping a theme:

- [ ] Body text is visible on `background`, on `pane`, on `panel`, and on both message cards.
- [ ] Selection foreground is visible on `selection`, and selected rows keep their badges
      readable (badges usually need to switch to the row's foreground on selection).
- [ ] Dim text (`ColorDim`) is still legible on the darkest surface, not just on the screen
      background.
- [ ] Accent-on-accent does not happen: a pill's label on its own block uses `ColorOnPill`,
      not the pill colour.
- [ ] Code blocks keep their syntax colours when the surrounding message is a notice (that is
      why notice colouring must skip code, see `references/messages.md`).
- [ ] The default (transparent) theme still works: no black-on-black in a light terminal.

## Anti-patterns

| Smell | Fix |
|---|---|
| `tcell.StyleDefault.Foreground(tcell.ColorWhite)` in a widget | Use `ColorDefault` and let the theme decide |
| A theme struct passed into `Draw` | Colours are package variables resolved at flush |
| Hardcoded panel hexes next to themeable ones | Derive them from `background` and let a theme override |
| A spinner goroutine per view | One clock function plus one app-level ticker |
| Truncating a pill row | Drop whole hints until it fits |
| Reporting a colour parse error at apply time | Report once, during user-file validation |
