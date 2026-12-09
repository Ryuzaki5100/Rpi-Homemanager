# Configuration: two files, one registry, generated docs

Scope: how preferences, colours and keybindings are declared, validated, merged and
documented — so that adding a setting is a one-line change in four places instead of six.

Runtime key handling is `references/input.md`. Colour resolution is `references/styling.md`.

## Two files, opposite ownership

| File | Owner | Written by | Contains |
|---|---|---|---|
| `terminal.yaml` (data dir) | the app | the app (on every in-app change) | machine state: last used values, window-ish preferences |
| `tuimessenger.yaml` (config dir, dotfile-managed) | the user | the user; the app only updates the line the user pinned | hand-written overrides with comments |

The distinction is the whole design. An app that rewrites the user's dotfiles wholesale
destroys comments and ordering; an app that never writes anything back makes in-app toggles
useless. The resolution:

- Preferences come from `terminal.yaml`.
- The user file is parsed, **validated**, and only the keys it mentions are applied on top.
- When the app changes a preference that the user pinned, it rewrites **that one line**,
  preserving comments, layout, and symlinks (resolve the symlink and write the target).

Precedence, lowest to highest:

```
hardcoded defaults → terminal.yaml → terminal-keybindings.yaml (legacy) → user file(s)
```

A malformed `terminal.yaml` is fatal (it is machine state; something is very wrong). A
malformed user file is never fatal: collect problems, show one warning, run with defaults.

## Validate before applying

Never unmarshal the user file straight into your config struct. You will get silently ignored
typos, and the user will get no feedback.

```go
type UserFile struct {
    Theme       string
    Colors      map[string]string
    Preferences map[string]*yaml.Node     // raw, applied key by key
    Keybindings RawKeybindings
    Set         map[string]bool           // "preferences.sidebar_on_start", "theme", …
}
```

Parse into a `yaml.Node` tree so you have line numbers, then walk the mapping:

```go
for i := 0; i+1 < len(doc.Content); i += 2 {
    key, value, line := doc.Content[i].Value, doc.Content[i+1], doc.Content[i].Line
    switch key {
    case "theme":
        if !slices.Contains(themes.Available(dir), value.Value) {
            bad("line %d: theme %q doesn't exist%s", line, value.Value, didYouMean(value.Value, themes.Available(dir)))
            continue
        }
        uf.Theme = value.Value
    case "preferences":
        problems = append(problems, uf.parsePreferences(value)...)
    /* … */
    default:
        bad("line %d: unknown setting %q%s", line, key, didYouMean(key, topLevelKeys))
    }
    uf.Set[key] = true
}
```

What "good validation" means concretely, all of it user-facing:

- **Unknown key** → error with the line number **and a suggestion** (Levenshtein ≤ 2).
- **Wrong type** → `preferences.foo is true or false, not "yes"`.
- **Invalid enum** → lists the allowed values.
- **Unparseable key combination** → `"Ctrl+Shift" isn't a key (e.g. Ctrl+k, Alt+Enter, F1)`.
- **Unknown action** → suggestion against the action registry for that table.

Only successfully parsed keys go into `UserFile`, and only those are recorded in `Set`. That
makes "apply" and "write back" use the same set, so a rejected line is never silently rewritten.

## Apply by reflection

Applying key-by-key without a `switch` of 30 cases:

```go
func decodeField(target any, key string, value *yaml.Node) error {
    v := reflect.ValueOf(target).Elem()
    for i := range v.NumField() {
        if strings.Split(v.Type().Field(i).Tag.Get("yaml"), ",")[0] == key {
            return value.Decode(v.Field(i).Addr().Interface())
        }
    }
    return errors.New("not a setting")
}
```

The struct carries the metadata that the docs and the schema also need:

```go
type Preferences struct {
    SidebarOnStart bool   `yaml:"sidebar_on_start" default:"true"`
    FilePicker     string `yaml:"file_picker" enum:"finder,yazi" default:"finder"`
    TimestampStyle string `yaml:"timestamp_style" enum:"relative,absolute,off" default:"relative"`
    BareMessages   bool   `yaml:"bare_message_view"`
    EnablePanels   bool   `yaml:"enable_panels"`
    HideUserList   bool   `yaml:"hide_user_list" user:"-"`
}
```

Three tags, three audiences:

| Tag | Read by |
|---|---|
| `yaml` | decoder, docs, schema |
| `enum` | validation, schema enum, docs |
| `default` | docs, schema, template generation |
| `user:"-"` | excludes a field from the user file entirely (dead or overwritten-at-startup options) |

Derive the option list from the struct rather than maintaining a parallel slice — a parallel
list drifts, and the drift is invisible until a user reports a setting that does nothing.

Human-readable enum spellings may map onto internal zero values (`"relative"` → `""`). Do the
translation in one place, on apply, and never in the UI.

## Merging keybindings

The user's table is a **patch**, not a replacement:

```go
func MergeKeybindings(base *Raw, yours Raw) {
    merge := func(dst *map[string]string, src map[string]string) {
        if len(src) == 0 { return }
        if *dst == nil { *dst = map[string]string{} }
        for key, action := range src {
            // Compare as parsed, so "ctrl+k" replaces the default "Ctrl+k".
            for existing := range *dst {
                if sameKey(existing, key) { delete(*dst, existing) }
            }
            if action != "none" {
                (*dst)[key] = action
            }
        }
    }
    merge(&base.Main, yours.Main)
    /* … one call per table … */
}
```

Three rules encoded there:

1. **`none` unbinds** rather than binding to a no-op action. A no-op action would still consume
   the key, which is not what users mean by "unbind".
2. **Keys compare parsed, not as strings.** `ctrl+k` and `Ctrl+k` are the same key; a string
   comparison would leave both entries and produce a map with two keys that both match.
3. **Tables merge independently**, so patching `room:` cannot drop `main:` defaults.

After merging, re-parse the whole thing into `map[Keybind]string`, applying the **same
normaliser the event path uses** (`references/input.md`). Do not build the map from the raw
decoded triple: `cbind` gives `Enter` a rune of 13, while a live event has rune 0, so the entry
would never match. Do not try to patch the parsed map either — the string form is the source of
truth.

## The action registry

One static map, and it earns its keep five times over:

```go
type Action struct {
    Name string
    Doc  string
}

var Actions = map[string][]Action{
    "main": {
        {"search_rooms", "Jump to a chat"},
        {"command_palette", "Command palette: every command, chat and key"},
        {"help", "Show every key and command"},
    },
    "room": {
        {"send", "Send the message"},
        {"scroll_up", "Scroll up half a page (loads older messages at the top)"},
    },
    "visual": { /* … */ },
    "modal": {
        {"select_next", "Next item"},
        {"confirm", "Choose it"},
        {"cancel", "Close"},
    },
}
```

Consumers:

| Consumer | Uses it for |
|---|---|
| User-file validation | Reject unknown action names, suggest corrections |
| JSON schema | `enum` of allowed action names per table, plus `none` |
| Generated docs | One row per action: name, doc, its default keys (inverted from the YAML) |
| Help screen | Grouped listing, filtered by search |
| Tests | Prove every action has a doc and a default key |

**The invariant, and its test:**

```go
// Every default key parses and binds a known action; every action but "quit"
// has a default key, because an action you can't reach is dead code.
func TestDefaultKeybindings(t *testing.T) {
    for section, table := range rawTables {
        for key, action := range table {
            if _, _, _, err := cbind.Decode(key); err != nil {
                t.Errorf("%s: %q isn't a key", section, key)
            }
            if !slices.Contains(names(Actions[section]), action) {
                t.Errorf("%s: unknown action %q", section, action)
            }
        }
    }
    for section, list := range Actions {
        for _, a := range list {
            if a.Doc == "" { t.Errorf("%s.%s has no doc", section, a.Name) }
            if !bound[section+"."+a.Name] && a.Name != "quit" {
                t.Errorf("%s.%s has no default key", section, a.Name)
            }
        }
    }
}
```

That test is the cheapest documentation enforcement that exists. Without it, "add a new
feature" quietly produces an action nobody can reach and nobody can discover.

## Generated docs and schema

Maintain a JSON schema (editor completion + CI validation) and a reference section in the docs,
both generated from the same option lists:

```
Options()    → schema properties, docs tables
ColorOptions → schema colours (pattern ^#[0-9a-fA-F]{6}$|^[a-z]+$), docs table
PreferenceOptions → schema, docs
Actions + embedded keybindings YAML → schema enums, docs "default keys" column
```

Keep them honest with a byte-exact test rather than review discipline:

```go
func TestSchemaAndDocsUpToDate(t *testing.T) {
    update := os.Getenv("UPDATE_DOCS") != ""
    schema := Schema()
    if update { os.WriteFile(schemaPath, schema, 0o644) } else if old, _ := os.ReadFile(schemaPath); string(old) != string(schema) {
        t.Error("schema is out of date: run UPDATE_DOCS=1 go test ./config/")
    }
    /* same for the marked section of docs/config.md */
}
```

Generate only a **marked region** of the docs (between `<!-- generated: … start/end -->`
comments) so the hand-written prose above it survives.

Also generate a fully-commented **template** and test it:

- the template parses with zero problems,
- it sets zero keys (i.e. everything commented out means "defaults"),
- each documented default, when uncommented, parses successfully.

That trio catches the classic failure where the docs and the template disagree with the code.

## Write-back: one line, not the file

When the user changes a setting in-app:

```go
func pinnedNote(key string) {
    path := pinnedFiles[key]          // only if the user's file set this key
    if path == "" { return }

    section, value := "preferences", any(nil)
    switch key {
    case "theme":      section, value = "", cfg.Theme
    case "theme_mode": section, value = "", cfg.ThemeMode
    default:           value = preferenceValue(cfg.Preferences, key)
    }

    if real, err := filepath.EvalSymlinks(path); err == nil { path = real }
    switch v := value.(type) {
    case bool:   backendconfig.SetBool(path, section, key, v)
    case string: backendconfig.SetString(path, section, key, v)
    }
}
```

`SetBool`/`SetString` operate on a YAML **node tree**: parse, replace or insert one key, keep
comments and ordering, write via temp file + rename. Anything less (a regex, a full re-marshal)
will eventually eat a user's dotfiles.

If the write fails, say so and keep the change for this session: *"Changed until restart:
couldn't update tuimessenger.yaml"*. Never fail silently, and never roll back the in-memory
value — the user saw it take effect.

## Adding a setting: the checklist

1. Add the field with `yaml`, `default` (and `enum` or `user:"-"` as needed).
2. Read it where it belongs — and grep for the old hardcoded behaviour to remove it.
3. Run `UPDATE_DOCS=1 go test ./config/` to regenerate schema + docs.
4. If it changes wrapping or layout, add it to the relevant cache key
   (`references/messages.md`).
5. If it changes colours, wire it through the colour registry, not the widget
   (`references/styling.md`).
6. If it changes keys, add the action to `Actions` with a doc and a default binding; the test
   will tell you if you forget.
