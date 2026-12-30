package github

import (
	"context"
	"errors"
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
// request. GitHub puts tags by the date of their commits, newest first, but
// not branches: asked for the same order, it gives them by name, from the end
// of the alphabet. It has no other order for them than by name, so the
// branches are sorted here, and a repository with more than a hundred shows
// the hundred that GitHub gave. An annotated tag is a Tag that points at its
// commit.
const repositoryContentsQuery = `query($owner:String!,$name:String!){
  repository(owner:$owner,name:$name){
    isPrivate nameWithOwner
    defaultBranchRef{
      name
      target{ ... on Commit{ history(first:50){ nodes{
        oid messageHeadline committedDate associatedPullRequests(first:1){ nodes{ number } }
      } } } }
    }
    pullRequests(first:50, orderBy:{field:UPDATED_AT,direction:DESC}){ nodes{
      number title state isDraft merged baseRefName headRefName additions deletions changedFiles updatedAt
    } }
    branches: refs(refPrefix:"refs/heads/", first:100, orderBy:{field:TAG_COMMIT_DATE,direction:DESC}){ nodes{
      name
      target{ ... on Commit{ oid committedDate messageHeadline } }
      associatedPullRequests(first:1, orderBy:{field:UPDATED_AT,direction:DESC}){ nodes{ number state merged baseRefName } }
    } }
    tags: refs(refPrefix:"refs/tags/", first:50, orderBy:{field:TAG_COMMIT_DATE,direction:DESC}){ nodes{
      name
      target{ ... on Commit{ oid committedDate } ... on Tag{ target{ ... on Commit{ oid committedDate } } } }
    } }
  }
}`

// RepositoryContents is what a repository holds, for somebody who chooses
// what to compare. Every list is in GitHub's order.
type RepositoryContents struct {
	// Repository has GitHub's casing.
	Repository pullrequest.Repository
	// DefaultBranch is "" for a repository without commits.
	DefaultBranch string
	// Pulls are the ones updated last, newest first.
	Pulls []RepositoryPull
	// Branches are in no order of use, and the default one is among them.
	Branches []RepositoryBranch
	// Tags are the ones on the newest commits, newest first.
	Tags []RepositoryTag
	// Commits are the newest of the default branch, newest first.
	Commits []RepositoryCommit
}

type RepositoryPull struct {
	Number       int32
	Title        string
	State        pullrequest.State
	IsDraft      bool
	BaseRef      string
	HeadRef      string
	Additions    int64
	Deletions    int64
	ChangedFiles int64
	UpdatedAt    time.Time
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
				Nodes []*graphqlContentsCommit `json:"nodes"`
			} `json:"history"`
		} `json:"target"`
	} `json:"defaultBranchRef"`
	PullRequests struct {
		Nodes []*graphqlContentsPull `json:"nodes"`
	} `json:"pullRequests"`
	Branches struct {
		Nodes []*graphqlContentsRef `json:"nodes"`
	} `json:"branches"`
	Tags struct {
		Nodes []*graphqlContentsRef `json:"nodes"`
	} `json:"tags"`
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
		Query:     repositoryContentsQuery,
		Variables: graphqlVariables{Owner: repository.Owner(), Name: repository.Name()},
	}
	var decoded graphqlContentsResponse
	header, err := client.postGraphQLInto(ctx, request, &decoded)
	if err != nil {
		return RepositoryContents{}, err
	}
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
	if err := classifyGraphQLErrors(decoded.Errors, header, time.Now()); err != nil {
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
	return contents, nil
}

func parseRepositoryContents(found *graphqlContents) (RepositoryContents, error) {
	canonical, err := pullrequest.ParseNameWithOwner(found.NameWithOwner)
	if err != nil {
		return RepositoryContents{}, upstreamError(graphqlOperationName, "nameWithOwner: "+err.Error())
	}
	if len(found.PullRequests.Nodes) > repositoryPullsMax || len(found.Branches.Nodes) > repositoryBranchesMax || len(found.Tags.Nodes) > repositoryTagsMax {
		return RepositoryContents{}, upstreamError(graphqlOperationName, "a list is longer than requested")
	}
	contents := RepositoryContents{
		Repository: canonical,
		Pulls:      make([]RepositoryPull, 0, len(found.PullRequests.Nodes)),
		Branches:   make([]RepositoryBranch, 0, len(found.Branches.Nodes)),
		Tags:       make([]RepositoryTag, 0, len(found.Tags.Nodes)),
		Commits:    make([]RepositoryCommit, 0, repositoryCommitsMax),
	}
	for _, node := range found.PullRequests.Nodes {
		if node == nil {
			continue
		}
		pull, err := parseRepositoryPull(node)
		if err != nil {
			return RepositoryContents{}, err
		}
		contents.Pulls = append(contents.Pulls, pull)
	}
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
	if len(history) > repositoryCommitsMax {
		return RepositoryContents{}, upstreamError(graphqlOperationName, "a list is longer than requested")
	}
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
	return RepositoryPull{
		Number: number, Title: node.Title, State: state, IsDraft: node.IsDraft, BaseRef: node.BaseRefName, HeadRef: node.HeadRefName,
		Additions: node.Additions, Deletions: node.Deletions, ChangedFiles: node.ChangedFiles, UpdatedAt: updatedAt.UTC(),
	}, nil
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
