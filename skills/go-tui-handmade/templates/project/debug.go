package main

import (
	"fmt"
	"os"
)

// OnRecover runs before a recovered panic is reported: it must restore the terminal first,
// or the trace is printed into the alternate screen and lost.
var OnRecover func()

// Recover turns a panic on a worker goroutine into a readable message. Every `go func` in
// this program starts with `defer Recover()`.
func Recover() {
	if p := recover(); p != nil {
		if OnRecover != nil {
			OnRecover()
		}
		fmt.Fprintf(os.Stderr, "\npanic: %v\n\n", p)
		os.Exit(1)
	}
}
