// Package contain keeps a bug in one piece of background work from ending
// the whole process. net/http already does this for the goroutines it runs
// handlers in; work a handler starts in a goroutine of its own needs it too,
// or one repository that breaks an assertion stops the server for everyone.
package contain

import (
	"errors"
	"fmt"
	"log/slog"
	"runtime/debug"
)

// ErrPanicked marks work that panicked: the fault is Tree Glance's own, not
// GitHub's or git's.
var ErrPanicked = errors.New("internal error")

// Run does work and turns a panic in it into ErrPanicked. It logs the panic
// with its stack here, once, because whoever waits for the work may have left.
func Run(logger *slog.Logger, name string, work func() error) (err error) {
	defer func() {
		if cause := recover(); cause != nil {
			logger.Error("work panicked", "work", name, "panic", fmt.Sprint(cause), "stack", string(debug.Stack()))
			err = fmt.Errorf("%w: %v", ErrPanicked, cause)
		}
	}()
	return work()
}
