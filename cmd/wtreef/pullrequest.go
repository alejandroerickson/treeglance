package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"

	"wtreef/internal/github"
	"wtreef/internal/localgit"
	"wtreef/internal/pullrequest"
	"wtreef/internal/server"
)

const localGitHubConcurrency = 4

// pullRequests reads them: what and where each is from GitHub, and its files
// with git. GitHub's own file list stops at 3000 files, and its tree at
// 100,000 entries.
type pullRequests struct {
	// cacheDirectory holds one commit store per repository.
	cacheDirectory string
	logger         *slog.Logger
	// graphqlURL, restBaseURL and remote are GitHub's, except in tests.
	graphqlURL  string
	restBaseURL string
	// remote is where git fetches a repository's commits from.
	remote func(repository pullrequest.Repository) string
	// inApp is set inside the desktop app, which signs in to GitHub itself
	// and hands the token over in GH_TOKEN. gh is then never asked: the app
	// leans on nothing that somebody would have to install.
	inApp bool

	mutex  sync.Mutex
	client *github.Client
	token  string
}

func newPullRequests(logger *slog.Logger, inApp bool) (*pullRequests, error) {
	userCache, err := os.UserCacheDir()
	if err != nil {
		return nil, err
	}
	return &pullRequests{
		cacheDirectory: filepath.Join(userCache, "wtreef", "pull-requests"), logger: logger, inApp: inApp,
		graphqlURL: github.DefaultGraphQLURL, restBaseURL: github.DefaultRESTBaseURL,
		remote: func(repository pullrequest.Repository) string {
			return "https://github.com/" + repository.String() + ".git"
		},
	}, nil
}

// login asks for the token every time, so that `gh auth login` counts at once.
func (source *pullRequests) login(ctx context.Context) (*github.Client, string, error) {
	token, err := githubToken(ctx, source.inApp)
	if err != nil {
		return nil, "", err
	}
	source.mutex.Lock()
	defer source.mutex.Unlock()
	if source.client == nil || source.token != token {
		source.token = token
		source.client = github.NewClient(github.Config{
			Token:          token,
			GraphQLURL:     source.graphqlURL,
			RESTBaseURL:    source.restBaseURL,
			ConcurrencyMax: localGitHubConcurrency,
			RequestTimeout: githubRequestTimeout,
			AllowPrivate:   true,
			Logger:         source.logger,
		})
	}
	return source.client, token, nil
}

// Load asks GitHub where the pull request is now and fetches what is new.
// The counts are those of the files git lists, with GitHub's beside them, so
// a file that one of them misses does not go unnoticed.
func (source *pullRequests) Load(
	ctx context.Context, id pullrequest.ID, progress *server.LoadProgress,
) (pullrequest.PullRequest, pullrequest.Tree, error) {
	fail := func(err error) (pullrequest.PullRequest, pullrequest.Tree, error) {
		return pullrequest.PullRequest{}, pullrequest.Tree{}, err
	}
	client, token, err := source.login(ctx)
	if err != nil {
		return fail(err)
	}
	pull, err := client.FetchPullRequestMetadata(ctx, id)
	if errors.Is(err, github.ErrNotFound) {
		return fail(source.describeNoAccess(ctx, client))
	}
	if err != nil {
		return fail(err)
	}
	progress.Fetching(pull.ChangedFiles)
	mergeBase, err := client.FetchMergeBase(ctx, pull.Repository, pull.BaseSHA, pull.HeadSHA)
	if err != nil {
		return fail(err)
	}
	store := localgit.NewCommitStore(source.storeDirectory(pull.Repository))
	url := source.remote(pull.Repository)
	received := &localgit.FetchProgress{OnObjects: progress.Received}
	if err := store.Fetch(ctx, url, token, storeName(id), mergeBase, pull.HeadSHA, received); err != nil {
		return fail(err)
	}
	progress.Comparing()
	files, tree, err := store.Compare(ctx, mergeBase, pull.HeadSHA)
	if err != nil {
		return fail(err)
	}
	return withFiles(pull, files), tree, nil
}

func withFiles(pull pullrequest.PullRequest, files []pullrequest.ChangedFile) pullrequest.PullRequest {
	pull.OnGitHub = &pullrequest.Counts{ChangedFiles: pull.ChangedFiles, Additions: pull.Additions, Deletions: pull.Deletions}
	pull.Files = files
	pull.ChangedFiles, pull.Additions, pull.Deletions = int64(len(files)), 0, 0
	for _, file := range files {
		pull.Additions += file.Additions()
		pull.Deletions += file.Deletions()
	}
	return pull
}

// Forget frees what was fetched for the pull request.
func (source *pullRequests) Forget(ctx context.Context, id pullrequest.ID) error {
	return localgit.NewCommitStore(source.storeDirectory(id.Repository())).Forget(ctx, storeName(id))
}

func (source *pullRequests) storeDirectory(repository pullrequest.Repository) string {
	return filepath.Join(source.cacheDirectory, strings.ToLower(repository.Owner()), strings.ToLower(repository.Name())+".git")
}

func storeName(id pullrequest.ID) string { return strconv.Itoa(int(id.Number())) }

// describeNoAccess names the account, since the usual cause is being logged
// in with another one.
func (source *pullRequests) describeNoAccess(ctx context.Context, client *github.Client) error {
	return &server.Problem{
		Code: "not_found", Status: http.StatusNotFound, Title: loginName(ctx, client) + " can't read that pull request.",
		Advice: "It is private, or the link is wrong. " + source.otherLoginAdvice(),
	}
}

// otherLoginAdvice says how to become somebody else on GitHub.
func (source *pullRequests) otherLoginAdvice() string {
	if source.inApp {
		return "To use another GitHub login, choose Sign Out in the wtreef menu, then sign in again."
	}
	return "To use another GitHub login, run `gh auth login`, then try again."
}

// loginName is whose token wtreef has, in words that start a sentence.
func loginName(ctx context.Context, client *github.Client) string {
	login, err := client.FetchLogin(ctx)
	if err != nil {
		return "Your GitHub login"
	}
	return login
}

// githubToken prefers the variables gh itself reads over gh's login. The
// desktop app has only the variables; its page offers to sign in when the
// problem's code is no_login.
func githubToken(ctx context.Context, inApp bool) (string, error) {
	for _, name := range []string{"GH_TOKEN", "GITHUB_TOKEN"} {
		token := os.Getenv(name)
		if strings.ContainsFunc(token, isInvalidTokenCharacter) {
			return "", &server.Problem{
				Code: "no_login", Status: http.StatusUnauthorized, Title: name + " has a space or a line break in it.",
				Advice: "Set it again without, and start wtreef again.",
			}
		}
		if token != "" {
			return token, nil
		}
	}
	if inApp {
		return "", &server.Problem{
			Code: "no_login", Status: http.StatusUnauthorized, Title: "wtreef is not signed in to GitHub.",
			Advice: "Sign in to see pull requests, branches and private repositories.",
		}
	}
	output, err := exec.CommandContext(ctx, "gh", "auth", "token", "--hostname", "github.com").Output()
	token := strings.TrimSpace(string(output))
	if err != nil || token == "" || strings.ContainsFunc(token, isInvalidTokenCharacter) {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		return "", &server.Problem{
			Code: "no_login", Status: http.StatusUnauthorized, Title: "wtreef has no GitHub login to use.",
			Advice: "Run `gh auth login` in a terminal, then try again.",
		}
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
