package main

import (
	"strings"
	"testing"

	"github.com/gdamore/tcell/v2"

	"__MODULE__/config"
)

func newTestRoot(t *testing.T) *RootView {
	t.Helper()
	cfg := config.New(t.TempDir())
	cfg.Load()
	app := NewApp(cfg)
	return NewRootView(app, NewStore())
}

// draw renders the view into a real (simulated) screen and returns the rows as text.
func draw(t *testing.T, v *RootView, w, h int) []string {
	t.Helper()
	sim := tcell.NewSimulationScreen("")
	if err := sim.Init(); err != nil {
		t.Fatal(err)
	}
	sim.SetSize(w, h)
	v.Draw(sim)
	rows := make([]string, h)
	for y := 0; y < h; y++ {
		var b strings.Builder
		for x := 0; x < w; x++ {
			r, _, _, _ := sim.GetContent(x, y)
			b.WriteRune(r)
		}
		rows[y] = strings.TrimRight(b.String(), " ")
	}
	return rows
}

// Every size a real terminal can be, including ones where the layout arithmetic could go
// negative. This is the test that catches a missing minimum-size guard.
func TestDrawSurvivesEverySize(t *testing.T) {
	for _, size := range [][2]int{{1, 1}, {10, 3}, {30, 8}, {80, 24}, {200, 60}} {
		v := newTestRoot(t)
		rows := draw(t, v, size[0], size[1])
		if size[0] >= 30 && size[1] >= 8 {
			if joined := strings.Join(rows, "\n"); !strings.Contains(joined, "welcome") {
				t.Errorf("%dx%d: no content:\n%s", size[0], size[1], joined)
			}
		}
	}
}

func TestHelpOverlayOpensAndCloses(t *testing.T) {
	v := newTestRoot(t)

	if !v.OnKeyEvent(tcell.NewEventKey(tcell.KeyF1, 0, tcell.ModNone)) {
		t.Fatal("F1 reported no change")
	}
	if v.modal == nil {
		t.Fatal("F1 did not open the overlay")
	}
	rows := draw(t, v, 80, 24)
	if !strings.Contains(strings.Join(rows, "\n"), "this help") {
		t.Errorf("overlay content missing:\n%s", strings.Join(rows, "\n"))
	}

	if !v.OnKeyEvent(tcell.NewEventKey(tcell.KeyEscape, 0, tcell.ModNone)) {
		t.Fatal("Escape reported no change")
	}
	if v.modal != nil {
		t.Fatal("Escape did not close the overlay")
	}
}

func TestTypeAndSend(t *testing.T) {
	v := newTestRoot(t)
	before := len(v.store.Items())

	for _, r := range "hi" {
		v.OnKeyEvent(tcell.NewEventKey(tcell.KeyRune, r, tcell.ModNone))
	}
	if got := string(v.input); got != "hi" {
		t.Fatalf("typed %q, want %q", got, "hi")
	}
	if rows := draw(t, v, 80, 24); !strings.Contains(strings.Join(rows, "\n"), "> hi") {
		t.Errorf("composer not drawn:\n%s", strings.Join(rows, "\n"))
	}

	// Enter is bound to "send" in the embedded YAML; it appends and clears.
	v.OnKeyEvent(tcell.NewEventKey(tcell.KeyEnter, 0, tcell.ModNone))
	if len(v.input) != 0 {
		t.Fatalf("composer not cleared: %q", string(v.input))
	}
	if got := len(v.store.Items()); got != before+1 {
		t.Fatalf("item not appended: %d items, want %d", got, before+1)
	}

	v.OnKeyEvent(tcell.NewEventKey(tcell.KeyRune, 'x', tcell.ModNone))
	v.OnKeyEvent(tcell.NewEventKey(tcell.KeyBackspace2, 0, tcell.ModNone))
	if len(v.input) != 0 {
		t.Fatalf("backspace left %q", string(v.input))
	}
}

// A bound character must be typed, not act, while the composer has content.
func TestTypingSuppressesBindings(t *testing.T) {
	v := newTestRoot(t)
	before := v.store.Selected()

	v.OnKeyEvent(tcell.NewEventKey(tcell.KeyRune, 'n', tcell.ModNone))
	if got := string(v.input); got != "n" {
		t.Fatalf("composer %q, want %q", got, "n")
	}
	if v.store.Selected() != before {
		t.Fatal("a plain character moved the selection")
	}
}

func TestPasteKeepsNewlinesAsText(t *testing.T) {
	v := newTestRoot(t)
	v.OnPasteEvent(fakePaste{EventPaste: tcell.NewEventPaste(false), text: "a\nb"})
	if got := string(v.input); got != "a b" {
		t.Fatalf("pasted %q, want %q", got, "a b")
	}
}

type fakePaste struct {
	*tcell.EventPaste
	text string
}

func (p fakePaste) Text() string { return p.text }
