package main

import (
	"testing"

	"github.com/gdamore/tcell/v2"
	"go.mau.fi/mauview"
)

// countingScreen is the real screen for the diff test: it counts the cells written to it.
type countingScreen struct {
	frameBuffer
	sets int
}

func newCountingScreen(w, h int) *countingScreen {
	s := &countingScreen{}
	s.w, s.h = w, h
	s.cells = make([]frameCell, w*h)
	s.bg = make([]tcell.Color, w*h)
	s.Fill(' ', tcell.StyleDefault)
	return s
}

func (s *countingScreen) SetContent(x, y int, mainc rune, combc []rune, style tcell.Style) {
	s.sets++
	s.frameBuffer.SetContent(x, y, mainc, combc, style)
}

// textComponent mimics a real widget: it clears the whole frame every time, then draws.
type textComponent struct{ text string }

func (c *textComponent) Draw(screen mauview.Screen) {
	screen.Clear()
	for i, r := range c.text {
		screen.SetContent(i, 0, r, nil, tcell.StyleDefault)
	}
}

func (c *textComponent) OnKeyEvent(mauview.KeyEvent) bool     { return false }
func (c *textComponent) OnPasteEvent(mauview.PasteEvent) bool { return false }
func (c *textComponent) OnMouseEvent(mauview.MouseEvent) bool { return false }

// The whole point of the frame buffer: a component is allowed to clear and repaint
// everything, and the terminal only sees the difference.
func TestFrameBufferWritesOnlyChanges(t *testing.T) {
	real := newCountingScreen(20, 2)
	comp := &textComponent{text: "hello"}
	root := newBufferedRoot(comp)

	root.Draw(real)
	if real.sets != 5 {
		t.Fatalf("first frame: sent %d cells, want 5", real.sets)
	}

	real.sets = 0
	root.Draw(real)
	if real.sets != 0 {
		t.Fatalf("identical frame despite the component clearing: sent %d cells, want 0", real.sets)
	}

	real.sets = 0
	comp.text = "hellp"
	root.Draw(real)
	if real.sets != 1 {
		t.Fatalf("one changed rune: sent %d cells, want 1", real.sets)
	}
}

// A narrower terminal must not panic, and must still produce a sane frame.
func TestFrameBufferSurvivesTinyScreens(t *testing.T) {
	for _, size := range [][2]int{{1, 1}, {3, 2}, {80, 24}} {
		real := newCountingScreen(size[0], size[1])
		root := newBufferedRoot(&textComponent{text: "hello"})
		root.Draw(real)
	}
}
