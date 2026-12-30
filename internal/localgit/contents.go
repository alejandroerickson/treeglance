package localgit

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

const (
	// The lists are as long as the ones GitHub is asked for of a repository
	// there: more than somebody looks through.
	contentsBranchesMax = 100
	contentsTagsMax     = 50
	contentsCommitsMax  = 50
)

// ErrNoParent is what comparing a first commit with the one before it gives.
var ErrNoParent = errors.New("the commit is the first one, so there is nothing before it")

// Contents is what a folder's own git holds, for somebody who chooses what
// to compare: the same lists that GitHub gives of a repository there.
type Contents struct {
	// DefaultBranch is what the other branches are compared with: the base
	// that a Snapshot would use, or else the branch that is checked out. It is
	// "" when there is neither.
	DefaultBranch string
	// Branches are the local ones, the newest commit first, without the
	// default one.
	Branches []Ref
	// Tags are those of commits, the newest commit first.
	Tags []Ref
	// Commits are the newest of the default branch, or of HEAD when there is
	// none, newest first.
	Commits []Ref
	// The totals count all of each kind, listed or not.
	BranchesTotal int
	TagsTotal     int
	CommitsTotal  int
}

// Ref is a branch or a tag with the commit it ends at, or a commit by itself.
type Ref struct {
	// Name is "" for a commit by itself.
	Name        string
	SHA         string
	CommittedAt time.Time
	// Subject is the first line of the commit's message.
	Subject string
}

// Contents reads the lists with git. A repository without commits has empty
// lists.
func (repository *Repository) Contents(ctx context.Context) (Contents, error) {
	contents := Contents{Branches: []Ref{}, Tags: []Ref{}, Commits: []Ref{}}
	if base, err := repository.resolveBase(ctx); err == nil {
		contents.DefaultBranch = base
	} else {
		contents.DefaultBranch = repository.headRef(ctx)
	}
	branches, err := repository.refs(ctx, "refs/heads/")
	if err != nil {
		return Contents{}, err
	}
	branches = slices.DeleteFunc(branches, func(branch Ref) bool { return branch.Name == contents.DefaultBranch })
	contents.BranchesTotal = len(branches)
	contents.Branches = branches[:min(len(branches), contentsBranchesMax)]
	tags, err := repository.refs(ctx, "refs/tags/")
	if err != nil {
		return Contents{}, err
	}
	contents.TagsTotal = len(tags)
	contents.Tags = tags[:min(len(tags), contentsTagsMax)]

	from := contents.DefaultBranch
	if from == "" {
		from = "HEAD"
	}
	if _, err := repository.revParse(ctx, from+"^{commit}"); err != nil {
		// Nothing was committed yet.
		return contents, nil
	}
	output, err := repository.git(ctx, "log", "-n", strconv.Itoa(contentsCommitsMax), "--format=%H%x00%ct%x00%s", "--end-of-options", from, "--")
	if err != nil {
		return Contents{}, err
	}
	for _, line := range strings.Split(strings.TrimSuffix(string(output), "\n"), "\n") {
		fields := strings.SplitN(line, "\x00", 3)
		if len(fields) != 3 {
			continue
		}
		seconds, err := strconv.ParseInt(fields[1], 10, 64)
		if err != nil || !isObjectName(fields[0]) {
			return Contents{}, fmt.Errorf("git log printed %q", line)
		}
		contents.Commits = append(contents.Commits, Ref{SHA: fields[0], CommittedAt: time.Unix(seconds, 0).UTC(), Subject: fields[2]})
	}
	output, err = repository.git(ctx, "rev-list", "--count", "--end-of-options", from, "--")
	if err != nil {
		return Contents{}, err
	}
	total, err := strconv.Atoi(strings.TrimSpace(string(output)))
	if err != nil || total < 0 {
		return Contents{}, fmt.Errorf("git rev-list printed %q", output)
	}
	contents.CommitsTotal = total
	return contents, nil
}

// refs lists the branches or the tags under prefix that end at a commit, the
// newest commit first. A tag of a tree or of a file is left out: it has
// nothing to compare.
func (repository *Repository) refs(ctx context.Context, prefix string) ([]Ref, error) {
	// For an annotated tag, the fields with a star are those of the commit it
	// points at; for a branch and a plain tag they are empty.
	format := "%(refname:short)%00%(objecttype)%00%(objectname)%00%(committerdate:unix)%00%(*objecttype)%00%(*objectname)%00%(*committerdate:unix)%00%(contents:subject)"
	output, err := repository.git(ctx, "for-each-ref", "--format="+format, prefix)
	if err != nil {
		return nil, err
	}
	refs := []Ref{}
	for _, line := range strings.Split(strings.TrimSuffix(string(output), "\n"), "\n") {
		fields := strings.SplitN(line, "\x00", 8)
		if len(fields) != 8 {
			continue
		}
		kind, sha, date := fields[1], fields[2], fields[3]
		if fields[4] != "" {
			kind, sha, date = fields[4], fields[5], fields[6]
		}
		seconds, err := strconv.ParseInt(date, 10, 64)
		if kind != "commit" || err != nil || !isObjectName(sha) {
			continue
		}
		refs = append(refs, Ref{Name: fields[0], SHA: sha, CommittedAt: time.Unix(seconds, 0).UTC(), Subject: fields[7]})
	}
	slices.SortStableFunc(refs, func(left Ref, right Ref) int { return right.CommittedAt.Compare(left.CommittedAt) })
	return refs, nil
}

// Compare reads head against base, each a branch, a tag or a commit of this
// folder's own git, from where the two split: what head has that base lacks,
// as GitHub compares two branches. The files on the disk play no part. An
// empty base is the commit before head.
func (repository *Repository) Compare(ctx context.Context, base string, head string) (Snapshot, error) {
	headSHA, err := repository.revParse(ctx, head+"^{commit}")
	if err != nil {
		return Snapshot{}, fmt.Errorf("%q is not a branch, a tag or a commit in this repository", head)
	}
	baseRef := base
	if baseRef == "" {
		parent, err := repository.revParse(ctx, headSHA+"^")
		if err != nil {
			return Snapshot{}, ErrNoParent
		}
		baseRef = parent
	}
	baseSHA, err := repository.revParse(ctx, baseRef+"^{commit}")
	if err != nil {
		return Snapshot{}, fmt.Errorf("base %q is not a commit in this repository", baseRef)
	}
	output, err := repository.git(ctx, "merge-base", baseSHA, headSHA)
	if err != nil {
		if exitedWithOne(err) {
			return Snapshot{}, fmt.Errorf("%s and %s share no history", baseRef, head)
		}
		return Snapshot{}, err
	}
	split := strings.TrimSpace(string(output))
	if !isObjectName(split) {
		return Snapshot{}, fmt.Errorf("git merge-base printed %q", split)
	}
	files, tree, err := commitSource{directory: repository.root}.compare(ctx, split, headSHA)
	if err != nil {
		return Snapshot{}, err
	}
	snapshot := Snapshot{
		Name: filepath.Base(repository.root), Root: repository.root, HeadRef: head, BaseRef: baseRef, BaseSHA: split, HeadSHA: headSHA,
		Files: files, Tree: tree,
	}
	for _, file := range files {
		snapshot.Additions += file.Additions()
		snapshot.Deletions += file.Deletions()
	}
	return snapshot, nil
}
