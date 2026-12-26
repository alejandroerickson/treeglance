package localgit

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"

	"wtreef/internal/pullrequest"
)

const (
	// tokenVariable hands the token to credentialHelper through the
	// environment: arguments are visible to every user of the machine.
	tokenVariable    = "WTREEF_GIT_TOKEN"
	credentialHelper = `!f() { test "$1" = get && echo username=x-access-token && echo "password=$` + tokenVariable + `"; }; f`
)

// CommitStore is a bare repository that holds commits to compare: each with
// all of its files but none of its history. It is a cache, safe to delete.
type CommitStore struct {
	directory string
}

// OpenCommitStore creates the repository when directory is not one yet.
func OpenCommitStore(ctx context.Context, directory string) (*CommitStore, error) {
	if err := os.MkdirAll(directory, 0o700); err != nil {
		return nil, err
	}
	// Running init again is harmless. No template, so no hooks from it.
	if _, err := runGit(ctx, directory, "init", "--quiet", "--bare", "--template=", "."); err != nil {
		return nil, err
	}
	return &CommitStore{directory: directory}, nil
}

// Fetch makes sure both commits are in the store, downloading only what it
// lacks. name keeps them from being cleaned up, until the next Fetch under
// the same name. progress, unless nil, gets git's own as it comes.
func (store *CommitStore) Fetch(
	ctx context.Context, url string, token string, name string, base pullrequest.CommitSHA, head pullrequest.CommitSHA, progress io.Writer,
) error {
	baseRef, headRef := "refs/wtreef/"+name+"/base", "refs/wtreef/"+name+"/head"
	if store.pointsAt(ctx, baseRef, base) && store.pointsAt(ctx, headRef, head) {
		return nil
	}
	arguments := []string{
		"--git-dir=.",
		// The empty helper drops the configured ones, which may hold another account.
		"-c", "credential.helper=", "-c", "credential.https://github.com.helper=" + credentialHelper,
		"fetch", "--depth=1", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules",
	}
	if progress != nil {
		arguments = append(arguments, "--progress")
	}
	arguments = append(arguments, url, "+"+base.String()+":"+baseRef, "+"+head.String()+":"+headRef)
	options := gitOptions{environment: []string{"GIT_TERMINAL_PROMPT=0", tokenVariable + "=" + token}, progress: progress}
	_, err := runGitWith(ctx, store.directory, options, arguments...)
	var failure *gitError
	if !errors.As(err, &failure) {
		return err
	}
	if progress != nil {
		// What git had to say is already there, after its progress.
		return fmt.Errorf("git could not fetch %s: %w", url, failure.cause)
	}
	return fmt.Errorf("git could not fetch %s: %w: %s", url, failure.cause, failure.stderr)
}

func (store *CommitStore) pointsAt(ctx context.Context, ref string, sha pullrequest.CommitSHA) bool {
	output, err := store.git(ctx, "rev-parse", "--verify", "--quiet", ref+"^{commit}")
	return err == nil && strings.TrimSpace(string(output)) == sha.String()
}

// Compare lists every file that differs between two fetched commits, and
// every file of head. Nothing is left out, or it is an error: submodules
// count even where .gitmodules or the user's config says to ignore them.
func (store *CommitStore) Compare(
	ctx context.Context, base pullrequest.CommitSHA, head pullrequest.CommitSHA,
) ([]pullrequest.ChangedFile, pullrequest.Tree, error) {
	files, err := diffFiles(ctx, store.git, "--ignore-submodules=none", "--no-relative", base.String(), head.String())
	if err != nil {
		return nil, pullrequest.Tree{}, err
	}
	output, err := store.git(ctx, "ls-tree", "-r", "-l", "-z", "--full-tree", head.String())
	if err != nil {
		return nil, pullrequest.Tree{}, err
	}
	paths, sizes, err := parseTreeListing(output)
	if err != nil {
		return nil, pullrequest.Tree{}, err
	}
	tree, err := pullrequest.ParseTree(false, paths, sizes)
	return files, tree, err
}

// git names the repository instead of letting git discover it, which
// safe.bareRepository can forbid.
func (store *CommitStore) git(ctx context.Context, arguments ...string) ([]byte, error) {
	return runGit(ctx, store.directory, append([]string{"--git-dir=."}, arguments...)...)
}

// parseTreeListing reads `git ls-tree -r -l -z`: "<mode> <type> <object>
// <size>\t<path>", with the size padded, and "-" for submodules.
func parseTreeListing(output []byte) ([]string, []int64, error) {
	entries := splitNUL(output)
	paths := make([]string, 0, len(entries))
	sizes := make([]int64, 0, len(entries))
	for _, entry := range entries {
		metadata, path, found := strings.Cut(entry, "\t")
		fields := strings.Fields(metadata)
		if !found || len(fields) != 4 {
			return nil, nil, fmt.Errorf("git ls-tree printed %q", entry)
		}
		size := int64(0)
		if fields[0] != gitlinkMode {
			parsed, err := strconv.ParseInt(fields[3], 10, 64)
			if err != nil {
				return nil, nil, errors.New("git ls-tree printed size " + strconv.Quote(fields[3]) + " for " + path)
			}
			size = parsed
		}
		paths = append(paths, path)
		sizes = append(sizes, size)
	}
	return paths, sizes, nil
}
