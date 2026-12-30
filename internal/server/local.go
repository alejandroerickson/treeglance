package server

import (
	"context"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"sync/atomic"
	"time"

	"treeglance/internal/github"
	"treeglance/internal/localgit"
	"treeglance/internal/pullrequest"
	"treeglance/internal/recent"
)

const (
	// LocalAPIVersion changes when a Tree Glance in a terminal can no longer hand
	// a change to one of another version that is already running.
	LocalAPIVersion = 1
	// StatusPath answers with LocalStatus.
	StatusPath = "/api/status"
	// OpenFolderPath takes a LocalFolderRequest.
	OpenFolderPath = "/api/folders/open"
	folderPagePath = "/folder"

	// A folder takes seconds, but a slow disk should not make it fail. The
	// first fetch of a large repository takes minutes.
	folderTimeout      = 5 * time.Minute
	pullRequestTimeout = time.Hour
	requestTimeout     = 30 * time.Second
)

// LocalStatus says which Tree Glance is running, to one that is being started.
type LocalStatus struct {
	App     string `json:"app"`
	API     int    `json:"api"`
	Version string `json:"version"`
	PID     int    `json:"pid"`
	// User is the account it runs as, by the system's id for it.
	User string `json:"user"`
}

// LocalAppName is LocalStatus.App.
const LocalAppName = "treeglance"

// LocalFolder is an opened checkout.
type LocalFolder interface {
	Root() string
	Head(ctx context.Context) (string, time.Time)
	Snapshot(ctx context.Context) (localgit.Snapshot, error)
	// Origin is where its origin remote points, "" when it has none.
	Origin(ctx context.Context) (string, error)
	// Worktrees are the checkouts of its repository that are on the disk.
	Worktrees(ctx context.Context) ([]string, error)
	// Checkout says how it stands, with zeros for what git could not say.
	Checkout(ctx context.Context) localgit.Checkout
	// Contents lists the branches, tags and newest commits of its own git.
	Contents(ctx context.Context) (localgit.Contents, error)
	// Compare reads head against base, each a branch, a tag or a commit of its
	// own git, without the files on the disk. An empty base is the commit
	// before head.
	Compare(ctx context.Context, base string, head string) (localgit.Snapshot, error)
}

// LocalPullRequests reads pull requests with git, so they are never truncated.
type LocalPullRequests interface {
	Load(ctx context.Context, id pullrequest.ID, progress *LoadProgress) (pullrequest.PullRequest, pullrequest.Tree, error)
	// Forget frees what was kept of one.
	Forget(ctx context.Context, id pullrequest.ID) error
}

// LocalRepositories reads a repository on GitHub: what it holds, for the
// picker, and two of its commits compared with git.
type LocalRepositories interface {
	// Contents asks GitHub what the repository holds, with one request.
	Contents(ctx context.Context, repository pullrequest.Repository) (github.RepositoryContents, error)
	// OfAccount asks GitHub which repositories the login's account has, with
	// one request.
	OfAccount(ctx context.Context) (github.AccountRepositories, error)
	// ForYou asks GitHub which open pull requests wait for the login and which
	// the login wrote, with one request at most.
	ForYou(ctx context.Context) (LocalForYou, error)
	// HasLogin reports whether there is a GitHub login to use. GitHub is not
	// asked whether it still takes it.
	HasLogin(ctx context.Context) bool
	// Compare reads head against base, each a branch, a tag or a commit. An
	// empty base is head's first parent.
	Compare(
		ctx context.Context, repository pullrequest.Repository, base string, head string, progress *LoadProgress,
	) (pullrequest.Comparison, pullrequest.Tree, error)
	// Forget frees what was kept of a comparison that was asked for.
	Forget(ctx context.Context, repository pullrequest.Repository, base string, head string) error
	// ForgetAll frees everything that was fetched of a repository.
	ForgetAll(ctx context.Context, repository pullrequest.Repository) error
	// Sweep frees what was fetched of every repository but those in kept,
	// unless it was fetched a short while ago.
	Sweep(ctx context.Context, kept []pullrequest.Repository) error
}

// LocalDesktop is what needs the person's own screen; see package desktop.
type LocalDesktop interface {
	Folder(ctx context.Context, text string) (string, error)
	Place(path string) string
	CanChooseFolder() bool
	ChooseFolder(ctx context.Context) (string, error)
	OpenInEditor(path string) error
}

type LocalConfig struct {
	PullRequests LocalPullRequests
	Repositories LocalRepositories
	OpenFolder   func(ctx context.Context, directory string, base string) (LocalFolder, error)
	// FindFolders looks for a dropped folder; see package folders.
	FindFolders func(ctx context.Context, name string, entries []string) []string
	// ClientAccount is the account whose program made a connection, false when
	// that is not known; see package peer.
	ClientAccount func(client netip.AddrPort, server netip.AddrPort) (string, bool)
	Desktop       LocalDesktop
	Recent        *recent.Store
	// Shown is the change named on the command line, nil for none. It is the
	// only one that other computers can see, where -listen lets them in.
	Shown        *recent.Key
	Assets       fs.FS
	ReloadAssets bool
	// AllowedHosts are the host names (no port) the server answers to.
	// Empty allows any host.
	AllowedHosts []string
	Status       LocalStatus
	Logger       *slog.Logger
}

// LocalServer shows folders, pull requests and comparisons to a browser on
// the same machine. Nothing it shows is cached: opening a page reads the
// folder, or asks GitHub where the pull request is, again.
type LocalServer struct {
	config  LocalConfig
	assets  *assetServer
	jobs    *jobRegistry
	opened  *openedFolders
	origins *folderOrigins
	// sweptAt is when what is no longer used was last looked for, in seconds; 0 for never.
	sweptAt atomic.Int64
	logger  *slog.Logger
}

func NewLocal(config LocalConfig) (*LocalServer, error) {
	assert(config.PullRequests != nil && config.Repositories != nil, "a local server reads changes from GitHub")
	assert(config.OpenFolder != nil && config.FindFolders != nil, "a local server reads folders")
	assert(config.ClientAccount != nil, "a local server knows whose browser asks")
	assert(config.Desktop != nil && config.Recent != nil, "a local server has a desktop and a list of recent changes")
	assert(config.Logger != nil, "logger is required")
	assets, err := newAssetServer(config.Assets, config.ReloadAssets, ModeLocal, config.Logger)
	if err != nil {
		return nil, err
	}
	server := &LocalServer{
		config: config, assets: assets, jobs: newJobRegistry(config.Logger),
		opened: newOpenedFolders(config.Recent), origins: newFolderOrigins(), logger: config.Logger,
	}
	if config.Shown != nil && config.Shown.Folder != "" {
		server.opened.add(config.Shown.Folder)
	}
	return server, nil
}

// Close stops the work in progress and waits a moment for it to clean up.
func (server *LocalServer) Close() { server.jobs.close() }

func (server *LocalServer) ServeHTTP(writer http.ResponseWriter, request *http.Request) {
	setSecurityHeaders(writer.Header())
	path := request.URL.EscapedPath()
	isAPI := strings.HasPrefix(path, apiPrefix)
	// A web page can point its own host name at 127.0.0.1 (DNS rebinding)
	// and then read this server as same-origin. It cannot change the Host
	// header the browser sends, so only local names are answered.
	if !server.isAllowedHost(request.Host) {
		serveForbidden(writer, "Tree Glance answers only to localhost\n")
		return
	}
	// Another account's Tree Glance asks which this is, to stay out of its way.
	if path != StatusPath && path != healthPath && server.isFromAnotherAccount(request) {
		serveAnotherAccount(writer, isAPI)
		return
	}
	if isAPI {
		server.serveAPI(writer, request, path)
		return
	}
	if request.Method != http.MethodGet && request.Method != http.MethodHead {
		serveNotFound(writer, false)
		return
	}
	switch {
	case path == "/":
		server.serveHome(writer, request)
	case path == folderPagePath, isPullRequestPagePath(path), isComparisonPagePath(path):
		server.assets.servePage(writer)
	case path == healthPath:
		serveHealth(writer)
	case path == licensesPath:
		serveLicenses(writer)
	case strings.HasPrefix(path, assetsPrefix):
		server.assets.serveAsset(writer, request, strings.TrimPrefix(path, assetsPrefix))
	default:
		serveNotFound(writer, false)
	}
}

// serveHome sends another computer to the one change it may see.
func (server *LocalServer) serveHome(writer http.ResponseWriter, request *http.Request) {
	if isFromThisComputer(request) {
		server.assets.servePage(writer)
		return
	}
	if server.config.Shown == nil {
		serveForbidden(writer, "Tree Glance shows its opening page only on the computer it runs on\n")
		return
	}
	writer.Header().Set("Cache-Control", "no-store")
	http.Redirect(writer, request, PagePath(*server.config.Shown), http.StatusFound)
}

// PagePath is where a change is shown.
func PagePath(key recent.Key) string {
	if pull := key.PullRequest; pull != nil {
		id, err := pullRequestID(*pull)
		assert(err == nil, "a key names a real pull request")
		return "/" + id.Repository().String() + "/pull/" + numberText(id)
	}
	if comparison := key.Comparison; comparison != nil {
		assert(comparison.IsValid(), "a key names a real comparison")
		repository := "/" + comparison.Owner + "/" + comparison.Repo
		if comparison.Base == "" {
			return repository + commitPageSegment + pullrequest.EscapeRef(comparison.Head)
		}
		return repository + comparePageSegment + pullrequest.EscapeRef(comparison.Base) + "..." + pullrequest.EscapeRef(comparison.Head)
	}
	query := url.Values{"path": {key.Folder}}
	if key.Base != "" {
		query.Set("base", key.Base)
	}
	// "/" is legal in a query, and leaving it alone keeps the address readable.
	return folderPagePath + "?" + strings.ReplaceAll(query.Encode(), "%2F", "/")
}

func serveForbidden(writer http.ResponseWriter, message string) {
	writer.Header().Set("Content-Type", "text/plain; charset=utf-8")
	writer.Header().Set("Cache-Control", "no-store")
	writeBody(writer, http.StatusForbidden, []byte(message))
}

func serveAnotherAccount(writer http.ResponseWriter, isAPI bool) {
	const title, advice = "This Tree Glance belongs to another account on this computer.", "To open yours, run `treeglance home` in a terminal."
	if isAPI {
		writeProblem(writer, &Problem{Code: "another_account", Status: http.StatusForbidden, Title: title, Advice: advice})
		return
	}
	serveForbidden(writer, title+"\n"+advice+"\n")
}

func (server *LocalServer) isAllowedHost(hostHeader string) bool {
	if len(server.config.AllowedHosts) == 0 {
		return true
	}
	host := hostName(hostHeader)
	for _, allowed := range server.config.AllowedHosts {
		if strings.EqualFold(host, allowed) {
			return true
		}
	}
	return false
}

// isFromThisComputer is false for a request that came over the network,
// which -listen can let in. There is no login, so where a request comes from
// is all there is to go by. It has to ask for this computer by name too:
// where -listen lets any Host in, another website can use DNS rebinding to
// ask from the browser on this one.
func isFromThisComputer(request *http.Request) bool {
	host, _, err := net.SplitHostPort(request.RemoteAddr)
	if err != nil {
		return false
	}
	address := net.ParseIP(host)
	return address != nil && address.IsLoopback() && isLoopbackName(hostName(request.Host))
}

// isFromAnotherAccount is true for a browser of somebody else who is signed
// in to this computer. The page shows what this account's GitHub login can
// read, so it is not theirs to see. The administrator can read all of it
// anyway, and is also who WSL has bring in the browser on Windows. Where the
// account is not known, the request is let in.
func (server *LocalServer) isFromAnotherAccount(request *http.Request) bool {
	const administrator = "0"
	client, err := netip.ParseAddrPort(request.RemoteAddr)
	if err != nil || !client.Addr().Unmap().IsLoopback() {
		return false
	}
	local, isAddress := request.Context().Value(http.LocalAddrContextKey).(net.Addr)
	if !isAddress {
		return false
	}
	address, err := netip.ParseAddrPort(local.String())
	if err != nil {
		return false
	}
	account, isKnown := server.config.ClientAccount(client, address)
	own := server.config.Status.User
	return isKnown && own != "" && account != own && account != administrator
}

func isLoopbackName(name string) bool {
	if strings.EqualFold(name, "localhost") {
		return true
	}
	address := net.ParseIP(name)
	return address != nil && address.IsLoopback()
}

func hostName(hostHeader string) string {
	host, _, err := net.SplitHostPort(hostHeader)
	if err != nil {
		return strings.TrimSuffix(strings.TrimPrefix(hostHeader, "["), "]")
	}
	return host
}

// isFromOwnPage is false when another website's page made the browser ask.
// Its script cannot read the answer, but a request can start work, open a
// file, or read a folder that a stranger prepared. Programs other than
// browsers send neither header.
func isFromOwnPage(request *http.Request) bool {
	if site := request.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" && site != "none" {
		return false
	}
	origin := request.Header.Get("Origin")
	if origin == "" {
		return true
	}
	address, err := url.Parse(origin)
	return err == nil && address.Scheme == "http" && strings.EqualFold(address.Host, request.Host)
}
