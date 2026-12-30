package github

import (
	"context"
	"errors"
	"slices"
	"time"

	"treeglance/internal/pullrequest"
)

const (
	repositoryPullsMax    = 50
	repositoryBranchesMax = 100
	repositoryTagsMax     = 50
	repositoryCommitsMax  = 50
)

// repositoryContentsQuery lists what somebody may want to compare, in one
// request. The open pull requests are asked for apart from the merged and
// closed ones, so that a repository that merges a lot still shows what is
// open. Only the open ones come with the counts of their files and lines:
// GitHub works those out for each pull request as it is asked, and for a
// hundred of them in a large repository it takes longer than GitHub lets one
// request take. Which of them wait for the login's review is a search, the only
// question GitHub answers for a review asked of a team as well as of a
// person. GitHub puts tags by the date of their commits, newest first, but
// not branches: asked for the same order, it gives them by name, from the end
// of the alphabet. It has no other order for them than by name, so the
// branches are sorted here, and a repository with more than a hundred shows
// the hundred that GitHub gave. An annotated tag is a Tag that points at its
// commit.
const repositoryContentsQuery = `query($owner:String!,$name:String!,$asked:String!){
  viewer{ login }
  asked: search(query:$asked, type:ISSUE, first:50){ nodes{ ... on PullRequest{ number } } }
  repository(owner:$owner,name:$name){
    isPrivate nameWithOwner
    defaultBranchRef{
      name
      target{ ... on Commit{ history(first:50){ totalCount nodes{
        oid messageHeadline committedDate associatedPullRequests(first:1){ nodes{ number } }
      } } } }
    }
    open: pullRequests(first:50, states:OPEN, orderBy:{field:UPDATED_AT,direction:DESC}){ totalCount nodes{
      number title state isDraft merged baseRefName headRefName additions deletions changedFiles updatedAt author{ login } viewerDidAuthor
    } }
    done: pullRequests(first:50, states:[MERGED,CLOSED], orderBy:{field:UPDATED_AT,direction:DESC}){ totalCount nodes{
      number title state isDraft merged baseRefName headRefName updatedAt author{ login } viewerDidAuthor
    } }
    branches: refs(refPrefix:"refs/heads/", first:100, orderBy:{field:TAG_COMMIT_DATE,direction:DESC}){ totalCount nodes{
      name
      target{ ... on Commit{ oid committedDate messageHeadline } }
      associatedPullRequests(first:1, orderBy:{field:UPDATED_AT,direction:DESC}){ nodes{ number state merged baseRefName } }
    } }
    tags: refs(refPrefix:"refs/tags/", first:50, orderBy:{field:TAG_COMMIT_DATE,direction:DESC}){ totalCount nodes{
      name
      target{ ... on Commit{ oid committedDate } ... on Tag{ target{ ... on Commit{ oid committedDate } } } }
    } }
  }
}`

// searchAlias is what the query calls its search. An error about it alone
// costs the marks for a review that is asked for, and not the lists.
const searchAlias = "asked"

// RepositoryContents is what a repository holds, for somebody who chooses
// what to compare. Every list is in GitHub's order.
type RepositoryContents struct {
	// Repository has GitHub's casing.
	Repository pullrequest.Repository
	// DefaultBranch is "" for a repository without commits.
	DefaultBranch string
	// Login is whose login asked, "" when GitHub did not say.
	Login string
	// Pulls are the open ones that were updated most recently and the merged
	// and closed ones that were, the one updated most recently first.
	Pulls []RepositoryPull
	// Totals count what the repository has, listed here or not.
	Totals RepositoryTotals
	// Branches are in no order of use, and the default one is among them.
	Branches []RepositoryBranch
	// Tags are the ones on the newest commits, newest first.
	Tags []RepositoryTag
	// Commits are the newest of the default branch, newest first.
	Commits []RepositoryCommit
}

// RepositoryTotals counts everything of a kind that the repository has on
// GitHub, of which the lists hold the most recent.
type RepositoryTotals struct {
	OpenPulls int
	// DonePulls counts the merged and the closed ones together.
	DonePulls int
	Branches  int
	Tags      int
	// Commits counts those of the default branch.
	Commits int
}

type RepositoryPull struct {
	Number  int32
	Title   string
	State   pullrequest.State
	IsDraft bool
	BaseRef string
	HeadRef string
	// HasCounts is false for a merged or closed one, whose counts GitHub was
	// not asked for: then the three below are zero.
	HasCounts    bool
	Additions    int64
	Deletions    int64
	ChangedFiles int64
	UpdatedAt    time.Time
	// Author is "" for an account that is gone.
	Author string
	// IsOwn is true for one that the login that asks wrote.
	IsOwn bool
	// AsksReview is true for one that waits for a review by the login that
	// asks, or by a team it is in.
	AsksReview bool
}

type RepositoryBranch struct {
	Name        string
	SHA         pullrequest.CommitSHA
	CommittedAt time.Time
	// Subject is the first line of its last commit's message.
	Subject string
	// Pull is the pull request from this branch that was updated last, nil
	// when it has none.
	Pull *BranchPull
}

type BranchPull struct {
	Number  int32
	State   pullrequest.State
	BaseRef string
}

// RepositoryTag has the commit that the tag ends at.
type RepositoryTag struct {
	Name        string
	SHA         pullrequest.CommitSHA
	CommittedAt time.Time
}

type RepositoryCommit struct {
	SHA         pullrequest.CommitSHA
	Subject     string
	CommittedAt time.Time
	// Pull is the pull request that the commit came in with, 0 for none.
	Pull int32
}

type graphqlContentsResponse struct {
	Data *struct {
		Viewer *struct {
			Login string `json:"login"`
		} `json:"viewer"`
		// Asked is null when the search failed.
		Asked *struct {
			// A node that is no pull request has no number.
			Nodes []*struct {
				Number int64 `json:"number"`
			} `json:"nodes"`
		} `json:"asked"`
		Repository *graphqlContents `json:"repository"`
	} `json:"data"`
	Errors []graphqlError `json:"errors"`
}

// Lists hold pointers, because GitHub writes null for a node it cannot read.
type graphqlContents struct {
	IsPrivate        *bool  `json:"isPrivate"`
	NameWithOwner    string `json:"nameWithOwner"`
	DefaultBranchRef *struct {
		Name   string `json:"name"`
		Target *struct {
			History struct {
				TotalCount int                      `json:"totalCount"`
				Nodes      []*graphqlContentsCommit `json:"nodes"`
			} `json:"history"`
		} `json:"target"`
	} `json:"defaultBranchRef"`
	Open     graphqlContentsPulls `json:"open"`
	Done     graphqlContentsPulls `json:"done"`
	Branches struct {
		TotalCount int                   `json:"totalCount"`
		Nodes      []*graphqlContentsRef `json:"nodes"`
	} `json:"branches"`
	Tags struct {
		TotalCount int                   `json:"totalCount"`
		Nodes      []*graphqlContentsRef `json:"nodes"`
	} `json:"tags"`
}

type graphqlContentsPulls struct {
	TotalCount int                    `json:"totalCount"`
	Nodes      []*graphqlContentsPull `json:"nodes"`
}

type graphqlContentsCommit struct {
	Oid                    string `json:"oid"`
	MessageHeadline        string `json:"messageHeadline"`
	CommittedDate          string `json:"committedDate"`
	AssociatedPullRequests struct {
		Nodes []*graphqlContentsPull `json:"nodes"`
	} `json:"associatedPullRequests"`
}

type graphqlContentsPull struct {
	Number       int64  `json:"number"`
	Title        string `json:"title"`
	State        string `json:"state"`
	IsDraft      bool   `json:"isDraft"`
	Merged       bool   `json:"merged"`
	BaseRefName  string `json:"baseRefName"`
	HeadRefName  string `json:"headRefName"`
	Additions    int64  `json:"additions"`
	Deletions    int64  `json:"deletions"`
	ChangedFiles int64  `json:"changedFiles"`
	UpdatedAt    string `json:"updatedAt"`
	// Author is null for an account that is gone.
	Author *struct {
		Login string `json:"login"`
	} `json:"author"`
	ViewerDidAuthor bool `json:"viewerDidAuthor"`
}

type graphqlContentsRef struct {
	Name                   string                 `json:"name"`
	Target                 *graphqlContentsTarget `json:"target"`
	AssociatedPullRequests struct {
		Nodes []*graphqlContentsPull `json:"nodes"`
	} `json:"associatedPullRequests"`
}

// graphqlContentsTarget is a commit, or a tag with the commit as its target.
// Anything else, like a tag of a tree, has neither.
type graphqlContentsTarget struct {
	Oid             string                 `json:"oid"`
	CommittedDate   string                 `json:"committedDate"`
	MessageHeadline string                 `json:"messageHeadline"`
	Target          *graphqlContentsTarget `json:"target"`
}

// FetchRepositoryContents asks with one request. A repository that is missing
// is ErrNotFound, and so is a private one unless the client reads those.
func (client *Client) FetchRepositoryContents(ctx context.Context, repository pullrequest.Repository) (RepositoryContents, error) {
	request := graphqlRequest{
		Query: repositoryContentsQuery,
		Variables: graphqlVariables{
			Owner: repository.Owner(), Name: repository.Name(),
			// A repository's name holds nothing that a search reads as more than a name.
			Asked: "repo:" + repository.String() + " is:pr is:open review-requested:@me",
		},
	}
	var decoded graphqlContentsResponse
	header, err := client.postGraphQLInto(ctx, request, &decoded)
	if err != nil {
		return RepositoryContents{}, err
	}
	decoded.Errors = withoutSearchErrors(decoded.Errors)
	if decoded.Data == nil && len(decoded.Errors) == 0 {
		return RepositoryContents{}, upstreamError(graphqlOperationName, "response has neither data nor errors")
	}
	var found *graphqlContents
	if decoded.Data != nil {
		found = decoded.Data.Repository
	}
	// Before the errors are looked at, as for a pull request: nothing about a
	// private repository leaves here.
	if !client.allowPrivate && found != nil && found.IsPrivate != nil && *found.IsPrivate {
		return RepositoryContents{}, ErrNotFound
	}
	if err := client.classifyGraphQL(decoded.Errors, header); err != nil {
		if !errors.Is(err, ErrNotFound) {
			for _, graphqlErr := range decoded.Errors[:min(len(decoded.Errors), graphqlErrorsLoggedMax)] {
				client.logger.Warn("github GraphQL error", "repository", repository.String(), "type", graphqlErr.Type, "message", graphqlErr.Message)
			}
		}
		return RepositoryContents{}, err
	}
	if found == nil {
		return RepositoryContents{}, ErrNotFound
	}
	if found.IsPrivate == nil {
		return RepositoryContents{}, upstreamError(graphqlOperationName, "repository.isPrivate is missing")
	}
	contents, err := parseRepositoryContents(found)
	if err != nil {
		client.logger.Warn("github repository contents rejected", "repository", repository.String(), "error", err)
		return RepositoryContents{}, err
	}
	if decoded.Data.Viewer != nil {
		contents.Login = decoded.Data.Viewer.Login
	}
	if decoded.Data.Asked != nil {
		asked := make(map[int64]bool, len(decoded.Data.Asked.Nodes))
		for _, node := range decoded.Data.Asked.Nodes {
			if node != nil {
				asked[node.Number] = true
			}
		}
		for index := range contents.Pulls {
			contents.Pulls[index].AsksReview = asked[int64(contents.Pulls[index].Number)]
		}
	}
	return contents, nil
}

// withoutSearchErrors leaves out what GitHub says about the search alone,
// except that it is asked too much: without the search the lists are whole,
// only without the marks for a review that is asked for.
func withoutSearchErrors(graphqlErrors []graphqlError) []graphqlError {
	kept := graphqlErrors[:0:0]
	for _, graphqlErr := range graphqlErrors {
		isAboutSearch := len(graphqlErr.Path) > 0 && graphqlErr.Path[0] == searchAlias
		if !isAboutSearch || graphqlErr.Type == graphqlErrorRateLimited {
			kept = append(kept, graphqlErr)
		}
	}
	return kept
}

func parseRepositoryContents(found *graphqlContents) (RepositoryContents, error) {
	canonical, err := pullrequest.ParseNameWithOwner(found.NameWithOwner)
	if err != nil {
		return RepositoryContents{}, upstreamError(graphqlOperationName, "nameWithOwner: "+err.Error())
	}
	if len(found.Open.Nodes) > repositoryPullsMax || len(found.Done.Nodes) > repositoryPullsMax ||
		len(found.Branches.Nodes) > repositoryBranchesMax || len(found.Tags.Nodes) > repositoryTagsMax {
		return RepositoryContents{}, upstreamError(graphqlOperationName, "a list is longer than requested")
	}
	if found.Open.TotalCount < 0 || found.Done.TotalCount < 0 || found.Branches.TotalCount < 0 || found.Tags.TotalCount < 0 {
		return RepositoryContents{}, upstreamError(graphqlOperationName, "a negative count")
	}
	contents := RepositoryContents{
		Repository: canonical,
		Pulls:      make([]RepositoryPull, 0, len(found.Open.Nodes)+len(found.Done.Nodes)),
		Branches:   make([]RepositoryBranch, 0, len(found.Branches.Nodes)),
		Tags:       make([]RepositoryTag, 0, len(found.Tags.Nodes)),
		Commits:    make([]RepositoryCommit, 0, repositoryCommitsMax),
		Totals: RepositoryTotals{
			OpenPulls: found.Open.TotalCount, DonePulls: found.Done.TotalCount,
			Branches: found.Branches.TotalCount, Tags: found.Tags.TotalCount,
		},
	}
	for index, nodes := range [][]*graphqlContentsPull{found.Open.Nodes, found.Done.Nodes} {
		for _, node := range nodes {
			if node == nil {
				continue
			}
			pull, err := parseRepositoryPull(node)
			if err != nil {
				return RepositoryContents{}, err
			}
			// Only the open ones were asked for their counts.
			pull.HasCounts = index == 0
			contents.Pulls = append(contents.Pulls, pull)
		}
	}
	// Each of the two is newest first already: this weaves them.
	slices.SortStableFunc(contents.Pulls, func(left RepositoryPull, right RepositoryPull) int {
		return right.UpdatedAt.Compare(left.UpdatedAt)
	})
	for _, node := range found.Branches.Nodes {
		// A branch always names a commit; one that does not is left out, as a tag is.
		if node == nil || node.Target == nil || node.Target.Oid == "" {
			continue
		}
		sha, committedAt, err := parseContentsCommit(node.Target.Oid, node.Target.CommittedDate)
		if err != nil {
			return RepositoryContents{}, err
		}
		branch := RepositoryBranch{Name: node.Name, SHA: sha, CommittedAt: committedAt, Subject: node.Target.MessageHeadline}
		if pulls := node.AssociatedPullRequests.Nodes; len(pulls) > 0 && pulls[0] != nil {
			number, state, err := parsePullNumberAndState(pulls[0])
			if err != nil {
				return RepositoryContents{}, err
			}
			branch.Pull = &BranchPull{Number: number, State: state, BaseRef: pulls[0].BaseRefName}
		}
		contents.Branches = append(contents.Branches, branch)
	}
	for _, node := range found.Tags.Nodes {
		if node == nil || node.Target == nil {
			continue
		}
		commit := node.Target
		if commit.Oid == "" {
			commit = commit.Target
		}
		// A tag of a tree, of a file, or of another tag ends at no commit here.
		if commit == nil || commit.Oid == "" {
			continue
		}
		sha, committedAt, err := parseContentsCommit(commit.Oid, commit.CommittedDate)
		if err != nil {
			return RepositoryContents{}, err
		}
		contents.Tags = append(contents.Tags, RepositoryTag{Name: node.Name, SHA: sha, CommittedAt: committedAt})
	}
	if found.DefaultBranchRef == nil {
		return contents, nil
	}
	contents.DefaultBranch = found.DefaultBranchRef.Name
	if found.DefaultBranchRef.Target == nil {
		return contents, nil
	}
	history := found.DefaultBranchRef.Target.History.Nodes
	if len(history) > repositoryCommitsMax || found.DefaultBranchRef.Target.History.TotalCount < 0 {
		return RepositoryContents{}, upstreamError(graphqlOperationName, "a list is longer than requested")
	}
	contents.Totals.Commits = found.DefaultBranchRef.Target.History.TotalCount
	for _, node := range history {
		if node == nil {
			continue
		}
		sha, committedAt, err := parseContentsCommit(node.Oid, node.CommittedDate)
		if err != nil {
			return RepositoryContents{}, err
		}
		commit := RepositoryCommit{SHA: sha, Subject: node.MessageHeadline, CommittedAt: committedAt}
		if pulls := node.AssociatedPullRequests.Nodes; len(pulls) > 0 && pulls[0] != nil {
			if pulls[0].Number < 1 || pulls[0].Number > pullrequest.NumberMax {
				return RepositoryContents{}, upstreamError(graphqlOperationName, "a pull request has no number")
			}
			commit.Pull = int32(pulls[0].Number)
		}
		contents.Commits = append(contents.Commits, commit)
	}
	return contents, nil
}

func parseRepositoryPull(node *graphqlContentsPull) (RepositoryPull, error) {
	number, state, err := parsePullNumberAndState(node)
	if err != nil {
		return RepositoryPull{}, err
	}
	if node.Additions < 0 || node.Deletions < 0 || node.ChangedFiles < 0 {
		return RepositoryPull{}, upstreamError(graphqlOperationName, "negative counts")
	}
	updatedAt, err := time.Parse(time.RFC3339, node.UpdatedAt)
	if err != nil {
		return RepositoryPull{}, upstreamError(graphqlOperationName, "updatedAt is not a time")
	}
	pull := RepositoryPull{
		Number: number, Title: node.Title, State: state, IsDraft: node.IsDraft, BaseRef: node.BaseRefName, HeadRef: node.HeadRefName,
		Additions: node.Additions, Deletions: node.Deletions, ChangedFiles: node.ChangedFiles, UpdatedAt: updatedAt.UTC(),
		IsOwn: node.ViewerDidAuthor,
	}
	if node.Author != nil {
		pull.Author = node.Author.Login
	}
	return pull, nil
}

func parsePullNumberAndState(node *graphqlContentsPull) (int32, pullrequest.State, error) {
	if node.Number < 1 || node.Number > pullrequest.NumberMax {
		return 0, 0, upstreamError(graphqlOperationName, "a pull request has no number")
	}
	state, ok := parseState(node.State, node.Merged)
	if !ok {
		return 0, 0, upstreamError(graphqlOperationName, "unknown state "+node.State)
	}
	return int32(node.Number), state, nil
}

func parseContentsCommit(oid string, committedDate string) (pullrequest.CommitSHA, time.Time, error) {
	sha, err := pullrequest.ParseCommitSHA(oid)
	if err != nil {
		return pullrequest.CommitSHA{}, time.Time{}, upstreamError(graphqlOperationName, "oid: "+err.Error())
	}
	committedAt, err := time.Parse(time.RFC3339, committedDate)
	if err != nil {
		return pullrequest.CommitSHA{}, time.Time{}, upstreamError(graphqlOperationName, "committedDate is not a time")
	}
	return sha, committedAt.UTC(), nil
}
