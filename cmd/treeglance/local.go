package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net"
	"os"
	"os/signal"
	"runtime/debug"
	"strconv"
	"syscall"
	"time"

	"treeglance/internal/desktop"
	"treeglance/internal/folders"
	"treeglance/internal/localgit"
	"treeglance/internal/peer"
	"treeglance/internal/pullrequest"
	"treeglance/internal/recent"
	"treeglance/internal/server"
)

const (
	// fallbackLocalListenAddress lets the OS pick a port when another program,
	// or this account's Tree Glance of another version, has the account's own.
	fallbackLocalListenAddress = "127.0.0.1:0"
	localConnectionsMax        = 64
	startupTimeout             = 60 * time.Second
	editorVariable             = "TREEGLANCE_EDITOR"
)

// loopbackHosts are the names a browser on this machine uses for us.
var loopbackHosts = []string{"localhost", "127.0.0.1", "::1"}

type localOptions struct {
	// listenAddress is what -listen was given, "" for the account's own
	// address. When it is given, a taken port is an error instead of a reason
	// to pick another.
	listenAddress string
	// service is set for the Tree Glance that `treeglance service` keeps running.
	service bool
	// editorExplicit is set when -editor was given.
	editorExplicit bool
	// home opens the page where a change is chosen instead of one change.
	home bool
	// directory is what to show, "" when it was not named.
	directory string
	// pullRequest is shown instead of directory when it is set.
	pullRequest  *pullrequest.ID
	base         string
	editor       string
	open         bool
	webDirectory string
	// version asks for the build's version instead of a page.
	version bool
	// app is set by the desktop app, which starts Tree Glance as a part of itself:
	// see -app.
	app bool
}

// runLocal shows a folder's branch, a pull request, or the opening page in a
// browser. When a Tree Glance is running already, that one shows it.
func runLocal(arguments []string, home bool) int {
	parsed, err := parseLocalOptions(arguments, home, os.Stderr)
	if errors.Is(err, flag.ErrHelp) {
		return 0
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "treeglance:", err)
		return 2
	}
	if parsed.version {
		printVersion()
		return 0
	}
	return showLocalOrFail(parsed)
}

func showLocalOrFail(parsed localOptions) int {
	if err := showLocal(parsed); err != nil {
		fmt.Fprintln(os.Stderr, "treeglance:", err)
		return 1
	}
	return 0
}

func showLocal(parsed localOptions) error {
	screen := desktop.New(parsed.editor)
	shown, description, err := chooseChange(parsed)
	if err != nil {
		return err
	}
	page := "/"
	if shown != nil {
		page = server.PagePath(*shown)
	}
	announce := func(address string) {
		fmt.Fprintf(os.Stdout, "treeglance: %s\n  %s\n", description, address)
		if parsed.open {
			screen.OpenPage(address)
		}
	}
	if parsed.listenAddress == "" && !parsed.service && parsed.webDirectory == "" && handOver(shown) {
		announce(ownPage() + page)
		if parsed.editorExplicit {
			fmt.Fprintln(os.Stderr, "treeglance: it was running already, so -editor changes nothing. Stop it first, or set "+editorVariable+" and run `treeglance service install`.")
		}
		return nil
	}
	logger := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelWarn}))
	assets, err := openAssets(parsed.webDirectory)
	if err != nil {
		return err
	}
	// The app says who is signed in before anything is shown, and again
	// whenever that changes.
	var login *appLogin
	var fromApp *bufio.Scanner
	if parsed.app {
		login, fromApp = &appLogin{}, newLoginScanner(os.Stdin)
		if !login.read(fromApp) {
			return nil
		}
	}
	config, err := localConfig(screen, logger, login)
	if err != nil {
		return err
	}
	listener, err := listenLocal(parsed)
	if err != nil {
		return err
	}
	config.Shown = shown
	config.Assets = assets
	config.ReloadAssets = parsed.webDirectory != ""
	config.AllowedHosts = allowedHosts(listener.Addr())
	handler, err := server.NewLocal(config)
	if err != nil {
		return err
	}
	announce(originOf(listener.Addr()) + page)
	if warning := exposureWarning(listener.Addr()); warning != "" {
		fmt.Fprintln(os.Stderr, "treeglance:", warning)
	}
	stop, stopWaiting := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stopWaiting()
	if login != nil {
		go func() {
			login.follow(fromApp)
			stopWaiting()
		}()
	}
	// Nothing to drain: the only client is the page, and it can be reloaded.
	code := serveUntil(stop, listener, handler, server.LocalHeaderBytesMax, localConnectionsMax, 0, logger)
	handler.Close()
	if code != 0 {
		return errors.New("the server stopped")
	}
	return nil
}

// chooseChange says what to show, nil for the opening page. A folder is read
// once up front, so that a missing base branch is reported in the terminal
// rather than on a page.
func chooseChange(parsed localOptions) (*recent.Key, string, error) {
	const homeDescription = "choose a pull request or a folder"
	if parsed.home {
		return nil, homeDescription, nil
	}
	if id := parsed.pullRequest; id != nil {
		named := recent.PullRequest{Owner: id.Repository().Owner(), Repo: id.Repository().Name(), Number: id.Number()}
		return &recent.Key{PullRequest: &named}, id.String(), nil
	}
	directory := parsed.directory
	if directory == "" {
		directory = "."
	}
	ctx, cancel := context.WithTimeout(context.Background(), startupTimeout)
	defer cancel()
	repository, err := localgit.Open(ctx, directory, parsed.base)
	if parsed.directory == "" && parsed.base == "" && errors.Is(err, localgit.ErrNotRepository) {
		return nil, "this folder has no git repository, so " + homeDescription, nil
	}
	if err != nil {
		return nil, "", err
	}
	snapshot, err := repository.Snapshot(ctx)
	if err != nil {
		return nil, "", err
	}
	description := describeBranch(snapshot) + ", " + plural(len(snapshot.Files), "file", "files")
	return &recent.Key{Folder: repository.Root(), Base: parsed.base}, description, nil
}

func localConfig(screen *desktop.Desktop, logger *slog.Logger, login *appLogin) (server.LocalConfig, error) {
	source, err := newPullRequests(logger, login)
	if err != nil {
		return server.LocalConfig{}, err
	}
	recentPath, err := configurationFile("recent.json")
	if err != nil {
		return server.LocalConfig{}, err
	}
	store := recent.NewStore(recentPath)
	known := func() []string {
		entries, err := store.List()
		if err != nil {
			return nil
		}
		paths := make([]string, 0, len(entries))
		for _, entry := range entries {
			if entry.Folder != "" {
				paths = append(paths, entry.Folder)
			}
		}
		return paths
	}
	return server.LocalConfig{
		PullRequests: source,
		Repositories: repositories{source},
		OpenFolder: func(ctx context.Context, directory string, base string) (server.LocalFolder, error) {
			repository, err := localgit.Open(ctx, directory, base)
			if err != nil {
				// Not the nil pointer: an interface that holds one is not nil.
				return nil, err
			}
			return repository, nil
		},
		FindFolders:   folders.NewFinder(known).Find,
		ClientAccount: peer.Owner,
		Desktop:       screen,
		Recent:        store,
		Status:        server.LocalStatus{App: server.LocalAppName, API: server.LocalAPIVersion, Version: buildVersion(), PID: os.Getpid(), User: currentUser()},
		Logger:        logger,
	}, nil
}

func buildVersion() string {
	buildInfo, _ := debug.ReadBuildInfo()
	return versionText(version, buildInfo)
}

func parseLocalOptions(arguments []string, home bool, output io.Writer) (localOptions, error) {
	name := "treeglance"
	if home {
		name = "treeglance home"
	}
	flags := flag.NewFlagSet(name, flag.ContinueOnError)
	flags.SetOutput(output)
	flags.Usage = func() {
		fmt.Fprint(output, usage, "\nFlags of 'treeglance' and 'treeglance home':\n")
		flags.PrintDefaults()
	}
	parsed := localOptions{home: home}
	flags.StringVar(&parsed.listenAddress, "listen", "", fmt.Sprintf("address to listen on (default: 127.0.0.1 and this account's own port, which is %d unless that was taken)", firstPort))
	if !home {
		flags.StringVar(&parsed.base, "base", "", "branch or commit to compare against (default: origin/HEAD, then origin/main, origin/master, main, master)")
	}
	flags.StringVar(&parsed.editor, "editor", os.Getenv(editorVariable), "command that opens a folder's files, for example 'code -r' (default: $"+editorVariable+", then an editor that is installed)")
	flags.BoolVar(&parsed.open, "open", true, "open the page in the browser")
	flags.StringVar(&parsed.webDirectory, "web-dir", "", "serve the frontend from this directory instead of the embedded build")
	flags.BoolVar(&parsed.version, "version", false, "print the version and exit")
	if home {
		flags.BoolVar(&parsed.app, "app", false, "run as a part of the desktop app: on a port of its own, with the GitHub login the app writes to this program's input, one token a line, until the app closes that input")
	}
	if err := flags.Parse(arguments); err != nil {
		return localOptions{}, err
	}
	listenGiven := false
	flags.Visit(func(defined *flag.Flag) {
		switch defined.Name {
		case "listen":
			listenGiven = true
		case "editor":
			parsed.editorExplicit = true
		}
	})
	if home && flags.NArg() > 0 {
		return localOptions{}, fmt.Errorf("treeglance home takes no directory or pull request, got %v", flags.Args())
	}
	switch flags.NArg() {
	case 0:
	case 1:
		id, isPullRequest, err := parsePullRequestArgument(flags.Arg(0))
		if err != nil {
			return localOptions{}, err
		}
		if isPullRequest {
			parsed.pullRequest = &id
		} else {
			parsed.directory = flags.Arg(0)
		}
	default:
		return localOptions{}, fmt.Errorf("expected at most one directory or pull request, got %v", flags.Args())
	}
	if parsed.pullRequest != nil && parsed.base != "" {
		return localOptions{}, errors.New("-base is for a directory: a pull request has its own base")
	}
	if listenGiven && parsed.listenAddress == "" {
		return localOptions{}, errors.New("-listen must not be empty")
	}
	if parsed.app {
		// The app shows the page in its own window, and must not be handed
		// the Tree Glance that a terminal or the service started.
		parsed.open = false
		if parsed.listenAddress == "" {
			parsed.listenAddress = fallbackLocalListenAddress
		}
	}
	return parsed, nil
}

// listenLocal listens on the account's own port. Another account's Tree Glance
// may have it, from when this one was not running; then this account gets
// another for good. Any other program is likely to be gone the next time, so
// the service waits for that, and a terminal gets a port for the moment.
func listenLocal(parsed localOptions) (net.Listener, error) {
	if parsed.listenAddress != "" {
		return net.Listen("tcp", parsed.listenAddress)
	}
	address := ownAddress()
	listener, err := net.Listen("tcp", address)
	if err == nil {
		return listener, nil
	}
	if status, isTreeGlance := serverAt(address); isTreeGlance && status.User != currentUser() {
		return listenOnNewPort()
	}
	if parsed.service {
		return nil, err
	}
	return net.Listen("tcp", fallbackLocalListenAddress)
}

// allowedHosts limits the Host header to loopback names unless the server
// was deliberately exposed on every interface, where any name can be right.
func allowedHosts(address net.Addr) []string {
	tcpAddress, isTCP := address.(*net.TCPAddr)
	if !isTCP {
		return loopbackHosts
	}
	if tcpAddress.IP.IsUnspecified() {
		return nil
	}
	if tcpAddress.IP.IsLoopback() {
		return loopbackHosts
	}
	return append([]string{tcpAddress.IP.String()}, loopbackHosts...)
}

// exposureWarning says who else can open the page when -listen made it
// reachable from outside this machine, and is "" when it did not. There is
// no login: a reachable page is a readable one.
func exposureWarning(address net.Addr) string {
	tcpAddress, isTCP := address.(*net.TCPAddr)
	if !isTCP || tcpAddress.IP.IsLoopback() {
		return ""
	}
	return "warning: listening on " + address.String() + ", so anyone who can reach this machine on the network " +
		"can see the folder or pull request that you named, its file names and sizes. Leave out -listen to keep it to yourself."
}

func originOf(address net.Addr) string {
	tcpAddress, isTCP := address.(*net.TCPAddr)
	if !isTCP {
		return "http://" + address.String()
	}
	host := "localhost"
	if !tcpAddress.IP.IsLoopback() && !tcpAddress.IP.IsUnspecified() {
		host = tcpAddress.IP.String()
	}
	return "http://" + net.JoinHostPort(host, strconv.Itoa(tcpAddress.Port))
}

func describeBranch(snapshot localgit.Snapshot) string {
	head := snapshot.HeadRef
	if head == "" {
		head = "detached HEAD " + snapshot.HeadSHA[:12]
	}
	description := head + " against " + snapshot.BaseRef
	if snapshot.Uncommitted {
		description += ", with uncommitted changes"
	}
	return description
}

func plural(count int, singular string, pluralForm string) string {
	if count == 1 {
		return "1 " + singular
	}
	return strconv.Itoa(count) + " " + pluralForm
}
