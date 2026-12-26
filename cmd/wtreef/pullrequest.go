package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"

	"wtreef/internal/github"
	"wtreef/internal/localgit"
	"wtreef/internal/pullrequest"
	"wtreef/internal/server"
)

const localGitHubConcurrency = 4

// pullRequestSource reads one pull request: what and where it is from GitHub,
// and its files with git. GitHub's own file list stops at 3000 files, and
// its tree at 100,000 entries.
type pullRequestSource struct {
	id     pullrequest.ID
	client *github.Client
	token  string
	// cacheDirectory holds one commit store per repository.
	cacheDirectory string
}

// Load asks GitHub where the pull request is now and fetches what is new.
func (source *pullRequestSource) Load(ctx context.Context) (pullrequest.PullRequest, pullrequest.Tree, error) {
	onGitHub, err := source.metadata(ctx)
	if err != nil {
		return pullrequest.PullRequest{}, pullrequest.Tree{}, err
	}
	return source.read(ctx, onGitHub, nil)
}

func (source *pullRequestSource) metadata(ctx context.Context) (pullrequest.PullRequest, error) {
	pull, err := source.client.FetchPullRequestMetadata(ctx, source.id)
	if errors.Is(err, github.ErrNotFound) {
		return pullrequest.PullRequest{}, fmt.Errorf("%s was not found, or your GitHub account cannot see it", source.id)
	}
	return pull, err
}

// read replaces GitHub's counts with those of the files git lists.
func (source *pullRequestSource) read(
	ctx context.Context, pull pullrequest.PullRequest, progress io.Writer,
) (pullrequest.PullRequest, pullrequest.Tree, error) {
	fail := func(err error) (pullrequest.PullRequest, pullrequest.Tree, error) {
		return pullrequest.PullRequest{}, pullrequest.Tree{}, err
	}
	mergeBase, err := source.client.FetchMergeBase(ctx, pull.Repository, pull.BaseSHA, pull.HeadSHA)
	if err != nil {
		return fail(err)
	}
	directory := filepath.Join(source.cacheDirectory, strings.ToLower(pull.Repository.Owner()), strings.ToLower(pull.Repository.Name())+".git")
	store, err := localgit.OpenCommitStore(ctx, directory)
	if err != nil {
		return fail(err)
	}
	url := "https://github.com/" + pull.Repository.String() + ".git"
	name := strconv.Itoa(int(pull.Number))
	if err := store.Fetch(ctx, url, source.token, name, mergeBase, pull.HeadSHA, progress); err != nil {
		return fail(err)
	}
	files, tree, err := store.Compare(ctx, mergeBase, pull.HeadSHA)
	if err != nil {
		return fail(err)
	}
	pull.Files = files
	pull.ChangedFiles, pull.Additions, pull.Deletions = int64(len(files)), 0, 0
	for _, file := range files {
		pull.Additions += file.Additions()
		pull.Deletions += file.Deletions()
	}
	return pull, tree, nil
}

// openPullRequest fetches up front, where git's progress can be seen and
// nothing times out: the first fetch of a large repository takes minutes.
func openPullRequest(config *server.LocalConfig, id pullrequest.ID) (string, error) {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	token, err := githubToken(ctx)
	if err != nil {
		return "", err
	}
	userCache, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	source := &pullRequestSource{
		id: id,
		client: github.NewClient(github.Config{
			Token:          token,
			GraphQLURL:     github.DefaultGraphQLURL,
			RESTBaseURL:    github.DefaultRESTBaseURL,
			ConcurrencyMax: localGitHubConcurrency,
			RequestTimeout: githubRequestTimeout,
			AllowPrivate:   true,
			Logger:         config.Logger,
		}),
		token:          token,
		cacheDirectory: filepath.Join(userCache, "wtreef", "pull-requests"),
	}
	onGitHub, err := source.metadata(ctx)
	if err != nil {
		return "", err
	}
	pull, _, err := source.read(ctx, onGitHub, os.Stderr)
	if err != nil {
		return "", err
	}
	config.PullRequest = source
	return describePullRequest(pull, onGitHub), nil
}

// describePullRequest compares git's counts with GitHub's, so a file that one
// of them misses does not go unnoticed.
func describePullRequest(pull pullrequest.PullRequest, onGitHub pullrequest.PullRequest) string {
	counts := func(of pullrequest.PullRequest) string {
		return fmt.Sprintf("%s, +%d -%d", plural(int(of.ChangedFiles), "file", "files"), of.Additions, of.Deletions)
	}
	description := fmt.Sprintf("%s#%d against %s, %s", pull.Repository, pull.Number, pull.BaseRef, counts(pull))
	if counts(pull) == counts(onGitHub) {
		return description + ", the same as on GitHub"
	}
	return description + "\n  GitHub counts " + counts(onGitHub) + ". This map shows every file git lists; " +
		"the two can pair renames or count lines differently."
}

// githubToken prefers the variables gh itself reads over gh's login.
func githubToken(ctx context.Context) (string, error) {
	for _, name := range []string{"GH_TOKEN", "GITHUB_TOKEN"} {
		token := os.Getenv(name)
		if strings.ContainsFunc(token, isInvalidTokenCharacter) {
			return "", errors.New(name + " contains whitespace or control characters")
		}
		if token != "" {
			return token, nil
		}
	}
	output, err := exec.CommandContext(ctx, "gh", "auth", "token", "--hostname", "github.com").Output()
	token := strings.TrimSpace(string(output))
	if err != nil || token == "" || strings.ContainsFunc(token, isInvalidTokenCharacter) {
		return "", errors.New("showing a pull request needs a GitHub login: run `gh auth login`, or set GITHUB_TOKEN")
	}
	return token, nil
}

// parsePullRequestArgument recognizes a pull request's URL, also one of its
// tabs, and owner/repo#123. Anything else is a directory, except a URL.
func parsePullRequestArgument(argument string) (pullrequest.ID, bool, error) {
	address, hasScheme := strings.CutPrefix(argument, "https://")
	if path, onGitHub := strings.CutPrefix(address, "github.com/"); onGitHub {
		if end := strings.IndexAny(path, "?#"); end >= 0 {
			path = path[:end]
		}
		segments := strings.Split(path, "/")
		if len(segments) >= 4 && segments[2] == "pull" {
			id, err := pullrequest.ParseID(segments[0], segments[1], segments[3])
			if err == nil {
				return id, true, nil
			}
		}
	}
	if hasScheme {
		return pullrequest.ID{}, false, fmt.Errorf("%s is not a pull request: expected https://github.com/owner/repo/pull/123", argument)
	}
	if name, number, found := strings.Cut(argument, "#"); found {
		if owner, repo, found := strings.Cut(name, "/"); found {
			if id, err := pullrequest.ParseID(owner, repo, number); err == nil {
				return id, true, nil
			}
		}
	}
	return pullrequest.ID{}, false, nil
}
