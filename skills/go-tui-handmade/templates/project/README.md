# Skeleton

A compiling handmade TUI: the event loop, a cell-diffing frame buffer, arithmetic layout, a
two-pane view, a composer, a registered help overlay, embedded keybindings, and a store that
notifies once instead of per field.

Rewrite it, don't keep it. The point is that every architectural invariant already holds, so
the first real feature you add lands in the right shape.

## Files

| File | Role | Keep? |
|---|---|---|
| `main.go` | Flags, config, run | Rewrite |
| `app.go` | `App`: `Render`, `SetRoot`, `Quit` — the seam views use | Keep |
| `debug.go` | `Recover()` for worker goroutines | Keep |
| `termapp/application.go` | The event loop; the only owner of `tcell.Screen` | Keep |
| `framebuffer.go` | `frameBuffer` + `bufferedRoot` + `paintBackground` | Keep |
| `theme.go` | Colour variables and `themedOn` | Keep, extend |
| `widget/widget.go` | The complete drawing toolkit | Keep, rarely extend |
| `config/config.go` | Preferences + keybinding tables + `KeyOf` | Keep |
| `config/keybindings.yaml` | Embedded default bindings | Keep, extend per action |
| `store.go` | Demo state with one change hook | Replace with your domain |
| `view.go` | Layout ledger, key routing, help overlay | Replace with your screens |
| `framebuffer_test.go` | The 5 / 0 / 1 write-count regression test | Keep |
| `view_test.go` | Draw at every size, overlay open/close, type/send, paste | Adapt to your screens |

## What to do first

1. Replace the items in `store.go` with your domain, keeping the "one lock, one change hook"
   shape.
2. Add your actions to `config/keybindings.yaml`, then a `case` in `view.go`.
3. Draw your bands in `RootView.Draw`, chaining with `OffsetY`/`YEnd` rather than re-deriving.
4. Add the first test: draw into `tcell.NewSimulationScreen("")` and assert on rows.
5. For lists, rich items, images, or the Kitty keyboard protocol, go back to the skill's
   `references/` — the skeleton deliberately stops before those.

## What it intentionally does not have

- Scrollback with per-item rendering (`references/messages.md`).
- Rebindable user overrides from a dotfile, or generated docs (`references/config.md`).
- The Kitty keyboard protocol, so `Ctrl+m` and `Ctrl+;` are unavailable (`references/input.md`).
- Kitty image placement (`references/messages.md`).

## Verify

```sh
go build ./...
go vet ./...
go test ./...
```

Then, in a real terminal: resize to 1×1 and back, press F1 and Esc, paste multiple lines,
Ctrl+q. The terminal must come back with echo on and the cursor visible.
