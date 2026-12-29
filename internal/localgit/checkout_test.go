package localgit

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"
)

func TestOriginIsWhereTheRemotePoints(t *testing.T) {
	root := newRepository(t)
	// The answer is the address git would use, after any rewriting that the
	// person's own settings ask for; here there are none.
	t.Setenv("GIT_CONFIG_GLOBAL", os.DevNull)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	repository, err := Open(context.Background(), root, "")
	check(t, err)
	if origin, err := repository.Origin(context.Background()); err != nil || origin != "" {
		t.Fatalf("no remote: origin %q, error %v", origin, err)
	}
	gitCommand(t, root, "remote", "add", "upstream", "https://github.com/withastro/astro.git")
	if origin, err := repository.Origin(context.Background()); err != nil || origin != "" {
		t.Fatalf("another remote: origin %q, error %v", origin, err)
	}
	gitCommand(t, root, "remote", "add", "origin", "git@github.com:l2beat/l2beat.git")
	if origin, err := repository.Origin(context.Background()); err != nil || origin != "git@github.com:l2beat/l2beat.git" {
		t.Fatalf("origin %q, error %v", origin, err)
	}
	check(t, os.RemoveAll(root))
	if _, err := repository.Origin(context.Background()); err == nil {
		t.Fatal("a folder that is gone has an origin")
	}
}

func TestWorktreesAreListedWhileTheyAreOnTheDisk(t *testing.T) {
	root := newRepository(t)
	writeFile(t, root, "a.txt", "a\n")
	gitCommand(t, root, "add", ".")
	gitCommand(t, root, "commit", "-q", "-m", "base")
	linked := filepath.Join(t.TempDir(), "linked")
	gone := filepath.Join(t.TempDir(), "gone")
	gitCommand(t, root, "worktree", "add", "-q", "-b", "feature", linked)
	gitCommand(t, root, "worktree", "add", "-q", "--detach", gone)
	check(t, os.RemoveAll(gone))

	main, err := Open(context.Background(), root, "")
	check(t, err)
	other, err := Open(context.Background(), linked, "")
	check(t, err)
	// Asked in any of them, the answer is all of them.
	for _, repository := range []*Repository{main, other} {
		worktrees, err := repository.Worktrees(context.Background())
		check(t, err)
		if want := []string{main.Root(), other.Root()}; !slices.Equal(worktrees, want) {
			t.Fatalf("worktrees = %v, want %v", worktrees, want)
		}
	}
	listing := "worktree /code/store.git\nbare\n\nworktree /code/a b\nHEAD 9da73dfae06746bd429870df0e9ac7099ae248a0\nbranch refs/heads/main\n\n" +
		"worktree /code/detached\nHEAD 9da73dfae06746bd429870df0e9ac7099ae248a0\ndetached\nprunable gitdir file points to non-existent location\n\n"
	if got, want := parseWorktrees(listing), []string{filepath.FromSlash("/code/a b"), filepath.FromSlash("/code/detached")}; !slices.Equal(got, want) {
		t.Fatalf("parseWorktrees = %q, want %q", got, want)
	}
}

func TestCheckoutSaysHowAFolderStands(t *testing.T) {
	root := newRepository(t)
	empty, err := Open(context.Background(), root, "")
	check(t, err)
	// Before the first commit there is a branch, and nothing else to say.
	if checkout := empty.Checkout(context.Background()); checkout != (Checkout{HeadRef: "main"}) {
		t.Fatalf("no commits: %+v", checkout)
	}
	writeFile(t, root, "a.txt", "a\n")
	writeFile(t, root, "b.txt", "b\n")
	gitCommand(t, root, "add", ".")
	gitCommand(t, root, "commit", "-q", "-m", "base")
	base := commitSHA(t, root).String()
	if checkout := empty.Checkout(context.Background()); checkout.HeadSHA != base || checkout.BaseRef != "main" || checkout.Ahead != 0 ||
		checkout.Uncommitted != 0 || time.Since(checkout.CommittedAt) > time.Hour || checkout.CommittedAt.Location() != time.UTC {
		t.Fatalf("on the base branch: %+v", checkout)
	}

	linked := filepath.Join(t.TempDir(), "linked")
	gitCommand(t, root, "worktree", "add", "-q", "-b", "feature", linked)
	for _, name := range []string{"one.txt", "two.txt"} {
		writeFile(t, linked, name, "new\n")
		gitCommand(t, linked, "add", ".")
		gitCommand(t, linked, "commit", "-q", "-m", name)
	}
	// An edit, a staged file, a removed one, and a new folder, which counts once.
	writeFile(t, linked, "a.txt", "a\nmore\n")
	writeFile(t, linked, "staged.txt", "s\n")
	gitCommand(t, linked, "add", "staged.txt")
	check(t, os.Remove(filepath.Join(linked, "b.txt")))
	writeFile(t, linked, "notes/1.md", "1\n")
	writeFile(t, linked, "notes/2.md", "2\n")
	repository, err := Open(context.Background(), linked, "")
	check(t, err)
	checkout := repository.Checkout(context.Background())
	if checkout.HeadRef != "feature" || checkout.HeadSHA != commitSHA(t, linked).String() || checkout.BaseRef != "main" || checkout.Ahead != 2 || checkout.Uncommitted != 4 {
		t.Fatalf("with work in it: %+v", checkout)
	}
	// A setting that hides untracked files does not hide them here.
	gitCommand(t, linked, "config", "status.showUntrackedFiles", "no")
	if checkout := repository.Checkout(context.Background()); checkout.Uncommitted != 4 {
		t.Fatalf("with untracked files hidden: %d uncommitted", checkout.Uncommitted)
	}

	gitCommand(t, linked, "switch", "-q", "--detach")
	gitCommand(t, root, "branch", "-m", "trunk")
	if checkout := repository.Checkout(context.Background()); checkout.HeadRef != "" || checkout.BaseRef != "" || checkout.Ahead != 0 || checkout.HeadSHA == "" {
		t.Fatalf("detached, with nothing to compare with: %+v", checkout)
	}
	stopped, stop := context.WithCancel(context.Background())
	stop()
	if checkout := repository.Checkout(stopped); checkout != (Checkout{}) {
		t.Fatalf("git did not run: %+v", checkout)
	}
}
