# Input: from terminal bytes to named actions

Scope: turning `tcell` events into actions, and handling the input paths that terminals get
wrong (modifier encoding, paste, mouse motion).

Authoring and validating the YAML tables is `references/config.md`.

## The shape

```
terminal bytes
  → tcell.EventKey / EventPaste / EventMouse
  → root.OnKeyEvent(event)
  → keybindings[table][keyOf(event)] → "action_name"
  → switch on the action name
```

Four tables, one per context: `main`, `room`, `visual`, `modal`. Each is a
`map[Keybind]string`, where the value is an **action name**, never a key handler.

```go
type Keybind struct {
    Mod tcell.ModMask
    Key tcell.Key
    Ch  rune
}
```

`Keybind` is comparable, which is what lets it be a map key. Keep it that way: adding a slice
field breaks every lookup silently at compile time (which is at least loud) or forces a
string key (which is worse).

## `keyOf`: the normalisation that makes bindings portable

```go
func keyOf(event KeyEvent) config.Keybind {
    key, ch, mod := event.Key(), event.Rune(), event.Modifiers()
    switch {
    case key == tcell.KeyRune:
        mod &^= tcell.ModShift
    case key > tcell.KeyNUL && key < ' ' &&
        key != tcell.KeyBackspace && key != tcell.KeyTab &&
        key != tcell.KeyEnter && key != tcell.KeyEscape:
        ch, mod = rune(key), mod|tcell.ModCtrl
    default:
        ch = 0 // a named key carries no rune
    }
    return config.Keybind{Key: key, Ch: ch, Mod: mod}
}
```

**Use this same function to parse the tables.** The shortcut parser (`cbind.Decode`) reports
`Enter` as `Key: 13, Ch: 13` — the rune is the key — while a live `*tcell.EventKey` for Enter
has `Rune() == 0`. A table entry built from the raw decoded triple therefore never matches a
real keypress, and the symptom is maddening: the key appears to be bound, the YAML validates,
and pressing it does nothing. Route both sides through one normaliser.

Each branch fixes a real mismatch:

| Problem | Branch | Why |
|---|---|---|
| `R` arrives with or without `ModShift` depending on the terminal and the keyboard layout | drop `Shift` for runes | A binding on `R` must work whether or not the user held shift to type it |
| `Ctrl+e` arrives as `KeyCtrlE` on one terminal and as the rune `0x05` on another (and under the Kitty protocol, as something else again) | rewrite control keys to `Ctrl+<char>` | One binding, three wire formats |
| `Enter`/`Tab`/arrows decode with a rune equal to the key, but events report rune 0 | zero the rune for everything that isn't a typed character | The two encodings must produce the same map key |
| `Ctrl+m` and `Enter` are the same byte in legacy encoding | cannot be fixed here | Requires the Kitty protocol — see below |

The second branch's exclusions matter: `Backspace`, `Tab`, `Enter`, `Escape` are control
characters but must remain their own keys, or `Escape` would become `Ctrl+[` and stop being
bindable as `Escape`.

## Two lookup sites, one policy

**Global** (the root):

```go
func (v *MainView) mainAction(event KeyEvent) string {
    if isTypedChar(event) && v.typing() {
        return ""                       // a bound character is text, not an action
    }
    return v.config.Keybindings.Main[keyOf(event)]
}
```

**Contextual** (the focused pane), checked in this order:

```go
kb := keyOf(event)

// 1. Actions that work even in visual mode.
switch v.config.Keybindings.Room[kb] {
case "mark_read": v.MarkReadExplicit(); return true
case "emoji":     v.OpenEmojiPicker(); return true
}

// 2. Modal sub-mode has its own table.
if v.selecting {
    return v.handleVisual(v.config.Keybindings.Visual[kb], event)
}

// 3. Normal room actions, suppressed while typing.
action := v.config.Keybindings.Room[kb]
if isTypedChar(event) && v.input.Text() != "" {
    action = ""
}
switch action { /* ... */ }

// 4. Everything else is text.
return v.input.OnKeyEvent(event)
```

`isTypedChar`:

```go
func isTypedChar(event KeyEvent) bool {
    return event.Key() == tcell.KeyRune && event.Modifiers()&^tcell.ModShift == 0
}
```

The suppression rule exists because single-character bindings (`j`, `k`, `r`, `+`) are the norm
in this style. Without it, typing a message is impossible. The predicate for "am I typing" must
include every text entry surface, not just the composer:

```go
func (v *MainView) typing() bool {
    return v.composer.Text() != "" || v.search != nil || v.picker != nil || v.detail != nil
}
```

Non-obvious consequence: **`v` enters visual mode but `j`/`k` must move the selection rather
than type**, so visual mode is its own table and is checked before the typing suppression.

## Fixed keys

Some keys are not rebindable, and it is worth listing them explicitly rather than leaving their
absence surprising:

| Group | Keys | Why fixed |
|---|---|---|
| Text editing | `Shift+Enter`, `Alt+Backspace`, `Alt+←/→` | Terminal plumbing or the input widget's own contract |
| Paste | `Ctrl+V` | Behaviour depends on clipboard contents (text, image, files) |
| Completion | `Tab` | Belongs to the input widget |
| Popups | `↑/↓`, `Tab`, `Enter`, `Esc` | Users expect these everywhere; a rebind would strand them |

Publish them next to the configurable actions in help, so "I can't find the key for X" has an
answer.

## Kitty keyboard protocol

Legacy terminal input cannot distinguish several pairs that users reasonably want:

| Wanted | Legacy sends | Indistinguishable from |
|---|---|---|
| `Ctrl+m` | `\r` | `Enter` |
| `Ctrl+;` | nothing | — |
| `Shift+Enter` | `\r` | `Enter` |
| `Ctrl+Enter` | `\r` | `Enter` |

The Kitty keyboard protocol fixes this with CSI-u reports (`ESC [ key ; mods u`). tcell 2 does
not parse them, so the technique is to wrap the `tcell.Tty` and translate on read:

```go
// TTY wrapper: turn the protocol on while the UI draws, translate reports in Read.
func (k *kittyTty) enable()  { k.Tty.Write([]byte("\x1b[>1u")) }   // push: disambiguate
func (k *kittyTty) disable() { k.Tty.Write([]byte("\x1b[<u"))  }   // pop
```

Why it must be a TTY wrapper rather than a screen wrapper: the translation has to happen
*before* tcell's parser sees the bytes, and tcell's parser is behind `Screen.PollEvent`.

Enable **after** `screen.Init()` and disable **before** `screen.Suspend()`/`Fini()`. The
alternate screen has its own keyboard-flag stack, so pushing before Enter would leak into the
shell.

Implementation notes that make it reliable:

- **Buffer partial reports.** A `Read` can split a CSI sequence. Return `(0, nil)` and keep the
  remainder in a `pending []byte`; tcell retries the read. Without this you get a truncated
  report decoded as unrelated keypresses about once per thousand keystrokes.
- **Translate to legacy bytes**, not to `tcell.EventKey`. Reusing the terminfo sequences the
  toolkit already understands means one code path for both protocols.
- **Have stand-ins for unencodable keys.** `Ctrl+;` and `Ctrl+m` need bytes that legacy
  encoding uses for something else; the usual choices are two rarely-used C0 codes
  (`0x1f`, `0x1e`). Bind them in the YAML as `Ctrl+_` / `Ctrl+^`, and render them in help as
  `Ctrl+;` / `Ctrl+m` so the documentation shows what the user pressed rather than what the
  terminal sent.
- **Ignore modifier-only and media keys** by dropping the report entirely rather than emitting
  a synthetic key.

Make it opt-out-able (`TUIMESSENGER_KITTY_KEYBOARD=0` or a config flag) and fall back to
`tcell.NewScreen()` when the wrapper cannot open the tty. A TUI that refuses to start on an
unusual terminal is worse than one without `Ctrl+m`.

## Paste

tcell delivers paste as a bracket: `EventPaste(start)` … `EventKey` runes … `EventPaste(end)`.
The loop must accumulate:

```go
case *tcell.EventPaste:
    if e.Start() {
        pasting = true
        buf.Reset()
    } else {
        evt := pasteEvent{EventPaste: e, text: buf.String()}
        pasting = false
        redraw = root.OnPasteEvent(evt)
    }
case *tcell.EventKey:
    if pasting {
        switch e.Key() {
        case tcell.KeyRune:  buf.WriteRune(e.Rune())
        case tcell.KeyEnter: buf.WriteByte('\n')
        }
    } else {
        redraw = root.OnKeyEvent(e)
    }
```

Three details:

- **Newlines inside a paste are text, not submit.** This is the entire reason for batching:
  pasting a multi-line snippet into a chat app must not send it.
- **Normalise newlines** (`\r\n` → `\n`) once, at the boundary.
- **A single huge paste should be bounded.** Cap at a few megabytes and tell the user; an
  accidental `cat` of a binary file otherwise freezes the composer.

`PasteEvent` needs only `Text()`, so tests can fake it by embedding the interface.

## Mouse

```go
type customMouseEvent struct {
    *tcell.EventMouse
    motion bool
}
func (e customMouseEvent) HasMotion() bool { return e.motion }
```

Motion must be **inferred**, because terminals disagree about when they report it. A practical
rule:

```go
onlyButtons := event.Buttons() < tcell.WheelUp
hasMotion := onlyButtons && prevMouseEvent.Buttons() == event.Buttons()
```

i.e. same button still held with button semantics = a drag. Store `prevMouseEvent` in the app
and pass the derived flag down.

Why it matters: a drag over a list otherwise fires a click on every cell the pointer crosses,
selecting and activating items the user merely swiped past.

Enable mouse with `screen.EnableMouse()` and paste with `screen.EnablePaste()` right after
`Init`, before the first `ChannelEvents` read.

## Wrap-up checklist

- [ ] No handler compares a raw rune for a rebindable action.
- [ ] `keyOf` is the only place that knows about modifier quirks.
- [ ] Every text-entry surface is included in the "am I typing" predicate.
- [ ] Visual/modal modes are separate tables, checked before typing suppression.
- [ ] Paste is batched and never submits.
- [ ] `HasMotion` is honoured everywhere.
- [ ] Every action has a default key and a doc string (see `references/config.md`).
