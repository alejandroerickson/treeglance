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
	// compareResponseBytesMax is generous: the page asked for lists one
	// commit and no files.
	compareResponseBytesMax = 8 << 20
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
	// Only the first page carries files, and with them megabytes of patches.
	url := client.restBaseURL + "/repos/" + repository.Owner() + "/" + repository.Name() +
		"/compare/" + base.String() + "..." + head.String() + "?per_page=1&page=2"
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return pullrequest.CommitSHA{}, upstreamError(compareOperationName, "building request: "+err.Error())
	}
	request.Header.Set("Accept", "application/vnd.github+json")
	request.Header.Set("X-GitHub-Api-Version", restAPIVersion)
	response, err := client.send(request)
	if err != nil {
		return pullrequest.CommitSHA{}, upstreamError(compareOperationName, "transport: "+err.Error())
	}
	defer client.finish(response)
	if err := client.checkStatus(response, compareOperationName); err != nil {
		return pullrequest.CommitSHA{}, err
	}
	var comparison struct {
		MergeBaseCommit struct {
			SHA string `json:"sha"`
		} `json:"merge_base_commit"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, compareResponseBytesMax)).Decode(&comparison); err != nil {
		return pullrequest.CommitSHA{}, upstreamError(compareOperationName, "malformed response: "+err.Error())
	}
	mergeBase, err := pullrequest.ParseCommitSHA(comparison.MergeBaseCommit.SHA)
	if err != nil {
		return pullrequest.CommitSHA{}, upstreamError(compareOperationName, "merge_base_commit: "+err.Error())
	}
	return mergeBase, nil
}
