package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"treeglance/internal/github"
	"treeglance/internal/pullrequest"
	"treeglance/internal/server"
)

// Methodology: a real repository stands in for the one on GitHub. Git fetches
// from it over file://, and a fake GitHub answers about its commits by asking
// git, so what the two say always fits together, as it does on GitHub.

// testGit runs git in root with settings of its own, and returns what it prints.
func testGit(t *testing.T, root string, arguments ...string) string {
	t.Helper()
	output, err := gitOutput(root, arguments...)
	if err != nil {
		t.Fatalf("git %v: %v\n%s", arguments, err, output)
	}
	return output
}

func gitOutput(root string, arguments ...string) (string, error) {
	command := exec.Command("git", append([]string{"-C", root, "-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false"}, arguments...)...)
	command.Env = append(os.Environ(), "GIT_CONFIG_GLOBAL="+os.DevNull, "GIT_CONFIG_NOSYSTEM=1")
	output, err := command.CombinedOutput()
	return strings.TrimSpace(string(output)), err
}

func commitFile(t *testing.T, root string, name string, subject string) string {
	t.Helper()
	if err := os.WriteFile(filepath.Join(root, name), []byte(subject+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	testGit(t, root, "add", ".")
	testGit(t, root, "commit", "-q", "-m", subject+"\n\nWith a body.")
	return testGit(t, root, "rev-parse", "HEAD")
}

// fakeRepositoryOnGitHub answers the REST requests about origin's commits.
func fakeRepositoryOnGitHub(t *testing.T, origin string) *httptest.Server {
	t.Helper()
	answer := func(writer http.ResponseWriter, status int, value any) {
		writer.Header().Set("Content-Type", "application/json")
		writer.WriteHeader(status)
		_ = json.NewEncoder(writer).Encode(value)
	}
	commit := func(revision string) (map[string]any, bool) {
		sha, err := gitOutput(origin, "rev-parse", "--verify", "--quiet", "--end-of-options", revision+"^{commit}")
		if err != nil {
			return nil, false
		}
		message, _ := gitOutput(origin, "log", "-1", "--format=%B", sha)
		line, _ := gitOutput(origin, "rev-list", "--parents", "-n", "1", sha)
		parents := make([]map[string]string, 0, 2)
		for _, parent := range strings.Fields(line)[1:] {
			parents = append(parents, map[string]string{"sha": parent})
		}
		return map[string]any{
			"sha": sha, "html_url": "https://github.com/L2Beat/l2beat/commit/" + sha,
			"commit": map[string]string{"message": message}, "parents": parents,
		}, true
	}
	fake := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if request.Header.Get("Authorization") != "Bearer test-token" {
			answer(writer, http.StatusUnauthorized, map[string]string{"message": "Bad credentials"})
			return
		}
		if request.URL.Path == "/user" {
			answer(writer, http.StatusOK, map[string]string{"login": "octocat"})
			return
		}
		if request.URL.Path == "/graphql" {
			answer(writer, http.StatusOK, map[string]any{"data": map[string]any{"repository": nil}, "errors": []map[string]string{{"type": "NOT_FOUND"}}})
			return
		}
		if ref, isCommit := strings.CutPrefix(request.URL.Path, "/repos/l2beat/l2beat/commits/"); isCommit {
			found, isThere := commit(ref)
			if !isThere {
				answer(writer, http.StatusUnprocessableEntity, map[string]string{"message": "No commit found for SHA: " + ref})
				return
			}
			answer(writer, http.StatusOK, found)
			return
		}
		if refs, isCompare := strings.CutPrefix(request.URL.Path, "/repos/l2beat/l2beat/compare/"); isCompare {
			base, head, _ := strings.Cut(refs, "...")
			baseCommit, hasBase := commit(base)
			_, hasHead := commit(head)
			if !hasBase || !hasHead {
				answer(writer, http.StatusNotFound, map[string]string{"message": "Not Found"})
				return
			}
			mergeBase, _ := gitOutput(origin, "merge-base", base, head)
			counts, _ := gitOutput(origin, "rev-list", "--left-right", "--count", base+"..."+head)
			var behind, ahead int
			_, _ = fmt.Sscan(counts, &behind, &ahead)
			answer(writer, http.StatusOK, map[string]any{
				"base_commit": baseCommit, "merge_base_commit": map[string]string{"sha": mergeBase}, "ahead_by": ahead, "behind_by": behind,
			})
			return
		}
		answer(writer, http.StatusNotFound, map[string]string{"message": "Not Found"})
	}))
	t.Cleanup(fake.Close)
	return fake
}

func describeComparison(comparison pullrequest.Comparison) string {
	files := make([]string, 0, len(comparison.Files))
	for _, file := range comparison.Files {
		files = append(files, file.Path())
	}
	return fmt.Sprintf("%s...%s %s..%s %q +%d -%d swapped=%v %v",
		comparison.BaseRef, comparison.HeadRef, comparison.BaseSHA.String()[:7], comparison.HeadSHA.String()[:7],
		comparison.Title, comparison.AheadBy, comparison.BehindBy, comparison.Swapped, files)
}

func TestCompareReadsTwoCommitsFromWhereTheySplit(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	origin := t.TempDir()
	testGit(t, origin, "init", "-q", "-b", "main")
	testGit(t, origin, "config", "uploadpack.allowAnySHA1InWant", "true")
	first := commitFile(t, origin, "first.txt", "first")
	second := commitFile(t, origin, "second.txt", "second")
	testGit(t, origin, "tag", "v1")
	testGit(t, origin, "switch", "-q", "-c", "feature/blobs")
	feature := commitFile(t, origin, "blobs.txt", "Blobs page")
	testGit(t, origin, "switch", "-q", "main")
	third := commitFile(t, origin, "third.txt", "third")

	fake := fakeRepositoryOnGitHub(t, origin)
	t.Setenv("GH_TOKEN", "test-token")
	cache := t.TempDir()
	reader := repositories{&pullRequests{
		cacheDirectory: cache, logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		graphqlURL: fake.URL + "/graphql", restBaseURL: fake.URL,
		remote: func(pullrequest.Repository) string { return "file://" + origin },
	}}
	repository, err := pullrequest.ParseRepository("l2beat", "l2beat")
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	short := func(sha string) string { return sha[:7] }

	testCases := []struct {
		name string
		base string
		head string
		want string
		url  string
	}{
		{
			"two branches that both went on", "main", "feature/blobs",
			"main...feature/blobs " + short(second) + ".." + short(feature) + ` "Blobs page" +1 -1 swapped=false [blobs.txt]`,
			"https://github.com/L2Beat/l2beat/compare/main...feature/blobs",
		},
		{
			// The tag has nothing that main lacks, so main is what there is to see.
			"a head that is behind its base", "main", "v1",
			"v1...main " + short(second) + ".." + short(third) + ` "third" +1 -0 swapped=true [third.txt]`,
			"https://github.com/L2Beat/l2beat/compare/v1...main",
		},
		{
			"one commit by itself", "", "feature/blobs",
			second + "...feature/blobs " + short(second) + ".." + short(feature) + ` "Blobs page" +1 -0 swapped=false [blobs.txt]`,
			"https://github.com/L2Beat/l2beat/commit/" + feature,
		},
		{
			"two commits by their SHAs", first, third,
			first + "..." + third + " " + short(first) + ".." + short(third) + ` "third" +2 -0 swapped=false [second.txt third.txt]`,
			"https://github.com/L2Beat/l2beat/compare/" + first + "..." + third,
		},
	}
	for _, testCase := range testCases {
		comparison, tree, err := reader.Compare(ctx, repository, testCase.base, testCase.head, nil)
		if err != nil {
			t.Fatalf("%s: %v", testCase.name, err)
		}
		if got := describeComparison(comparison); got != testCase.want || comparison.URL != testCase.url || comparison.Repository.String() != "L2Beat/l2beat" {
			t.Errorf("%s:\n got %s %s\nwant %s %s", testCase.name, got, comparison.URL, testCase.want, testCase.url)
		}
		// The tree is head's, whichever of the two that came to be.
		wantFiles := testGit(t, origin, "ls-tree", "-r", "--name-only", comparison.HeadSHA.String())
		if tree.Len() != len(strings.Fields(wantFiles)) {
			t.Errorf("%s: %d files in the tree, want %s", testCase.name, tree.Len(), wantFiles)
		}
	}

	problems := []struct {
		name  string
		base  string
		head  string
		code  string
		title string
	}{
		{"two names of one commit", "main", third, "nothing_to_compare", "main and " + third + " are the same commit."},
		{"the first commit by itself", "", first, "nothing_to_compare", first + " is the first commit"},
		{"a head that is not there", "main", "nowhere", "not_found", "octocat can't find nowhere in l2beat/l2beat."},
		{"a base that is not there", "gone/branch", "main", "not_found", "octocat can't find gone/branch in l2beat/l2beat."},
	}
	for _, testCase := range problems {
		_, _, err := reader.Compare(ctx, repository, testCase.base, testCase.head, nil)
		var problem *server.Problem
		if !errors.As(err, &problem) || problem.Code != testCase.code || !strings.HasPrefix(problem.Title, testCase.title) || problem.Advice == "" {
			t.Errorf("%s: error = %v", testCase.name, err)
		}
	}

	// Each comparison keeps its commits under a name of its own, beside a pull
	// request's, and the store goes with the last of them.
	store := filepath.Join(cache, "l2beat", "l2beat.git")
	if kept := strings.Count(testGit(t, store, "--git-dir=.", "for-each-ref", "--format=%(refname)"), "refs/treeglance/compare-"); kept != 2*len(testCases) {
		t.Fatalf("%d refs are kept, want two for each of %d comparisons", kept, len(testCases))
	}
	for index, testCase := range testCases {
		if _, err := os.Stat(store); err != nil {
			t.Fatalf("the store is gone with %d comparisons still kept: %v", len(testCases)-index, err)
		}
		if err := reader.Forget(ctx, repository, testCase.base, testCase.head); err != nil {
			t.Fatal(err)
		}
		// A swapped one is kept as it is shown, the other way around.
		if err := reader.Forget(ctx, repository, testCase.head, testCase.base); testCase.base != "" && err != nil {
			t.Fatal(err)
		}
	}
	if _, err := os.Stat(store); !os.IsNotExist(err) {
		t.Fatalf("the store is still there: %v", err)
	}

	// What the account cannot read is named with the account.
	_, err = reader.Contents(ctx, repository)
	var problem *server.Problem
	if !errors.As(err, &problem) || problem.Code != "not_found" || problem.Status != http.StatusNotFound || problem.Title != "octocat can't read l2beat/l2beat." ||
		!strings.Contains(problem.Advice, "`gh auth login`") {
		t.Fatalf("a repository that is not there: %v", err)
	}
	t.Setenv("GH_TOKEN", "not a token")
	if _, err = reader.Contents(ctx, repository); !errors.As(err, &problem) || problem.Code != "no_login" || problem.Status != http.StatusUnauthorized {
		t.Fatalf("no login: %v", err)
	}
	if _, _, err = reader.Compare(ctx, repository, "main", "v1", nil); !errors.As(err, &problem) || problem.Code != "no_login" {
		t.Fatalf("no login: %v", err)
	}
}

func TestNewComparisonSwapsOnlyWhenHeadHasNothingToShow(t *testing.T) {
	sha := func(character string) pullrequest.CommitSHA {
		parsed, err := pullrequest.ParseCommitSHA(strings.Repeat(character, 40))
		if err != nil {
			t.Fatal(err)
		}
		return parsed
	}
	repository, err := pullrequest.ParseRepository("l2beat", "l2beat")
	if err != nil {
		t.Fatal(err)
	}
	head := github.Commit{Repository: repository, SHA: sha("a"), Subject: "head"}
	testCases := map[string]struct {
		compared github.CommitComparison
		differs  bool
		swapped  bool
	}{
		"ahead":            {github.CommitComparison{BaseSHA: sha("b"), MergeBaseSHA: sha("b"), AheadBy: 3}, true, false},
		"diverged":         {github.CommitComparison{BaseSHA: sha("b"), MergeBaseSHA: sha("c"), AheadBy: 3, BehindBy: 41}, true, false},
		"behind":           {github.CommitComparison{BaseSHA: sha("b"), BaseSubject: "base", MergeBaseSHA: sha("a"), BehindBy: 41}, true, true},
		"the same":         {github.CommitComparison{BaseSHA: sha("a"), MergeBaseSHA: sha("a")}, false, false},
		"the same by name": {github.CommitComparison{BaseSHA: sha("b"), MergeBaseSHA: sha("b")}, false, false},
	}
	for name, testCase := range testCases {
		comparison, differs := newComparison(head, "main", "topic", testCase.compared)
		if differs != testCase.differs || comparison.Swapped != testCase.swapped {
			t.Errorf("%s: differs %v, swapped %v", name, differs, comparison.Swapped)
		}
		if testCase.swapped && (comparison.BaseRef != "topic" || comparison.HeadRef != "main" || comparison.HeadSHA != sha("b") || comparison.BaseSHA != sha("a") ||
			comparison.Title != "base" || comparison.AheadBy != 41 || comparison.BehindBy != 0) {
			t.Errorf("%s: %+v", name, comparison)
		}
		if differs && !testCase.swapped && (comparison.BaseRef != "main" || comparison.HeadRef != "topic" || comparison.HeadSHA != sha("a") ||
			comparison.BaseSHA != testCase.compared.MergeBaseSHA || comparison.Title != "head" || comparison.AheadBy != 3) {
			t.Errorf("%s: %+v", name, comparison)
		}
	}
	// The same two names are kept under the same name, whichever way they are shown.
	if comparisonStoreName("main", "topic") != comparisonStoreName("main", "topic") || comparisonStoreName("main", "topic") == comparisonStoreName("topic", "main") ||
		comparisonStoreName("a", "b/c") == comparisonStoreName("a/b", "c") || !strings.HasPrefix(comparisonStoreName("", "main"), "compare-") {
		t.Fatal("store names do not tell comparisons apart")
	}
}
