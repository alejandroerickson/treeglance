package github

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"slices"
	"strings"

	"treeglance/internal/pullrequest"
)

const (
	compareOperationName = "compare"
	commitOperationName  = "commit"
	userOperationName    = "user"
	// withoutFiles asks for a page of a comparison that is past its files: only
	// the first page carries them, and with them megabytes of patches.
	withoutFiles = "?per_page=1&page=2"
	// withOneFile keeps a commit's answer small in the same way: its files come
	// in pages too, each with its patch.
	withOneFile = "?per_page=1"
	// jsonResponseBytesMax is generous: the page of a comparison that is asked
	// for lists one commit and no files.
	jsonResponseBytesMax = 8 << 20
)

// pullRequestMetadataQuery is the first page's query without the files.
const pullRequestMetadataQuery = `query($owner:String!,$name:String!,$number:Int!){
  repository(owner:$owner,name:$name){
    isPrivate nameWithOwner
    pullRequest(number:$number){
      title url state merged author{login} baseRefName headRefName baseRefOid headRefOid
      additions deletions changedFiles
    }
  }
}`

// FetchPullRequestMetadata returns the pull request without its files, for a
// caller that lists them with git. The counts are GitHub's.
func (client *Client) FetchPullRequestMetadata(ctx context.Context, id pullrequest.ID) (pullrequest.PullRequest, error) {
	repository, err := client.fetchRepositoryPage(ctx, id, pullRequestMetadataQuery, nil)
	if err != nil {
		return pullrequest.PullRequest{}, err
	}
	return parsePullRequestMetadata(id, repository)
}

// FetchMergeBase returns the commit where head left base, which is what
// GitHub compares a pull request's head with. Asking for it saves fetching
// the history that git would need to find it.
func (client *Client) FetchMergeBase(
	ctx context.Context, repository pullrequest.Repository, base pullrequest.CommitSHA, head pullrequest.CommitSHA,
) (pullrequest.CommitSHA, error) {
	compared, err := client.compare(ctx, repository, base.String(), head, nil)
	if err != nil {
		return pullrequest.CommitSHA{}, err
	}
	return parseCompareSHA("merge_base_commit", compared.MergeBaseCommit.SHA)
}

// Commit is what a branch, a tag or a SHA names in a repository.
type Commit struct {
	// Repository has GitHub's casing.
	Repository pullrequest.Repository
	SHA        pullrequest.CommitSHA
	// Subject is the first line of its message.
	Subject string
	// FirstParent is nil for a commit that has none.
	FirstParent *pullrequest.CommitSHA
}

// CommitComparison is how a commit stands to a base.
type CommitComparison struct {
	BaseSHA pullrequest.CommitSHA
	// BaseSubject is the first line of the base commit's message.
	BaseSubject string
	// MergeBaseSHA is where the two split.
	MergeBaseSHA pullrequest.CommitSHA
	// AheadBy counts the commits head has that base lacks, BehindBy the reverse.
	AheadBy  int64
	BehindBy int64
}

type restCommit struct {
	SHA     string `json:"sha"`
	HTMLURL string `json:"html_url"`
	Commit  struct {
		Message string `json:"message"`
	} `json:"commit"`
	Parents []struct {
		SHA string `json:"sha"`
	} `json:"parents"`
}

type restComparison struct {
	BaseCommit      restCommit `json:"base_commit"`
	MergeBaseCommit restCommit `json:"merge_base_commit"`
	// Pointers, so that an answer without them is not taken for "the same commit".
	AheadBy  *int64 `json:"ahead_by"`
	BehindBy *int64 `json:"behind_by"`
}

// FetchCommit asks which commit ref is: a branch, a tag or a SHA. A repository
// that the token cannot read, one that is empty, and a ref that it does not
// have are all ErrNotFound. It reads private repositories, so it is only for
// a client that answers to the token's owner alone.
func (client *Client) FetchCommit(ctx context.Context, repository pullrequest.Repository, ref string) (Commit, error) {
	assert(pullrequest.IsRef(ref), "the ref was checked")
	var found restCommit
	path := "/repos/" + repository.Owner() + "/" + repository.Name() + "/commits/" + pullrequest.EscapeRef(ref) + withOneFile
	// GitHub says 422 for a ref it does not have, and 409 for a repository without commits.
	notFound := []int{http.StatusNotFound, http.StatusUnprocessableEntity, http.StatusConflict}
	if err := client.getJSON(ctx, commitOperationName, path, notFound, &found); err != nil {
		return Commit{}, err
	}
	sha, err := pullrequest.ParseCommitSHA(found.SHA)
	if err != nil {
		return Commit{}, upstreamError(commitOperationName, "sha: "+err.Error())
	}
	commit := Commit{Repository: canonicalRepository(repository, found.HTMLURL), SHA: sha, Subject: firstLine(found.Commit.Message)}
	if len(found.Parents) > 0 {
		parent, err := pullrequest.ParseCommitSHA(found.Parents[0].SHA)
		if err != nil {
			return Commit{}, upstreamError(commitOperationName, "parent: "+err.Error())
		}
		commit.FirstParent = &parent
	}
	return commit, nil
}

// FetchComparison asks how head stands to base, which is a branch, a tag or a
// SHA. A base that the repository does not have is ErrNotFound. Like
// FetchCommit, it reads private repositories.
func (client *Client) FetchComparison(
	ctx context.Context, repository pullrequest.Repository, base string, head pullrequest.CommitSHA,
) (CommitComparison, error) {
	assert(pullrequest.IsRef(base), "the ref was checked")
	compared, err := client.compare(ctx, repository, base, head, []int{http.StatusNotFound})
	if err != nil {
		return CommitComparison{}, err
	}
	baseSHA, err := parseCompareSHA("base_commit", compared.BaseCommit.SHA)
	if err != nil {
		return CommitComparison{}, err
	}
	mergeBase, err := parseCompareSHA("merge_base_commit", compared.MergeBaseCommit.SHA)
	if err != nil {
		return CommitComparison{}, err
	}
	if compared.AheadBy == nil || compared.BehindBy == nil || *compared.AheadBy < 0 || *compared.BehindBy < 0 {
		return CommitComparison{}, upstreamError(compareOperationName, "ahead_by and behind_by are not counts")
	}
	return CommitComparison{
		BaseSHA: baseSHA, BaseSubject: firstLine(compared.BaseCommit.Commit.Message), MergeBaseSHA: mergeBase,
		AheadBy: *compared.AheadBy, BehindBy: *compared.BehindBy,
	}, nil
}

func (client *Client) compare(
	ctx context.Context, repository pullrequest.Repository, base string, head pullrequest.CommitSHA, notFound []int,
) (restComparison, error) {
	var compared restComparison
	path := "/repos/" + repository.Owner() + "/" + repository.Name() +
		"/compare/" + pullrequest.EscapeRef(base) + "..." + head.String() + withoutFiles
	err := client.getJSON(ctx, compareOperationName, path, notFound, &compared)
	return compared, err
}

func parseCompareSHA(field string, text string) (pullrequest.CommitSHA, error) {
	sha, err := pullrequest.ParseCommitSHA(text)
	if err != nil {
		return pullrequest.CommitSHA{}, upstreamError(compareOperationName, field+": "+err.Error())
	}
	return sha, nil
}

// canonicalRepository reads GitHub's casing of asked from a commit's address,
// https://github.com/{owner}/{repo}/commit/{sha}. Whatever else GitHub says
// there, the repository stays the one that was asked for.
func canonicalRepository(asked pullrequest.Repository, commitURL string) pullrequest.Repository {
	path, onGitHub := strings.CutPrefix(commitURL, pullRequestURLPrefix)
	segments := strings.Split(path, "/")
	if !onGitHub || len(segments) < 2 {
		return asked
	}
	canonical, err := pullrequest.ParseRepository(segments[0], segments[1])
	if err != nil || !strings.EqualFold(canonical.String(), asked.String()) {
		return asked
	}
	return canonical
}

func firstLine(message string) string {
	line, _, _ := strings.Cut(message, "\n")
	return strings.TrimSpace(line)
}

// FetchLogin returns whose token the client has, to name in an answer about
// what that account cannot see.
func (client *Client) FetchLogin(ctx context.Context) (string, error) {
	// Asked once: the name goes into every "… can't read …", and that is no reason to ask GitHub again.
	if known := client.login.Load(); known != nil {
		return *known, nil
	}
	var user struct {
		Login string `json:"login"`
	}
	if err := client.getJSON(ctx, userOperationName, "/user", nil, &user); err != nil {
		return "", err
	}
	if user.Login == "" {
		return "", upstreamError(userOperationName, "no login")
	}
	client.login.Store(&user.Login)
	return user.Login, nil
}

// getJSON takes the statuses in notFound for ErrNotFound. Any other status
// than 200 is a failure of GitHub's.
func (client *Client) getJSON(ctx context.Context, operation string, path string, notFound []int, into any) error {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, client.restBaseURL+path, nil)
	if err != nil {
		return upstreamError(operation, "building request: "+err.Error())
	}
	request.Header.Set("Accept", "application/vnd.github+json")
	request.Header.Set("X-GitHub-Api-Version", restAPIVersion)
	response, err := client.send(request)
	if err != nil {
		return client.notSent(operation, err)
	}
	defer client.finish(response)
	if slices.Contains(notFound, response.StatusCode) {
		// A rate limit answers 403 or 429, which are never among these.
		return ErrNotFound
	}
	if err := client.checkStatus(response, operation); err != nil {
		return err
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, jsonResponseBytesMax)).Decode(into); err != nil {
		return upstreamError(operation, "malformed response: "+err.Error())
	}
	return nil
}
