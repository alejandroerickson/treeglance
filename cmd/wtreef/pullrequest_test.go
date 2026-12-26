package main

import (
	"io"
	"strings"
	"testing"

	"wtreef/internal/pullrequest"
)

func TestParsePullRequestArgument(t *testing.T) {
	testCases := map[string]string{
		"https://github.com/l2beat/l2beat/pull/13157":              "l2beat/l2beat#13157",
		"https://github.com/l2beat/l2beat/pull/13157/files?w=1#d1": "l2beat/l2beat#13157",
		"github.com/l2beat/l2beat/pull/13157":                      "l2beat/l2beat#13157",
		"l2beat/l2beat#13157":                                      "l2beat/l2beat#13157",
		"https://github.com/l2beat/l2beat":                         "error",
		"https://github.com/l2beat/l2beat/pull/0":                  "error",
		"https://gitlab.com/l2beat/l2beat/pull/1":                  "error",
		".":                       "directory",
		"../repo":                 "directory",
		"github.com/l2beat/repo":  "directory",
		"l2beat/l2beat/pull/1315": "directory",
		"c#1":                     "directory",
	}
	for argument, want := range testCases {
		id, isPullRequest, err := parsePullRequestArgument(argument)
		got := "directory"
		if err != nil {
			got = "error"
		} else if isPullRequest {
			got = id.String()
		}
		if got != want {
			t.Errorf("parsePullRequestArgument(%q) = %s, want %s", argument, got, want)
		}
	}
}

func TestParseLocalOptionsPullRequest(t *testing.T) {
	parsed, err := parseLocalOptions([]string{"-open=false", "cli/cli#9000"}, io.Discard)
	if err != nil || parsed.pullRequest == nil || parsed.pullRequest.String() != "cli/cli#9000" || parsed.directory != "" {
		t.Fatalf("parsed = %+v, error %v", parsed, err)
	}
	if _, err := parseLocalOptions([]string{"-base", "main", "cli/cli#9000"}, io.Discard); err == nil || !strings.Contains(err.Error(), "-base") {
		t.Fatalf("-base with a pull request: error = %v", err)
	}
}

func TestDescribePullRequestTellsWhenCountsDiffer(t *testing.T) {
	repository, err := pullrequest.ParseRepository("cli", "cli")
	if err != nil {
		t.Fatal(err)
	}
	pull := pullrequest.PullRequest{Repository: repository, Number: 9000, BaseRef: "trunk", ChangedFiles: 4, Additions: 123, Deletions: 2}
	if got := describePullRequest(pull, pull); got != "cli/cli#9000 against trunk, 4 files, +123 -2, the same as on GitHub" {
		t.Fatalf("same counts: %s", got)
	}
	onGitHub := pull
	onGitHub.ChangedFiles = 5
	if got := describePullRequest(pull, onGitHub); !strings.Contains(got, "GitHub counts 5 files, +123 -2") {
		t.Fatalf("other counts: %s", got)
	}
}
