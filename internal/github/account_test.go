package github

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

// Methodology: the answer is GitHub's own JSON for an account's repositories,
// with the names changed, so the decoding is checked against its shape.

const testAccountRepositories = `{"data":{"viewer":{"login":"octocat","repositories":{"totalCount":342,"nodes":[
  {"nameWithOwner":"octocat/Hello-World","isPrivate":false,"isFork":false,"isArchived":false,"pushedAt":"2026-12-30T06:11:01Z","description":"My first repository","pullRequests":{"totalCount":12}},
  {"nameWithOwner":"octo-org/secret.plans","isPrivate":true,"isFork":false,"isArchived":false,"pushedAt":"2026-12-29T15:19:09+01:00","description":null},
  null,
  {"nameWithOwner":"octocat/old-fork","isPrivate":false,"isFork":true,"isArchived":true,"pushedAt":null,"description":""}
]}}}}`

func TestFetchAccountRepositories(t *testing.T) {
	fake := newFakeGitHub(t)
	fake.graphql = func(writer http.ResponseWriter, index int, request graphqlRequest) {
		fmt.Fprint(writer, testAccountRepositories)
	}
	client, _ := newTestClient(t, fake, 4)
	client.allowPrivate = true
	account, err := client.FetchAccountRepositories(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	// A node GitHub could not read is skipped, and the count is GitHub's, not the list's.
	if account.Login != "octocat" || account.Total != 342 || len(account.Repositories) != 3 {
		t.Fatalf("account = %+v", account)
	}
	first, private, old := account.Repositories[0], account.Repositories[1], account.Repositories[2]
	if first.Repository.String() != "octocat/Hello-World" || first.IsPrivate || first.Description != "My first repository" || first.OpenPulls != 12 || private.OpenPulls != 0 ||
		first.PushedAt.Format("2006-01-02 15:04 MST") != "2026-12-30 06:11 UTC" {
		t.Fatalf("first = %+v", first)
	}
	if private.Repository.String() != "octo-org/secret.plans" || !private.IsPrivate || private.Description != "" || private.PushedAt.UTC().Hour() != 14 {
		t.Fatalf("private = %+v", private)
	}
	if !old.IsFork || !old.IsArchived || !old.PushedAt.IsZero() {
		t.Fatalf("old = %+v", old)
	}
	query := fake.recordedQueries()[0]
	for _, selected := range []string{"viewer", "repositories(first:100", "PUSHED_AT", "ORGANIZATION_MEMBER", "totalCount", "pullRequests(states:OPEN)"} {
		if !strings.Contains(query.Query, selected) {
			t.Errorf("the query lacks %s", selected)
		}
	}
	if fake.graphqlRequests.Load() != 1 {
		t.Fatalf("asked in %d requests", fake.graphqlRequests.Load())
	}

	// A client that may not show private repositories gets the public ones.
	public, _ := newTestClient(t, fake, 4)
	account, err = public.FetchAccountRepositories(context.Background())
	if err != nil || len(account.Repositories) != 2 || account.Repositories[1].Repository.String() != "octocat/old-fork" {
		t.Fatalf("account = %+v, error %v", account, err)
	}
}

func TestFetchAccountRepositoriesFailures(t *testing.T) {
	inList := func(nodes string) string {
		return `{"data":{"viewer":{"login":"octocat","repositories":{"totalCount":1,"nodes":[` + nodes + `]}}}}`
	}
	var rateLimit *RateLimitError
	isUpstream := func(err error) bool { return errors.Is(err, ErrUpstream) }
	testCases := map[string]struct {
		body string
		is   func(err error) bool
	}{
		"rate limited":    {`{"data":null,"errors":[{"type":"RATE_LIMITED","message":"wait"}]}`, func(err error) bool { return errors.As(err, &rateLimit) }},
		"another error":   {`{"data":{"viewer":{"login":"octocat"}},"errors":[{"type":"OTHER","message":"timeout"}]}`, isUpstream},
		"nothing":         {`{}`, isUpstream},
		"no account":      {`{"data":{"viewer":null}}`, isUpstream},
		"no login":        {`{"data":{"viewer":{"login":"","repositories":{"totalCount":0,"nodes":[]}}}}`, isUpstream},
		"no owner":        {inList(`{"nameWithOwner":"Hello-World","isPrivate":false}`), isUpstream},
		"not a name":      {inList(`{"nameWithOwner":"octo cat/Hello-World","isPrivate":false}`), isUpstream},
		"privacy unknown": {inList(`{"nameWithOwner":"octocat/Hello-World"}`), isUpstream},
		"no time":         {inList(`{"nameWithOwner":"octocat/Hello-World","isPrivate":false,"pushedAt":"yesterday"}`), isUpstream},
	}
	for name, testCase := range testCases {
		fake := newFakeGitHub(t)
		fake.graphql = func(writer http.ResponseWriter, index int, request graphqlRequest) { fmt.Fprint(writer, testCase.body) }
		client, _ := newTestClient(t, fake, 4)
		if _, err := client.FetchAccountRepositories(context.Background()); !testCase.is(err) {
			t.Errorf("%s: error = %v", name, err)
		}
	}
	// An organization that keeps the login out costs its own repositories and not the list.
	kept := newFakeGitHub(t)
	kept.graphql = func(writer http.ResponseWriter, index int, request graphqlRequest) {
		fmt.Fprint(writer, `{"data":{"viewer":{"login":"octocat","repositories":{"totalCount":2,"nodes":[null,{"nameWithOwner":"octocat/Hello-World","isPrivate":true}]}}},`+
			`"errors":[{"type":"FORBIDDEN","path":["viewer","repositories","nodes",0],"message":"the organization has enabled OAuth App access restrictions"}]}`)
	}
	reader, _ := newTestClient(t, kept, 4)
	reader.allowPrivate = true
	if account, err := reader.FetchAccountRepositories(context.Background()); err != nil || account.Total != 2 || len(account.Repositories) != 1 {
		t.Fatalf("account = %+v, error %v", account, err)
	}
	// An empty account has a list with nothing in it.
	fake := newFakeGitHub(t)
	fake.graphql = func(writer http.ResponseWriter, index int, request graphqlRequest) {
		fmt.Fprint(writer, `{"data":{"viewer":{"login":"octocat","repositories":{"totalCount":0,"nodes":[]}}}}`)
	}
	client, _ := newTestClient(t, fake, 4)
	if account, err := client.FetchAccountRepositories(context.Background()); err != nil || account.Repositories == nil || len(account.Repositories) != 0 {
		t.Fatalf("account = %+v, error %v", account, err)
	}
}
