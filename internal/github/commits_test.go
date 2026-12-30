package github

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"treeglance/internal/pullrequest"
)

func TestFetchPullRequestMetadataPrivacy(t *testing.T) {
	fake := newFakeGitHub(t)
	fake.graphql = func(writer http.ResponseWriter, index int, request graphqlRequest) {
		writeRepository(writer, true, testPullRequest(nil, 5000, false, ""))
	}
	client, _ := newTestClient(t, fake, 4)
	if _, err := client.FetchPullRequestMetadata(context.Background(), testID(t)); !errors.Is(err, ErrNotFound) {
		t.Fatalf("private by default: error = %v, want ErrNotFound", err)
	}
	client.allowPrivate = true
	pull, err := client.FetchPullRequestMetadata(context.Background(), testID(t))
	if err != nil || pull.HeadSHA.String() != testHeadSHA || pull.ChangedFiles != 5000 || len(pull.Files) != 0 {
		t.Fatalf("pull = %+v, error %v", pull, err)
	}
	if strings.Contains(fake.recordedQueries()[1].Query, "files(") {
		t.Fatal("the metadata query lists files")
	}
}

func TestFetchMergeBase(t *testing.T) {
	const mergeBase = "0123456789abcdef0123456789abcdef01234567"
	fake := newFakeGitHub(t)
	body := `{"status":"diverged","merge_base_commit":{"sha":"` + mergeBase + `"},"commits":[]}`
	fake.tree = func(writer http.ResponseWriter) { fmt.Fprint(writer, body) }
	client, _ := newTestClient(t, fake, 4)
	base, err := pullrequest.ParseCommitSHA(testBaseSHA)
	if err != nil {
		t.Fatal(err)
	}
	head, err := pullrequest.ParseCommitSHA(testHeadSHA)
	if err != nil {
		t.Fatal(err)
	}
	got, err := client.FetchMergeBase(context.Background(), testID(t).Repository(), base, head)
	if err != nil || got.String() != mergeBase {
		t.Fatalf("merge base = %+v, error %v", got, err)
	}
	if want := "/repos/l2beat/l2beat/compare/" + testBaseSHA + "..." + testHeadSHA; fake.treePath != want {
		t.Fatalf("path = %s, want %s", fake.treePath, want)
	}
	for _, body = range []string{`{}`, `{"merge_base_commit":{"sha":"--upload-pack=x"}}`, `oops`} {
		if _, err := client.FetchMergeBase(context.Background(), testID(t).Repository(), base, head); !errors.Is(err, ErrUpstream) {
			t.Fatalf("body %s: error = %v, want ErrUpstream", body, err)
		}
	}
}

func TestFetchLogin(t *testing.T) {
	fake := newFakeGitHub(t)
	body := `{"login":"octocat","id":1}`
	fake.tree = func(writer http.ResponseWriter) { fmt.Fprint(writer, body) }
	client, _ := newTestClient(t, fake, 4)
	if login, err := client.FetchLogin(context.Background()); err != nil || login != "octocat" || fake.treePath != "/user" {
		t.Fatalf("login %q from %s, error %v", login, fake.treePath, err)
	}
	// The name does not change while the token is the same, so GitHub is asked for it once.
	if login, err := client.FetchLogin(context.Background()); err != nil || login != "octocat" || fake.treeRequests.Load() != 1 {
		t.Fatalf("asked again: login %q, error %v, %d requests", login, err, fake.treeRequests.Load())
	}
	body = `{}`
	other, _ := newTestClient(t, fake, 4)
	if _, err := other.FetchLogin(context.Background()); !errors.Is(err, ErrUpstream) {
		t.Fatalf("no login: error = %v, want ErrUpstream", err)
	}
	// A name that did not come is asked for again.
	body = `{"login":"octocat","id":1}`
	if login, err := other.FetchLogin(context.Background()); err != nil || login != "octocat" {
		t.Fatalf("after a failure: login %q, error %v", login, err)
	}
}

func TestFetchCommit(t *testing.T) {
	const parent = "0123456789abcdef0123456789abcdef01234567"
	fake := newFakeGitHub(t)
	status, body := http.StatusOK, `{"sha":"`+testHeadSHA+`","html_url":"https://github.com/L2Beat/l2beat/commit/`+testHeadSHA+`",`+
		`"commit":{"message":"Blobs page\n\nWith a body."},"parents":[{"sha":"`+parent+`"},{"sha":"`+testBaseSHA+`"}]}`
	fake.tree = func(writer http.ResponseWriter) {
		writer.WriteHeader(status)
		fmt.Fprint(writer, body)
	}
	client, _ := newTestClient(t, fake, 4)
	repository := testID(t).Repository()
	// A ref keeps its "/", and what would end the path is escaped.
	commit, err := client.FetchCommit(context.Background(), repository, "release/1.0#50%")
	if err != nil {
		t.Fatal(err)
	}
	if commit.SHA.String() != testHeadSHA || commit.Subject != "Blobs page" || commit.FirstParent == nil || commit.FirstParent.String() != parent ||
		commit.Repository.String() != "L2Beat/l2beat" {
		t.Fatalf("commit = %+v", commit)
	}
	if want := "/repos/l2beat/l2beat/commits/release/1.0%2350%25"; fake.treeEscapedPath != want || fake.treeQuery != "per_page=1" {
		t.Fatalf("asked %s?%s, want %s", fake.treeEscapedPath, fake.treeQuery, want)
	}
	// The first commit of a history, and an address that names another repository.
	body = `{"sha":"` + testHeadSHA + `","html_url":"https://github.com/someone/else/commit/x","commit":{"message":""},"parents":[]}`
	commit, err = client.FetchCommit(context.Background(), repository, "main")
	if err != nil || commit.FirstParent != nil || commit.Subject != "" || commit.Repository.String() != "l2beat/l2beat" {
		t.Fatalf("commit = %+v, error %v", commit, err)
	}
	for _, body = range []string{`{}`, `{"sha":"main"}`, `{"sha":"` + testHeadSHA + `","parents":[{"sha":"--upload-pack=x"}]}`, `oops`} {
		if _, err := client.FetchCommit(context.Background(), repository, "main"); !errors.Is(err, ErrUpstream) {
			t.Fatalf("body %s: error = %v, want ErrUpstream", body, err)
		}
	}
	// No such repository, no such ref, and no commits at all.
	for _, status = range []int{http.StatusNotFound, http.StatusUnprocessableEntity, http.StatusConflict} {
		if _, err := client.FetchCommit(context.Background(), repository, "main"); !errors.Is(err, ErrNotFound) {
			t.Fatalf("status %d: error = %v, want ErrNotFound", status, err)
		}
	}
	status = http.StatusInternalServerError
	if _, err := client.FetchCommit(context.Background(), repository, "main"); !errors.Is(err, ErrUpstream) {
		t.Fatalf("status %d: error = %v, want ErrUpstream", status, err)
	}
}

func TestFetchComparison(t *testing.T) {
	const mergeBase = "0123456789abcdef0123456789abcdef01234567"
	fake := newFakeGitHub(t)
	status, body := http.StatusOK, `{"status":"diverged","ahead_by":3,"behind_by":41,"merge_base_commit":{"sha":"`+mergeBase+`"},`+
		`"base_commit":{"sha":"`+testBaseSHA+`","commit":{"message":"Base subject\nmore"}},"commits":[]}`
	fake.tree = func(writer http.ResponseWriter) {
		writer.WriteHeader(status)
		fmt.Fprint(writer, body)
	}
	client, _ := newTestClient(t, fake, 4)
	repository := testID(t).Repository()
	head, err := pullrequest.ParseCommitSHA(testHeadSHA)
	if err != nil {
		t.Fatal(err)
	}
	compared, err := client.FetchComparison(context.Background(), repository, "feature/a?b", head)
	if err != nil {
		t.Fatal(err)
	}
	if compared.BaseSHA.String() != testBaseSHA || compared.MergeBaseSHA.String() != mergeBase || compared.BaseSubject != "Base subject" ||
		compared.AheadBy != 3 || compared.BehindBy != 41 {
		t.Fatalf("compared = %+v", compared)
	}
	// Past the first page, which is the one with the patches.
	if want := "/repos/l2beat/l2beat/compare/feature/a%3Fb..." + testHeadSHA; fake.treeEscapedPath != want || fake.treeQuery != "per_page=1&page=2" {
		t.Fatalf("asked %s?%s, want %s", fake.treeEscapedPath, fake.treeQuery, want)
	}
	// Without the counts, two commits would pass for the same one.
	for _, body = range []string{
		`{"merge_base_commit":{"sha":"` + mergeBase + `"},"base_commit":{"sha":"` + testBaseSHA + `"}}`,
		`{"ahead_by":1,"behind_by":-1,"merge_base_commit":{"sha":"` + mergeBase + `"},"base_commit":{"sha":"` + testBaseSHA + `"}}`,
		`{"ahead_by":1,"behind_by":0,"merge_base_commit":{"sha":"` + mergeBase + `"}}`,
		`{"ahead_by":1,"behind_by":0,"base_commit":{"sha":"` + testBaseSHA + `"}}`,
	} {
		if _, err := client.FetchComparison(context.Background(), repository, "main", head); !errors.Is(err, ErrUpstream) {
			t.Fatalf("body %s: error = %v, want ErrUpstream", body, err)
		}
	}
	status = http.StatusNotFound
	if _, err := client.FetchComparison(context.Background(), repository, "main", head); !errors.Is(err, ErrNotFound) {
		t.Fatalf("no such base: error = %v, want ErrNotFound", err)
	}
	// A pull request's merge base is asked for by commit, so a 404 there is GitHub's fault.
	base, err := pullrequest.ParseCommitSHA(testBaseSHA)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := client.FetchMergeBase(context.Background(), repository, base, head); !errors.Is(err, ErrUpstream) {
		t.Fatalf("merge base: error = %v, want ErrUpstream", err)
	}
}
