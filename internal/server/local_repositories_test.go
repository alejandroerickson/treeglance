package server

import (
	"context"
	"errors"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"treeglance/internal/github"
	"treeglance/internal/localgit"
	"treeglance/internal/pullrequest"
	"treeglance/internal/recent"
)

const testBaseSHA = "9da73dfae06746bd429870df0e9ac7099ae248a0"

func comparisonKey(base string, head string) recent.Key {
	return recent.Key{Comparison: &recent.Comparison{Owner: "l2beat", Repo: "l2beat", Base: base, Head: head}}
}

func testSHA(t *testing.T, hexadecimal string) pullrequest.CommitSHA {
	t.Helper()
	sha, err := pullrequest.ParseCommitSHA(hexadecimal)
	check(t, err)
	return sha
}

// remembered puts a change on the list as if it had been read.
func (world *localWorld) remembered(t *testing.T, key recent.Key) {
	t.Helper()
	_, err := world.config.Recent.Add(recent.Entry{Key: key, OpenedAt: time.Unix(1, 0).UTC(), Preview: recent.NewPreview(pullrequest.Tree{}, nil)})
	check(t, err)
}

func TestComparisonPagePaths(t *testing.T) {
	sha := testBaseSHA
	testCases := map[string]*recent.Comparison{
		"/l2beat/l2beat/compare/main...blobs-page":                  {Owner: "l2beat", Repo: "l2beat", Base: "main", Head: "blobs-page"},
		"/l2beat/l2beat/compare/release/1.0...feature/a/b":          {Owner: "l2beat", Repo: "l2beat", Base: "release/1.0", Head: "feature/a/b"},
		"/l2beat/l2beat/compare/v1.0%231...50%25%3F":                {Owner: "l2beat", Repo: "l2beat", Base: "v1.0#1", Head: "50%?"},
		"/l2beat/l2beat/compare/release%2F1.0...main":               {Owner: "l2beat", Repo: "l2beat", Base: "release/1.0", Head: "main"},
		"/l2beat/l2beat/compare/" + sha + "..." + sha[:7]:           {Owner: "l2beat", Repo: "l2beat", Base: sha, Head: sha[:7]},
		"/l2beat/l2beat/commit/" + sha:                              {Owner: "l2beat", Repo: "l2beat", Head: sha},
		"/l2beat/l2beat/commit/feature/blobs":                       {Owner: "l2beat", Repo: "l2beat", Head: "feature/blobs"},
		"/l2beat/l2beat/compare/main":                               nil,
		"/l2beat/l2beat/compare/main..blobs-page":                   nil,
		"/l2beat/l2beat/compare/...blobs-page":                      nil,
		"/l2beat/l2beat/compare/main...":                            nil,
		"/l2beat/l2beat/compare/main...a...b":                       nil,
		"/l2beat/l2beat/compare/main...two%20words":                 nil,
		"/l2beat/l2beat/compare/main...line%0Abreak":                nil,
		"/l2beat/l2beat/compare/-x...main":                          nil,
		"/l2beat/l2beat/compare/main...%zz":                         nil,
		"/l2beat/l2beat/compare/main..." + strings.Repeat("a", 256): nil,
		"/l2beat/l2beat/commit/":                                    nil,
		"/l2beat/l2beat/commit":                                     nil,
		"/l2beat/l2beat/commits/main":                               nil,
		"/l2beat%2Fl2beat/x/compare/main...topic":                   nil,
		"/-l2beat/l2beat/compare/main...topic":                      nil,
		"/l2beat/../compare/main...topic":                           nil,
		"/compare/main...topic":                                     nil,
	}
	for path, want := range testCases {
		got, isComparison := parseComparisonPagePath(path)
		if isComparison != (want != nil) || (want != nil && got != *want) {
			t.Errorf("%s: %+v, %v; want %+v", path, got, isComparison, want)
		}
		// The address that is written for a comparison is read as the same one.
		if want != nil {
			if again, _ := parseComparisonPagePath(PagePath(recent.Key{Comparison: want})); again != *want {
				t.Errorf("%s: written as %s, read as %+v", path, PagePath(recent.Key{Comparison: want}), again)
			}
		}
	}
	// The website has pull requests only.
	web := newTestServer(t, testServerOptions{github: newFakeGitHub(t)})
	if response := serve(web, http.MethodGet, "/l2beat/l2beat/compare/main...blobs-page", nil); response.Code != http.StatusNotFound {
		t.Fatalf("on the website: status %d", response.Code)
	}
}

type comparisonBody struct {
	Version    int `json:"version"`
	Comparison struct {
		Owner        string `json:"owner"`
		Repo         string `json:"repo"`
		URL          string `json:"url"`
		BaseRef      string `json:"baseRef"`
		HeadRef      string `json:"headRef"`
		BaseSHA      string `json:"baseSha"`
		HeadSHA      string `json:"headSha"`
		Title        string `json:"title"`
		AheadBy      int64  `json:"aheadBy"`
		BehindBy     int64  `json:"behindBy"`
		Swapped      bool   `json:"swapped"`
		Additions    int64  `json:"additions"`
		ChangedFiles int64  `json:"changedFiles"`
	} `json:"comparison"`
	Tree struct {
		Names []string `json:"names"`
	} `json:"tree"`
}

func TestLocalReadsAComparison(t *testing.T) {
	world := newLocalWorld(t, nil)
	pull := world.pulls.fake.pull
	world.repositories.tree = world.pulls.fake.tree
	world.repositories.comparison = pullrequest.Comparison{
		Repository: pull.Repository, URL: "https://github.com/L2Beat/l2beat/compare/blobs-page...main", BaseRef: "blobs-page", HeadRef: "main",
		BaseSHA: testSHA(t, testBaseSHA), HeadSHA: pull.HeadSHA, Title: "Blobs page", AheadBy: 41, BehindBy: 0, Swapped: true, Files: pull.Files,
	}
	// Asked the way that shows nothing, so it comes back the other way around.
	asked := comparisonKey("main", "blobs-page")
	started := answer[jobBody](t, world.ask("POST", "/api/changes", asked), http.StatusOK)
	if stage := world.jobs.get(started.ID).progress.read().Stage; stage == "" {
		t.Fatal("a comparison starts in no stage")
	}
	body := answer[comparisonBody](t, world.read(t, asked), http.StatusOK)
	compared := body.Comparison
	if body.Version != 1 || compared.Owner != "L2Beat" || compared.Repo != "l2beat" || compared.BaseRef != "blobs-page" || compared.HeadRef != "main" ||
		compared.BaseSHA != testBaseSHA || compared.HeadSHA != testHeadSHA || compared.Title != "Blobs page" || compared.AheadBy != 41 || !compared.Swapped ||
		compared.Additions != 40 || compared.ChangedFiles != 1 || !strings.HasSuffix(compared.URL, "/compare/blobs-page...main") || !slices.Contains(body.Tree.Names, "index.ts") {
		t.Fatalf("body = %+v", body)
	}
	// On the list it is as it is shown, in GitHub's casing, once: asked the
	// other way around, it would replace this entry.
	home := answer[homeResponse](t, world.ask("GET", "/api/home", nil), http.StatusOK)
	if len(home.Recent) != 1 || *home.Recent[0].Comparison != (recent.Comparison{Owner: "L2Beat", Repo: "l2beat", Base: "blobs-page", Head: "main"}) ||
		home.Recent[0].Title != "main compared with blobs-page" || home.Recent[0].Place != "" || home.Recent[0].ChangedFiles != 1 ||
		!slices.Contains(home.Recent[0].Preview.Names, "index.ts") {
		t.Fatalf("home = %+v", home.Recent)
	}

	// One commit by itself goes by its own title.
	world.repositories.comparison.Swapped, world.repositories.comparison.HeadRef, world.repositories.comparison.BaseRef = false, testHeadSHA, testBaseSHA
	answer[comparisonBody](t, world.read(t, comparisonKey("", testHeadSHA)), http.StatusOK)
	home = answer[homeResponse](t, world.ask("GET", "/api/home", nil), http.StatusOK)
	if len(home.Recent) != 2 || home.Recent[0].Title != "Blobs page" || home.Recent[0].Comparison.Base != "" {
		t.Fatalf("home = %+v", home.Recent)
	}

	// Off the list, what was fetched for it is freed.
	answer[struct{}](t, world.ask("POST", "/api/recent/remove", home.Recent[1].Key), http.StatusNoContent)
	if forgotten := <-world.repositories.forgotten; forgotten != "L2Beat/l2beat blobs-page...main" {
		t.Fatalf("freed %s", forgotten)
	}

	world.repositories.err = &Problem{Code: "nothing_to_compare", Status: http.StatusConflict, Title: "main and v1 are the same commit.", Advice: "Choose two that differ."}
	if problem := answer[problemBody](t, world.read(t, comparisonKey("main", "v1")), http.StatusConflict); problem.Error != "nothing_to_compare" || problem.Advice == "" {
		t.Fatalf("the same commit: %+v", problem)
	}
	world.repositories.err = github.ErrUpstream
	if problem := answer[problemBody](t, world.read(t, comparisonKey("main", "v1")), http.StatusBadGateway); problem.Error != "github_error" {
		t.Fatalf("GitHub failed: %+v", problem)
	}
	if home := answer[homeResponse](t, world.ask("GET", "/api/home", nil), http.StatusOK); len(home.Recent) != 1 {
		t.Fatalf("what failed is on the list: %+v", home.Recent)
	}
}

func TestLocalTakesOnlyComparisonsThatAnAddressCanCarry(t *testing.T) {
	world := newLocalWorld(t, nil)
	world.repositories.contents.Repository = world.pulls.fake.pull.Repository
	pull := pullKey(1).PullRequest
	for name, key := range map[string]recent.Key{
		"no head":          comparisonKey("main", ""),
		"two dots":         comparisonKey("main", "a..b"),
		"a space":          comparisonKey("my branch", "main"),
		"an option":        comparisonKey("main", "--upload-pack=x"),
		"a line break":     comparisonKey("main\n", "topic"),
		"too long":         comparisonKey(strings.Repeat("a", 256), "main"),
		"no repository":    {Comparison: &recent.Comparison{Owner: "l2beat", Repo: "..", Base: "main", Head: "topic"}},
		"two changes":      {Comparison: comparisonKey("main", "topic").Comparison, PullRequest: pull},
		"a folder as well": {Comparison: comparisonKey("main", "topic").Comparison, Folder: world.folder},
		"nothing":          {},
		"a base by itself": {Base: "main"},
	} {
		if problem := answer[problemBody](t, world.ask("POST", "/api/changes", key), http.StatusBadRequest); problem.Error != "bad_request" {
			t.Errorf("%s: %+v", name, problem)
		}
	}
	// Only the change that was named on the command line is for other computers.
	remote := []string{"RemoteAddr", "192.168.1.9:50000"}
	answer[problemBody](t, world.ask("POST", "/api/changes", comparisonKey("main", "topic"), remote...), http.StatusForbidden)
	for _, path := range []string{"/api/repositories", "/api/account/repositories", "/api/repositories/l2beat/l2beat", "/api/repositories/l2beat/l2beat/folders"} {
		if response := world.ask("GET", path, nil, remote...); response.Code != http.StatusForbidden {
			t.Errorf("%s from another computer: status %d", path, response.Code)
		}
		if response := world.ask("GET", path, nil, "Sec-Fetch-Site", "cross-site", "Origin", "https://attacker.example"); response.Code != http.StatusForbidden {
			t.Errorf("%s from another website: status %d", path, response.Code)
		}
		if response := world.ask("POST", path, map[string]string{}); response.Code != http.StatusNotFound {
			t.Errorf("POST %s: status %d", path, response.Code)
		}
		if response := world.ask("GET", path, nil); response.Code != http.StatusOK || response.Header().Get("Cache-Control") != "no-store" ||
			response.Header().Get("Content-Type") != "application/json" {
			t.Errorf("%s: status %d, headers %v", path, response.Code, response.Header())
		}
	}
}

func TestParseOrigin(t *testing.T) {
	testCases := map[string]string{
		"https://github.com/l2beat/l2beat":             "l2beat/l2beat",
		"https://github.com/l2beat/l2beat.git":         "l2beat/l2beat",
		"https://GitHub.com/L2Beat/l2beat.git/":        "L2Beat/l2beat",
		"HTTPS://github.com/withastro/astro":           "withastro/astro",
		"https://someone@github.com/l2beat/l2beat.git": "l2beat/l2beat",
		"git@github.com:l2beat/l2beat.git":             "l2beat/l2beat",
		"git@GITHUB.COM:l2beat/l2beat":                 "l2beat/l2beat",
		"ssh://git@github.com/l2beat/l2beat.git":       "l2beat/l2beat",
		"ssh://git@github.com:22/l2beat/l2beat":        "l2beat/l2beat",
		"https://github.com/l2beat/my.repo.git":        "l2beat/my.repo",
		"https://gitlab.com/l2beat/l2beat.git":         "",
		"https://github.com.attacker.example/a/b":      "",
		"https://example.com/github.com/a/b":           "",
		"git@gitlab.com:l2beat/l2beat.git":             "",
		"git@github.com.attacker.example:a/b.git":      "",
		"ssh://git@example.com/l2beat/l2beat.git":      "",
		"http://github.com/l2beat/l2beat":              "",
		"https://github.com/l2beat":                    "",
		"https://github.com/l2beat/l2beat/extra":       "",
		"https://github.com/l2beat/..":                 "",
		"git@github.com:l2beat":                        "",
		"/code/l2beat":                                 "",
		"../l2beat.git":                                "",
		"file:///code/github.com/l2beat/l2beat":        "",
		"":                                             "",
	}
	for origin, want := range testCases {
		got := ""
		if repository, isOnGitHub := parseOrigin(origin); isOnGitHub {
			got = repository.String()
		}
		if got != want {
			t.Errorf("parseOrigin(%q) = %q, want %q", origin, got, want)
		}
	}
}

func TestLocalListsTheRepositoriesItKnows(t *testing.T) {
	folders := map[string]*fakeFolder{
		"/code/astro":       {origin: "git@github.com:WITHASTRO/astro.git"},
		"/code/astro-two":   {origin: "https://github.com/withastro/astro"},
		"/code/l2beat":      {origin: "ssh://git@github.com/l2beat/L2BEAT.git"},
		"/code/elsewhere":   {origin: "https://gitlab.com/l2beat/l2beat.git"},
		"/code/no-remote":   {origin: ""},
		"/code/cli":         {origin: "https://github.com/cli/cli.git"},
		"/code/not-plugged": nil,
	}
	world := newLocalWorld(t, func(config *LocalConfig) {
		config.OpenFolder = func(_ context.Context, directory string, _ string) (LocalFolder, error) {
			if folder := folders[directory]; folder != nil {
				folder.snapshot.Root = directory
				return folder, nil
			}
			return nil, localgit.ErrNotRepository
		}
	})
	type listing struct {
		Repositories []knownRepository `json:"repositories"`
		Folders      []localFolder     `json:"folders"`
	}
	if listed := answer[listing](t, world.ask("GET", "/api/repositories", nil), http.StatusOK); listed.Repositories == nil || len(listed.Repositories) != 0 ||
		listed.Folders == nil || len(listed.Folders) != 0 {
		t.Fatalf("nothing was opened: %+v", listed)
	}
	// Oldest first, as they were opened.
	world.remembered(t, recent.Key{Folder: "/code/cli"})
	world.remembered(t, recent.Key{Folder: "/code/not-plugged"})
	world.remembered(t, recent.Key{Folder: "/code/no-remote"})
	world.remembered(t, recent.Key{Folder: "/code/elsewhere"})
	world.remembered(t, recent.Key{Folder: "/code/l2beat"})
	world.remembered(t, recent.Key{Folder: "/code/astro-two"})
	world.remembered(t, recent.Key{PullRequest: &recent.PullRequest{Owner: "L2Beat", Repo: "l2beat", Number: 7}})
	world.remembered(t, recent.Key{Comparison: &recent.Comparison{Owner: "denoland", Repo: "deno", Base: "main", Head: "v2"}})
	world.remembered(t, recent.Key{Folder: "/code/astro", Base: "origin/next"})
	world.remembered(t, recent.Key{Folder: "/code/astro"})
	want := []knownRepository{
		// Two entries of one folder are one folder, and a second checkout is another.
		{Owner: "WITHASTRO", Repo: "astro", Folders: 2},
		{Owner: "denoland", Repo: "deno", Folders: 0},
		// Whatever the casing it is one repository, and GitHub's own casing wins.
		{Owner: "L2Beat", Repo: "l2beat", Folders: 1},
		{Owner: "cli", Repo: "cli", Folders: 1},
	}
	listed := answer[listing](t, world.ask("GET", "/api/repositories", nil), http.StatusOK)
	if !reflect.DeepEqual(listed.Repositories, want) {
		t.Fatalf("repositories = %+v\nwant %+v", listed.Repositories, want)
	}
	// The folders that git reads and that are nowhere on GitHub are on this computer only: the one opened most recently
	// first. One that cannot be read now is in neither list.
	if !reflect.DeepEqual(listed.Folders, []localFolder{{Folder: "/code/elsewhere", Place: "~/elsewhere"}, {Folder: "/code/no-remote", Place: "~/no-remote"}}) {
		t.Fatalf("folders = %+v", listed.Folders)
	}
	// Asked again, git is not: a folder's origin is remembered.
	answer[listing](t, world.ask("GET", "/api/repositories", nil), http.StatusOK)
	for path, folder := range folders {
		if folder != nil && folder.originCalls.Load() != 1 {
			t.Errorf("%s was asked for its origin %d times", path, folder.originCalls.Load())
		}
	}
	// One that was not there is asked about again, and is there once it is back.
	folders["/code/not-plugged"] = &fakeFolder{origin: "https://github.com/cli/cli"}
	listed = answer[listing](t, world.ask("GET", "/api/repositories", nil), http.StatusOK)
	if listed.Repositories[3] != (knownRepository{Owner: "cli", Repo: "cli", Folders: 2}) {
		t.Fatalf("repositories = %+v", listed.Repositories)
	}
}

func TestLocalKeepsARepositoryThatWasLookedAt(t *testing.T) {
	world := newLocalWorld(t, nil)
	type listing struct {
		Repositories []knownRepository `json:"repositories"`
	}
	list := func() []knownRepository {
		t.Helper()
		return answer[listing](t, world.ask("GET", "/api/repositories", nil), http.StatusOK).Repositories
	}
	astro, err := pullrequest.ParseRepository("withastro", "astro")
	check(t, err)

	// One that GitHub does not answer for is not kept: a name with a slip in it stays off the list.
	world.repositories.err = github.ErrNotFound
	world.ask("GET", "/api/repositories/withastr/astro", nil)
	if listed := list(); len(listed) != 0 {
		t.Fatalf("repositories = %+v, want none", listed)
	}

	// One that it answers for is kept, as GitHub spells it, though no change of it was opened.
	world.repositories.err = nil
	world.repositories.contents = github.RepositoryContents{Repository: astro}
	answer[map[string]any](t, world.ask("GET", "/api/repositories/WithAstro/ASTRO", nil), http.StatusOK)
	answer[map[string]any](t, world.ask("GET", "/api/repositories/withastro/astro", nil), http.StatusOK)
	if listed := list(); !reflect.DeepEqual(listed, []knownRepository{{Owner: "withastro", Repo: "astro"}}) {
		t.Fatalf("repositories = %+v", listed)
	}

	// The one used last is first. What was opened long ago comes after what was looked at now,
	// and a change of the same repository does not list it twice.
	world.remembered(t, recent.Key{PullRequest: &recent.PullRequest{Owner: "cli", Repo: "cli", Number: 7}})
	world.remembered(t, recent.Key{PullRequest: &recent.PullRequest{Owner: "withastro", Repo: "astro", Number: 9}})
	if listed := list(); !reflect.DeepEqual(listed, []knownRepository{{Owner: "withastro", Repo: "astro"}, {Owner: "cli", Repo: "cli"}}) {
		t.Fatalf("repositories = %+v", listed)
	}
	_, err = world.config.Recent.Add(recent.Entry{
		Key: recent.Key{PullRequest: &recent.PullRequest{Owner: "cli", Repo: "cli", Number: 8}}, OpenedAt: time.Now().Add(time.Hour),
		Preview: recent.NewPreview(pullrequest.Tree{}, nil),
	})
	check(t, err)
	if listed := list(); !reflect.DeepEqual(listed, []knownRepository{{Owner: "cli", Repo: "cli"}, {Owner: "withastro", Repo: "astro"}}) {
		t.Fatalf("repositories = %+v", listed)
	}
}

func TestLocalListsTheRepositoriesOfTheAccount(t *testing.T) {
	world := newLocalWorld(t, nil)
	hello, err := pullrequest.ParseRepository("octocat", "Hello-World")
	check(t, err)
	plans, err := pullrequest.ParseRepository("octo-org", "secret.plans")
	check(t, err)
	world.repositories.account = github.AccountRepositories{
		Login: "octocat", Total: 342,
		Repositories: []github.AccountRepository{
			{Repository: hello, PushedAt: time.Date(2026, 12, 30, 8, 11, 1, 0, time.FixedZone("CET", 3600)), Description: "My first repository", OpenPulls: 12},
			{Repository: plans, IsPrivate: true, IsFork: true, IsArchived: true},
		},
	}
	got := answer[map[string]any](t, world.ask("GET", "/api/account/repositories", nil), http.StatusOK)
	want := map[string]any{
		"login": "octocat", "total": 342.0,
		"repositories": []any{
			map[string]any{"owner": "octocat", "repo": "Hello-World", "isPrivate": false, "isFork": false, "isArchived": false,
				"pushedAt": "2026-12-30T07:11:01Z", "description": "My first repository", "openPulls": 12.0},
			// One that nothing was pushed to has no time.
			map[string]any{"owner": "octo-org", "repo": "secret.plans", "isPrivate": true, "isFork": true, "isArchived": true, "pushedAt": "", "description": "", "openPulls": 0.0},
		},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("account = %v\nwant %v", got, want)
	}
	// Choosing from the list keeps nothing: only a repository that was looked at is kept.
	listed := answer[struct {
		Repositories []knownRepository `json:"repositories"`
	}](t, world.ask("GET", "/api/repositories", nil), http.StatusOK)
	if len(listed.Repositories) != 0 {
		t.Fatalf("repositories = %+v, want none", listed.Repositories)
	}

	// An account without repositories has a list with nothing in it.
	world.repositories.account = github.AccountRepositories{Login: "octocat"}
	empty := answer[map[string]any](t, world.ask("GET", "/api/account/repositories", nil), http.StatusOK)
	if items, isList := empty["repositories"].([]any); !isList || len(items) != 0 || empty["total"] != 0.0 {
		t.Fatalf("empty = %v", empty)
	}

	world.repositories.err = &Problem{Code: "no_login", Status: http.StatusUnauthorized, Title: "Tree Glance has no GitHub login to use.", Advice: "Run `gh auth login`."}
	if problem := answer[problemBody](t, world.ask("GET", "/api/account/repositories", nil), http.StatusUnauthorized); problem.Error != "no_login" {
		t.Fatalf("no login: %+v", problem)
	}
	world.repositories.err = github.ErrUpstream
	if problem := answer[problemBody](t, world.ask("GET", "/api/account/repositories", nil), http.StatusBadGateway); problem.Error != "github_error" {
		t.Fatalf("GitHub fails: %+v", problem)
	}
}

func TestLocalSaysWhatARepositoryHolds(t *testing.T) {
	world := newLocalWorld(t, nil)
	repository, err := pullrequest.ParseRepository("L2Beat", "l2beat")
	check(t, err)
	at := func(day int) time.Time { return time.Date(2026, 10, day, 13, 0, 0, 0, time.FixedZone("CEST", 7200)) }
	sha := testSHA(t, testHeadSHA)
	world.repositories.contents = github.RepositoryContents{
		Repository: repository, DefaultBranch: "main", Login: "monalisa",
		Totals: github.RepositoryTotals{OpenPulls: 204, DonePulls: 9000, Branches: 6, Tags: 2, Commits: 17450},
		Pulls: []github.RepositoryPull{{
			Number: 13157, Title: "Blobs page", State: pullrequest.StateOpen, IsDraft: true, BaseRef: "main", HeadRef: "blobs-page",
			HasCounts: true, Additions: 10859, Deletions: 109, ChangedFiles: 95, UpdatedAt: at(12), Author: "ines-b", AsksReview: true,
		}},
		Branches: []github.RepositoryBranch{
			{Name: "a-old", SHA: sha, CommittedAt: at(1), Subject: "old"},
			{Name: "blobs-page", SHA: sha, CommittedAt: at(12), Subject: "Blobs", Pull: &github.BranchPull{Number: 13157, State: pullrequest.StateOpen, BaseRef: "main"}},
			{Name: "closed", SHA: sha, CommittedAt: at(5), Subject: "given up", Pull: &github.BranchPull{Number: 9, State: pullrequest.StateClosed, BaseRef: "develop"}},
			{Name: "main", SHA: sha, CommittedAt: at(20), Subject: "newest"},
			{Name: "merged-one", SHA: sha, CommittedAt: at(19), Pull: &github.BranchPull{Number: 8, State: pullrequest.StateMerged, BaseRef: "main"}},
			{Name: "merged-two", SHA: sha, CommittedAt: at(18), Pull: &github.BranchPull{Number: 7, State: pullrequest.StateMerged, BaseRef: "main"}},
		},
		Tags:    []github.RepositoryTag{{Name: "v1.1.0", SHA: sha, CommittedAt: at(2)}, {Name: "v1.2.0", SHA: sha, CommittedAt: at(9)}},
		Commits: []github.RepositoryCommit{{SHA: sha, Subject: "newest", CommittedAt: at(20), Pull: 13100}, {SHA: sha, Subject: "by hand", CommittedAt: at(19)}},
	}
	got := answer[map[string]any](t, world.ask("GET", "/api/repositories/l2beat/l2beat", nil), http.StatusOK)
	want := map[string]any{
		"owner": "L2Beat", "repo": "l2beat", "defaultBranch": "main", "login": "monalisa", "branchesRead": 6.0,
		"totals": map[string]any{"pullsOpen": 204.0, "pullsDone": 9000.0, "branches": 6.0, "tags": 2.0, "commits": 17450.0},
		"pulls": []any{map[string]any{
			"number": 13157.0, "title": "Blobs page", "state": "open", "isDraft": true, "baseRef": "main", "headRef": "blobs-page",
			"hasCounts": true, "additions": 10859.0, "deletions": 109.0, "changedFiles": 95.0, "updatedAt": "2026-10-12T11:00:00Z",
			"author": "ines-b", "isOwn": false, "asksReview": true,
		}},
		// Newest commit first, without the default branch and the two that were merged.
		"branches": []any{
			map[string]any{"name": "blobs-page", "sha": testHeadSHA, "committedAt": "2026-10-12T11:00:00Z", "subject": "Blobs",
				"pull": map[string]any{"number": 13157.0, "state": "open", "baseRef": "main"}},
			map[string]any{"name": "closed", "sha": testHeadSHA, "committedAt": "2026-10-05T11:00:00Z", "subject": "given up",
				"pull": map[string]any{"number": 9.0, "state": "closed", "baseRef": "develop"}},
			map[string]any{"name": "a-old", "sha": testHeadSHA, "committedAt": "2026-10-01T11:00:00Z", "subject": "old", "pull": nil},
		},
		"branchesMerged": 2.0,
		"tags": []any{
			map[string]any{"name": "v1.2.0", "sha": testHeadSHA, "committedAt": "2026-10-09T11:00:00Z"},
			map[string]any{"name": "v1.1.0", "sha": testHeadSHA, "committedAt": "2026-10-02T11:00:00Z"},
		},
		"commits": []any{
			map[string]any{"sha": testHeadSHA, "subject": "newest", "committedAt": "2026-10-20T11:00:00Z", "pull": 13100.0},
			map[string]any{"sha": testHeadSHA, "subject": "by hand", "committedAt": "2026-10-19T11:00:00Z", "pull": 0.0},
		},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("repository = %v\nwant %v", got, want)
	}

	// An empty repository has lists, with nothing in them.
	world.repositories.contents = github.RepositoryContents{Repository: repository}
	empty := answer[map[string]any](t, world.ask("GET", "/api/repositories/l2beat/l2beat", nil), http.StatusOK)
	for _, list := range []string{"pulls", "branches", "tags", "commits"} {
		if items, isList := empty[list].([]any); !isList || len(items) != 0 {
			t.Errorf("%s = %v, want an empty list", list, empty[list])
		}
	}
	if empty["defaultBranch"] != "" || empty["branchesMerged"] != 0.0 {
		t.Fatalf("empty = %v", empty)
	}

	failures := map[string]struct {
		err    error
		status int
		code   string
	}{
		"no login":     {&Problem{Code: "no_login", Status: http.StatusUnauthorized, Title: "Tree Glance has no GitHub login to use.", Advice: "Run `gh auth login`."}, http.StatusUnauthorized, "no_login"},
		"no access":    {&Problem{Code: "not_found", Status: http.StatusNotFound, Title: "octocat can't read l2beat/l2beat.", Advice: "It is private."}, http.StatusNotFound, "not_found"},
		"rate limited": {&github.RateLimitError{RetryAfterSeconds: 300}, http.StatusBadGateway, "github_error"},
		"held back":    {&github.RateLimitError{RetryAfterSeconds: 30, HeldBack: true}, http.StatusBadGateway, "github_error"},
		"GitHub fails": {github.ErrUpstream, http.StatusBadGateway, "github_error"},
		"anything":     {errors.New("exec: gh: not found"), http.StatusInternalServerError, "local_error"},
	}
	for name, failure := range failures {
		world.repositories.err = failure.err
		problem := answer[problemBody](t, world.ask("GET", "/api/repositories/l2beat/l2beat", nil), failure.status)
		if problem.Error != failure.code || problem.Message == "" || problem.Advice == "" {
			t.Errorf("%s: %+v", name, problem)
		}
	}
	if problem := answer[problemBody](t, world.ask("GET", "/api/repositories/-l2beat/l2beat", nil), http.StatusBadRequest); problem.Error != "bad_request" {
		t.Fatalf("not a repository: %+v", problem)
	}
}

// gitIn runs git as a test's own, with settings of its own, at a set time.
// Methodology: what was opened is made up, a repository and a folder are taken
// off through the server as the page does it, and the list is read back after
// each step.
func TestLocalTakesARepositoryOffUntilItIsUsedAgain(t *testing.T) {
	folders := map[string]*fakeFolder{"/code/notes": {origin: ""}, "/code/cli": {origin: "https://github.com/cli/cli.git"}}
	world := newLocalWorld(t, func(config *LocalConfig) {
		config.OpenFolder = func(_ context.Context, directory string, _ string) (LocalFolder, error) {
			if folder := folders[directory]; folder != nil {
				folder.snapshot.Root = directory
				return folder, nil
			}
			return nil, localgit.ErrNotRepository
		}
	})
	type listing struct {
		Repositories []knownRepository `json:"repositories"`
		Folders      []localFolder     `json:"folders"`
	}
	names := func() string {
		t.Helper()
		listed := answer[listing](t, world.ask("GET", "/api/repositories", nil), http.StatusOK)
		said := make([]string, 0, len(listed.Repositories)+len(listed.Folders))
		for _, repository := range listed.Repositories {
			said = append(said, repository.Owner+"/"+repository.Repo)
		}
		for _, folder := range listed.Folders {
			said = append(said, folder.Folder)
		}
		return strings.Join(said, " ")
	}
	astro, err := pullrequest.ParseRepository("withastro", "astro")
	check(t, err)
	world.repositories.contents = github.RepositoryContents{Repository: astro}
	answer[map[string]any](t, world.ask("GET", "/api/repositories/withastro/astro", nil), http.StatusOK)
	world.remembered(t, recent.Key{PullRequest: &recent.PullRequest{Owner: "withastro", Repo: "astro", Number: 9}})
	world.remembered(t, recent.Key{Folder: "/code/cli"})
	world.remembered(t, recent.Key{Folder: "/code/notes"})
	// The repository whose lists were read now comes before the one whose folder was opened long ago.
	if said := names(); said != "withastro/astro cli/cli /code/notes" {
		t.Fatalf("before: %s", said)
	}
	// The first look at the list frees what is no longer used, and is told what to keep: the repositories of the changes.
	select {
	case kept := <-world.repositories.swept:
		if len(kept) != 1 || kept[0].String() != "withastro/astro" {
			t.Fatalf("the sweep keeps %v", kept)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("nothing was swept")
	}

	// Taken off, spelled another way: it leaves the list, what was fetched of it is freed, and its change stays in Recent.
	if response := world.ask("POST", "/api/known/remove", map[string]string{"owner": "WithAstro", "repo": "ASTRO"}); response.Code != http.StatusNoContent {
		t.Fatalf("taking off answered %d", response.Code)
	}
	if said := names(); said != "cli/cli /code/notes" {
		t.Fatalf("after taking astro off: %s", said)
	}
	select {
	case freed := <-world.repositories.forgotten:
		if freed != "all of WithAstro/ASTRO" {
			t.Fatalf("freed %q", freed)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("nothing was freed")
	}
	if entries, err := world.config.Recent.List(); err != nil || len(entries) != 3 {
		t.Fatalf("%d entries, error %v: taking a repository off leaves what was opened", len(entries), err)
	}

	// A repository with a folder, and a folder that is on this computer only, go the same way.
	world.ask("POST", "/api/known/remove", map[string]string{"owner": "cli", "repo": "cli"})
	world.ask("POST", "/api/known/remove", map[string]string{"folder": "/code/notes"})
	if said := names(); said != "" {
		t.Fatalf("after taking all off: %s", said)
	}

	// Used again, each is back: a change of it opened, its lists read, the folder opened.
	_, err = world.config.Recent.Add(recent.Entry{
		Key: recent.Key{PullRequest: &recent.PullRequest{Owner: "withastro", Repo: "astro", Number: 9}}, OpenedAt: time.Now().Add(time.Minute),
		Preview: recent.NewPreview(pullrequest.Tree{}, nil),
	})
	check(t, err)
	if said := names(); said != "withastro/astro" {
		t.Fatalf("after opening a change of astro: %s", said)
	}
	_, err = world.config.Recent.Add(recent.Entry{Key: recent.Key{Folder: "/code/notes"}, OpenedAt: time.Now().Add(2 * time.Minute), Preview: recent.NewPreview(pullrequest.Tree{}, nil)})
	check(t, err)
	if said := names(); said != "withastro/astro /code/notes" {
		t.Fatalf("after opening the folder: %s", said)
	}

	for name, body := range map[string]map[string]string{
		"no name": {}, "not a repository": {"owner": "-", "repo": "x"}, "both": {"owner": "cli", "repo": "cli", "folder": "/code/cli"},
	} {
		if response := world.ask("POST", "/api/known/remove", body); response.Code != http.StatusBadRequest {
			t.Errorf("%s: answered %d", name, response.Code)
		}
	}
}

func TestLocalSaysWhatWaitsForTheLogin(t *testing.T) {
	world := newLocalWorld(t, nil)
	atlas, err := pullrequest.ParseRepository("Northwind", "atlas")
	check(t, err)
	world.repositories.forYou = LocalForYou{
		Source: "gh",
		ForYou: github.ForYou{
			Login: "monalisa", Searched: true, ReviewTotal: 41, OwnTotal: 0, Own: []github.ForYouPull{},
			Review: []github.ForYouPull{{
				Repository: atlas, Number: 468, Title: "Remove the old importer", BaseRef: "main", HeadRef: "drop-importer", Additions: 12, Deletions: 6940,
				ChangedFiles: 57, UpdatedAt: time.Date(2026, 12, 29, 21, 28, 11, 0, time.FixedZone("CET", 3600)), Author: "ines-b",
			}},
		},
	}
	got := answer[map[string]any](t, world.ask("GET", "/api/for-you", nil), http.StatusOK)
	want := map[string]any{
		"login": "monalisa", "source": "gh", "searched": true, "reviewTotal": 41.0, "ownTotal": 0.0, "own": []any{},
		"review": []any{map[string]any{
			"owner": "Northwind", "repo": "atlas", "number": 468.0, "title": "Remove the old importer", "isDraft": false, "baseRef": "main",
			"headRef": "drop-importer", "additions": 12.0, "deletions": 6940.0, "changedFiles": 57.0, "updatedAt": "2026-12-29T20:28:11Z", "author": "ines-b",
		}},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("for you = %v\nwant %v", got, want)
	}
	world.repositories.err = &Problem{Code: "no_login", Status: http.StatusUnauthorized, Title: "Tree Glance has no GitHub login to use.", Advice: "Run `gh auth login`."}
	if problem := answer[problemBody](t, world.ask("GET", "/api/for-you", nil), http.StatusUnauthorized); problem.Error != "no_login" {
		t.Fatalf("no login: %+v", problem)
	}
}

func gitIn(t *testing.T, root string, day int, arguments ...string) {
	t.Helper()
	when := time.Date(2026, 10, day, 13, 0, 0, 0, time.UTC).Format(time.RFC3339)
	command := exec.Command("git", append([]string{"-C", root, "-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false"}, arguments...)...)
	command.Env = append(os.Environ(), "GIT_CONFIG_GLOBAL="+os.DevNull, "GIT_CONFIG_NOSYSTEM=1", "GIT_COMMITTER_DATE="+when, "GIT_AUTHOR_DATE="+when)
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v\n%s", arguments, err, output)
	}
}

func newCheckout(t *testing.T, origin string, day int) string {
	t.Helper()
	// As git names it: the temporary folder is behind a link on some systems.
	root, err := filepath.EvalSymlinks(t.TempDir())
	check(t, err)
	gitIn(t, root, day, "init", "-q", "-b", "main")
	if origin != "" {
		gitIn(t, root, day, "remote", "add", "origin", origin)
	}
	check(t, os.WriteFile(filepath.Join(root, "a.txt"), []byte("a\n"), 0o600))
	gitIn(t, root, day, "add", ".")
	gitIn(t, root, day, "commit", "-q", "-m", "base")
	return root
}

// Methodology: real checkouts, read by the real git, because the answer is
// about what git says of them. Only the list of what was opened is made up.
func TestLocalListsTheFoldersOfARepository(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	// Git answers with the address it would use, after the person's own rewriting.
	t.Setenv("GIT_CONFIG_GLOBAL", os.DevNull)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	world := newLocalWorld(t, func(config *LocalConfig) {
		config.OpenFolder = func(ctx context.Context, directory string, base string) (LocalFolder, error) {
			repository, err := localgit.Open(ctx, directory, base)
			if err != nil {
				return nil, err
			}
			return repository, nil
		}
	})
	clean := newCheckout(t, "git@github.com:l2beat/l2beat.git", 1)
	// A worktree with commits of its own, one with an edit, and one that was deleted.
	parent, err := filepath.EvalSymlinks(t.TempDir())
	check(t, err)
	ahead, edited, gone := filepath.Join(parent, "ahead"), filepath.Join(parent, "edited"), filepath.Join(parent, "gone")
	gitIn(t, clean, 1, "worktree", "add", "-q", "-b", "blobs-page", ahead)
	check(t, os.WriteFile(filepath.Join(ahead, "b.txt"), []byte("b\n"), 0o600))
	gitIn(t, ahead, 3, "add", ".")
	gitIn(t, ahead, 3, "commit", "-q", "-m", "blobs")
	gitIn(t, clean, 1, "worktree", "add", "-q", "--detach", edited)
	check(t, os.WriteFile(filepath.Join(edited, "a.txt"), []byte("a\nmore\n"), 0o600))
	check(t, os.WriteFile(filepath.Join(edited, "new.txt"), []byte("n\n"), 0o600))
	gitIn(t, clean, 1, "worktree", "add", "-q", "--detach", gone)
	check(t, os.RemoveAll(gone))
	// Another clone of the same repository, newer and with nothing in it to show; and one of another.
	second := newCheckout(t, "https://github.com/L2Beat/l2beat", 9)
	other := newCheckout(t, "https://github.com/withastro/astro.git", 20)
	unopened := newCheckout(t, "https://github.com/l2beat/l2beat.git", 21)
	// One that has no commit yet has nothing to list.
	started, err := filepath.EvalSymlinks(t.TempDir())
	check(t, err)
	gitIn(t, started, 22, "init", "-q", "-b", "main")
	gitIn(t, started, 22, "remote", "add", "origin", "https://github.com/l2beat/l2beat.git")

	world.remembered(t, recent.Key{Folder: other})
	world.remembered(t, recent.Key{Folder: clean, Base: "main"})
	world.remembered(t, recent.Key{Folder: clean})
	world.remembered(t, recent.Key{Folder: second})
	world.remembered(t, recent.Key{Folder: started})
	world.remembered(t, recent.Key{Folder: filepath.Join(parent, "never-there")})

	listed := answer[struct {
		Folders []repositoryFolder `json:"folders"`
	}](t, world.ask("GET", "/api/repositories/L2BEAT/l2beat/folders", nil), http.StatusOK)
	summary := make([]string, 0, len(listed.Folders))
	for _, folder := range listed.Folders {
		if len(folder.HeadSHA) != 40 || folder.Place != "~/"+filepath.Base(folder.Folder) {
			t.Errorf("folder = %+v", folder)
		}
		summary = append(summary, strings.Join([]string{
			filepath.Base(folder.Folder), folder.HeadRef, folder.BaseRef, folder.CommittedAt[:10],
			string(rune('0' + folder.Ahead)), string(rune('0' + folder.Uncommitted)),
		}, " "))
	}
	// Those with work in them first, then the newest commit first.
	want := []string{
		"ahead blobs-page main 2026-10-03 1 0",
		"edited  main 2026-10-01 0 2",
		filepath.Base(second) + " main main 2026-10-09 0 0",
		filepath.Base(clean) + " main main 2026-10-01 0 0",
	}
	if !slices.Equal(summary, want) {
		t.Fatalf("folders =\n%s\nwant\n%s", strings.Join(summary, "\n"), strings.Join(want, "\n"))
	}
	// Listed, a worktree can be read without being opened by hand; a folder that was not listed cannot.
	for folder, wantOpened := range map[string]bool{ahead: true, edited: true, clean: true, second: true, other: true, unopened: false} {
		if world.opened.has(folder) != wantOpened {
			t.Errorf("%s: opened = %v, want %v", filepath.Base(folder), !wantOpened, wantOpened)
		}
	}
	answer[jobBody](t, world.ask("POST", "/api/changes", recent.Key{Folder: ahead}), http.StatusOK)
	answer[problemBody](t, world.ask("POST", "/api/changes", recent.Key{Folder: unopened}), http.StatusForbidden)

	none := answer[map[string]any](t, world.ask("GET", "/api/repositories/cli/cli/folders", nil), http.StatusOK)
	if folders, isList := none["folders"].([]any); !isList || len(folders) != 0 {
		t.Fatalf("a repository without folders: %v", none)
	}
	repositories := answer[struct {
		Repositories []knownRepository `json:"repositories"`
	}](t, world.ask("GET", "/api/repositories", nil), http.StatusOK)
	if want := []knownRepository{{Owner: "l2beat", Repo: "l2beat", Folders: 3}, {Owner: "withastro", Repo: "astro", Folders: 1}}; !slices.Equal(repositories.Repositories, want) {
		t.Fatalf("repositories = %+v, want %+v", repositories.Repositories, want)
	}
}
