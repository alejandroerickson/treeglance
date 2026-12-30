package github

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

// Methodology: the answer has the shape of GitHub's own for the two searches,
// with the names changed, so the decoding is checked against it.

const testForYou = `{"data":{"viewer":{"login":"monalisa"},
  "review":{"issueCount":41,"nodes":[
    {"number":468,"title":"Remove the old importer","isDraft":false,"baseRefName":"main","headRefName":"drop-importer","additions":12,"deletions":6940,"changedFiles":57,"updatedAt":"2026-12-29T20:28:11Z","author":{"login":"ines-b"},"repository":{"nameWithOwner":"Northwind/atlas","isPrivate":true}},
    {},
    null
  ]},
  "own":{"issueCount":2,"nodes":[
    {"number":7,"title":"Shell prompt","isDraft":true,"baseRefName":"main","headRefName":"prompt","additions":3,"deletions":1,"changedFiles":1,"updatedAt":"2026-12-28T10:00:00+01:00","author":null,"repository":{"nameWithOwner":"monalisa/dotfiles","isPrivate":false}}
  ]}
}}`

func TestFetchForYou(t *testing.T) {
	fake := newFakeGitHub(t)
	fake.graphql = func(writer http.ResponseWriter, index int, request graphqlRequest) { fmt.Fprint(writer, testForYou) }
	client, _ := newTestClient(t, fake, 4)
	client.allowPrivate = true
	forYou, err := client.FetchForYou(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	// An issue and a node GitHub could not read are skipped; the totals are GitHub's.
	if forYou.Login != "monalisa" || !forYou.Searched || len(forYou.Review) != 1 || len(forYou.Own) != 1 || forYou.ReviewTotal != 41 || forYou.OwnTotal != 2 {
		t.Fatalf("for you = %+v", forYou)
	}
	review, own := forYou.Review[0], forYou.Own[0]
	if review.Repository.String() != "Northwind/atlas" || review.Number != 468 || review.Author != "ines-b" || review.HeadRef != "drop-importer" ||
		review.Deletions != 6940 || review.ChangedFiles != 57 || review.UpdatedAt.Format("2006-01-02 15:04 MST") != "2026-12-29 20:28 UTC" {
		t.Fatalf("review = %+v", review)
	}
	if own.Repository.String() != "monalisa/dotfiles" || !own.IsDraft || own.Author != "" || own.UpdatedAt.Hour() != 9 {
		t.Fatalf("own = %+v", own)
	}
	query := fake.recordedQueries()[0]
	if !strings.Contains(query.Variables.Review, "review-requested:@me") || !strings.Contains(query.Variables.Own, "author:@me") ||
		!strings.Contains(query.Variables.Review, "is:open") || fake.graphqlRequests.Load() != 1 {
		t.Fatalf("asked %+v in %d requests", query.Variables, fake.graphqlRequests.Load())
	}

	// A client that may not show private repositories gets the public ones.
	public, _ := newTestClient(t, fake, 4)
	forYou, err = public.FetchForYou(context.Background())
	if err != nil || len(forYou.Review) != 0 || len(forYou.Own) != 1 {
		t.Fatalf("public: for you = %+v, error %v", forYou, err)
	}
}

// A login that GitHub does not let search still learns whose it is: the page
// names the login, and shows no list of what waits.
func TestFetchForYouWithoutTheSearches(t *testing.T) {
	fake := newFakeGitHub(t)
	fake.graphql = func(writer http.ResponseWriter, index int, request graphqlRequest) {
		fmt.Fprint(writer, `{"data":{"viewer":{"login":"monalisa"},"review":null,"own":null},`+
			`"errors":[{"type":"FORBIDDEN","path":["review"],"message":"Resource not accessible by integration"},{"type":"FORBIDDEN","path":["own"],"message":"Resource not accessible by integration"}]}`)
	}
	client, _ := newTestClient(t, fake, 4)
	forYou, err := client.FetchForYou(context.Background())
	if err != nil || forYou.Login != "monalisa" || forYou.Searched || forYou.Review == nil || len(forYou.Review)+len(forYou.Own) != 0 {
		t.Fatalf("for you = %+v, error %v", forYou, err)
	}
}

func TestFetchForYouFailures(t *testing.T) {
	var rateLimit *RateLimitError
	testCases := map[string]struct {
		body string
		is   func(err error) bool
	}{
		"rate limited":             {`{"data":null,"errors":[{"type":"RATE_LIMITED","message":"wait"}]}`, func(err error) bool { return errors.As(err, &rateLimit) }},
		"a search told to wait":    {`{"data":{"viewer":{"login":"monalisa"},"review":null,"own":null},"errors":[{"type":"RATE_LIMITED","path":["review"],"message":"wait"}]}`, func(err error) bool { return errors.As(err, &rateLimit) }},
		"an error about the login": {`{"data":{"viewer":null,"review":null,"own":null},"errors":[{"type":"OTHER","path":["viewer"],"message":"no"}]}`, func(err error) bool { return errors.Is(err, ErrUpstream) }},
		"no account":               {`{"data":{"viewer":null}}`, func(err error) bool { return errors.Is(err, ErrUpstream) }},
		"no search":                {`{"data":{"viewer":{"login":"monalisa"},"review":{"issueCount":0,"nodes":[]}}}`, func(err error) bool { return errors.Is(err, ErrUpstream) }},
		"privacy unknown":          {`{"data":{"viewer":{"login":"monalisa"},"review":{"issueCount":1,"nodes":[{"number":1,"repository":{"nameWithOwner":"a/b"}}]},"own":{"issueCount":0,"nodes":[]}}}`, func(err error) bool { return errors.Is(err, ErrUpstream) }},
		"no time":                  {`{"data":{"viewer":{"login":"monalisa"},"review":{"issueCount":0,"nodes":[]},"own":{"issueCount":1,"nodes":[{"number":1,"updatedAt":"today","repository":{"nameWithOwner":"a/b","isPrivate":false}}]}}}`, func(err error) bool { return errors.Is(err, ErrUpstream) }},
	}
	for name, testCase := range testCases {
		fake := newFakeGitHub(t)
		fake.graphql = func(writer http.ResponseWriter, index int, request graphqlRequest) { fmt.Fprint(writer, testCase.body) }
		client, _ := newTestClient(t, fake, 4)
		if _, err := client.FetchForYou(context.Background()); !testCase.is(err) {
			t.Errorf("%s: error = %v", name, err)
		}
	}
}
