package server

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"treeglance/internal/contain"
	"treeglance/internal/github"
	"treeglance/internal/prune"
	"treeglance/internal/pullrequest"
	"treeglance/internal/recent"
)

const (
	repositoriesPath = "/api/repositories"
	// accountRepositoriesPath is not under repositoriesPrefix, where the next
	// segment is an owner's name.
	accountRepositoriesPath = "/api/account/repositories"
	repositoriesPrefix      = "/api/repositories/"
	foldersSegment          = "folders"
	comparePageSegment      = "/compare/"
	commitPageSegment       = "/commit/"
	gitHubHost              = "github.com"

	// repositoryTimeout has room for GitHub's answer about a large repository,
	// which takes several seconds, and for asking whose login it is after.
	repositoryTimeout = 45 * time.Second
	// foldersTimeout has room for the hundred worktrees that some repositories
	// have. What is not read by then is left out.
	foldersTimeout = time.Minute
	// foldersAtOnce is how many folders git reads at a time: enough to get
	// through a hundred soon, and few enough to leave the computer usable.
	foldersAtOnce = 8
	// originCacheTime is how long a folder's repository is remembered. It
	// almost never changes, and when it does the picker says so soon enough.
	originCacheTime = 5 * time.Minute
)

/* ---- pages and keys ---- */

// isComparisonPagePath accepts /{owner}/{repo}/compare/{base}...{head} and
// /{owner}/{repo}/commit/{ref}. Unlike the rest of an address, a ref is read
// unescaped: it can hold "/", and "#" or "?" only when escaped.
func isComparisonPagePath(escapedPath string) bool {
	_, isComparison := parseComparisonPagePath(escapedPath)
	return isComparison
}

func parseComparisonPagePath(escapedPath string) (recent.Comparison, bool) {
	segments := strings.SplitN(strings.TrimPrefix(escapedPath, "/"), "/", 4)
	if len(segments) != 4 {
		return recent.Comparison{}, false
	}
	refs, err := url.PathUnescape(segments[3])
	if err != nil {
		return recent.Comparison{}, false
	}
	comparison := recent.Comparison{Owner: segments[0], Repo: segments[1]}
	switch "/" + segments[2] + "/" {
	case comparePageSegment:
		base, head, found := strings.Cut(refs, "...")
		if !found || base == "" {
			return recent.Comparison{}, false
		}
		comparison.Base, comparison.Head = base, head
	case commitPageSegment:
		comparison.Head = refs
	default:
		return recent.Comparison{}, false
	}
	return comparison, comparison.IsValid()
}

func comparisonRepository(named recent.Comparison) (pullrequest.Repository, error) {
	return pullrequest.ParseRepository(named.Owner, named.Repo)
}

/* ---- reading a comparison ---- */

func (server *LocalServer) readComparison(
	ctx context.Context, repository pullrequest.Repository, asked recent.Comparison, progress *LoadProgress,
) ([]byte, error) {
	comparison, tree, err := server.config.Repositories.Compare(ctx, repository, asked.Base, asked.Head, progress)
	if err != nil {
		return nil, describePullRequestFailure(ctx, err)
	}
	response := prune.NewComparisonResponse(comparison, tree, time.Now())
	title := comparison.HeadRef + " compared with " + comparison.BaseRef
	if asked.Base == "" {
		// One commit by itself goes by its own title.
		title = comparison.Title
		if title == "" {
			title = comparison.HeadSHA.String()[:12]
		}
	}
	// As it is shown, so that asking again replaces this entry whichever way
	// around the two were named, and with GitHub's casing, as a pull request has.
	kept := recent.Comparison{Owner: comparison.Repository.Owner(), Repo: comparison.Repository.Name(), Base: asked.Base, Head: asked.Head}
	if comparison.Swapped {
		kept.Base, kept.Head = comparison.BaseRef, comparison.HeadRef
	}
	server.remember(recent.Entry{
		Key:   recent.Key{Comparison: &kept},
		Title: title, ChangedFiles: response.Comparison.ChangedFiles, Additions: response.Comparison.Additions,
		Deletions: response.Comparison.Deletions, Preview: recent.NewPreview(tree, comparison.Files),
	})
	return prune.MarshalComparison(response), nil
}

// forgetFetched frees the room that pull requests and comparisons take in
// the commit stores, once they are off the list.
func (server *LocalServer) forgetFetched(entries []recent.Entry) {
	for _, entry := range entries {
		var free func(ctx context.Context) error
		name := ""
		if entry.PullRequest != nil {
			id, err := pullRequestID(*entry.PullRequest)
			if err != nil {
				continue
			}
			name, free = id.String(), func(ctx context.Context) error { return server.config.PullRequests.Forget(ctx, id) }
		} else if asked := entry.Comparison; asked != nil {
			repository, err := comparisonRepository(*asked)
			if err != nil {
				continue
			}
			name = repository.String()
			free = func(ctx context.Context) error {
				return server.config.Repositories.Forget(ctx, repository, asked.Base, asked.Head)
			}
		} else {
			continue
		}
		server.jobs.working.Go(func() {
			ctx, cancel := context.WithTimeout(server.jobs.context, forgetTimeout)
			defer cancel()
			if err := free(ctx); err != nil {
				server.logger.Warn("freeing a change's room failed", "change", name, "error", err)
			}
		})
	}
}

/* ---- the repositories Tree Glance knows ---- */

// folderOrigins remembers which repository on GitHub a folder is a checkout
// of, so that the picker does not start git in every folder each time it is
// opened.
type folderOrigins struct {
	mutex sync.Mutex
	known map[string]folderOrigin
}

type folderOrigin struct {
	// repository is nil for a folder whose origin is not on GitHub.
	repository *pullrequest.Repository
	readAt     time.Time
}

func newFolderOrigins() *folderOrigins {
	return &folderOrigins{known: make(map[string]folderOrigin)}
}

func (origins *folderOrigins) get(folder string) (folderOrigin, bool) {
	origins.mutex.Lock()
	defer origins.mutex.Unlock()
	origin, isKnown := origins.known[folder]
	return origin, isKnown && time.Since(origin.readAt) < originCacheTime
}

func (origins *folderOrigins) set(folder string, repository *pullrequest.Repository) {
	origins.mutex.Lock()
	defer origins.mutex.Unlock()
	origins.known[folder] = folderOrigin{repository: repository, readAt: time.Now()}
}

// repositoryOf says which repository on GitHub a folder's origin remote
// points at, nil for none. A folder that git cannot read now, like one on a
// disk that is not plugged in, is in none and is asked about again next time.
func (server *LocalServer) repositoryOf(ctx context.Context, folder string) *pullrequest.Repository {
	if origin, isKnown := server.origins.get(folder); isKnown {
		return origin.repository
	}
	opened, err := server.config.OpenFolder(ctx, folder, "")
	if err != nil {
		return nil
	}
	origin, err := opened.Origin(ctx)
	if err != nil {
		return nil
	}
	var repository *pullrequest.Repository
	if parsed, isOnGitHub := parseOrigin(origin); isOnGitHub {
		repository = &parsed
	}
	server.origins.set(folder, repository)
	return repository
}

// parseOrigin reads the three ways git writes a repository on GitHub:
// https://github.com/o/r, ssh://git@github.com/o/r and git@github.com:o/r,
// each with ".git" after it or not.
func parseOrigin(origin string) (pullrequest.Repository, bool) {
	path := ""
	if address, err := url.Parse(origin); err == nil && (address.Scheme == "https" || address.Scheme == "ssh") {
		if !strings.EqualFold(address.Hostname(), gitHubHost) {
			return pullrequest.Repository{}, false
		}
		path = strings.TrimPrefix(address.Path, "/")
	} else if host, rest, found := strings.Cut(origin, ":"); found && !strings.Contains(host, "/") {
		// user@host:path, which is not a URL.
		if !strings.EqualFold(host[strings.LastIndex(host, "@")+1:], gitHubHost) {
			return pullrequest.Repository{}, false
		}
		path = rest
	} else {
		return pullrequest.Repository{}, false
	}
	owner, name, found := strings.Cut(strings.TrimSuffix(strings.TrimSuffix(path, "/"), ".git"), "/")
	if !found {
		return pullrequest.Repository{}, false
	}
	repository, err := pullrequest.ParseRepository(owner, name)
	return repository, err == nil
}

// recentFolders are the folders on the list, each once, the one opened last
// first, with the repository each belongs to. Folders that belong to none
// are left out.
func (server *LocalServer) recentFolders(ctx context.Context, entries []recent.Entry) ([]string, map[string]pullrequest.Repository) {
	folders := make([]string, 0, len(entries))
	for _, entry := range entries {
		if entry.Folder != "" && !slices.Contains(folders, entry.Folder) {
			folders = append(folders, entry.Folder)
		}
	}
	found := make([]*pullrequest.Repository, len(folders))
	server.inParallel(ctx, "finding a folder's repository", len(folders), func(index int) {
		found[index] = server.repositoryOf(ctx, folders[index])
	})
	repositories := make(map[string]pullrequest.Repository, len(folders))
	inRepository := make([]string, 0, len(folders))
	for index, folder := range folders {
		if found[index] != nil {
			repositories[folder] = *found[index]
			inRepository = append(inRepository, folder)
		}
	}
	return inRepository, repositories
}

// inParallel does work for every index below count, a few at a time, and
// returns when all of it is done. A bug in one piece is logged and costs that
// piece only.
func (server *LocalServer) inParallel(ctx context.Context, name string, count int, work func(index int)) {
	var next atomic.Int64
	var workers sync.WaitGroup
	for range min(foldersAtOnce, count) {
		workers.Go(func() {
			for ctx.Err() == nil {
				index := int(next.Add(1)) - 1
				if index >= count {
					return
				}
				_ = contain.Run(server.logger, name, func() error {
					work(index)
					return nil
				})
			}
		})
	}
	workers.Wait()
}

type knownRepository struct {
	Owner string `json:"owner"`
	Repo  string `json:"repo"`
	// Folders counts the folders on the list that are checkouts of it.
	Folders int `json:"folders"`
}

// usedRepository is one time a repository was used: a change of it was
// opened, or its lists were read.
type usedRepository struct {
	repository pullrequest.Repository
	// isFromGitHub is false for the origin of a folder, which is spelled as
	// somebody typed it. Everything else has GitHub's casing.
	isFromGitHub bool
	// folder is the checkout that was opened, "" for anything else.
	folder string
	at     time.Time
}

// listRepositories answers with the repositories that a change was opened
// of, and the ones whose lists were read, the one used last first.
func (server *LocalServer) listRepositories(request *http.Request) (any, error) {
	ctx, cancel := context.WithTimeout(request.Context(), requestTimeout)
	defer cancel()
	entries := server.recentEntries()
	_, folderRepositories := server.recentFolders(ctx, entries)
	lookedAt := server.lookedAtRepositories()
	used := make([]usedRepository, 0, len(entries)+len(lookedAt))
	for _, entry := range entries {
		var repository pullrequest.Repository
		var err error
		isFromGitHub := true
		switch {
		case entry.PullRequest != nil:
			repository, err = pullrequest.ParseRepository(entry.PullRequest.Owner, entry.PullRequest.Repo)
		case entry.Comparison != nil:
			repository, err = comparisonRepository(*entry.Comparison)
		default:
			found, isInRepository := folderRepositories[entry.Folder]
			if !isInRepository {
				continue
			}
			repository, isFromGitHub = found, false
		}
		if err != nil {
			continue
		}
		used = append(used, usedRepository{repository: repository, isFromGitHub: isFromGitHub, folder: entry.Folder, at: entry.OpenedAt})
	}
	for _, looked := range lookedAt {
		repository, err := pullrequest.ParseRepository(looked.Owner, looked.Repo)
		if err != nil {
			continue
		}
		used = append(used, usedRepository{repository: repository, isFromGitHub: true, at: looked.AddedAt})
	}
	// Each of the two lists is newest first already: this weaves them.
	slices.SortStableFunc(used, func(left usedRepository, right usedRepository) int { return right.at.Compare(left.at) })

	listed := make([]knownRepository, 0, len(used))
	// hasGitHubCasing is set once something other than a folder named the repository.
	hasGitHubCasing := make([]bool, 0, len(used))
	indexByName := make(map[string]int, len(used))
	countedFolders := make(map[string]struct{}, len(used))
	for _, one := range used {
		name := strings.ToLower(one.repository.String())
		index, isListed := indexByName[name]
		if !isListed {
			index = len(listed)
			indexByName[name] = index
			listed = append(listed, knownRepository{Owner: one.repository.Owner(), Repo: one.repository.Name()})
			hasGitHubCasing = append(hasGitHubCasing, one.isFromGitHub)
		} else if one.isFromGitHub && !hasGitHubCasing[index] {
			listed[index].Owner, listed[index].Repo, hasGitHubCasing[index] = one.repository.Owner(), one.repository.Name(), true
		}
		if _, isCounted := countedFolders[one.folder]; one.folder != "" && !isCounted {
			countedFolders[one.folder] = struct{}{}
			listed[index].Folders++
		}
	}
	return struct {
		Repositories []knownRepository `json:"repositories"`
	}{listed}, nil
}

// lookedAtRepositories is the list of repositories whose lists were read,
// empty when it cannot be read: the picker is of use without it.
func (server *LocalServer) lookedAtRepositories() []recent.Repository {
	repositories, err := server.config.Recent.Repositories()
	if err != nil {
		server.logger.Warn("reading the repositories that were looked at failed", "error", err)
	}
	return repositories
}

// recentEntries is the list, empty when it cannot be read: the picker is of
// use without it.
func (server *LocalServer) recentEntries() []recent.Entry {
	entries, err := server.config.Recent.List()
	if err != nil {
		server.logger.Warn("reading the recent changes failed", "error", err)
	}
	return entries
}

/* ---- the account's repositories ---- */

type accountResponse struct {
	Login string `json:"login"`
	// Total counts every repository that GitHub has for the account, listed
	// here or not.
	Total        int                 `json:"total"`
	Repositories []accountRepository `json:"repositories"`
}

type accountRepository struct {
	Owner      string `json:"owner"`
	Repo       string `json:"repo"`
	IsPrivate  bool   `json:"isPrivate"`
	IsFork     bool   `json:"isFork"`
	IsArchived bool   `json:"isArchived"`
	// PushedAt is "" for a repository that nothing was pushed to.
	PushedAt    string `json:"pushedAt"`
	Description string `json:"description"`
}

// accountRepositories answers with the repositories that the GitHub login's
// account has, the one pushed to last first, for somebody who chooses one.
func (server *LocalServer) accountRepositories(request *http.Request) (any, error) {
	ctx, cancel := context.WithTimeout(request.Context(), repositoryTimeout)
	defer cancel()
	account, err := server.config.Repositories.OfAccount(ctx)
	if err != nil {
		return nil, describeGitHubFailure(ctx, err)
	}
	response := accountResponse{Login: account.Login, Total: account.Total, Repositories: make([]accountRepository, 0, len(account.Repositories))}
	for _, one := range account.Repositories {
		listed := accountRepository{
			Owner: one.Repository.Owner(), Repo: one.Repository.Name(),
			IsPrivate: one.IsPrivate, IsFork: one.IsFork, IsArchived: one.IsArchived, Description: one.Description,
		}
		if !one.PushedAt.IsZero() {
			listed.PushedAt = wireTime(one.PushedAt)
		}
		response.Repositories = append(response.Repositories, listed)
	}
	return response, nil
}

/* ---- one repository ---- */

// serveRepository answers /api/repositories/{owner}/{repo} and its /folders.
func (server *LocalServer) serveRepository(writer http.ResponseWriter, request *http.Request, named string) {
	segments := strings.Split(named, "/")
	isFolders := len(segments) == 3 && segments[2] == foldersSegment
	if request.Method != http.MethodGet || (len(segments) != 2 && !isFolders) {
		serveNotFound(writer, true)
		return
	}
	repository, err := pullrequest.ParseRepository(segments[0], segments[1])
	if err != nil {
		writeProblem(writer, &Problem{Code: "bad_request", Status: http.StatusBadRequest, Title: "That is not a repository on GitHub.", Advice: "Name it as `owner/repo`."})
		return
	}
	server.answer(writer, request, func(request *http.Request) (any, error) {
		if isFolders {
			return server.repositoryFolders(request, repository)
		}
		return server.repositoryContents(request, repository)
	})
}

type repositoryResponse struct {
	Owner         string             `json:"owner"`
	Repo          string             `json:"repo"`
	DefaultBranch string             `json:"defaultBranch"`
	Pulls         []repositoryPull   `json:"pulls"`
	Branches      []repositoryBranch `json:"branches"`
	// BranchesMerged counts the branches left out because their pull request
	// was merged: what they hold is in another branch by now.
	BranchesMerged int                `json:"branchesMerged"`
	Tags           []repositoryTag    `json:"tags"`
	Commits        []repositoryCommit `json:"commits"`
}

type repositoryPull struct {
	Number       int32  `json:"number"`
	Title        string `json:"title"`
	State        string `json:"state"`
	IsDraft      bool   `json:"isDraft"`
	BaseRef      string `json:"baseRef"`
	HeadRef      string `json:"headRef"`
	Additions    int64  `json:"additions"`
	Deletions    int64  `json:"deletions"`
	ChangedFiles int64  `json:"changedFiles"`
	UpdatedAt    string `json:"updatedAt"`
}

type repositoryBranch struct {
	Name        string `json:"name"`
	SHA         string `json:"sha"`
	CommittedAt string `json:"committedAt"`
	Subject     string `json:"subject"`
	// Pull is null for a branch without a pull request.
	Pull *repositoryBranchPull `json:"pull"`
}

type repositoryBranchPull struct {
	Number  int32  `json:"number"`
	State   string `json:"state"`
	BaseRef string `json:"baseRef"`
}

type repositoryTag struct {
	Name        string `json:"name"`
	SHA         string `json:"sha"`
	CommittedAt string `json:"committedAt"`
}

type repositoryCommit struct {
	SHA         string `json:"sha"`
	Subject     string `json:"subject"`
	CommittedAt string `json:"committedAt"`
	Pull        int32  `json:"pull"`
}

func (server *LocalServer) repositoryContents(request *http.Request, repository pullrequest.Repository) (any, error) {
	ctx, cancel := context.WithTimeout(request.Context(), repositoryTimeout)
	defer cancel()
	contents, err := server.config.Repositories.Contents(ctx, repository)
	if err != nil {
		return nil, describeGitHubFailure(ctx, err)
	}
	// A repository that somebody went to by its link is on the list the next
	// time, whether or not they opened a change of it.
	looked := recent.Repository{Owner: contents.Repository.Owner(), Repo: contents.Repository.Name(), AddedAt: time.Now()}
	if err := server.config.Recent.AddRepository(looked); err != nil {
		server.logger.Warn("remembering a repository failed", "repository", repository.String(), "error", err)
	}
	return newRepositoryResponse(contents), nil
}

// newRepositoryResponse leaves out the branches that nobody would compare:
// the default one, which the others are compared with, and those whose pull
// request was merged. The rest come with the newest commit first.
func newRepositoryResponse(contents github.RepositoryContents) repositoryResponse {
	response := repositoryResponse{
		Owner: contents.Repository.Owner(), Repo: contents.Repository.Name(), DefaultBranch: contents.DefaultBranch,
		Pulls:    make([]repositoryPull, 0, len(contents.Pulls)),
		Branches: make([]repositoryBranch, 0, len(contents.Branches)),
		Tags:     make([]repositoryTag, 0, len(contents.Tags)),
		Commits:  make([]repositoryCommit, 0, len(contents.Commits)),
	}
	for _, pull := range contents.Pulls {
		response.Pulls = append(response.Pulls, repositoryPull{
			Number: pull.Number, Title: pull.Title, State: pull.State.String(), IsDraft: pull.IsDraft,
			BaseRef: pull.BaseRef, HeadRef: pull.HeadRef, Additions: pull.Additions, Deletions: pull.Deletions,
			ChangedFiles: pull.ChangedFiles, UpdatedAt: wireTime(pull.UpdatedAt),
		})
	}
	for _, branch := range contents.Branches {
		if branch.Name == contents.DefaultBranch {
			continue
		}
		if branch.Pull != nil && branch.Pull.State == pullrequest.StateMerged {
			response.BranchesMerged++
			continue
		}
		listed := repositoryBranch{Name: branch.Name, SHA: branch.SHA.String(), CommittedAt: wireTime(branch.CommittedAt), Subject: branch.Subject}
		if pull := branch.Pull; pull != nil {
			listed.Pull = &repositoryBranchPull{Number: pull.Number, State: pull.State.String(), BaseRef: pull.BaseRef}
		}
		response.Branches = append(response.Branches, listed)
	}
	for _, tag := range contents.Tags {
		response.Tags = append(response.Tags, repositoryTag{Name: tag.Name, SHA: tag.SHA.String(), CommittedAt: wireTime(tag.CommittedAt)})
	}
	for _, commit := range contents.Commits {
		response.Commits = append(response.Commits, repositoryCommit{
			SHA: commit.SHA.String(), Subject: commit.Subject, CommittedAt: wireTime(commit.CommittedAt), Pull: commit.Pull,
		})
	}
	// Times in one zone and one form sort as text. GitHub's order stays among
	// commits of the same second.
	slices.SortStableFunc(response.Branches, func(left repositoryBranch, right repositoryBranch) int {
		return strings.Compare(right.CommittedAt, left.CommittedAt)
	})
	slices.SortStableFunc(response.Tags, func(left repositoryTag, right repositoryTag) int {
		return strings.Compare(right.CommittedAt, left.CommittedAt)
	})
	return response
}

// wireTime writes a time as the wire format has them, "" for none.
func wireTime(moment time.Time) string {
	if moment.IsZero() {
		return ""
	}
	return moment.UTC().Truncate(time.Second).Format(time.RFC3339)
}

// describeGitHubFailure words what went wrong with a question to GitHub that
// has no git in it.
func describeGitHubFailure(ctx context.Context, err error) error {
	problem := &Problem{}
	switch {
	case errors.As(err, &problem), errors.Is(err, contain.ErrPanicked):
		return err
	case errors.Is(ctx.Err(), context.DeadlineExceeded):
		return &Problem{Code: "github_error", Status: http.StatusBadGateway, Title: "GitHub took too long to answer.", Advice: "Check your connection, then try again."}
	case ctx.Err() != nil:
		return &Problem{Code: "cancelled", Status: http.StatusConflict, Title: "Cancelled.", Advice: ""}
	}
	if problem := describeGitHubError(err); problem != nil {
		return problem
	}
	return err
}

// describeGitHubError is nil for a failure that is not GitHub's.
func describeGitHubError(err error) *Problem {
	rateLimit := &github.RateLimitError{}
	switch {
	case errors.As(err, &rateLimit) && rateLimit.HeldBack:
		return &Problem{Code: "github_error", Status: http.StatusBadGateway, Title: "Tree Glance asked GitHub a lot in the last minute, and holds back.", Advice: "Try again in " + minutes(rateLimit.RetryAfterSeconds) + "."}
	case errors.As(err, &rateLimit):
		return &Problem{Code: "github_error", Status: http.StatusBadGateway, Title: "GitHub asks Tree Glance to wait.", Advice: "Try again in " + minutes(rateLimit.RetryAfterSeconds) + "."}
	case errors.Is(err, github.ErrUpstream):
		return &Problem{Code: "github_error", Status: http.StatusBadGateway, Title: "GitHub did not answer as it should.", Advice: "Check your connection, then try again. (" + err.Error() + ")"}
	}
	return nil
}

/* ---- a repository's folders ---- */

type repositoryFolder struct {
	Folder string `json:"folder"`
	Place  string `json:"place"`
	// HeadRef is "" when HEAD is detached.
	HeadRef     string `json:"headRef"`
	HeadSHA     string `json:"headSha"`
	CommittedAt string `json:"committedAt"`
	// BaseRef is what a click compares the folder with, "" for nothing.
	BaseRef     string `json:"baseRef"`
	Ahead       int64  `json:"ahead"`
	Uncommitted int64  `json:"uncommitted"`
}

// repositoryFolders lists the folders on the list that are checkouts of the
// repository, and every worktree that git knows of them. Listing them opens
// them: they are checkouts of a repository that somebody opened by hand. What
// git cannot count in one of them is zero there, and the others are listed
// all the same.
func (server *LocalServer) repositoryFolders(request *http.Request, repository pullrequest.Repository) (any, error) {
	ctx, cancel := context.WithTimeout(request.Context(), foldersTimeout)
	defer cancel()
	onList, folderRepositories := server.recentFolders(ctx, server.recentEntries())
	checkouts := make([]string, 0, len(onList))
	for _, folder := range onList {
		if strings.EqualFold(folderRepositories[folder].String(), repository.String()) {
			checkouts = append(checkouts, folder)
		}
	}
	worktrees := make([][]string, len(checkouts))
	server.inParallel(ctx, "listing a folder's worktrees", len(checkouts), func(index int) {
		opened, err := server.config.OpenFolder(ctx, checkouts[index], "")
		if err != nil {
			return
		}
		// Itself too, for a git that cannot list worktrees.
		worktrees[index] = []string{opened.Root()}
		if listed, err := opened.Worktrees(ctx); err == nil {
			worktrees[index] = append(worktrees[index], listed...)
		}
	})
	paths := make([]string, 0, len(checkouts))
	for _, listed := range worktrees {
		for _, path := range listed {
			if !slices.Contains(paths, path) {
				paths = append(paths, path)
			}
		}
	}
	read := make([]*repositoryFolder, len(paths))
	server.inParallel(ctx, "reading a folder", len(paths), func(index int) {
		opened, err := server.config.OpenFolder(ctx, paths[index], "")
		if err != nil {
			return
		}
		checkout := opened.Checkout(ctx)
		// Without a commit there is nothing to show of a folder: it has none
		// yet, or git could not read it.
		if checkout.HeadSHA == "" {
			return
		}
		read[index] = &repositoryFolder{
			Folder: opened.Root(), Place: server.config.Desktop.Place(opened.Root()), HeadRef: checkout.HeadRef, HeadSHA: checkout.HeadSHA,
			CommittedAt: wireTime(checkout.CommittedAt), BaseRef: checkout.BaseRef, Ahead: checkout.Ahead, Uncommitted: checkout.Uncommitted,
		}
	})
	folders := make([]repositoryFolder, 0, len(read))
	for _, folder := range read {
		// Two paths can lead to one folder, through a link.
		if folder == nil || slices.ContainsFunc(folders, func(listed repositoryFolder) bool { return listed.Folder == folder.Folder }) {
			continue
		}
		folders = append(folders, *folder)
		server.opened.add(folder.Folder)
	}
	slices.SortFunc(folders, compareRepositoryFolders)
	return struct {
		Folders []repositoryFolder `json:"folders"`
	}{folders}, nil
}

// compareRepositoryFolders puts the folders with work in them first, then
// the newest commit first.
func compareRepositoryFolders(left repositoryFolder, right repositoryFolder) int {
	leftHasWork, rightHasWork := left.Ahead > 0 || left.Uncommitted > 0, right.Ahead > 0 || right.Uncommitted > 0
	if leftHasWork != rightHasWork {
		if leftHasWork {
			return -1
		}
		return 1
	}
	if order := strings.Compare(right.CommittedAt, left.CommittedAt); order != 0 {
		return order
	}
	return strings.Compare(left.Folder, right.Folder)
}
