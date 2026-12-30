package github

import (
	"context"
	"slices"
	"strings"
	"time"

	"treeglance/internal/pullrequest"
)

// accountRepositoriesMax is how many of an account's repositories one answer
// lists. Somebody with more reaches the others by their names.
const accountRepositoriesMax = 100

// accountRepositoriesQuery lists the repositories of the account that the
// login belongs to: its own, the ones it was invited to, and those of its
// organizations, the one pushed to last first. GitHub leaves out what the
// login may not read.
const accountRepositoriesQuery = `query{
  viewer{
    login
    repositories(first:100, orderBy:{field:PUSHED_AT,direction:DESC}, affiliations:[OWNER,COLLABORATOR,ORGANIZATION_MEMBER], ownerAffiliations:[OWNER,COLLABORATOR,ORGANIZATION_MEMBER]){
      totalCount
      nodes{ nameWithOwner isPrivate isFork isArchived pushedAt description pullRequests(states:OPEN){ totalCount } }
    }
  }
}`

// AccountRepositories is what the login's account has on GitHub, for somebody
// who chooses a repository to look at.
type AccountRepositories struct {
	Login string
	// Repositories are the ones pushed to last, newest first.
	Repositories []AccountRepository
	// Total counts every one that GitHub has for the account, listed or not.
	Total int
}

type AccountRepository struct {
	// Repository has GitHub's casing.
	Repository pullrequest.Repository
	IsPrivate  bool
	IsFork     bool
	IsArchived bool
	// PushedAt is zero for a repository that nothing was pushed to.
	PushedAt    time.Time
	Description string
	// OpenPulls counts its open pull requests.
	OpenPulls int
}

type graphqlAccountResponse struct {
	Data *struct {
		Viewer *struct {
			Login        string `json:"login"`
			Repositories struct {
				TotalCount int `json:"totalCount"`
				// Pointers, because GitHub writes null for a node it cannot read.
				Nodes []*graphqlAccountRepository `json:"nodes"`
			} `json:"repositories"`
		} `json:"viewer"`
	} `json:"data"`
	Errors []graphqlError `json:"errors"`
}

type graphqlAccountRepository struct {
	NameWithOwner string `json:"nameWithOwner"`
	// A pointer, so a missing field is an error rather than "public".
	IsPrivate    *bool   `json:"isPrivate"`
	IsFork       bool    `json:"isFork"`
	IsArchived   bool    `json:"isArchived"`
	PushedAt     *string `json:"pushedAt"`
	Description  *string `json:"description"`
	PullRequests struct {
		TotalCount int `json:"totalCount"`
	} `json:"pullRequests"`
}

// FetchAccountRepositories asks GitHub, with one request, for the
// repositories of the account that the client's login belongs to. A client
// that may not show private repositories gets the public ones.
func (client *Client) FetchAccountRepositories(ctx context.Context) (AccountRepositories, error) {
	var decoded graphqlAccountResponse
	header, err := client.postGraphQLInto(ctx, graphqlRequest{Query: accountRepositoriesQuery}, &decoded)
	if err != nil {
		return AccountRepositories{}, err
	}
	if decoded.Data != nil && decoded.Data.Viewer != nil {
		decoded.Errors = withoutKeptRepositories(decoded.Errors)
	}
	if err := client.classifyGraphQL(decoded.Errors, header); err != nil {
		for _, graphqlErr := range decoded.Errors[:min(len(decoded.Errors), graphqlErrorsLoggedMax)] {
			client.logger.Warn("github GraphQL error", "query", "account repositories", "type", graphqlErr.Type, "message", graphqlErr.Message)
		}
		return AccountRepositories{}, err
	}
	if decoded.Data == nil || decoded.Data.Viewer == nil || decoded.Data.Viewer.Login == "" {
		return AccountRepositories{}, upstreamError(graphqlOperationName, "response names no account")
	}
	viewer := decoded.Data.Viewer
	if len(viewer.Repositories.Nodes) > accountRepositoriesMax || viewer.Repositories.TotalCount < 0 {
		return AccountRepositories{}, upstreamError(graphqlOperationName, "more repositories than were asked for")
	}
	account := AccountRepositories{
		Login: viewer.Login, Total: viewer.Repositories.TotalCount,
		Repositories: make([]AccountRepository, 0, len(viewer.Repositories.Nodes)),
	}
	for _, node := range viewer.Repositories.Nodes {
		if node == nil {
			continue
		}
		repository, err := parseAccountRepository(node)
		if err != nil {
			client.logger.Warn("github account repository rejected", "name", node.NameWithOwner, "error", err)
			return AccountRepositories{}, err
		}
		if repository.IsPrivate && !client.allowPrivate {
			continue
		}
		account.Repositories = append(account.Repositories, repository)
	}
	return account, nil
}

// withoutKeptRepositories leaves out what GitHub says about single
// repositories of organizations that keep the login out. Each comes as null
// in the list, and the others are not worse for it.
func withoutKeptRepositories(graphqlErrors []graphqlError) []graphqlError {
	return slices.DeleteFunc(slices.Clone(graphqlErrors), func(graphqlErr graphqlError) bool {
		isAboutOne := len(graphqlErr.Path) > 3 && graphqlErr.Path[1] == "repositories" && graphqlErr.Path[2] == "nodes"
		return isAboutOne && graphqlErr.Type == graphqlErrorForbidden
	})
}

func parseAccountRepository(node *graphqlAccountRepository) (AccountRepository, error) {
	owner, name, isNamed := strings.Cut(node.NameWithOwner, "/")
	if !isNamed {
		return AccountRepository{}, upstreamError(graphqlOperationName, "repository has no owner")
	}
	repository, err := pullrequest.ParseRepository(owner, name)
	if err != nil {
		return AccountRepository{}, upstreamError(graphqlOperationName, "repository name is not one: "+err.Error())
	}
	if node.IsPrivate == nil {
		return AccountRepository{}, upstreamError(graphqlOperationName, "repository.isPrivate is missing")
	}
	if node.PullRequests.TotalCount < 0 {
		return AccountRepository{}, upstreamError(graphqlOperationName, "a negative count of pull requests")
	}
	parsed := AccountRepository{
		Repository: repository, IsPrivate: *node.IsPrivate, IsFork: node.IsFork, IsArchived: node.IsArchived, OpenPulls: node.PullRequests.TotalCount,
	}
	if node.PushedAt != nil {
		pushedAt, err := time.Parse(time.RFC3339, *node.PushedAt)
		if err != nil {
			return AccountRepository{}, upstreamError(graphqlOperationName, "repository.pushedAt is not a time")
		}
		parsed.PushedAt = pushedAt
	}
	if node.Description != nil {
		parsed.Description = *node.Description
	}
	return parsed, nil
}
