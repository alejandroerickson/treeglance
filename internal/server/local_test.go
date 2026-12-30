package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"treeglance/internal/desktop"
	"treeglance/internal/github"
	"treeglance/internal/localgit"
	"treeglance/internal/pullrequest"
	"treeglance/internal/recent"
)

// fakeFolder stands in for a checkout.
type fakeFolder struct {
	snapshot localgit.Snapshot
	err      error
	// panics, when set, is a bug in reading the folder.
	panics string
	// origin, worktrees, checkout and contents are what git says about it.
	origin      string
	worktrees   []string
	checkout    localgit.Checkout
	contents    localgit.Contents
	originCalls atomic.Int32
}

func (fake *fakeFolder) Root() string { return fake.snapshot.Root }

func (fake *fakeFolder) Head(context.Context) (string, time.Time) {
	return fake.snapshot.HeadRef, time.Unix(1_000_000, 0)
}

func (fake *fakeFolder) Snapshot(context.Context) (localgit.Snapshot, error) {
	if fake.panics != "" {
		panic(fake.panics)
	}
	return fake.snapshot, fake.err
}

func (fake *fakeFolder) Origin(context.Context) (string, error) {
	fake.originCalls.Add(1)
	return fake.origin, nil
}

func (fake *fakeFolder) Worktrees(context.Context) ([]string, error) { return fake.worktrees, nil }

func (fake *fakeFolder) Checkout(context.Context) localgit.Checkout { return fake.checkout }

func (fake *fakeFolder) Contents(context.Context) (localgit.Contents, error) {
	return fake.contents, fake.err
}

func (fake *fakeFolder) Compare(_ context.Context, base string, head string) (localgit.Snapshot, error) {
	compared := fake.snapshot
	compared.BaseRef, compared.HeadRef, compared.Uncommitted = base, head, false
	return compared, fake.err
}

type fakePullRequests struct {
	fake *fakeGitHub
	// release, unless nil, holds Load back until it is closed.
	release   chan struct{}
	forgotten chan string
}

func (source *fakePullRequests) Load(ctx context.Context, _ pullrequest.ID, progress *LoadProgress) (pullrequest.PullRequest, pullrequest.Tree, error) {
	progress.Fetching(source.fake.pull.ChangedFiles)
	progress.Received(10, 20)
	if source.release != nil {
		select {
		case <-source.release:
		case <-ctx.Done():
			return pullrequest.PullRequest{}, pullrequest.Tree{}, ctx.Err()
		}
	}
	return source.fake.pull, source.fake.tree, source.fake.pullRequestError
}

func (source *fakePullRequests) Forget(_ context.Context, id pullrequest.ID) error {
	source.forgotten <- id.String()
	return nil
}

// fakeRepositories stands in for GitHub and the commit stores.
type fakeRepositories struct {
	contents   github.RepositoryContents
	account    github.AccountRepositories
	forYou     LocalForYou
	comparison pullrequest.Comparison
	tree       pullrequest.Tree
	err        error
	forgotten  chan string
	// swept gets the repositories that a sweep was told to keep.
	swept chan []pullrequest.Repository
}

func (source *fakeRepositories) HasLogin(context.Context) bool { return source.err == nil }

func (source *fakeRepositories) ForYou(context.Context) (LocalForYou, error) {
	return source.forYou, source.err
}

func (source *fakeRepositories) ForgetAll(_ context.Context, repository pullrequest.Repository) error {
	source.forgotten <- "all of " + repository.String()
	return nil
}

func (source *fakeRepositories) Sweep(_ context.Context, kept []pullrequest.Repository) error {
	select {
	case source.swept <- kept:
	default:
	}
	return nil
}

func (source *fakeRepositories) Contents(context.Context, pullrequest.Repository) (github.RepositoryContents, error) {
	return source.contents, source.err
}

func (source *fakeRepositories) OfAccount(context.Context) (github.AccountRepositories, error) {
	return source.account, source.err
}

func (source *fakeRepositories) Compare(
	_ context.Context, _ pullrequest.Repository, _ string, _ string, progress *LoadProgress,
) (pullrequest.Comparison, pullrequest.Tree, error) {
	progress.Fetching(0)
	progress.Comparing()
	return source.comparison, source.tree, source.err
}

func (source *fakeRepositories) Forget(_ context.Context, repository pullrequest.Repository, base string, head string) error {
	source.forgotten <- repository.String() + " " + base + "..." + head
	return nil
}

type fakeDesktop struct {
	chosen string
	opened []string
}

func (fake *fakeDesktop) Folder(_ context.Context, text string) (string, error) {
	if !filepath.IsAbs(text) {
		return "", desktop.ErrRelativePath
	}
	return filepath.Clean(text), nil
}
func (fake *fakeDesktop) Place(path string) string                     { return "~/" + filepath.Base(path) }
func (fake *fakeDesktop) CanChooseFolder() bool                        { return true }
func (fake *fakeDesktop) ChooseFolder(context.Context) (string, error) { return fake.chosen, nil }
func (fake *fakeDesktop) OpenInEditor(path string) error {
	fake.opened = append(fake.opened, path)
	return nil
}

// localWorld is a local server with a real folder on disk, whose git is fake.
type localWorld struct {
	*LocalServer
	folder string
	branch *fakeFolder
	pulls  *fakePullRequests
	// repositories answers for every repository alike.
	repositories *fakeRepositories
	desktop      *fakeDesktop
	found        []string
}

func newLocalWorld(t *testing.T, change func(config *LocalConfig)) *localWorld {
	t.Helper()
	folder := t.TempDir()
	check(t, os.MkdirAll(filepath.Join(folder, "src"), 0o700))
	check(t, os.WriteFile(filepath.Join(folder, "src", "index.ts"), []byte("1\n"), 0o600))
	file, err := pullrequest.NewChangedFile("src/index.ts", pullrequest.StatusModified, 4, 1)
	check(t, err)
	tree, err := pullrequest.ParseTree(false, []string{"README.md", "src/index.ts"}, []int64{100, 1820})
	check(t, err)
	world := &localWorld{
		folder: folder,
		branch: &fakeFolder{snapshot: localgit.Snapshot{
			Name: "treeglance", Root: folder, HeadRef: "local-mode", BaseRef: "origin/main",
			BaseSHA: testHeadSHA, HeadSHA: testHeadSHA, Uncommitted: true, Additions: 4, Deletions: 1,
			Files: []pullrequest.ChangedFile{file.WithLines(50)}, Tree: tree,
		}},
		pulls:        &fakePullRequests{fake: newFakeGitHub(t), forgotten: make(chan string, 8)},
		repositories: &fakeRepositories{forgotten: make(chan string, 8), swept: make(chan []pullrequest.Repository, 1)},
		desktop:      &fakeDesktop{chosen: folder},
	}
	config := LocalConfig{
		PullRequests: world.pulls,
		Repositories: world.repositories,
		OpenFolder: func(_ context.Context, directory string, _ string) (LocalFolder, error) {
			if directory != folder && directory != filepath.Join(folder, "src") {
				return nil, localgit.ErrNotRepository
			}
			return world.branch, nil
		},
		FindFolders:   func(context.Context, string, []string) []string { return world.found },
		ClientAccount: func(netip.AddrPort, netip.AddrPort) (string, bool) { return "501", true },
		Desktop:       world.desktop,
		Recent:        recent.NewStore(filepath.Join(t.TempDir(), "recent.json")),
		Assets:        testAssets(),
		AllowedHosts:  []string{"localhost", "127.0.0.1", "::1"},
		Status:        LocalStatus{App: LocalAppName, API: LocalAPIVersion, Version: "test", PID: 1, User: "501"},
		Logger:        slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
	if change != nil {
		change(&config)
	}
	world.LocalServer, err = NewLocal(config)
	check(t, err)
	t.Cleanup(world.Close)
	return world
}

// ask sends a request as the page does, from this computer.
func (world *localWorld) ask(method string, path string, body any, headers ...string) *httptest.ResponseRecorder {
	content := []byte{}
	if body != nil {
		content, _ = json.Marshal(body)
	}
	request := httptest.NewRequest(method, "http://localhost:3753"+path, bytes.NewReader(content))
	request.RemoteAddr = "127.0.0.1:50000"
	if body != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	for index := 0; index < len(headers); index += 2 {
		if headers[index] == "RemoteAddr" {
			request.RemoteAddr = headers[index+1]
		}
		request.Header.Set(headers[index], headers[index+1])
	}
	response := httptest.NewRecorder()
	world.ServeHTTP(response, request)
	return response
}

func answer[Body any](t *testing.T, response *httptest.ResponseRecorder, status int) Body {
	t.Helper()
	var body Body
	if response.Code != status {
		t.Fatalf("status %d, want %d: %s", response.Code, status, response.Body.String())
	}
	if status != http.StatusNoContent {
		check(t, json.Unmarshal(response.Body.Bytes(), &body))
	}
	return body
}

type problemBody struct {
	Error   string `json:"error"`
	Message string `json:"message"`
	Advice  string `json:"advice"`
}

type jobBody struct {
	ID string `json:"id"`
}

func pullKey(number int32) recent.Key {
	return recent.Key{PullRequest: &recent.PullRequest{Owner: "l2beat", Repo: "l2beat", Number: number}}
}

func (world *localWorld) read(t *testing.T, key recent.Key) *httptest.ResponseRecorder {
	t.Helper()
	started := answer[jobBody](t, world.ask("POST", "/api/changes", key), http.StatusOK)
	for range 20 {
		if response := world.ask("GET", "/api/changes/"+started.ID, nil); response.Code != http.StatusAccepted {
			return response
		}
	}
	t.Fatal("it never finished")
	return nil
}

func TestLocalOpensAndShowsAFolder(t *testing.T) {
	world := newLocalWorld(t, nil)
	// A folder inside the checkout leads to all of it.
	opened := answer[LocalFolderRequest](t, world.ask("POST", "/api/folders/open", LocalFolderRequest{Folder: filepath.Join(world.folder, "src")}), http.StatusOK)
	if opened.Folder != world.folder {
		t.Fatalf("opened %q, want %q", opened.Folder, world.folder)
	}
	body := answer[struct {
		Version int `json:"version"`
		Branch  struct {
			Folder       string `json:"folder"`
			Place        string `json:"place"`
			BaseRef      string `json:"baseRef"`
			Uncommitted  bool   `json:"uncommitted"`
			ChangedFiles int64  `json:"changedFiles"`
		} `json:"branch"`
		Tree struct {
			Names []string `json:"names"`
			Lines []int64  `json:"lines"`
		} `json:"tree"`
	}](t, world.read(t, recent.Key{Folder: world.folder}), http.StatusOK)
	if body.Version != 1 || body.Branch.Folder != world.folder || !strings.HasPrefix(body.Branch.Place, "~/") ||
		body.Branch.BaseRef != "origin/main" || !body.Branch.Uncommitted || body.Branch.ChangedFiles != 1 ||
		!slices.Contains(body.Tree.Names, "index.ts") || !slices.Contains(body.Tree.Lines, 50) {
		t.Fatalf("body = %+v", body)
	}
	home := answer[homeResponse](t, world.ask("GET", "/api/home", nil), http.StatusOK)
	if len(home.Recent) != 1 || home.Recent[0].Folder != world.folder || home.Recent[0].Title != "local-mode, compared with origin/main" ||
		home.Recent[0].ChangedFiles != 1 || !home.CanChooseFolder || !slices.Contains(home.Recent[0].Preview.Names, "index.ts") {
		t.Fatalf("home = %+v", home)
	}
}

// Methodology: the folder is the test world's, with a made-up answer from git,
// and it is asked about as the picker does: its lists, its worktrees, and two
// of its commits compared.
func TestLocalListsAndComparesWhatAFoldersGitHolds(t *testing.T) {
	world := newLocalWorld(t, nil)
	at := time.Date(2026, 10, 5, 13, 0, 0, 0, time.FixedZone("CEST", 7200))
	world.branch.contents = localgit.Contents{
		DefaultBranch: "main",
		Branches:      []localgit.Ref{{Name: "chapter-4-draft", SHA: testHeadSHA, CommittedAt: at, Subject: "Draft chapter four"}},
		Tags:          []localgit.Ref{{Name: "v2", SHA: testHeadSHA, CommittedAt: at, Subject: "Second edition"}},
		Commits:       []localgit.Ref{{SHA: testHeadSHA, CommittedAt: at, Subject: "Chapter three"}},
		BranchesTotal: 1, TagsTotal: 2, CommitsTotal: 120,
	}
	world.branch.checkout = localgit.Checkout{HeadRef: "main", HeadSHA: testHeadSHA, CommittedAt: at, BaseRef: "main", Uncommitted: 2}
	path := "?path=" + url.QueryEscape(world.folder)

	// Git runs only in a folder that the person opened.
	for _, list := range []string{"/api/folders/contents", "/api/folders/worktrees"} {
		if problem := answer[problemBody](t, world.ask("GET", list+path, nil), http.StatusForbidden); problem.Error != "folder_not_opened" {
			t.Fatalf("%s of a folder that was not opened: %+v", list, problem)
		}
		answer[problemBody](t, world.ask("GET", list, nil), http.StatusForbidden)
	}
	answer[LocalFolderRequest](t, world.ask("POST", "/api/folders/open", LocalFolderRequest{Folder: world.folder}), http.StatusOK)

	got := answer[map[string]any](t, world.ask("GET", "/api/folders/contents"+path, nil), http.StatusOK)
	want := map[string]any{
		"folder": world.folder, "place": got["place"], "defaultBranch": "main",
		"branches": []any{map[string]any{"name": "chapter-4-draft", "sha": testHeadSHA, "committedAt": "2026-10-05T11:00:00Z", "subject": "Draft chapter four"}},
		// A tag has no subject, and a commit no name.
		"tags":    []any{map[string]any{"name": "v2", "sha": testHeadSHA, "committedAt": "2026-10-05T11:00:00Z"}},
		"commits": []any{map[string]any{"sha": testHeadSHA, "committedAt": "2026-10-05T11:00:00Z", "subject": "Chapter three"}},
		"totals":  map[string]any{"branches": 1.0, "tags": 2.0, "commits": 120.0},
	}
	if !reflect.DeepEqual(got, want) || !strings.HasPrefix(got["place"].(string), "~/") {
		t.Fatalf("contents = %v\nwant %v", got, want)
	}
	worktrees := answer[struct {
		Folders []repositoryFolder `json:"folders"`
	}](t, world.ask("GET", "/api/folders/worktrees"+path, nil), http.StatusOK)
	if len(worktrees.Folders) != 1 || worktrees.Folders[0].Folder != world.folder || worktrees.Folders[0].HeadRef != "main" || worktrees.Folders[0].Uncommitted != 2 {
		t.Fatalf("worktrees = %+v", worktrees)
	}

	// A branch of the folder's own git, compared with another: the files on the disk play no part.
	key := recent.Key{Folder: world.folder, Base: "main", Head: "chapter-4-draft"}
	body := answer[struct {
		Branch struct {
			HeadRef     string `json:"headRef"`
			BaseRef     string `json:"baseRef"`
			Uncommitted bool   `json:"uncommitted"`
		} `json:"branch"`
	}](t, world.read(t, key), http.StatusOK)
	if body.Branch.HeadRef != "chapter-4-draft" || body.Branch.BaseRef != "main" || body.Branch.Uncommitted {
		t.Fatalf("body = %+v", body)
	}
	// It is on the list beside the folder as it is on the disk, as a change of its own.
	answer[map[string]any](t, world.read(t, recent.Key{Folder: world.folder}), http.StatusOK)
	home := answer[homeResponse](t, world.ask("GET", "/api/home", nil), http.StatusOK)
	if len(home.Recent) != 2 || home.Recent[1].Head != "chapter-4-draft" || home.Recent[1].Base != "main" ||
		home.Recent[1].Title != "chapter-4-draft, compared with main" || home.Recent[0].Head != "" {
		t.Fatalf("home = %+v", home.Recent)
	}
	// One commit by itself is known by the start of its hash.
	answer[map[string]any](t, world.read(t, recent.Key{Folder: world.folder, Head: testHeadSHA}), http.StatusOK)
	home = answer[homeResponse](t, world.ask("GET", "/api/home", nil), http.StatusOK)
	if home.Recent[0].Title != testHeadSHA[:12]+", compared with " {
		t.Fatalf("title = %q", home.Recent[0].Title)
	}

	for name, bad := range map[string]recent.Key{
		"a head that is an option": {Folder: world.folder, Head: "--output=x"},
		"a base that is no name":   {Folder: world.folder, Base: "a..b", Head: "main"},
		"a head without a folder":  {PullRequest: &recent.PullRequest{Owner: "l2beat", Repo: "l2beat", Number: 1}, Head: "main"},
	} {
		if problem := answer[problemBody](t, world.ask("POST", "/api/changes", bad), http.StatusBadRequest); problem.Error != "bad_request" {
			t.Errorf("%s: %+v", name, problem)
		}
	}
}

func TestLocalReadsOnlyFoldersThatWereOpened(t *testing.T) {
	world := newLocalWorld(t, nil)
	problem := answer[problemBody](t, world.ask("POST", "/api/changes", recent.Key{Folder: world.folder}), http.StatusForbidden)
	if problem.Error != "folder_not_opened" {
		t.Fatalf("problem = %+v", problem)
	}
	file := map[string]string{"folder": world.folder, "path": "src/index.ts"}
	answer[problemBody](t, world.ask("POST", "/api/editor", file), http.StatusBadRequest)
	world.opened.add(world.folder)
	answer[struct{}](t, world.ask("POST", "/api/editor", file), http.StatusNoContent)
	if want := filepath.Join(world.folder, "src", "index.ts"); !slices.Equal(world.desktop.opened, []string{want}) {
		t.Fatalf("opened %q, want %q", world.desktop.opened, want)
	}
	for _, path := range []string{"../secret", "/etc/passwd", "src", "gone.ts"} {
		if response := world.ask("POST", "/api/editor", map[string]string{"folder": world.folder, "path": path}); response.Code < 400 {
			t.Errorf("%s: status %d", path, response.Code)
		}
	}
}

func TestLocalSaysWhatIsWrongWithAFolder(t *testing.T) {
	world := newLocalWorld(t, nil)
	other := t.TempDir()
	testCases := map[string]struct {
		folder string
		code   string
		title  string
	}{
		"no repository": {other, "not_a_repository", "There is no git repository in " + filepath.Base(other) + "."},
		"not there":     {filepath.Join(other, "nowhere"), "not_found", "There is no folder at that path."},
		"a file":        {filepath.Join(world.folder, "src", "index.ts"), "not_a_folder", "That is a file."},
		"not a path":    {"hello", "bad_request", "That is neither"},
	}
	for name, testCase := range testCases {
		response := world.ask("POST", "/api/folders/open", LocalFolderRequest{Folder: testCase.folder})
		var problem problemBody
		check(t, json.Unmarshal(response.Body.Bytes(), &problem))
		if response.Code < 400 || problem.Error != testCase.code || !strings.HasPrefix(problem.Message, testCase.title) || problem.Advice == "" {
			t.Errorf("%s: status %d, %+v", name, response.Code, problem)
		}
	}
	world.opened.add(world.folder)
	world.branch.err = localgit.ErrNoBase
	if problem := answer[problemBody](t, world.read(t, recent.Key{Folder: world.folder}), http.StatusConflict); problem.Error != "nothing_to_compare" {
		t.Fatalf("no base: %+v", problem)
	}
	// The reader is the person who ran Tree Glance, so unlike on the website the message says what broke.
	world.branch.panics = "assertion failed: a bug"
	if problem := answer[problemBody](t, world.read(t, recent.Key{Folder: world.folder}), http.StatusInternalServerError); problem.Error != "internal_error" || !strings.Contains(problem.Advice, "a bug") {
		t.Fatalf("a bug: %+v", problem)
	}
}

func TestLocalReportsProgressAndStopsWhenAsked(t *testing.T) {
	world := newLocalWorld(t, nil)
	world.pulls.release = make(chan struct{})
	started := answer[jobBody](t, world.ask("POST", "/api/changes", pullKey(13157)), http.StatusOK)
	// A second tab joins the first.
	second := answer[jobBody](t, world.ask("POST", "/api/changes", pullKey(13157)), http.StatusOK)
	if second.ID == started.ID || world.jobs.get(second.ID) != world.jobs.get(started.ID) {
		t.Fatal("two tabs share the work, and each has its own ticket for it")
	}
	progress := answer[progressSnapshot](t, world.ask("GET", "/api/changes/"+started.ID, nil), http.StatusAccepted)
	if progress != (progressSnapshot{Stage: StageFetching, ChangedFiles: 1, Objects: 10, ObjectsTotal: 20}) {
		t.Fatalf("progress = %+v", progress)
	}
	working := world.jobs.get(started.ID)
	answer[struct{}](t, world.ask("DELETE", "/api/changes/"+started.ID, nil), http.StatusNoContent)
	answer[problemBody](t, world.ask("GET", "/api/changes/"+started.ID, nil), http.StatusNotFound)
	answer[progressSnapshot](t, world.ask("GET", "/api/changes/"+second.ID, nil), http.StatusAccepted)
	answer[struct{}](t, world.ask("DELETE", "/api/changes/"+second.ID, nil), http.StatusNoContent)
	<-working.done
	var stopped *Problem
	if !errors.As(working.err, &stopped) || stopped.Code != "cancelled" {
		t.Fatalf("no tab wants it, and it ended with %v", working.err)
	}
	close(world.pulls.release)
	body := answer[struct {
		PullRequest struct {
			Title string `json:"title"`
		} `json:"pullRequest"`
	}](t, world.read(t, pullKey(13157)), http.StatusOK)
	if body.PullRequest.Title != "Blobs page" {
		t.Fatalf("body = %+v", body)
	}
	world.pulls.fake.pullRequestError = errors.New("fatal: early EOF")
	if problem := answer[problemBody](t, world.read(t, pullKey(13157)), http.StatusInternalServerError); !strings.Contains(problem.Advice, "early EOF") {
		t.Fatalf("failed: %+v", problem)
	}
	home := answer[homeResponse](t, world.ask("GET", "/api/home", nil), http.StatusOK)
	answer[struct{}](t, world.ask("POST", "/api/recent/remove", home.Recent[0].Key), http.StatusNoContent)
	if home := answer[homeResponse](t, world.ask("GET", "/api/home", nil), http.StatusOK); len(home.Recent) != 0 {
		t.Fatalf("still there: %+v", home.Recent)
	}
	if forgotten := <-world.pulls.forgotten; forgotten != "L2Beat/l2beat#13157" {
		t.Fatalf("freed %s", forgotten)
	}
}

func TestLocalFindsADroppedFolder(t *testing.T) {
	world := newLocalWorld(t, nil)
	dropped := map[string]any{"name": "treeglance", "entries": []string{"src"}}
	if problem := answer[problemBody](t, world.ask("POST", "/api/folders/find", dropped), http.StatusNotFound); !strings.Contains(problem.Message, "treeglance") {
		t.Fatalf("nothing found: %+v", problem)
	}
	other := t.TempDir()
	world.found = []string{other}
	if problem := answer[problemBody](t, world.ask("POST", "/api/folders/find", dropped), http.StatusNotFound); problem.Error != "not_a_repository" {
		t.Fatalf("no repository: %+v", problem)
	}
	// Two folders of one checkout are one answer, and the one without git is none.
	world.found = []string{world.folder, filepath.Join(world.folder, "src"), other}
	found := answer[struct {
		Folders []foundFolder `json:"folders"`
	}](t, world.ask("POST", "/api/folders/find", dropped), http.StatusOK)
	if len(found.Folders) != 1 || found.Folders[0].Folder != world.folder || found.Folders[0].HeadRef != "local-mode" || found.Folders[0].UsedAt != "1970-01-12T13:46:40Z" {
		t.Fatalf("found %+v", found.Folders)
	}
	chosen := answer[LocalFolderRequest](t, world.ask("POST", "/api/folders/choose", map[string]string{}), http.StatusOK)
	if chosen.Folder != world.folder {
		t.Fatalf("chosen %q", chosen.Folder)
	}
}

func TestLocalRoutes(t *testing.T) {
	world := newLocalWorld(t, nil)
	testCases := []struct {
		target string
		status int
	}{
		{"http://localhost:3753/", http.StatusOK},
		{"http://localhost:3753/healthz", http.StatusOK},
		{"http://localhost:3753/licenses.txt", http.StatusOK},
		{"http://localhost:3753/api/status", http.StatusOK},
		{"http://localhost:3753/assets/app.js", http.StatusOK},
		{"http://localhost:3753/folder?path=/code", http.StatusOK},
		{"http://localhost:3753/l2beat/l2beat/pull/1", http.StatusOK},
		{"http://localhost:3753/l2beat/l2beat/pull/1/files", http.StatusOK},
		{"http://localhost:3753/l2beat/l2beat/issues/1", http.StatusNotFound},
		{"http://localhost:3753/l2beat/l2beat/compare/main...feature/blobs-page", http.StatusOK},
		{"http://localhost:3753/l2beat/l2beat/compare/main", http.StatusNotFound},
		{"http://localhost:3753/l2beat/l2beat/commit/9da73dfae06746bd429870df0e9ac7099ae248a0", http.StatusOK},
		{"http://localhost:3753/l2beat/l2beat/commit/", http.StatusNotFound},
		{"http://localhost:3753/api/repositories", http.StatusOK},
		{"http://localhost:3753/api/repositories/l2beat", http.StatusNotFound},
		{"http://localhost:3753/api/repositories/l2beat/l2beat/branches", http.StatusNotFound},
		{"http://localhost:3753/api/repositories/l2beat/../folders", http.StatusBadRequest},
		{"http://localhost:3753/api/pr/l2beat/l2beat/1", http.StatusNotFound},
		{"http://localhost:3753/api/changes/unknown", http.StatusNotFound},
		{"http://127.0.0.1:3753/", http.StatusOK},
		{"http://[::1]:3753/", http.StatusOK},
		{"http://LOCALHOST/", http.StatusOK},
		{"http://attacker.example:3753/api/status", http.StatusForbidden},
		{"http://localhost.attacker.example/", http.StatusForbidden},
	}
	for _, testCase := range testCases {
		request := httptest.NewRequest(http.MethodGet, testCase.target, nil)
		request.RemoteAddr = "[::1]:50000"
		response := httptest.NewRecorder()
		world.ServeHTTP(response, request)
		if response.Code != testCase.status {
			t.Errorf("GET %s = %d, want %d", testCase.target, response.Code, testCase.status)
		}
	}
}

func TestLocalPageCarriesMode(t *testing.T) {
	assets := testAssets()
	assets["index.html"].Data = []byte(`<meta name="treeglance-mode" content="{{MODE}}"><script src="/assets/app.js?v={{VERSION}}"></script>`)
	world := newLocalWorld(t, func(config *LocalConfig) { config.Assets = assets })
	if body := world.ask("GET", "/", nil).Body.String(); !strings.Contains(body, `content="local"`) {
		t.Fatalf("local page = %s", body)
	}
	web := newTestServer(t, testServerOptions{github: newFakeGitHub(t), assets: assets})
	if body := serve(web, http.MethodGet, "/", nil).Body.String(); !strings.Contains(body, `content="web"`) {
		t.Fatalf("web page = %s", body)
	}
}

// Methodology: every request here is one that a page of another website can
// make a browser send. None may reach a handler.
func TestLocalIgnoresOtherWebsites(t *testing.T) {
	world := newLocalWorld(t, nil)
	folder := LocalFolderRequest{Folder: world.folder}
	for name, headers := range map[string][]string{
		"fetched":    {"Sec-Fetch-Site", "cross-site", "Origin", "https://attacker.example"},
		"other port": {"Sec-Fetch-Site", "same-site", "Origin", "http://localhost:8000"},
		"old":        {"Origin", "https://attacker.example"},
		"sandboxed":  {"Origin", "null"},
	} {
		if response := world.ask("POST", "/api/folders/open", folder, headers...); response.Code != http.StatusForbidden {
			t.Errorf("%s: status %d", name, response.Code)
		}
	}
	// A form needs no permission to post, but cannot call its body JSON.
	if response := world.ask("POST", "/api/folders/open", folder, "Content-Type", "text/plain"); response.Code != http.StatusBadRequest {
		t.Errorf("a form: status %d", response.Code)
	}
	if world.opened.has(world.folder) {
		t.Fatal("another website opened a folder")
	}
	if response := world.ask("POST", "/api/folders/open", folder, "Sec-Fetch-Site", "same-origin", "Origin", "http://localhost:3753"); response.Code != http.StatusOK {
		t.Fatalf("its own page: status %d", response.Code)
	}
}

func TestLocalShowsOtherComputersOnlyWhatWasNamed(t *testing.T) {
	shown := pullKey(13157)
	world := newLocalWorld(t, func(config *LocalConfig) { config.Shown = &shown })
	remote := []string{"RemoteAddr", "192.168.1.9:50000"}
	home := world.ask("GET", "/", nil, remote...)
	if home.Code != http.StatusFound || home.Header().Get("Location") != "/l2beat/l2beat/pull/13157" {
		t.Fatalf("status %d to %q", home.Code, home.Header().Get("Location"))
	}
	answer[jobBody](t, world.ask("POST", "/api/changes", shown, remote...), http.StatusOK)
	answer[problemBody](t, world.ask("POST", "/api/changes", pullKey(1), remote...), http.StatusForbidden)
	for _, path := range []string{"/api/home", "/api/folders/open", "/api/folders/find", "/api/folders/choose", "/api/recent/remove", "/api/editor"} {
		method := "POST"
		if path == "/api/home" {
			method = "GET"
		}
		if response := world.ask(method, path, map[string]string{}, remote...); response.Code != http.StatusForbidden {
			t.Errorf("%s: status %d", path, response.Code)
		}
	}
	// The browser on this computer can be made to ask for another site: a name
	// that the site's owner points at this address.
	rebound := httptest.NewRequest("GET", "http://attacker.example:3753/api/home", nil)
	rebound.RemoteAddr = "127.0.0.1:50000"
	response := httptest.NewRecorder()
	newLocalWorld(t, func(config *LocalConfig) { config.Shown, config.AllowedHosts = &shown, nil }).ServeHTTP(response, rebound)
	if response.Code != http.StatusForbidden {
		t.Errorf("another name for this computer: status %d", response.Code)
	}
	private := newLocalWorld(t, nil)
	if response := private.ask("GET", "/", nil, remote...); response.Code != http.StatusForbidden {
		t.Fatalf("nothing named: status %d", response.Code)
	}
}

// Methodology: real connections, because the server asks the system about
// both ends of one. Only the system's answer is made up.
func TestLocalAnswersOnlyItsOwnAccount(t *testing.T) {
	testCases := []struct {
		name    string
		account string
		isKnown bool
		isLetIn bool
	}{
		{"its own", "501", true, true},
		{"somebody else's", "502", true, false},
		{"the administrator's", "0", true, true},
		{"nobody knows whose", "", false, true},
	}
	for _, testCase := range testCases {
		t.Run(testCase.name, func(t *testing.T) {
			var client, server string
			world := newLocalWorld(t, func(config *LocalConfig) {
				config.ClientAccount = func(from netip.AddrPort, to netip.AddrPort) (string, bool) {
					client, server = from.String(), to.String()
					return testCase.account, testCase.isKnown
				}
			})
			page := httptest.NewServer(world)
			defer page.Close()
			var dialed net.Conn
			browser := &http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, network string, address string) (net.Conn, error) {
				connection, err := new(net.Dialer).DialContext(ctx, network, address)
				dialed = connection
				return connection, err
			}}}
			defer browser.CloseIdleConnections()
			for path, isForAnyone := range map[string]bool{
				"/": false, "/folder?path=/code": false, "/l2beat/l2beat/pull/1": false, "/assets/app.js": false,
				"/api/home": false, "/api/status": true, "/healthz": true,
			} {
				response, err := browser.Get(page.URL + path)
				check(t, err)
				body, err := io.ReadAll(response.Body)
				check(t, err)
				response.Body.Close()
				want := http.StatusOK
				if !testCase.isLetIn && !isForAnyone {
					want = http.StatusForbidden
				}
				if response.StatusCode != want {
					t.Errorf("%s: status %d, want %d", path, response.StatusCode, want)
				}
				if want == http.StatusForbidden && !strings.Contains(string(body), "another account") {
					t.Errorf("%s does not say why: %s", path, body)
				}
			}
			if client != dialed.LocalAddr().String() || server != dialed.RemoteAddr().String() {
				t.Errorf("asked about %s to %s, not %s to %s", client, server, dialed.LocalAddr(), dialed.RemoteAddr())
			}
		})
	}
}

func TestPagePath(t *testing.T) {
	for want, key := range map[string]recent.Key{
		"/l2beat/l2beat/pull/7":                          pullKey(7),
		"/folder?path=/code/my+app%26b":                  {Folder: "/code/my app&b"},
		"/folder?base=origin/develop&path=C%3A%5Ccode":   {Folder: `C:\code`, Base: "origin/develop"},
		"/folder?base=release%231&path=/code/%E2%9C%93x": {Folder: "/code/✓x", Base: "release#1"},
		"/l2beat/l2beat/compare/main...feature/blobs":    {Comparison: &recent.Comparison{Owner: "l2beat", Repo: "l2beat", Base: "main", Head: "feature/blobs"}},
		"/l2beat/l2beat/compare/v1.0%231...50%25%3F":     {Comparison: &recent.Comparison{Owner: "l2beat", Repo: "l2beat", Base: "v1.0#1", Head: "50%?"}},
		"/l2beat/l2beat/commit/feature/blobs":            {Comparison: &recent.Comparison{Owner: "l2beat", Repo: "l2beat", Head: "feature/blobs"}},
	} {
		if got := PagePath(key); got != want {
			t.Errorf("PagePath = %s, want %s", got, want)
		}
	}
}
