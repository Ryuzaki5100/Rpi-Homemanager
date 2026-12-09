# Testing: a real screen, no terminal

Scope: how to test rendering, input, layout and async behaviour of a hand-written TUI without
a pty, without sleeps, and without snapshot files.

## The harness

`tcell.NewSimulationScreen("")` gives you a real `tcell.Screen` backed by memory. That is the
default harness; there is no need for a bespoke fake.

```go
func newSim(w, h int) tcell.SimulationScreen {
    sim := tcell.NewSimulationScreen("")
    _ = sim.Init()
    sim.SetSize(w, h)
    return sim
}

func screenText(sim tcell.Screen, w, h int) []string {
    lines := make([]string, h)
    for y := 0; y < h; y++ {
        var b strings.Builder
        for x := 0; x < w; x++ {
            r, _, _, _ := sim.GetContent(x, y)
            b.WriteRune(r)
        }
        lines[y] = strings.TrimRight(b.String(), " ")
    }
    return lines
}
```

`screenText` deliberately reads **main runes only** and right-trims. That is enough for layout
and content assertions, and it is why the helper is 12 lines instead of a framework. When
combining marks, wide-glyph tails or styles matter, drop to `GetContent`.

Two more helpers worth having once, in the package:

```go
func drawAt(v mauview.Component, w, h int) []string {   // draw + extract
    sim := newSim(w, h)
    v.Draw(sim)
    return screenText(sim, w, h)
}
```

For the `mauview.Screen` surface (not `tcell.Screen`), a tiny recorder is enough:

```go
type recorder struct {
    w, h   int
    cells  map[[2]int]rune
    styles map[[2]int]tcell.Style
}
```

## Four assertion levels

Pick the coarsest level that can still catch the bug. Over-specifying a render is how TUI tests
become maintenance.

### 1. Exact rows — for small, deterministic layouts

```go
got := drawAt(view, width, 5)
want := []string{
    " peter",
    "┃ hello there  17:20",
    "",
    strings.Repeat(" ", width-14) + "hi  17:21 ✓✓ ┃",
}
for i := range want {
    if got[i] != want[i] {
        t.Errorf("row %d:\n got %q\nwant %q", i, got[i], want[i])
    }
}
```

Use this for bubbles, status lines, table rows, and layout arithmetic. Never for content that
comes from a store and could legitimately change.

### 2. Containment — for anything data-driven

```go
text := strings.Join(drawAt(view, 80, 20), "\n")
for _, want := range []string{"Mariana", "2 unread", "Reconnecting…"} {
    if !strings.Contains(text, want) {
        t.Errorf("missing %q in:\n%s", want, text)
    }
}
```

This survives a spacing change, which is the point.

### 3. Cells and styles — when colour or attributes are the behaviour

```go
r, _, style, _ := sim.GetContent(x, y)
fg, bg, _ := style.Decompose()
if r != '▌' || fg != ColorPaletteAccent || bg != ColorBarBackground {
    t.Errorf("accent bar: %q %v %v", r, fg, bg)
}
```

Common cases: selection highlight, dim text, unread badges, a pill's block, the difference
between "selected" and "hovered".

### 4. Write counts — when the bug is *repainting*

The diff renderer is tested by counting writes, not by looking at cells:

```go
type countingScreen struct {
    *fakeFrameBuffer     // your in-memory Screen
    sets int
}

func (s *countingScreen) SetContent(x, y int, m rune, c []rune, st tcell.Style) {
    s.sets++
    s.fakeFrameBuffer.SetContent(x, y, m, c, st)
}

// first frame
root.Draw(screen)
if screen.sets != 5 { t.Fatalf("first frame wrote %d cells, want 5", screen.sets) }

// identical frame, even though the component still calls Clear()
screen.sets = 0
root.Draw(screen)
if screen.sets != 0 { t.Fatalf("identical frame wrote %d cells, want 0", screen.sets) }

// one changed rune
screen.sets = 0
comp.text = "hellp"
root.Draw(screen)
if screen.sets != 1 { t.Fatalf("one changed cell wrote %d, want 1", screen.sets) }
```

That test is the regression guard for the entire render architecture. If it ever writes
`width*height`, someone has reintroduced a full-screen painter.

## Building objects under test

Use **struct literals**, not constructors.

```go
func newTestView(t *testing.T) (*RoomView, *store.RoomStore) {
    t.Helper()
    gs := &store.Store{}
    gs.UserID = me
    room := store.NewRoomStore(gs, &database.Room{ID: "!room:x"})
    cfg := &config.Config{}
    cfg.LoadKeybindings()
    return &RoomView{room: room, config: cfg, input: mauview.NewInputArea()}, room
}
```

Why not `NewRoomView`? Because a real constructor starts tickers, subscribes to store
dispatchers, and creates goroutines. Tests that call it are slow, leaky, and flaky. Treat that
as an architectural constraint on the constructor: it must be thin enough that a literal is a
valid substitute. If it isn't, split it — `newRoomView` (pure) plus `wireRoomView` (side
effects).

For a `MainView`, wire only the fields the test touches:

```go
main := &MainView{
    client: &client.Client{Store: gs},   // real client, nil backend
    config: cfg,
    parent: &App{},
}
main.sidebar = &Sidebar{parent: main}     // only if the test draws or focuses it
```

If the test needs `Draw`, it also needs the layout fields (`flex`, `content`); set them
explicitly. That is a feature: it makes the dependency visible.

## Driving input

Tests call the handler directly. No event loop, no pty.

```go
view.OnKeyEvent(tcell.NewEventKey(tcell.KeyEscape, 0, tcell.ModNone))
```

Because `mauview.KeyEvent` is an interface satisfied by `*tcell.EventKey`, there is no adapter.

Small local helpers keep tables readable:

```go
key  := func(k tcell.Key) *tcell.EventKey { return tcell.NewEventKey(k, 0, tcell.ModNone) }
rune := func(r rune)       *tcell.EventKey { return tcell.NewEventKey(tcell.KeyRune, r, tcell.ModNone) }
```

Mouse needs a wrapper to supply motion:

```go
type click struct{ *tcell.EventMouse }
func (click) HasMotion() bool { return false }

view.OnMouseEvent(click{tcell.NewEventMouse(0, row, tcell.Button1, 0)})
```

Paste needs only `Text()`:

```go
type paste struct{ mauview.PasteEvent; text string }
func (p paste) Text() string { return p.text }
```

## Table-driven style

The house style is an anonymous slice and a plain loop:

```go
cases := []struct {
    name                string
    scroll, first, last int
    want                int
}{
    {"already visible: no movement", 0, 85, 87, 0},
    {"above the window: align top",  0, 10, 12, 30},
    {"below the window: align bottom", 0, 120, 122, 8},
}
for _, c := range cases {
    if got := scrollForSpan(total, height, c.scroll, c.first, c.last); got != c.want {
        t.Errorf("%s: got %d, want %d", c.name, got, c.want)
    }
}
```

`t.Run` is used almost never: subtests add nesting and output noise without buying isolation
when the cases share a fixture. Use them only when a case needs its own `t.TempDir` or
`t.Setenv`.

## Injection seams

Side effects are package-level function variables, swapped in tests:

```go
// production
var sendMessage = func(ctx context.Context, p Params) error { return client.Send(ctx, p) }

// test
old := sendMessage
sendMessage = func(context.Context, Params) error { return errForbidden }
t.Cleanup(func() { sendMessage = old })
```

Rules:

- **Always restore with `t.Cleanup`**, not `defer`, so cleanup ordering with `t.TempDir`
  and parallel tests is correct.
- Name the variable for the operation (`sendMessage`), not the layer (`sendFunc`).
- Prefer a function variable over an interface when there is exactly one method; prefer an
  interface when tests need to assert call sequences.
- Globals that hold state (a toast queue, a cache, a registry) get a `reset` helper used in
  `t.Cleanup`.

External programs are faked as **executables on `PATH`**, not by mocking `exec`:

```go
dir := t.TempDir()
script := filepath.Join(dir, "yazi")
os.WriteFile(script, []byte("#!/bin/sh\necho \"$@\" > \"$OUT\"\n"), 0o755)
t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
```

That tests the real invocation path — argument construction, exit codes, output parsing —
which is exactly where the bugs are.

## Async and time

- **No `time.Sleep` to wait for a goroutine.** Poll with a deadline:

```go
func eventually(t *testing.T, cond func() bool) {
    t.Helper()
    deadline := time.Now().Add(2 * time.Second)
    for time.Now().Before(deadline) {
        if cond() { return }
        time.Sleep(2 * time.Millisecond)
    }
    t.Fatal("condition not reached")
}
```

- **Inject time**: `var now = time.Now` and a fake `AfterFunc` let toast and spinner tests run
  in microseconds.
- **Intervals are variables**: a 2-second refresh poll becomes 1 ms in tests, but the code path
  is identical.
- **Use channels for rendezvous**, not sleeps: a fake backend that blocks on `release <- struct{}{}`
  lets you assert the UI stayed responsive while a request was in flight.

## What not to do

| Don't | Why |
|---|---|
| Snapshot/golden files for renders | Every spacing change rewrites N files; nobody reviews the diffs |
| Assert on a full-screen string for data-driven views | One timestamp change breaks it |
| Call the real constructor in a unit test | Tickers, goroutines, and store subscriptions leak between tests |
| Sleep to "let the redraw happen" | Flaky on CI; use `eventually` or a synchronous call |
| Test the terminal (pty, real tty) | Unreproducible; `SimulationScreen` is the same code path for drawing |
| Mock `exec` | Hides argument and quoting bugs that shell scripts catch |
| Share mutable package state between tests without cleanup | Order-dependent failures that vanish when run alone |

## What to test first

Ordered by the bug they prevent, not by coverage:

1. **The diff renderer's write counts** (architecture regression).
2. **Layout at 1×1, minimum size, and wide** (panics and clipping).
3. **Key binding resolution** (`keyOf` tables, rebinding, typing suppression).
4. **Scroll arithmetic** (`scrollForSpan`, clamps, both directions).
5. **One render test per item kind** (exact rows for the simplest case).
6. **Async responsiveness** (UI handles keys while a request is blocked).
