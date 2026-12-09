// Package termapp owns the terminal: one goroutine reads events, draws the tree, and applies
// updates sent from other goroutines. Nothing else may touch tcell.Screen.
package termapp

import (
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/gdamore/tcell/v2"
	"go.mau.fi/mauview"
)

// Application is the event loop and the only owner of the screen.
type Application struct {
	mu          sync.Mutex
	screen      tcell.Screen
	root        mauview.Component
	waitForStop chan struct{}
	onResume    func()

	updates chan update
	stop    chan struct{}

	prevMouse *tcell.EventMouse
}

type update interface{ isUpdate() }

type redrawUpdate struct{}

func (redrawUpdate) isUpdate() {}

type setRootUpdate struct{ root mauview.Component }

func (setRootUpdate) isUpdate() {}

// suspendUpdate hands the terminal to another program: wait runs while the screen is released.
type suspendUpdate struct{ wait func() }

func (suspendUpdate) isUpdate() {}

func NewApplication() *Application {
	return &Application{
		updates:   make(chan update, 64),
		stop:      make(chan struct{}, 1),
		prevMouse: &tcell.EventMouse{},
	}
}

// SetRoot installs the root component. Before Start it assigns directly (and focuses);
// afterwards it posts an update, so it is safe from any goroutine.
func (a *Application) SetRoot(c mauview.Component) {
	a.mu.Lock()
	running := a.screen != nil
	if !running {
		a.root = c
	}
	a.mu.Unlock()

	if running {
		a.updates <- setRootUpdate{c}
		return
	}
	if f, ok := c.(mauview.Focusable); ok {
		f.Focus()
	}
}

// SetOnResume is called when the screen comes back from Suspend, before the repaint. Use it
// to forget terminal-side state (image placements, hyperlink ids) that other programs dropped.
func (a *Application) SetOnResume(fn func()) { a.onResume = fn }

// Redraw schedules a paint. Non-blocking: a stopped application must not wedge a worker.
func (a *Application) Redraw() {
	select {
	case a.updates <- redrawUpdate{}:
	default:
	}
}

// Suspend runs wait with the terminal released. wait must block until the external program
// exits; it runs on the event-loop goroutine so two things never write to the tty.
func (a *Application) Suspend(wait func()) { a.updates <- suspendUpdate{wait: wait} }

// Start runs the loop until Stop or ForceStop. It returns after the terminal is restored.
func (a *Application) Start() error {
	a.mu.Lock()
	if a.root == nil {
		a.mu.Unlock()
		return errors.New("termapp: root not set")
	}
	screen, err := tcell.NewScreen()
	if err != nil {
		a.mu.Unlock()
		return err
	}
	if err = screen.Init(); err != nil {
		a.mu.Unlock()
		return err
	}
	screen.EnableMouse()
	screen.EnablePaste()
	a.screen = screen
	a.waitForStop = make(chan struct{})
	a.mu.Unlock()

	events := make(chan tcell.Event, 64)
	go screen.ChannelEvents(events, nil)

	defer func() {
		a.mu.Lock()
		a.screen = nil
		done := a.waitForStop
		a.mu.Unlock()
		screen.Fini()
		if done != nil {
			close(done)
		}
	}()

	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()

	var paste strings.Builder
	var pasting bool

	for {
		var redraw, clear bool
		select {
		case ev := <-events:
			switch e := ev.(type) {
			case *tcell.EventKey:
				if pasting {
					switch e.Key() {
					case tcell.KeyRune:
						paste.WriteRune(e.Rune())
					case tcell.KeyEnter:
						paste.WriteByte('\n')
					}
				} else {
					redraw = a.root.OnKeyEvent(e)
				}
			case *tcell.EventPaste:
				if e.Start() {
					pasting = true
					paste.Reset()
				} else {
					pasting = false
					redraw = a.root.OnPasteEvent(pasteEvent{EventPaste: e, text: paste.String()})
					paste.Reset()
				}
			case *tcell.EventMouse:
				onlyButtons := e.Buttons() < tcell.WheelUp
				motion := onlyButtons && a.prevMouse.Buttons() == e.Buttons()
				a.prevMouse = e
				redraw = a.root.OnMouseEvent(mouseEvent{EventMouse: e, motion: motion})
			case *tcell.EventResize:
				clear, redraw = true, true
			}
		case <-ticker.C:
			redraw = true
		case u := <-a.updates:
			switch u := u.(type) {
			case redrawUpdate:
				redraw = true
			case setRootUpdate:
				a.root = u.root
				if f, ok := u.root.(mauview.Focusable); ok {
					f.Focus()
				}
				clear, redraw = true, true
			case suspendUpdate:
				_ = screen.Suspend()
				u.wait()
				if err := screen.Resume(); err != nil {
					return err
				}
				screen.EnableMouse()
				screen.EnablePaste()
				if a.onResume != nil {
					a.onResume()
				}
				clear, redraw = true, true
			}
		case <-a.stop:
			return nil
		}

		// Shutdown wins over a slow frame.
		select {
		case <-a.stop:
			return nil
		default:
		}

		if redraw {
			if clear {
				screen.Clear()
			}
			screen.HideCursor()
			a.root.Draw(screen)
			screen.Show()
		}
	}
}

// Stop asks the loop to exit and waits for the terminal to be restored. Never call it from
// the loop goroutine (a key handler); post it with `go app.Stop()` instead.
func (a *Application) Stop() {
	select {
	case a.stop <- struct{}{}:
	default:
	}
	a.mu.Lock()
	done := a.waitForStop
	a.mu.Unlock()
	if done != nil {
		<-done
	}
}

// ForceStop restores the terminal without waiting for the loop. For a recovered panic, when
// the loop may be wedged.
func (a *Application) ForceStop() {
	a.mu.Lock()
	screen := a.screen
	a.mu.Unlock()
	if screen != nil {
		screen.Fini()
	}
	select {
	case a.stop <- struct{}{}:
	default:
	}
}

// pasteEvent adds the assembled text to tcell's bracket events.
type pasteEvent struct {
	*tcell.EventPaste
	text string
}

func (e pasteEvent) Text() string { return e.text }

// mouseEvent adds the inferred drag flag: terminals disagree about motion reporting, so it is
// derived from "same buttons, button semantics".
type mouseEvent struct {
	*tcell.EventMouse
	motion bool
}

func (e mouseEvent) HasMotion() bool { return e.motion }
