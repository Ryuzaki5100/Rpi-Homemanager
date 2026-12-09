package main

import (
	"strings"

	"github.com/gdamore/tcell/v2"
	"github.com/mattn/go-runewidth"
	"go.mau.fi/mauview"

	"__MODULE__/config"
	"__MODULE__/widget"
)

// RootView owns the layout ledger, the focus target and the modal slot. It stores no sizes
// between frames: every rectangle is derived from screen.Size() in Draw, which is why resize
// needs no invalidation.
type RootView struct {
	app   *App
	store *Store

	// Layout recorded during Draw, for hit-testing. This is the only state that survives a
	// frame, and it is always overwritten before it is read.
	width, height int
	sideW         int
	footerY       int
	inputY        int

	sideOffset   int
	detailScroll int
	input        []rune
	status       string
	modal        mauview.Component
}

func NewRootView(app *App, store *Store) *RootView {
	v := &RootView{app: app, store: store, status: "F1 help · Tab focus · Enter send · Ctrl+q quit"}
	store.SetOnChange(app.Render)
	return v
}

func (v *RootView) Focus() {}
func (v *RootView) Blur()  {}

// --- input ---

func (v *RootView) typing() bool { return len(v.input) > 0 }

func isTypedChar(e mauview.KeyEvent) bool {
	return e.Key() == tcell.KeyRune && e.Modifiers()&^tcell.ModShift == 0
}

func (v *RootView) OnKeyEvent(event mauview.KeyEvent) bool {
	// A modal owns the keyboard entirely; nothing leaks to the view underneath.
	if v.modal != nil {
		return v.modal.OnKeyEvent(event)
	}

	kb := config.KeyOf(event.Key(), event.Rune(), event.Modifiers())
	mainAction := v.app.Config.Keybindings.Main[kb]
	roomAction := v.app.Config.Keybindings.Room[kb]
	if isTypedChar(event) && v.typing() {
		// A bound single character is text while the composer has content.
		mainAction, roomAction = "", ""
	}

	switch mainAction {
	case "quit":
		v.app.Quit()
		return true
	case "help":
		v.modal = newHelpModal(v)
		return true
	case "next":
		v.store.Move(1)
		return true
	case "prev":
		v.store.Move(-1)
		return true
	case "next_pane":
		v.status = "pane focus toggled"
		return true
	case "search":
		v.status = "search is not part of the skeleton"
		return true
	}

	switch roomAction {
	case "clear":
		if len(v.input) == 0 {
			return false
		}
		v.input = v.input[:0]
		return true
	case "send":
		if len(v.input) == 0 {
			return false
		}
		v.status = "sent: " + string(v.input)
		v.store.Append(Item{Title: "you", Lines: []string{string(v.input)}})
		v.input = v.input[:0]
		return true
	case "half_page_up":
		v.scrollBy(-v.detailHeight() / 2)
		return true
	case "half_page_down":
		v.scrollBy(v.detailHeight() / 2)
		return true
	case "line_up":
		v.store.Move(-1)
		return true
	case "line_down":
		v.store.Move(1)
		return true
	}

	switch event.Key() {
	case tcell.KeyRune:
		if event.Modifiers()&^tcell.ModShift != 0 {
			return false
		}
		v.input = append(v.input, event.Rune())
		v.status = ""
		return true
	case tcell.KeyBackspace, tcell.KeyBackspace2:
		if len(v.input) == 0 {
			return false
		}
		v.input = v.input[:len(v.input)-1]
		return true
	}
	return false
}

func (v *RootView) OnPasteEvent(event mauview.PasteEvent) bool {
	if event.Text() == "" {
		return false
	}
	// A pasted newline is text, not submit.
	v.input = append(v.input, []rune(strings.ReplaceAll(event.Text(), "\n", " "))...)
	return true
}

func (v *RootView) OnMouseEvent(event mauview.MouseEvent) bool {
	if event.HasMotion() {
		return false
	}
	x, y := event.Position()
	switch event.Buttons() {
	case tcell.WheelUp:
		v.scrollBy(-3)
		return true
	case tcell.WheelDown:
		v.scrollBy(3)
		return true
	case tcell.Button1:
		if x < v.sideW {
			row := y + v.sideOffset
			if items := v.store.Items(); row >= 0 && row < len(items) {
				v.store.Select(row)
				v.detailScroll = 0
				return true
			}
		}
	}
	return false
}

// --- layout ---

func (v *RootView) detailHeight() int {
	if v.height == 0 {
		return 1
	}
	return max(v.footerY-1, 1)
}

func (v *RootView) scrollBy(delta int) {
	lines := v.selectedLines()
	limit := max(len(lines)-v.detailHeight(), 0)
	v.detailScroll = min(max(v.detailScroll+delta, 0), limit)
}

func (v *RootView) selected() (Item, bool) {
	items := v.store.Items()
	sel := v.store.Selected()
	if sel < 0 || sel >= len(items) {
		return Item{}, false
	}
	return items[sel], true
}

func (v *RootView) selectedLines() []string {
	if it, ok := v.selected(); ok {
		return it.Lines
	}
	return nil
}

// Draw is the whole layout: compute the bands once, then hand each one a viewport.
func (v *RootView) Draw(screen mauview.Screen) {
	v.width, v.height = screen.Size()
	if v.width < 30 || v.height < 8 {
		widget.WriteLineSimpleColor(screen, "terminal too small", 0, 0, ColorDim)
		return
	}

	v.footerY = v.height - 2
	v.inputY = v.height - 1
	v.sideW = min(24, v.width/3)
	contentH := v.footerY

	// Sidebar: painted as a panel, then inset so its children need no chrome arithmetic.
	paintBackground(screen, 0, 0, v.sideW, contentH, ColorPane)
	v.drawSidebar(&mauview.ProxyScreen{Parent: screen, OffsetX: 1, Width: v.sideW - 1, Height: contentH})

	// Divider (a preference, so the draw path reads config directly).
	if v.app.Config.Preferences.ShowBorders {
		for y := 0; y < contentH; y++ {
			screen.SetContent(v.sideW, y, '│', nil, tcell.StyleDefault.Foreground(ColorBorder))
		}
	}

	v.drawDetail(&mauview.ProxyScreen{Parent: screen, OffsetX: v.sideW + 2,
		Width: v.width - v.sideW - 2, Height: contentH})

	// Status bar.
	widget.WriteLinePadded(screen, mauview.AlignLeft, "", 0, v.footerY, v.width,
		tcell.StyleDefault.Background(ColorBar))
	widget.WriteLine(screen, mauview.AlignLeft, v.status, 1, v.footerY, v.width-2,
		tcell.StyleDefault.Background(ColorBar).Foreground(ColorBarText))

	// Composer.
	label := "> " + string(v.input)
	widget.WriteLine(screen, mauview.AlignLeft, label, 0, v.inputY, v.width,
		tcell.StyleDefault.Foreground(ColorAccent))
	screen.ShowCursor(runewidth.StringWidth(label), v.inputY)

	if v.modal != nil {
		v.modal.Draw(screen)
	}
}

func (v *RootView) drawSidebar(screen mauview.Screen) {
	w, h := screen.Size()
	items := v.store.Items()
	sel := v.store.Selected()

	// Keep the selection visible without owning any scroll state in the store.
	if sel < v.sideOffset {
		v.sideOffset = sel
	}
	if sel >= v.sideOffset+h {
		v.sideOffset = sel - h + 1
	}
	v.sideOffset = max(v.sideOffset, 0)

	for i := v.sideOffset; i < len(items) && i-v.sideOffset < h; i++ {
		y := i - v.sideOffset
		style := tcell.StyleDefault
		if i == sel {
			style = style.Background(ColorSelection).Foreground(ColorSelectionText)
		}
		// Paint the row first so selection and content share one background.
		widget.WriteLinePadded(screen, mauview.AlignLeft, "", 0, y, w, style)
		widget.WriteLine(screen, mauview.AlignLeft, items[i].Title, 0, y, max(w-1, 1), style)
	}
}

func (v *RootView) drawDetail(screen mauview.Screen) {
	w, h := screen.Size()
	it, ok := v.selected()
	if !ok {
		widget.WriteLineSimpleColor(screen, "nothing selected", 0, 0, ColorDim)
		return
	}

	widget.WriteLine(screen, mauview.AlignLeft, it.Title, 0, 0, w,
		tcell.StyleDefault.Foreground(ColorAccent).Bold(true))
	widget.WriteLinePadded(screen, mauview.AlignLeft, "", 0, 1, w, tcell.StyleDefault)
	// An underline that matches the title width.
	widget.WriteLine(screen, mauview.AlignLeft, strings.Repeat("─", min(runewidth.StringWidth(it.Title), w)), 0, 1, w,
		tcell.StyleDefault.Foreground(ColorBorder))

	body := &mauview.ProxyScreen{Parent: screen, OffsetY: 2, Width: w, Height: max(h-2, 0)}
	limit := max(len(it.Lines)-body.Height, 0)
	v.detailScroll = min(max(v.detailScroll, 0), limit)
	for i := 0; i < len(it.Lines) && i < body.Height; i++ {
		line := it.Lines[v.detailScroll+i]
		widget.WriteLine(body, mauview.AlignLeft, line, 0, i, w, tcell.StyleDefault)
	}
	if v.detailScroll > 0 {
		widget.WriteLine(body, mauview.AlignRight, "▲", 0, 0, w, tcell.StyleDefault.Foreground(ColorDim))
	}
}

// --- help overlay ---

// helpModal is the registered-overlay tier: opaque, centred, owns the keyboard, no scrim.
type helpModal struct {
	parent *RootView
	lines  []string
}

func newHelpModal(parent *RootView) *helpModal {
	return &helpModal{parent: parent, lines: []string{
		"F1      this help",
		"Tab     toggle pane focus",
		"Ctrl+k  search (stub)",
		"Ctrl+n  next item",
		"Ctrl+p  previous item",
		"Enter   send the composer",
		"Esc     clear the composer",
		"Ctrl+q  quit",
	}}
}

func (m *helpModal) OnKeyEvent(e mauview.KeyEvent) bool {
	switch e.Key() {
	case tcell.KeyEscape, tcell.KeyEnter:
		m.parent.modal = nil
	}
	if e.Key() == tcell.KeyRune && (e.Rune() == 'q' || e.Rune() == '?') {
		m.parent.modal = nil
	}
	return true // a modal consumes every key
}

func (m *helpModal) OnPasteEvent(mauview.PasteEvent) bool { return true }
func (m *helpModal) OnMouseEvent(mauview.MouseEvent) bool { return true }

func (m *helpModal) Draw(screen mauview.Screen) {
	sw, sh := screen.Size()
	bw := min(52, sw-4)
	bh := min(len(m.lines)+4, sh-2)
	if bw < 20 || bh < 5 {
		return
	}
	x, y := (sw-bw)/2, (sh-bh)/2

	panel := &mauview.ProxyScreen{Parent: screen, OffsetX: x, OffsetY: y, Width: bw, Height: bh}
	paintBackground(panel, 0, 0, bw, bh, ColorPanel)

	border := tcell.StyleDefault.Foreground(ColorBorder)
	widget.WriteLine(panel, mauview.AlignLeft, "╭"+strings.Repeat("─", bw-2)+"╮", 0, 0, bw, border)
	for row := 1; row < bh-1; row++ {
		panel.SetContent(0, row, '│', nil, border)
		panel.SetContent(bw-1, row, '│', nil, border)
	}
	widget.WriteLine(panel, mauview.AlignLeft, "╰"+strings.Repeat("─", bw-2)+"╯", 0, bh-1, bw, border)

	title := " keys "
	widget.WriteLine(panel, mauview.AlignLeft, title, (bw-runewidth.StringWidth(title))/2, 0,
		runewidth.StringWidth(title), tcell.StyleDefault.Background(ColorPillYellow).Foreground(ColorOnPill))

	for i, line := range m.lines {
		widget.WriteLine(panel, mauview.AlignLeft, line, 2, 2+i, bw-4, tcell.StyleDefault)
	}
}
