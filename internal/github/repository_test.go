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

// Methodology: the answers are GitHub's own JSON, cut down from what it sent
// for a public repository, so the decoding is checked against its shape.

const testRepositoryContents = `{"data":{"viewer":{"login":"monalisa"},"asked":{"nodes":[{"number":19205},{},null]},"repository":{
  "isPrivate":false,"nameWithOwner":"withastro/astro",
  "defaultBranchRef":{"name":"main","target":{"history":{"totalCount":15677,"nodes":[
    {"oid":"0a348df2af48df6de548a29cf4dbb759cee2f3d5","messageHeadline":"fix: detect pruned entries","committedDate":"2026-12-29T20:23:53Z","associatedPullRequests":{"nodes":[{"number":19209}]}},
    null,
    {"oid":"af072f9db32b01ba55fa051b89000285004140b2","messageHeadline":"Merge commit from fork","committedDate":"2026-12-29T15:19:09+01:00","associatedPullRequests":{"nodes":[]}}
  ]}}},
  "open":{"totalCount":148,"nodes":[
    {"number":19205,"title":"[ci] release","state":"OPEN","isDraft":true,"merged":false,"baseRefName":"main","headRefName":"changeset-release/main","additions":68,"deletions":63,"changedFiles":32,"updatedAt":"2026-12-29T20:28:11Z","author":{"login":"astrobot-houston"},"viewerDidAuthor":false},
    {"number":19100,"title":"An older open one","state":"OPEN","isDraft":false,"merged":false,"baseRefName":"main","headRefName":"older","additions":1,"deletions":0,"changedFiles":1,"updatedAt":"2026-12-20T08:00:00Z","author":null,"viewerDidAuthor":true}
  ]},
  "done":{"totalCount":11654,"nodes":[
    {"number":19181,"title":"Update dependencies","state":"MERGED","isDraft":false,"merged":true,"baseRefName":"main","headRefName":"renovate/all","updatedAt":"2026-12-29T20:27:18Z","author":{"login":"renovate"},"viewerDidAuthor":false}
  ]},
  "branches":{"totalCount":409,"nodes":[
    {"name":"main","target":{"oid":"0a348df2af48df6de548a29cf4dbb759cee2f3d5","committedDate":"2026-12-29T20:23:53Z","messageHeadline":"fix: detect pruned entries"},"associatedPullRequests":{"nodes":[]}},
    {"name":"zod4-final","target":{"oid":"c5bb4acddf1845e934a4e7f08f9c356d04ed0cf5","committedDate":"2025-12-02T16:54:57Z","messageHeadline":"Migrate Zod"},"associatedPullRequests":{"nodes":[{"number":14947,"state":"CLOSED","merged":false,"baseRefName":"next"}]}},
    {"name":"not-a-commit","target":{},"associatedPullRequests":{"nodes":[]}}
  ]},
  "tags":{"totalCount":3689,"nodes":[
    {"name":"astro@6.0.0","target":{"oid":"b85ac60e6684e477f3677867285c2695121c055c","committedDate":"2026-12-28T22:11:49Z"}},
    {"name":"annotated","target":{"target":{"oid":"f4ee7f49c3cf0e0c99d6510fdb6ab677b1781a52","committedDate":"2026-01-21T14:24:28Z"}}},
    {"name":"a-tree","target":{"target":{}}},
    {"name":"a-file","target":{}}
  ]}
}}}`

func TestFetchRepositoryContents(t *testing.T) {
	fake := newFakeGitHub(t)
	body := testRepositoryContents
	fake.graphql = func(writer http.ResponseWriter, index int, request graphqlRequest) { fmt.Fprint(writer, body) }
	client, _ := newTestClient(t, fake, 4)
	repository, err := pullrequest.ParseRepository("WithAstro", "astro")
	if err != nil {
		t.Fatal(err)
	}
	contents, err := client.FetchRepositoryContents(context.Background(), repository)
	if err != nil {
		t.Fatal(err)
	}
	if contents.Repository.String() != "withastro/astro" || contents.DefaultBranch != "main" {
		t.Fatalf("repository %s, default branch %q", contents.Repository, contents.DefaultBranch)
	}
	// The open ones and the others are one list, the one updated most recently first.
	if len(contents.Pulls) != 3 || contents.Pulls[0].Number != 19205 || !contents.Pulls[0].IsDraft || contents.Pulls[0].State != pullrequest.StateOpen ||
		contents.Pulls[0].HeadRef != "changeset-release/main" || contents.Pulls[0].ChangedFiles != 32 ||
		contents.Pulls[0].UpdatedAt.Format("2006-01-02T15:04:05Z07:00") != "2026-12-29T20:28:11Z" || contents.Pulls[1].State != pullrequest.StateMerged ||
		contents.Pulls[2].Number != 19100 {
		t.Fatalf("pulls = %+v", contents.Pulls)
	}
	// Who wrote each, whether that is the login that asks, and whether it waits for that login's review.
	if contents.Login != "monalisa" || contents.Pulls[0].Author != "astrobot-houston" || contents.Pulls[0].IsOwn || !contents.Pulls[0].AsksReview ||
		contents.Pulls[1].AsksReview || contents.Pulls[2].Author != "" || !contents.Pulls[2].IsOwn {
		t.Fatalf("login %q, pulls = %+v", contents.Login, contents.Pulls)
	}
	// Only the open ones come with the counts of their files and lines.
	if !contents.Pulls[0].HasCounts || contents.Pulls[1].HasCounts || contents.Pulls[1].ChangedFiles != 0 || !contents.Pulls[2].HasCounts {
		t.Fatalf("counts: pulls = %+v", contents.Pulls)
	}
	if strings.Count(fake.recordedQueries()[0].Query, "additions deletions changedFiles") != 1 {
		t.Fatal("the counts are asked for of the open pull requests only")
	}
	if contents.Totals != (RepositoryTotals{OpenPulls: 148, DonePulls: 11654, Branches: 409, Tags: 3689, Commits: 15677}) {
		t.Fatalf("totals = %+v", contents.Totals)
	}
	// A branch that names no commit is left out.
	if len(contents.Branches) != 2 || contents.Branches[0].Name != "main" || contents.Branches[0].Pull != nil ||
		contents.Branches[1].SHA.String() != "c5bb4acddf1845e934a4e7f08f9c356d04ed0cf5" || contents.Branches[1].Subject != "Migrate Zod" ||
		*contents.Branches[1].Pull != (BranchPull{Number: 14947, State: pullrequest.StateClosed, BaseRef: "next"}) {
		t.Fatalf("branches = %+v", contents.Branches)
	}
	// An annotated tag has its commit's; one of a tree or a file has none.
	if len(contents.Tags) != 2 || contents.Tags[0].Name != "astro@6.0.0" || contents.Tags[1].Name != "annotated" ||
		contents.Tags[1].SHA.String() != "f4ee7f49c3cf0e0c99d6510fdb6ab677b1781a52" || contents.Tags[1].CommittedAt.Year() != 2026 {
		t.Fatalf("tags = %+v", contents.Tags)
	}
	// A node GitHub could not read is skipped, and times are in one zone.
	if len(contents.Commits) != 2 || contents.Commits[0].Pull != 19209 || contents.Commits[1].Pull != 0 ||
		contents.Commits[1].Subject != "Merge commit from fork" || contents.Commits[1].CommittedAt.Format("15:04 MST") != "14:19 UTC" {
		t.Fatalf("commits = %+v", contents.Commits)
	}
	query := fake.recordedQueries()[0]
	if query.Variables.Owner != "WithAstro" || query.Variables.Name != "astro" || query.Variables.Number != 0 || fake.graphqlRequests.Load() != 1 ||
		query.Variables.Asked != "repo:WithAstro/astro is:pr is:open review-requested:@me" {
		t.Fatalf("asked %+v in %d requests", query.Variables, fake.graphqlRequests.Load())
	}
	for _, selected := range []string{"isPrivate", "defaultBranchRef", "pullRequests(first:50, states:OPEN", "pullRequests(first:50, states:[MERGED,CLOSED]", `refPrefix:"refs/heads/", first:100`, `refPrefix:"refs/tags/", first:50`, "history(first:50)", "search(query:$asked"} {
		if !strings.Contains(query.Query, selected) {
			t.Errorf("the query lacks %s", selected)
		}
	}
}

func TestFetchRepositoryContentsOfAnEmptyRepository(t *testing.T) {
	fake := newFakeGitHub(t)
	fake.graphql = func(writer http.ResponseWriter, index int, request graphqlRequest) {
		fmt.Fprint(writer, `{"data":{"repository":{"isPrivate":true,"nameWithOwner":"l2beat/new","defaultBranchRef":null,`+
			`"open":{"totalCount":0,"nodes":[]},"done":{"totalCount":0,"nodes":[]},"branches":{"totalCount":0,"nodes":[]},"tags":{"totalCount":0,"nodes":[]}}}}`)
	}
	client, _ := newTestClient(t, fake, 4)
	repository, err := pullrequest.ParseRepository("l2beat", "new")
	if err != nil {
		t.Fatal(err)
	}
	// The website's client reads no private repository.
	if _, err := client.FetchRepositoryContents(context.Background(), repository); !errors.Is(err, ErrNotFound) {
		t.Fatalf("private by default: error = %v, want ErrNotFound", err)
	}
	client.allowPrivate = true
	contents, err := client.FetchRepositoryContents(context.Background(), repository)
	if err != nil || contents.DefaultBranch != "" || contents.Pulls == nil || contents.Branches == nil || contents.Tags == nil || contents.Commits == nil ||
		len(contents.Pulls)+len(contents.Branches)+len(contents.Tags)+len(contents.Commits) != 0 {
		t.Fatalf("contents = %+v, error %v", contents, err)
	}
}

// The search for what waits for a review is an extra: when GitHub fails at it
// alone, the lists are still shown, without those marks.
func TestFetchRepositoryContentsWithoutTheSearch(t *testing.T) {
	fake := newFakeGitHub(t)
	fake.graphql = func(writer http.ResponseWriter, index int, request graphqlRequest) {
		fmt.Fprint(writer, `{"data":{"viewer":{"login":"monalisa"},"asked":null,"repository":{"isPrivate":false,"nameWithOwner":"l2beat/l2beat","defaultBranchRef":null,`+
			`"open":{"totalCount":1,"nodes":[{"number":7,"title":"One","state":"OPEN","baseRefName":"main","headRefName":"one","updatedAt":"2026-12-29T20:28:11Z"}]},`+
			`"done":{"totalCount":0,"nodes":[]},"branches":{"totalCount":0,"nodes":[]},"tags":{"totalCount":0,"nodes":[]}}},`+
			`"errors":[{"type":"FORBIDDEN","path":["asked"],"message":"Resource not accessible by integration"}]}`)
	}
	client, _ := newTestClient(t, fake, 4)
	repository, err := pullrequest.ParseRepository("l2beat", "l2beat")
	if err != nil {
		t.Fatal(err)
	}
	contents, err := client.FetchRepositoryContents(context.Background(), repository)
	if err != nil || len(contents.Pulls) != 1 || contents.Pulls[0].AsksReview {
		t.Fatalf("contents = %+v, error %v", contents, err)
	}
}

func TestFetchRepositoryContentsFailures(t *testing.T) {
	repository, err := pullrequest.ParseRepository("l2beat", "l2beat")
	if err != nil {
		t.Fatal(err)
	}
	inRepository := func(fields string) string {
		return `{"data":{"repository":{"isPrivate":false,"nameWithOwner":"l2beat/l2beat",` + fields + `}}}`
	}
	var rateLimit *RateLimitError
	testCases := map[string]struct {
		body string
		is   func(err error) bool
	}{
		"no such repository": {`{"data":{"repository":null},"errors":[{"type":"NOT_FOUND","message":"Could not resolve"}]}`, func(err error) bool { return errors.Is(err, ErrNotFound) }},
		"null without error": {`{"data":{"repository":null}}`, func(err error) bool { return errors.Is(err, ErrNotFound) }},
		"an organization's": {`{"data":{"repository":null},"errors":[{"type":"FORBIDDEN","path":["repository"],"message":"the organization has enabled OAuth App access restrictions"}]}`,
			func(err error) bool { return errors.Is(err, ErrForbidden) && errors.Is(err, ErrUpstream) }},
		"forbidden and more": {`{"data":{"repository":null},"errors":[{"type":"FORBIDDEN","message":"restrictions"},{"type":"OTHER","message":"timeout"}]}`,
			func(err error) bool { return errors.Is(err, ErrUpstream) && !errors.Is(err, ErrForbidden) }},
		"rate limited":     {`{"data":null,"errors":[{"type":"RATE_LIMITED","message":"wait"}]}`, func(err error) bool { return errors.As(err, &rateLimit) }},
		"another error":    {`{"data":{"repository":{"isPrivate":false,"nameWithOwner":"l2beat/l2beat"}},"errors":[{"type":"OTHER","message":"timeout"}]}`, func(err error) bool { return errors.Is(err, ErrUpstream) }},
		"nothing":          {`{}`, func(err error) bool { return errors.Is(err, ErrUpstream) }},
		"unknown state":    {inRepository(`"open":{"nodes":[{"number":1,"state":"DRAFT","updatedAt":"2026-12-29T20:28:11Z"}]}`), func(err error) bool { return errors.Is(err, ErrUpstream) }},
		"no number":        {inRepository(`"done":{"nodes":[{"state":"OPEN","updatedAt":"2026-12-29T20:28:11Z"}]}`), func(err error) bool { return errors.Is(err, ErrUpstream) }},
		"a negative count": {inRepository(`"open":{"totalCount":-1,"nodes":[]}`), func(err error) bool { return errors.Is(err, ErrUpstream) }},
		"a short commit":   {inRepository(`"branches":{"nodes":[{"name":"x","target":{"oid":"abc","committedDate":"2026-12-29T20:28:11Z"}}]}`), func(err error) bool { return errors.Is(err, ErrUpstream) }},
		"no time":          {inRepository(`"tags":{"nodes":[{"name":"x","target":{"oid":"` + testHeadSHA + `","committedDate":"yesterday"}}]}`), func(err error) bool { return errors.Is(err, ErrUpstream) }},
		"privacy unknown":  {`{"data":{"repository":{"nameWithOwner":"l2beat/l2beat"}}}`, func(err error) bool { return errors.Is(err, ErrUpstream) }},
	}
	for name, testCase := range testCases {
		fake := newFakeGitHub(t)
		fake.graphql = func(writer http.ResponseWriter, index int, request graphqlRequest) { fmt.Fprint(writer, testCase.body) }
		client, _ := newTestClient(t, fake, 4)
		if _, err := client.FetchRepositoryContents(context.Background(), repository); !testCase.is(err) {
			t.Errorf("%s: error = %v", name, err)
		}
	}
}
