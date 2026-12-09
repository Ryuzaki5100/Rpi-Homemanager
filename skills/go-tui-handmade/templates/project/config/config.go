package config

import (
	_ "embed"
	"fmt"
	"os"
	"path/filepath"

	"codeberg.org/tslocum/cbind"
	"github.com/gdamore/tcell/v2"
	"gopkg.in/yaml.v3"
)

//go:embed keybindings.yaml
var defaultKeybindings string

// Keybind is a key press as the tables store it. It is comparable, so it can be a map key.
type Keybind struct {
	Mod tcell.ModMask
	Key tcell.Key
	Ch  rune
}

// Keybindings are the four contexts an action can be bound in.
type Keybindings struct {
	Main   map[Keybind]string
	Room   map[Keybind]string
	Visual map[Keybind]string
	Modal  map[Keybind]string
}

type rawKeybindings struct {
	Main   map[string]string `yaml:"main"`
	Room   map[string]string `yaml:"room"`
	Visual map[string]string `yaml:"visual"`
	Modal  map[string]string `yaml:"modal"`
}

// Preferences are the values the UI reads directly while drawing. Tags carry the documentation
// and the schema defaults, so there is one source of truth for behaviour and docs.
type Preferences struct {
	RelativeTimes  bool `yaml:"relative_times" default:"true"`
	SidebarOnStart bool `yaml:"sidebar_on_start" default:"true"`
	ShowBorders    bool `yaml:"show_borders" default:"true"`
}

type Config struct {
	Dir         string      `yaml:"-"`
	Preferences Preferences `yaml:"preferences"`
	Keybindings Keybindings `yaml:"-"`
}

func New(dir string) *Config {
	return &Config{Dir: dir}
}

// Load reads terminal.yaml (machine state, written by the app) and embedded keybindings,
// which terminal-keybindings.yaml may patch.
func (c *Config) Load() {
	if err := os.MkdirAll(c.Dir, 0o755); err != nil {
		panic(fmt.Errorf("config dir: %w", err))
	}
	c.Preferences = Preferences{RelativeTimes: true, SidebarOnStart: true, ShowBorders: true}

	if data, err := os.ReadFile(filepath.Join(c.Dir, "terminal.yaml")); err == nil {
		if err = yaml.Unmarshal(data, c); err != nil {
			panic(fmt.Errorf("terminal.yaml: %w", err))
		}
	}

	var raw rawKeybindings
	if err := yaml.Unmarshal([]byte(defaultKeybindings), &raw); err != nil {
		panic(fmt.Errorf("embedded keybindings: %w", err))
	}
	if data, err := os.ReadFile(filepath.Join(c.Dir, "terminal-keybindings.yaml")); err == nil {
		if err = yaml.Unmarshal(data, &raw); err != nil {
			panic(fmt.Errorf("terminal-keybindings.yaml: %w", err))
		}
	}
	c.Keybindings = Keybindings{
		Main:   parse(raw.Main),
		Room:   parse(raw.Room),
		Visual: parse(raw.Visual),
		Modal:  parse(raw.Modal),
	}
}

// Save writes machine state. It never touches a user-authored file.
func (c *Config) Save() error {
	data, err := yaml.Marshal(c)
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(c.Dir, "terminal.yaml"), data, 0o644)
}

func parse(input map[string]string) map[Keybind]string {
	out := make(map[Keybind]string, len(input))
	for shortcut, action := range input {
		mod, key, ch, err := cbind.Decode(shortcut)
		if err != nil {
			panic(fmt.Errorf("keybinding %q -> %q: %w", shortcut, action, err))
		}
		out[KeyOf(key, ch, mod)] = action
	}
	return out
}

// KeyOf is the single normalisation rule, used for both the tables and live events so the two
// cannot disagree:
//
//   - a typed rune drops Shift ("R" arrives as R either way);
//   - a control key becomes Ctrl+<char> however the terminal encoded it;
//   - every named key (Enter, Tab, Escape, arrows, F-keys) carries no rune, because cbind
//     decodes Enter as Ch 13 while tcell reports rune 0 — without this, "Enter" never matches.
func KeyOf(key tcell.Key, ch rune, mod tcell.ModMask) Keybind {
	switch {
	case key == tcell.KeyRune:
		mod &^= tcell.ModShift
	case key > tcell.KeyNUL && key < ' ' &&
		key != tcell.KeyBackspace && key != tcell.KeyTab &&
		key != tcell.KeyEnter && key != tcell.KeyEscape:
		ch, mod = rune(key), mod|tcell.ModCtrl
	default:
		ch = 0
	}
	return Keybind{Mod: mod, Key: key, Ch: ch}
}
