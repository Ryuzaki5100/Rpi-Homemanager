package main

import (
	"slices"

	"github.com/gdamore/tcell/v2"
	"github.com/mattn/go-runewidth"
	"go.mau.fi/mauview"
)

// frameCell is one screen cell as this program renders it.
type frameCell struct {
	main  rune
	comb  []rune
	style tcell.Style
}

// frameBuffer is an in-memory mauview.Screen for one frame. The tree draws here freely; only
// the cells that differ from the terminal are written, which is what keeps a keystroke from
// rewriting the whole screen (and blinking the cursor).
type frameBuffer struct {
	real  mauview.Screen
	cells []frameCell
	// bg is each cell's panel background: what a cell that kept the terminal's own
	// background (ColorDefault) gets instead, applied in themedOn at flush time.
	bg []tcell.Color

	w, h  int
	style tcell.Style

	cursorX, cursorY int
	cursorShown      bool
}

func (fb *frameBuffer) begin(real mauview.Screen) {
	fb.real = real
	w, h := real.Size()
	if w != fb.w || h != fb.h {
		fb.w, fb.h = w, h
		fb.cells = make([]frameCell, w*h)
		fb.bg = make([]tcell.Color, w*h)
	}
	clear(fb.bg) // tcell.ColorDefault is 0
	fb.style = tcell.StyleDefault
	fb.cursorShown = false
	fb.Fill(' ', tcell.StyleDefault)
}

// flush writes the difference between this frame and the real screen. It compares against
// real.GetContent rather than a private copy, so a terminal-side clear (resume, resize, an
// external program) repaints correctly with no invalidation bookkeeping.
func (fb *frameBuffer) flush(real mauview.Screen) {
	for y := 0; y < fb.h; y++ {
		for x := 0; x < fb.w; x++ {
			c := &fb.cells[y*fb.w+x]
			style := themedOn(c.style, fb.bg[y*fb.w+x])
			rm, rc, rs, _ := real.GetContent(x, y)
			if rm != c.main || rs != style || !slices.Equal(rc, c.comb) {
				real.SetContent(x, y, c.main, c.comb, style)
			}
		}
	}
	if fb.cursorShown {
		real.ShowCursor(fb.cursorX, fb.cursorY)
	} else {
		real.HideCursor()
	}
}

// bufferedRoot wraps the view: draw into memory, then flush the diff.
type bufferedRoot struct {
	inner mauview.Component
	buf   frameBuffer
}

func newBufferedRoot(inner mauview.Component) *bufferedRoot {
	return &bufferedRoot{inner: inner}
}

func (b *bufferedRoot) Draw(screen mauview.Screen) {
	b.buf.begin(screen)
	b.inner.Draw(&b.buf)
	b.buf.flush(screen)
}

func (b *bufferedRoot) OnKeyEvent(e mauview.KeyEvent) bool     { return b.inner.OnKeyEvent(e) }
func (b *bufferedRoot) OnPasteEvent(e mauview.PasteEvent) bool { return b.inner.OnPasteEvent(e) }
func (b *bufferedRoot) OnMouseEvent(e mauview.MouseEvent) bool {
	return b.inner.OnMouseEvent(e)
}

func (b *bufferedRoot) Focus() {
	if f, ok := b.inner.(mauview.Focusable); ok {
		f.Focus()
	}
}

func (b *bufferedRoot) Blur() {
	if f, ok := b.inner.(mauview.Focusable); ok {
		f.Blur()
	}
}

// paintBackground gives the rectangle a panel colour wherever a cell keeps the terminal's own
// background. A later call paints over an earlier one, which is what makes nesting work.
// On any screen that isn't a frame buffer (tests, measuring) it is a no-op.
func paintBackground(screen mauview.Screen, x, y, w, h int, color tcell.Color) {
	for {
		switch s := screen.(type) {
		case *mauview.ProxyScreen:
			x, y, w, h = clipRect(x, y, w, h, s.Width, s.Height)
			x, y, screen = x+s.OffsetX, y+s.OffsetY, s.Parent
		case *frameBuffer:
			x, y, w, h = clipRect(x, y, w, h, s.w, s.h)
			for row := y; row < y+h; row++ {
				line := s.bg[row*s.w : (row+1)*s.w]
				for col := x; col < x+w; col++ {
					line[col] = color
				}
			}
			return
		default:
			return
		}
	}
}

// clipRect cuts a rectangle down to what lies inside 0, 0, width×height.
func clipRect(x, y, w, h, width, height int) (int, int, int, int) {
	x0, y0 := max(x, 0), max(y, 0)
	x1, y1 := min(x+w, width), min(y+h, height)
	return x0, y0, max(x1-x0, 0), max(y1-y0, 0)
}

// --- mauview.Screen ---

func (fb *frameBuffer) Clear() { fb.Fill(' ', fb.style) }

func (fb *frameBuffer) Fill(r rune, style tcell.Style) {
	for i := range fb.cells {
		fb.cells[i] = frameCell{main: r, style: style}
	}
}

func (fb *frameBuffer) SetStyle(style tcell.Style) { fb.style = style }

func (fb *frameBuffer) SetCell(x, y int, style tcell.Style, ch ...rune) {
	if len(ch) == 0 {
		return
	}
	fb.SetContent(x, y, ch[0], ch[1:], style)
}

func (fb *frameBuffer) GetContent(x, y int) (rune, []rune, tcell.Style, int) {
	if x < 0 || y < 0 || x >= fb.w || y >= fb.h {
		return ' ', nil, tcell.StyleDefault, 1
	}
	c := fb.cells[y*fb.w+x]
	return c.main, c.comb, c.style, max(runewidth.RuneWidth(c.main), 1)
}

func (fb *frameBuffer) SetContent(x, y int, mainc rune, combc []rune, style tcell.Style) {
	if x < 0 || y < 0 || x >= fb.w || y >= fb.h {
		return
	}
	if runewidth.RuneWidth(mainc) == 0 {
		// A combining mark: it belongs to the cell to its left, never to one of its own.
		if x > 0 {
			prev := &fb.cells[y*fb.w+x-1]
			prev.comb = append(prev.comb, mainc)
		}
		return
	}
	fb.cells[y*fb.w+x] = frameCell{main: mainc, comb: combc, style: style}
}

func (fb *frameBuffer) ShowCursor(x, y int) {
	fb.cursorX, fb.cursorY, fb.cursorShown = x, y, true
}

func (fb *frameBuffer) HideCursor() { fb.cursorShown = false }

func (fb *frameBuffer) Size() (int, int) { return fb.w, fb.h }

func (fb *frameBuffer) Colors() int {
	if fb.real == nil {
		return 256
	}
	return fb.real.Colors()
}

func (fb *frameBuffer) CharacterSet() string {
	if fb.real == nil {
		return "UTF-8"
	}
	return fb.real.CharacterSet()
}

func (fb *frameBuffer) CanDisplay(r rune, checkFallbacks bool) bool {
	if fb.real == nil {
		return true
	}
	return fb.real.CanDisplay(r, checkFallbacks)
}

func (fb *frameBuffer) HasKey(k tcell.Key) bool {
	if fb.real == nil {
		return true
	}
	return fb.real.HasKey(k)
}
