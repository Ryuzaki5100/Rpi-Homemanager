package main

import "sync"

// Item is one entry in the list and its detail body.
type Item struct {
	Title string
	Lines []string
}

// Store is the state the UI projects. It has its own lock because workers read it; the views
// never keep a copy, so there is nothing to keep in sync.
type Store struct {
	mu       sync.RWMutex
	items    []Item
	selected int
	onChange func()
}

func NewStore() *Store {
	return &Store{items: []Item{
		{Title: "welcome", Lines: []string{
			"This skeleton is a working handmade TUI.",
			"",
			"Press F1 for the help overlay, Tab to move focus,",
			"Enter to 'send' the composer, Ctrl+q to quit.",
			"",
			"The architecture notes live in the skill's references/.",
		}},
		{Title: "frame buffer", Lines: []string{
			"The tree draws into memory; only changed cells are written.",
			"Watch a remote terminal while typing: it stays quiet.",
			"Identical frames send zero cells (see the test in references/testing.md).",
		}},
		{Title: "layout", Lines: []string{
			"Every rectangle comes from screen.Size() inside Draw.",
			"Bands chain with YEnd(); nothing is retained between frames.",
			"Resize to 1x1 and back: no residue, no panic.",
		}},
		{Title: "keys", Lines: []string{
			"Keys map to action names through config/keybindings.yaml.",
			"keyOf() normalises the encoding differences.",
			"Single characters are typed while the composer has text.",
		}},
		{Title: "async", Lines: []string{
			"Work runs on a goroutine and returns through app.Render().",
			"A bounded queue with a drop policy keeps a slow peer from stalling the UI.",
		}},
	}}
}

// SetOnChange registers the repaint hook. There is no watcher and no per-field notification:
// Draw reads the current state, so one boolean is enough.
func (s *Store) SetOnChange(fn func()) {
	s.mu.Lock()
	s.onChange = fn
	s.mu.Unlock()
}

func (s *Store) Items() []Item {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.items
}

func (s *Store) Selected() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.selected
}

func (s *Store) Select(i int) {
	s.mu.Lock()
	if len(s.items) == 0 {
		s.mu.Unlock()
		return
	}
	s.selected = (i + len(s.items)) % len(s.items)
	fn := s.onChange
	s.mu.Unlock()
	if fn != nil {
		fn()
	}
}

func (s *Store) Move(delta int) { s.Select(s.Selected() + delta) }

// Append adds an item from a worker; the caller need not hold anything.
func (s *Store) Append(it Item) {
	s.mu.Lock()
	s.items = append(s.items, it)
	fn := s.onChange
	s.mu.Unlock()
	if fn != nil {
		fn()
	}
}
