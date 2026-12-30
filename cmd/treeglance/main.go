// Command Tree Glance draws a treemap of a repository with the changes lit up.
// With no subcommand it shows the current branch of a local checkout, or one
// pull request, private ones included, fetched with git. `treeglance home` opens
// the page where either is chosen, `treeglance service` keeps that running, and
// `treeglance serve` runs the website, which shows GitHub pull requests.
package main

import (
	"context"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	notices "treeglance"
	"treeglance/internal/server"
	"treeglance/web"
)

// serveDrainTimeout lets the website finish requests that are waiting on GitHub.
const serveDrainTimeout = 20 * time.Second

const usage = `Usage:
  treeglance [flags] [directory]      show the checkout's current branch against its base (default: .)
  treeglance [flags] <pull request>   show a GitHub pull request, given as its URL or as owner/repo#123
  treeglance home [flags]             open the page where you choose a pull request or a folder
  treeglance service install          keep that page running, now and whenever you sign in
  treeglance serve [flags]            run a website that shows public GitHub pull requests
  treeglance license                  print the license, and what Tree Glance came from and is built with

Run 'treeglance -h', 'treeglance service -h' or 'treeglance serve -h' for more about each.
`

func main() {
	arguments := os.Args[1:]
	command := ""
	if len(arguments) > 0 {
		command = arguments[0]
	}
	switch command {
	case "serve":
		os.Exit(runServe(arguments[1:], os.Getenv("GITHUB_TOKEN")))
	case "home":
		os.Exit(runLocal(arguments[1:], true))
	case "service":
		os.Exit(runService(arguments[1:]))
	case "license":
		fmt.Print(notices.Licenses())
		return
	}
	os.Exit(runLocal(arguments, false))
}

// openAssets uses os.Root for -web-dir so a symlink in the directory cannot
// lead outside it. The root stays open for the life of the process.
func openAssets(webDirectory string) (fs.FS, error) {
	if webDirectory == "" {
		return fs.Sub(web.Dist, "dist")
	}
	root, err := os.OpenRoot(webDirectory)
	if err != nil {
		return nil, fmt.Errorf("opening -web-dir: %w", err)
	}
	return root.FS(), nil
}

// serveUntilSignal serves until SIGINT or SIGTERM; see serveUntil.
func serveUntilSignal(listener net.Listener, handler http.Handler, headerBytesMax int, connectionsMax int, drainTimeout time.Duration, logger *slog.Logger) int {
	signalContext, stopSignals := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stopSignals()
	return serveUntil(signalContext, listener, handler, headerBytesMax, connectionsMax, drainTimeout, logger)
}

// serveUntil serves until stop is done, then gives requests drainTimeout to
// finish. With none it closes every connection at once: draining would wait
// five seconds for a connection a browser opened ahead of need and has not used.
func serveUntil(
	stop context.Context, listener net.Listener, handler http.Handler, headerBytesMax int, connectionsMax int, drainTimeout time.Duration, logger *slog.Logger,
) int {
	httpServer := server.NewHTTPServer(handler, headerBytesMax, logger)
	serveErrors := make(chan error, 1)
	go func() { serveErrors <- httpServer.Serve(server.LimitListener(listener, connectionsMax)) }()
	select {
	case err := <-serveErrors:
		logger.Error("server stopped", "error", err)
		return 1
	case <-stop.Done():
	}
	if drainTimeout == 0 {
		if err := httpServer.Close(); err != nil {
			logger.Error("closing the server failed", "error", err)
			return 1
		}
		return 0
	}
	logger.Info("shutting down", "timeout", drainTimeout.String())
	shutdownContext, cancel := context.WithTimeout(context.Background(), drainTimeout)
	defer cancel()
	if err := httpServer.Shutdown(shutdownContext); err != nil {
		logger.Error("shutdown incomplete", "error", err)
		return 1
	}
	return 0
}
