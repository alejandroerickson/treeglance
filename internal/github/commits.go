package github

import (
	"context"
	"encoding/json"
	"io"
	"net/http"

	"wtreef/internal/pullrequest"
)

const (
	compareOperationName = "compare"
	userOperationName    = "user"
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
	var comparison struct {
		MergeBaseCommit struct {
			SHA string `json:"sha"`
		} `json:"merge_base_commit"`
	}
	// Only the first page carries files, and with them megabytes of patches.
	path := "/repos/" + repository.Owner() + "/" + repository.Name() +
		"/compare/" + base.String() + "..." + head.String() + "?per_page=1&page=2"
	if err := client.getJSON(ctx, compareOperationName, path, &comparison); err != nil {
		return pullrequest.CommitSHA{}, err
	}
	mergeBase, err := pullrequest.ParseCommitSHA(comparison.MergeBaseCommit.SHA)
	if err != nil {
		return pullrequest.CommitSHA{}, upstreamError(compareOperationName, "merge_base_commit: "+err.Error())
	}
	return mergeBase, nil
}

// FetchLogin returns whose token the client has, to name in an answer about
// what that account cannot see.
func (client *Client) FetchLogin(ctx context.Context) (string, error) {
	var user struct {
		Login string `json:"login"`
	}
	if err := client.getJSON(ctx, userOperationName, "/user", &user); err != nil {
		return "", err
	}
	if user.Login == "" {
		return "", upstreamError(userOperationName, "no login")
	}
	return user.Login, nil
}

func (client *Client) getJSON(ctx context.Context, operation string, path string, into any) error {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, client.restBaseURL+path, nil)
	if err != nil {
		return upstreamError(operation, "building request: "+err.Error())
	}
	request.Header.Set("Accept", "application/vnd.github+json")
	request.Header.Set("X-GitHub-Api-Version", restAPIVersion)
	response, err := client.send(request)
	if err != nil {
		return upstreamError(operation, "transport: "+err.Error())
	}
	defer client.finish(response)
	if err := client.checkStatus(response, operation); err != nil {
		return err
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, jsonResponseBytesMax)).Decode(into); err != nil {
		return upstreamError(operation, "malformed response: "+err.Error())
	}
	return nil
}
