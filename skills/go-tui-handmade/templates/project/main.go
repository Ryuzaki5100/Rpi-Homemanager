// Command __MODULE__ is a handmade terminal UI on tcell + mauview.
//
// The architecture is described in the skill that generated it: one goroutine owns the
// terminal, the tree draws into a frame buffer, and only changed cells reach the screen.
package main

import (
	"flag"
	"fmt"
	"os"

	"__MODULE__/config"
)

func main() {
	dataDir := flag.String("data", ".", "where config is read and written")
	flag.Parse()

	cfg := config.New(*dataDir)
	cfg.Load()

	app := NewApp(cfg)
	app.SetRoot(NewRootView(app, NewStore()))
	if err := app.Run(); err != nil {
		fmt.Fprintln(os.Stderr, "fatal:", err)
		os.Exit(1)
	}
}
