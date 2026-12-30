package github

import (
	"context"
	"time"

	"treeglance/internal/pullrequest"
)

// forYouMax is how many pull requests of each kind one answer lists: more
// than somebody has open at a time, and few enough to read at a glance.
const forYouMax = 30

const (
	forYouReviewSearch = "is:pr is:open archived:false review-requested:@me sort:updated-desc"
	forYouOwnSearch    = "is:pr is:open archived:false author:@me sort:updated-desc"
)

// forYouQuery asks, in one request, for the open pull requests that wait for
// a review by the login, or by a team it is in, and for the open ones that
// the login wrote, in every repository that the login reads.
const forYouQuery = `query($review:String!,$own:String!){
  viewer{ login }
  review: search(query:$review, type:ISSUE, first:30){ issueCount nodes{ ...pull } }
  own: search(query:$own, type:ISSUE, first:30){ issueCount nodes{ ...pull } }
}
fragment pull on PullRequest{
  number title isDraft baseRefName headRefName additions deletions changedFiles updatedAt author{ login } repository{ nameWithOwner isPrivate }
}`

// ForYou is what waits for the login on GitHub, and what the login has open
// there, each with the one updated most recently first.
type ForYou struct {
	Login string
	// Searched is false when GitHub said whose login this is and failed at
	// the searches, as it may for a login that is not let to search. Then both
	// lists are empty, and that says nothing about what waits.
	Searched bool
	// Review are the open pull requests that wait for the login's review.
	Review []ForYouPull
	// Own are the open pull requests that the login wrote.
	Own []ForYouPull
	// ReviewTotal and OwnTotal count all of each kind, listed or not.
	ReviewTotal int
	OwnTotal    int
}

// ForYouPull is an open pull request, with the repository it is in.
type ForYouPull struct {
	// Repository has GitHub's casing.
	Repository   pullrequest.Repository
	Number       int32
	Title        string
	IsDraft      bool
	BaseRef      string
	HeadRef      string
	Additions    int64
	Deletions    int64
	ChangedFiles int64
	UpdatedAt    time.Time
	// Author is "" for an account that is gone.
	Author string
}

type graphqlForYouResponse struct {
	Data *struct {
		Viewer *struct {
			Login string `json:"login"`
		} `json:"viewer"`
		Review *graphqlForYouSearch `json:"review"`
		Own    *graphqlForYouSearch `json:"own"`
	} `json:"data"`
	Errors []graphqlError `json:"errors"`
}

type graphqlForYouSearch struct {
	IssueCount int `json:"issueCount"`
	// Pointers, because GitHub writes null for a node it cannot read. A node
	// that is no pull request has no number.
	Nodes []*graphqlForYouPull `json:"nodes"`
}

type graphqlForYouPull struct {
	graphqlContentsPull
	Repository *struct {
		NameWithOwner string `json:"nameWithOwner"`
		// A pointer, so a missing field is an error rather than "public".
		IsPrivate *bool `json:"isPrivate"`
	} `json:"repository"`
}

// FetchForYou asks GitHub with one request. A client that may not show
// private repositories gets the pull requests of public ones.
func (client *Client) FetchForYou(ctx context.Context) (ForYou, error) {
	var decoded graphqlForYouResponse
	request := graphqlRequest{Query: forYouQuery, Variables: graphqlVariables{Review: forYouReviewSearch, Own: forYouOwnSearch}}
	header, err := client.postGraphQLInto(ctx, request, &decoded)
	if err != nil {
		return ForYou{}, err
	}
	for _, graphqlErr := range decoded.Errors[:min(len(decoded.Errors), graphqlErrorsLoggedMax)] {
		client.logger.Warn("github GraphQL error", "query", "for you", "type", graphqlErr.Type, "message", graphqlErr.Message)
	}
	// What GitHub says about a search alone, other than to wait, costs the
	// lists and not the answer: whose login this is stands.
	aboutLogin := decoded.Errors[:0:0]
	for _, graphqlErr := range decoded.Errors {
		isAboutSearch := len(graphqlErr.Path) > 0 && (graphqlErr.Path[0] == "review" || graphqlErr.Path[0] == "own")
		if !isAboutSearch || graphqlErr.Type == graphqlErrorRateLimited {
			aboutLogin = append(aboutLogin, graphqlErr)
		}
	}
	if err := client.classifyGraphQL(aboutLogin, header); err != nil {
		return ForYou{}, err
	}
	if decoded.Data == nil || decoded.Data.Viewer == nil || decoded.Data.Viewer.Login == "" {
		return ForYou{}, upstreamError(graphqlOperationName, "response names no account")
	}
	if decoded.Data.Review == nil || decoded.Data.Own == nil {
		if len(decoded.Errors) == 0 {
			return ForYou{}, upstreamError(graphqlOperationName, "response lacks a search")
		}
		return ForYou{Login: decoded.Data.Viewer.Login, Review: []ForYouPull{}, Own: []ForYouPull{}}, nil
	}
	review, err := client.parseForYouSearch(decoded.Data.Review)
	if err != nil {
		return ForYou{}, err
	}
	own, err := client.parseForYouSearch(decoded.Data.Own)
	if err != nil {
		return ForYou{}, err
	}
	return ForYou{
		Login: decoded.Data.Viewer.Login, Searched: true, Review: review, Own: own,
		ReviewTotal: decoded.Data.Review.IssueCount, OwnTotal: decoded.Data.Own.IssueCount,
	}, nil
}

func (client *Client) parseForYouSearch(found *graphqlForYouSearch) ([]ForYouPull, error) {
	if len(found.Nodes) > forYouMax || found.IssueCount < 0 {
		return nil, upstreamError(graphqlOperationName, "more pull requests than were asked for")
	}
	pulls := make([]ForYouPull, 0, len(found.Nodes))
	for _, node := range found.Nodes {
		// A search lists issues too; one that is no pull request comes empty.
		if node == nil || node.Repository == nil {
			continue
		}
		if node.Repository.IsPrivate == nil {
			return nil, upstreamError(graphqlOperationName, "repository.isPrivate is missing")
		}
		if *node.Repository.IsPrivate && !client.allowPrivate {
			continue
		}
		repository, err := pullrequest.ParseNameWithOwner(node.Repository.NameWithOwner)
		if err != nil {
			return nil, upstreamError(graphqlOperationName, "nameWithOwner: "+err.Error())
		}
		// Every one of them is open: that is what was searched for.
		node.State, node.Merged = "OPEN", false
		pull, err := parseRepositoryPull(&node.graphqlContentsPull)
		if err != nil {
			return nil, err
		}
		pulls = append(pulls, ForYouPull{
			Repository: repository, Number: pull.Number, Title: pull.Title, IsDraft: pull.IsDraft, BaseRef: pull.BaseRef, HeadRef: pull.HeadRef,
			Additions: pull.Additions, Deletions: pull.Deletions, ChangedFiles: pull.ChangedFiles, UpdatedAt: pull.UpdatedAt, Author: pull.Author,
		})
	}
	return pulls, nil
}
