package main

import (
	"go.mau.fi/mauview"

	"__MODULE__/config"
	"__MODULE__/termapp"
)

// App is the seam between the views and the terminal. Views never touch tcell directly;
// they call Render (safe from any goroutine) or Quit.
type App struct {
	term *termapp.Application
	root mauview.Component

	// Config is read directly by the draw path. It is not copied into views: there is no
	// watcher, so a preference change takes effect on the next frame.
	Config *config.Config
}

func NewApp(cfg *config.Config) *App {
	return &App{term: termapp.NewApplication(), Config: cfg}
}

// SetRoot installs the view. Before Run it is assigned directly; afterwards it is a message
// to the event loop, so it is safe from any goroutine.
func (a *App) SetRoot(c mauview.Component) {
	a.root = c
	a.term.SetRoot(newBufferedRoot(c))
}

// Render schedules a repaint. It is a channel send, so any goroutine may call it.
func (a *App) Render() { a.term.Redraw() }

// Quit asks the loop to stop. It must not block the caller: Stop waits for the loop, so a
// synchronous call from inside a key handler would deadlock.
func (a *App) Quit() { go a.term.Stop() }

func (a *App) Run() error { return a.term.Start() }
