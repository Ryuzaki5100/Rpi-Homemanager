// Package widget is the whole drawing toolkit: a small cell-aware writer, and a stable colour
// per name. Everything else in this program draws through these four functions.
package widget

import (
	"hash/fnv"
	"strings"

	"github.com/gdamore/tcell/v2"
	"github.com/mattn/go-runewidth"
	"go.mau.fi/mauview"
)

// WriteLine writes a string at x,y, clipped to maxWidth display columns. Wide runes are
// written into every column they occupy, and zero-width runes are skipped (a caller that needs
// combining marks must build cells directly).
func WriteLine(screen mauview.Screen, align int, line string, x, y, maxWidth int, style tcell.Style) {
	offset := 0
	if align == mauview.AlignRight {
		offset = maxWidth - runewidth.StringWidth(line)
	}
	if offset < 0 {
		offset = 0
	}
	for _, r := range line {
		w := runewidth.RuneWidth(r)
		if w == 0 {
			continue
		}
		for i := 0; i < w; i++ {
			screen.SetContent(x+offset+i, y, r, nil, style)
		}
		offset += w
		if offset >= maxWidth {
			break
		}
	}
}

// WriteLinePadded fills the rest of the row with this style, which is how a selected row gets
// a background across its whole width.
func WriteLinePadded(screen mauview.Screen, align int, line string, x, y, maxWidth int, style tcell.Style) {
	if w := runewidth.StringWidth(line); w < maxWidth {
		line += strings.Repeat(" ", maxWidth-w)
	}
	WriteLine(screen, align, line, x, y, maxWidth, style)
}

func WriteLineColor(screen mauview.Screen, align int, line string, x, y, maxWidth int, color tcell.Color) {
	WriteLine(screen, align, line, x, y, maxWidth, tcell.StyleDefault.Foreground(color))
}

func WriteLineSimple(screen mauview.Screen, line string, x, y int) {
	WriteLine(screen, mauview.AlignLeft, line, x, y, 1<<30, tcell.StyleDefault)
}

func WriteLineSimpleColor(screen mauview.Screen, line string, x, y int, color tcell.Color) {
	WriteLine(screen, mauview.AlignLeft, line, x, y, 1<<30, tcell.StyleDefault.Foreground(color))
}

// hashColors are the terminal's own palette entries, so names follow the user's theme instead
// of fighting it.
var hashColors = []tcell.Color{
	tcell.PaletteColor(1),
	tcell.PaletteColor(2),
	tcell.PaletteColor(3),
	tcell.PaletteColor(5),
	tcell.PaletteColor(6),
}

// GetHashColor picks a stable accent for a name (FNV-1a over the string).
func GetHashColor(val string) tcell.Color {
	h := fnv.New32a()
	_, _ = h.Write([]byte(val))
	return hashColors[h.Sum32()%uint32(len(hashColors))]
}
