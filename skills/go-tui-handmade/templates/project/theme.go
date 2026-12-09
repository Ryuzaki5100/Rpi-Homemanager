package main

import (
	"github.com/gdamore/tcell/v2"
)

// Colours are variables, never constants: a theme writes into them at startup. ColorDefault
// means "the terminal's own", which is why the default theme is transparent.
var (
	ColorBackground    = tcell.ColorDefault
	ColorText          = tcell.ColorDefault
	ColorAccent        = tcell.NewHexColor(0xa8a9eb)
	ColorSelection     = tcell.NewHexColor(0x8d70c2)
	ColorSelectionText = tcell.ColorWhite
	ColorPanel         = tcell.NewHexColor(0x0e0e13)
	ColorPane          = tcell.NewHexColor(0x16161d)
	ColorBorder        = tcell.NewHexColor(0x54546d)
	ColorDim           = tcell.NewHexColor(0x8a8a94)
	ColorBar           = tcell.NewHexColor(0x1f1f28)
	ColorBarText       = tcell.NewHexColor(0xc8c9c5)

	ColorPillYellow = tcell.NewHexColor(0xe6c384)
	ColorOnPill     = tcell.NewHexColor(0x1f1f28)
)

// themed paints the theme's background and text where a cell kept the terminal's own.
func themed(style tcell.Style) tcell.Style {
	return themedOn(style, tcell.ColorDefault)
}

// themedOn is themed for a cell that lies on a panel: an explicit background wins, then the
// panel, then the theme's screen background. Resolution happens at flush, so no widget has to
// know whether it sits on a panel.
func themedOn(style tcell.Style, panel tcell.Color) tcell.Style {
	fg, bg, _ := style.Decompose()
	switch {
	case bg != tcell.ColorDefault:
	case panel != tcell.ColorDefault:
		style = style.Background(panel)
	case ColorBackground != tcell.ColorDefault:
		style = style.Background(ColorBackground)
	}
	if fg == tcell.ColorDefault && ColorText != tcell.ColorDefault {
		style = style.Foreground(ColorText)
	}
	return style
}
