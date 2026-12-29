package localgit

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const (
	// checkoutCallTimeout is long for git in one checkout, and short enough
	// that a folder on a disk that hangs does not hold up a list of them.
	checkoutCallTimeout = 10 * time.Second
	// noRemotePrefix is git's message, which runGit keeps in English.
	noRemotePrefix = "error: No such remote"
)

// Checkout is how a folder stands, for a list of folders. What git could not
// say is left zero.
type Checkout struct {
	// HeadRef is the checked-out branch, "" when HEAD is detached.
	HeadRef string
	// HeadSHA is "" when there is no commit yet.
	HeadSHA     string
	CommittedAt time.Time
	// BaseRef is what a Snapshot compares with, "" when there is nothing.
	BaseRef string
	// Ahead counts the commits of HEAD that BaseRef lacks.
	Ahead int64
	// Uncommitted counts what `git status` lists: the files that differ from
	// HEAD, and what is untracked, a new folder as one.
	Uncommitted int64
}

// Origin is where the remote called origin points, "" when there is none.
func (repository *Repository) Origin(ctx context.Context) (string, error) {
	output, err := repository.git(ctx, "remote", "get-url", "origin")
	var failure *gitError
	if errors.As(err, &failure) && strings.HasPrefix(failure.stderr, noRemotePrefix) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(output)), nil
}

// Worktrees lists the checkouts of this folder's repository, this one
// included. One whose folder is gone, which git remembers until it is pruned,
// is left out.
func (repository *Repository) Worktrees(ctx context.Context) ([]string, error) {
	output, err := repository.git(ctx, "worktree", "list", "--porcelain")
	if err != nil {
		return nil, err
	}
	return existingFolders(parseWorktrees(string(output))), nil
}

// parseWorktrees reads `git worktree list --porcelain`: a paragraph for each,
// which starts with "worktree <path>". A bare repository is listed too, and
// has no files to show.
func parseWorktrees(output string) []string {
	paths := make([]string, 0, 4)
	for _, paragraph := range strings.Split(output, "\n\n") {
		path, isBare := "", false
		for _, line := range strings.Split(paragraph, "\n") {
			if found, isPath := strings.CutPrefix(line, "worktree "); isPath {
				path = found
			}
			isBare = isBare || line == "bare"
		}
		if path != "" && !isBare {
			paths = append(paths, filepath.Clean(filepath.FromSlash(path)))
		}
	}
	return paths
}

func existingFolders(paths []string) []string {
	existing := make([]string, 0, len(paths))
	for _, path := range paths {
		if info, err := os.Stat(path); err == nil && info.IsDir() {
			existing = append(existing, path)
		}
	}
	return existing
}

// Checkout reads how the folder stands. It never fails: a list of folders is
// of use without the one that git cannot read.
func (repository *Repository) Checkout(ctx context.Context) Checkout {
	checkout := Checkout{}
	within := func(read func(ctx context.Context)) {
		callContext, cancel := context.WithTimeout(ctx, checkoutCallTimeout)
		defer cancel()
		read(callContext)
	}
	within(func(ctx context.Context) {
		// "<seconds> <commit>", the time being the committer's.
		output, err := repository.git(ctx, "rev-list", "-1", "--timestamp", "HEAD")
		seconds, sha, _ := strings.Cut(strings.TrimSpace(string(output)), " ")
		committed, parseErr := strconv.ParseInt(seconds, 10, 64)
		if err == nil && parseErr == nil && isObjectName(sha) {
			checkout.HeadSHA, checkout.CommittedAt = sha, time.Unix(committed, 0).UTC()
		}
	})
	within(func(ctx context.Context) { checkout.HeadRef = repository.headRef(ctx) })
	within(func(ctx context.Context) {
		if baseRef, err := repository.resolveBase(ctx); err == nil {
			checkout.BaseRef = baseRef
		}
	})
	if checkout.BaseRef != "" && checkout.HeadSHA != "" {
		within(func(ctx context.Context) {
			output, err := repository.git(ctx, "rev-list", "--count", "--end-of-options", checkout.BaseRef+"..HEAD", "--")
			if ahead, parseErr := strconv.ParseInt(strings.TrimSpace(string(output)), 10, 64); err == nil && parseErr == nil && ahead >= 0 {
				checkout.Ahead = ahead
			}
		})
	}
	within(func(ctx context.Context) {
		// Untracked files are named, so that a setting which hides them does
		// not make a folder look untouched. One line for each entry.
		output, err := repository.git(ctx, "status", "--porcelain", "--untracked-files=normal")
		if err == nil {
			checkout.Uncommitted = int64(bytes.Count(output, []byte{'\n'}))
		}
	})
	return checkout
}
