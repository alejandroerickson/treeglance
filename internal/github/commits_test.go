package github

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"wtreef/internal/pullrequest"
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
	body = `{}`
	if _, err := client.FetchLogin(context.Background()); !errors.Is(err, ErrUpstream) {
		t.Fatalf("no login: error = %v, want ErrUpstream", err)
	}
}
