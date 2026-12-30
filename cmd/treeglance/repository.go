package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"

	"treeglance/internal/github"
	"treeglance/internal/localgit"
	"treeglance/internal/pullrequest"
	"treeglance/internal/server"
)

// storeNameBytes of a hash tell any two comparisons of a repository apart.
const storeNameBytes = 16

// repositories reads what a repository holds, and compares two of its
// commits, with the login and the commit stores that pull requests have.
type repositories struct {
	source *pullRequests
}

// Contents asks GitHub what the picker lists.
func (reader repositories) Contents(ctx context.Context, repository pullrequest.Repository) (github.RepositoryContents, error) {
	client, _, err := reader.source.login(ctx)
	if err != nil {
		return github.RepositoryContents{}, err
	}
	contents, err := client.FetchRepositoryContents(ctx, repository)
	if errors.Is(err, github.ErrNotFound) {
		return github.RepositoryContents{}, reader.source.noAccess(loginName(ctx, client)+" can't read "+repository.String()+".", "its name is wrong")
	}
	return contents, reader.source.explainLogin(err)
}

// OfAccount asks GitHub for the repositories of the account that is logged
// in, for somebody who chooses one to look at.
func (reader repositories) OfAccount(ctx context.Context) (github.AccountRepositories, error) {
	client, _, err := reader.source.login(ctx)
	if err != nil {
		return github.AccountRepositories{}, err
	}
	account, err := client.FetchAccountRepositories(ctx)
	return account, reader.source.explainLogin(err)
}

// Compare asks GitHub which commits head and base are and where they split,
// then fetches those two commits and lists the files with git, as for a pull
// request. An empty base is head's first parent.
func (reader repositories) Compare(
	ctx context.Context, repository pullrequest.Repository, base string, head string, progress *server.LoadProgress,
) (pullrequest.Comparison, pullrequest.Tree, error) {
	fail := func(err error) (pullrequest.Comparison, pullrequest.Tree, error) {
		return pullrequest.Comparison{}, pullrequest.Tree{}, reader.source.explainLogin(err)
	}
	client, token, err := reader.source.login(ctx)
	if err != nil {
		return fail(err)
	}
	headCommit, err := client.FetchCommit(ctx, repository, head)
	if errors.Is(err, github.ErrNotFound) {
		return fail(reader.describeMissingRef(ctx, client, repository, head))
	}
	if err != nil {
		return fail(err)
	}
	baseRef := base
	if baseRef == "" {
		if headCommit.FirstParent == nil {
			return fail(&server.Problem{
				Code: "nothing_to_compare", Status: http.StatusConflict, Title: head + " is the first commit, so there is nothing before it.",
				Advice: "Choose a branch, a tag or a commit to compare it with.",
			})
		}
		baseRef = headCommit.FirstParent.String()
	}
	compared, err := client.FetchComparison(ctx, repository, baseRef, headCommit.SHA)
	if errors.Is(err, github.ErrNotFound) {
		return fail(reader.describeMissingRef(ctx, client, repository, baseRef))
	}
	if err != nil {
		return fail(err)
	}
	comparison, differs := newComparison(headCommit, baseRef, head, compared)
	if !differs {
		return fail(&server.Problem{
			Code: "nothing_to_compare", Status: http.StatusConflict, Title: baseRef + " and " + head + " are the same commit.",
			Advice: "Choose two that differ.",
		})
	}
	address := "https://github.com/" + comparison.Repository.String()
	if base == "" {
		comparison.URL = address + "/commit/" + comparison.HeadSHA.String()
	} else {
		comparison.URL = address + "/compare/" + pullrequest.EscapeRef(comparison.BaseRef) + "..." + pullrequest.EscapeRef(comparison.HeadRef)
	}
	// GitHub was not asked for a count of files: listing them is git's work here.
	progress.Fetching(0)
	store := localgit.NewCommitStore(reader.source.storeDirectory(repository))
	received := &localgit.FetchProgress{OnObjects: progress.Received}
	// Named after the two as they are shown, so that asking again, in either
	// order, replaces what was kept.
	name := comparisonStoreName(base, head)
	if comparison.Swapped {
		name = comparisonStoreName(comparison.BaseRef, comparison.HeadRef)
	}
	if err := store.Fetch(ctx, reader.source.remote(comparison.Repository), token, name, comparison.BaseSHA, comparison.HeadSHA, received); err != nil {
		return fail(err)
	}
	progress.Comparing()
	files, tree, err := store.Compare(ctx, comparison.BaseSHA, comparison.HeadSHA)
	if err != nil {
		return fail(err)
	}
	comparison.Files = files
	return comparison, tree, nil
}

// newComparison says which of the two is shown as the change. Compared from
// where they split, a head with no commits of its own shows nothing, so the
// two are swapped when base has some: that is the change there is to see. It
// is false for two names of one commit.
func newComparison(head github.Commit, baseRef string, headRef string, compared github.CommitComparison) (pullrequest.Comparison, bool) {
	if compared.BaseSHA == head.SHA || (compared.AheadBy == 0 && compared.BehindBy == 0) {
		return pullrequest.Comparison{}, false
	}
	comparison := pullrequest.Comparison{
		Repository: head.Repository, BaseRef: baseRef, HeadRef: headRef, BaseSHA: compared.MergeBaseSHA, HeadSHA: head.SHA,
		Title: head.Subject, AheadBy: compared.AheadBy, BehindBy: compared.BehindBy,
	}
	if compared.AheadBy == 0 {
		comparison.BaseRef, comparison.HeadRef = headRef, baseRef
		comparison.HeadSHA, comparison.Title = compared.BaseSHA, compared.BaseSubject
		comparison.AheadBy, comparison.BehindBy = compared.BehindBy, 0
		comparison.Swapped = true
	}
	return comparison, true
}

// Forget frees what was fetched for a comparison.
func (reader repositories) Forget(ctx context.Context, repository pullrequest.Repository, base string, head string) error {
	return localgit.NewCommitStore(reader.source.storeDirectory(repository)).Forget(ctx, comparisonStoreName(base, head))
}

// comparisonStoreName is the same for the same two names, and never a
// number, which is how a pull request's commits are kept in the same store. A
// hash, because a ref can hold what the name of a ref in the store cannot.
func comparisonStoreName(base string, head string) string {
	hash := sha256.Sum256([]byte(base + "\x00" + head))
	return "compare-" + hex.EncodeToString(hash[:storeNameBytes])
}

// describeMissingRef covers both reasons GitHub has for finding nothing: it
// does not tell a repository the account cannot read from a name that is not
// in it.
func (reader repositories) describeMissingRef(ctx context.Context, client *github.Client, repository pullrequest.Repository, ref string) error {
	return reader.source.noAccess(loginName(ctx, client)+" can't find "+ref+" in "+repository.String()+".", "the repository has no branch, tag or commit of that name")
}
