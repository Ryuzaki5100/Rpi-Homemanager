# The event loop, and who is allowed to touch what

Scope: the single goroutine that owns the terminal, the update protocol around it, and the
rules for doing work off it.

## The loop

```go
for {
    var redraw, clear bool
    select {
    case ev := <-events:
        switch e := ev.(type) {
        case *tcell.EventKey:     redraw = root.OnKeyEvent(e)
        case *tcell.EventPaste:   /* accumulate start/end, then */ redraw = root.OnPasteEvent(p)
        case *tcell.EventMouse:   redraw = root.OnMouseEvent(e)
        case *tcell.EventResize:  clear, redraw = true, true
        }
    case <-ticker.C:              redraw = true
    case u := <-updates:
        switch u := u.(type) {
        case redrawUpdate:  redraw = true
        case setRootUpdate: root = u.new; clear, redraw = true, true
        case suspendUpdate: /* see below */ clear, redraw = true, true
        }
    case <-stop:
        return
    }
    select { case <-stop: return; default: }

    if redraw {
        if clear || alwaysClear { screen.Clear() }
        screen.HideCursor()
        root.Draw(screen)
        screen.Show()
    }
}
```

Read the deliberate details:

- **Handlers decide the redraw.** Nothing else sets a dirty flag at this level. A handler that
  mutated state but returned `false` simply doesn't repaint — which is why handlers must be
  honest, not optimistic.
- **The second non-blocking `select` on `stop`** lets shutdown win before a slow draw. Without
  it, `Ctrl+C` waits for a full frame.
- **`clear` is not `redraw`.** `redraw` is every frame; `clear` is resize, root swap, resume.
  Screen-level clearing on every frame is the bug the frame buffer exists to fix.
- **Paste is reassembled here.** tcell delivers `EventPaste(false)` then individual
  `EventKey` runes then `EventPaste(true)` (or the reverse depending on terminal). Buffering
  the runes into a `strings.Builder` and synthesising one `PasteEvent` with the whole text is
  what stops a pasted `\n` from triggering "send".

## Start, stop, and restoring the terminal

Ordering is the whole correctness argument:

```go
func (app *Application) Start() error {
    screen, err := newScreen(events)          // Init() here: enters the alternate screen
    defer func() {
        screen.Fini()                          // leaves it, restores the cursor
        close(app.waitForStop)
    }()
    for { /* loop */ }
}

func (app *Application) Stop() {
    select { case app.stop <- struct{}{}: default: }
    <-app.waitForStop                          // blocks until Fini ran
}
```

- `Stop()` is called from the loop itself in some paths (a quit key). It must therefore not
  block waiting for a loop iteration that can't happen — either send the stop asynchronously
  and let the caller return, or run the sequence on its own goroutine.
- `ForceStop()` exists for a recovered panic on another goroutine: it calls `Fini` directly and
  signals stop without waiting, because the loop may be wedged.
- `os.Exit` happens **after** `Fini`. Exiting inside the loop is how you leave a terminal in
  the alternate screen with echo off.

## Suspend: handing the terminal to another program

```go
case suspendUpdate:
    keys.disable()                 // stop translating input
    err = screen.Suspend()         // tcell leaves the alternate screen
    if err != nil { panic(err) }
    u.wait()                       // the program runs here, on its own goroutine's behalf
    err = screen.Resume()
    if err != nil { screen.Fini(); fmt.Println("Failed to resume:", err); os.Exit(40) }
    keys.enable()
    if onResume != nil { onResume() }  // forget terminal-side state (image placements)
    clear, redraw = true, true         // the terminal's contents are unknown now
```

Three things that are easy to get wrong:

1. **Do not skip the clear on resume.** Whatever was on screen is gone.
2. **`onResume` is for state the terminal lost**, not for reloading data: kitty image
   placements, hyperlink state, cursor shape.
3. **Run the program on the loop's goroutine**, not in a second goroutine, or two things write
   to the tty. The `Suspend(fn)` signature exists to force that: `fn` runs inline, and callers
   pass a closure that blocks until the program exits.

## Root swap (views)

```go
func (app *Application) SetView(v Component) { app.updates <- setRootUpdate{v} }
```

- The update carries the component; the loop assigns it and focuses it if `Focusable`.
- Root swap forces `clear`, because the new root may not paint every cell the old one did.
- Before `Start` (screen nil), assign directly and focus immediately; otherwise a view set
  during construction would never appear.

## Concurrency contract

| Thing | From another goroutine |
|---|---|
| `App.Render()`, `App.Suspend()`, `App.SetView()` | **Safe** — channel sends |
| `screen.*`, `root.Draw`, any widget field | **Unsafe** — loop only |
| `App.NeedsRender`, connection status fields | Unsafe — loop only |
| A view's own internals, if it takes a mutex | Safe by that mutex — document it |
| The store behind the UI | Safe — it has its own locks |

The short version to give a reviewer: *if it isn't a channel send, it isn't thread-safe.*

If a long-running operation needs to mutate widget state, the safe pattern is to send a small
closure or a typed value through `updates` and apply it on the loop. Applying it directly is
only acceptable when the field is behind the view's own mutex and the draw path takes the same
mutex — which is worth doing only for large buffers that must be written off-loop (an image
decode, a search index).

## Workers: bounded, with an explicit drop policy

```go
type queue struct{ ch chan item }

func newQueue(send func(item)) *queue {
    q := &queue{ch: make(chan item, 64)}
    go func() {
        for it := range q.ch {
            func() { defer debug.Recover(); send(it) }()
        }
    }()
    return q
}

func (q *queue) add(it item) {
    select {
    case q.ch <- it:
    default:
        debug.Print("queue full; dropping one")   // never blocks the caller
    }
}
```

Why this shape:

- **Bounded**, because the producer is the network and the consumer may be an OS permission
  prompt. Unbounded is a memory leak with extra steps.
- **Dropping**, because a stale notification is worthless. Say so in a debug log; don't
  silently disappear.
- **`debug.Recover` per item**, so one poisoned item doesn't kill the worker.
- One worker, so ordering is preserved. If ordering doesn't matter and throughput does, run a
  fixed pool — but never an unbounded number of goroutines per item.

## Panics

```go
var OnRecover func()   // wired to app.ForceStop

func Recover() {
    if p := recover(); p != nil {
        if OnRecover != nil { OnRecover() }   // restore the terminal first
        PrettyPanic(p)                        // print the cow, save the trace, exit 1
    }
}
```

`OnRecover` restoring the terminal before printing is what makes a crash debuggable instead of
a frozen screen. Wire it at construction time, not at first use.

## Signals

Install the handler **after** the screen exists, and make the first signal graceful and the
second immediate:

```go
go func() {
    c := make(chan os.Signal, 1)
    signal.Notify(c, os.Interrupt, syscall.SIGTERM)
    <-c; ui.Stop()
    <-c; ui.Finish()      // force
}()
```

Deterministic shutdown is a UI feature: a user who has to `reset` their terminal after quitting
will not trust the app.

## The ticker

`redrawTicker` exists for content that changes with wall-clock time: relative timestamps
("now" → "5m"), spinners, countdowns. Default it to one minute; drop it to ~100 ms only while
an animation is active, and restore it afterwards.

Never poll the backend from the ticker. If state changes, it emits; the ticker is only for
"the same state now renders differently".
