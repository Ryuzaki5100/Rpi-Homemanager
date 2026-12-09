# Pitfalls: symptom → cause → fix

Scope: a lookup table for debugging a handmade TUI. Find the symptom, follow the cause, apply
the fix. Cross-references point at the reference with the full explanation.

## Rendering

| Symptom | Likely cause | Fix | Detail |
|---|---|---|---|
| The whole screen is rewritten every frame (visible as lag or bandwidth in a remote terminal) | Cleared the real screen before drawing, or no frame buffer at all | Draw into an in-memory `Screen`, diff on flush, and never `screen.Clear()` per frame | `references/framebuffer.md` |
| Cursor flickers or disappears while typing | Same as above; the cursor is hidden for the entire full-screen write | Same fix — with a diff, the write is a few cells | `references/framebuffer.md` |
| Stale pixels outside the redrawn area | Something wrote to the terminal outside tcell's model (external program, alternate-screen viewer) | `RequestRepaint()` once, which writes every cell and syncs | `references/framebuffer.md` |
| Emoji cause the rest of the line to shift | ZWJ sequences / variation selectors measured per-codepoint by the toolkit | Sanitise in the buffer: drop ZWJ + VS16, blank skin tones, and blank the following cell | `references/framebuffer.md` |
| A heart `❤️` is one column in one terminal, two in another | runewidth vs terminal disagreement | Draw the plain heart coloured, or use the two-column marker plus `LockRegion` | `references/framebuffer.md` |
| Text after a wide glyph overlaps it | Wrote a wide rune into one cell | Write the rune into every column it occupies | `references/framebuffer.md` |
| Panels have holes where widgets didn't paint a background | Widgets use `ColorDefault` and nobody resolved it | Paint the panel rectangle (`paintBackground`), resolve in `themedOn` at flush | `references/framebuffer.md` |
| Light theme: some text is invisible | Hardcoded `ColorWhite`/`ColorBlack` in a draw path | Use `ColorDefault` or a registry variable | `references/styling.md` |
| Selected rows: badges vanish or go low-contrast | Badge kept its own foreground over the selection background | On selection, switch the whole row to the selection foreground | `references/styling.md` |

## Layout

| Symptom | Likely cause | Fix | Detail |
|---|---|---|---|
| Content clipped by exactly the composer's height | Composer measured after the flexible band was computed | Measure content-sized bands before finalising the ledger | `references/layout.md` |
| Bands drift apart after a change | Each band computed by independent subtraction | Chain with `YEnd()` from the previous band | `references/layout.md` |
| Panic on a tiny terminal | `height - bands` went negative; `ProxyScreen` with negative size | Minimum-size guard that returns before any arithmetic | `references/layout.md` |
| Residue after resize | Screen not cleared on resize, and the old content is outside the diff | Force `clear` on resize | `references/event-loop.md` |
| Content appears shifted after a resize | `ProxyScreen` built once in a constructor with fixed offsets | Build proxies inside `Draw` from the current size | `references/components.md` |
| Popup invisible near the right/bottom edge | Anchor used without clamping | `x = min(anchorX, width-w)`, and the above/below/clamp priority | `references/layout.md` |
| Clicking selects the wrong row | Hit test uses different offsets than the draw | Derive both from the same fields; dispatch at the root | `references/layout.md` |
| Drag selects everything it passes over | `HasMotion` ignored | Return early on motion for click handlers | `references/input.md` |

## Input

| Symptom | Likely cause | Fix | Detail |
|---|---|---|---|
| Typing a bound letter triggers the action | Single-char bindings not suppressed while a text field has content | `if isTypedChar(e) && typing() { action = "" }` | `references/input.md` |
| `Ctrl+e` works in one terminal, not another | Terminal encoded it as a rune instead of a control key | Normalise control keys to `Ctrl+<char>` in `keyOf` | `references/input.md` |
| `Esc` doesn't close a dialog | Modal returns `false`, or the root checks global keys first | Modal handles keys before delegation and always returns `true` | `references/components.md` |
| `Ctrl+m` and `Enter` do the same thing | Legacy encoding cannot distinguish them | Kitty keyboard protocol via a tty wrapper | `references/input.md` |
| `Ctrl+;` does nothing at all | Legacy encoding has no byte for it | Same; bind the stand-in byte and render it as `Ctrl+;` | `references/input.md` |
| Occasional garbage keypresses | CSI report split across two `Read` calls | Keep a `pending` buffer and return `(0, nil)` | `references/input.md` |
| Pasting a multi-line snippet sends it | Paste delivered as individual keys without batching | Accumulate between paste start/end, deliver one `PasteEvent` | `references/input.md` |
| Rebinding has no effect | Compared raw `event.Rune()` instead of the binding table | Route through `keyOf` and the table | `references/input.md` |
| A key is in the YAML but pressing it does nothing | The table and the live event normalise to different `Keybind`s (notably `Enter`: decoded rune 13, event rune 0) | Build table entries with the same normaliser the event path uses | `references/input.md` |
| Two keys both fire for one press | `ctrl+k` and `Ctrl+k` both in the merged table | Compare keys *parsed*, not as strings, when merging | `references/config.md` |

## State and concurrency

| Symptom | Likely cause | Fix | Detail |
|---|---|---|---|
| App freezes during a network call | Blocking call made on the event loop | Goroutine + `Render()` on completion | `references/event-loop.md` |
| Data race detected on a widget field | Mutated off-loop | Send through the update channel, or guard with the view's own mutex | `references/event-loop.md` |
| Crash leaves the terminal in the alternate screen | `os.Exit` called before `Fini` | Restore the terminal in `OnRecover` before printing/exiting | `references/event-loop.md` |
| `Ctrl+C` needs two presses, or hangs | `Stop` waiting for a loop iteration that can't happen | Send stop asynchronously; `ForceStop` for the wedged case | `references/event-loop.md` |
| Memory grows during a long session | Layout cache or line buffer never pruned | Prune when `len(cache) > 2*visible + margin` | `references/messages.md` |
| Notifications arrive minutes late after a reconnect | Unbounded queue, or sender blocked | Bounded channel with a drop policy, one worker | `references/event-loop.md` |
| Images disappear after playing a video / opening a picker | External program dropped the terminal's placements | `onResume` marks images untransmitted; the next draw re-sends | `references/messages.md` |
| Images show, but the layout reserves no space | Rows not reserved before transmission | Reserve rows in `CalculateBuffer`, transmit in `Draw` | `references/messages.md` |

## Content rendering

| Symptom | Likely cause | Fix | Detail |
|---|---|---|---|
| Message renders blank | `Draw` called before `CalculateBuffer` | Measure, then paint | `references/messages.md` |
| Message renders at the previous width after resize | Rewrap skipped because the width comparison passed | Bump the generation / invalidate the cached width | `references/messages.md` |
| Preference change has no visual effect until restart | Same: width unchanged, no rewrap | Set the cached width to `-1` when the preference changes | `references/messages.md` |
| Items jump a line when the cursor moves | Measurement included selection state | Force selection off during measurement | `references/messages.md` |
| Grouping glitches at run boundaries | Layout cache key missing the previous item | Add `prev` to the cache key | `references/messages.md` |
| Relative timestamps frozen ("5m" for an hour) | No redraw ticker, or the meta cache has no expiry | One-minute ticker + `metaValidUntil` | `references/messages.md` |
| HTML content overlaps or leaves gaps | New node type implements only one of the two passes | Implement `CalculateBuffer` and `Draw` with identical decisions | `references/messages.md` |
| Code block loses syntax colours inside a notice | Notice colouring applied to every node | Code blocks ignore the normal style pass explicitly | `references/messages.md` |
| Scrolling a long list is slow while typing | Every item laid out every frame | Keyed layout cache + prune | `references/messages.md` |

## Tests

| Symptom | Likely cause | Fix | Detail |
|---|---|---|---|
| Test panics on a nil screen field | Constructed via the real constructor but the app wasn't started | Use a struct literal; wire only what the test touches | `references/testing.md` |
| Flaky test that passes alone | Shared package state without cleanup | `t.Cleanup` reset helpers for every global | `references/testing.md` |
| Test takes seconds | Real timers | Inject `now` / `AfterFunc` / intervals | `references/testing.md` |
| Render assertion breaks on every spacing tweak | Asserted a full-screen string for data-driven content | Use `strings.Contains`, reserve exact rows for fixed layouts | `references/testing.md` |

## The three questions that resolve most reports

1. **Did the handler return `true`?** If a change isn't visible, the redraw never happened.
2. **Is the width the one the content thinks it has?** Almost every wrapping bug is a stale
   width.
3. **Is this running on the loop?** If it isn't, the bug is a race, not a rendering bug — and
   it will look like a rendering bug.
