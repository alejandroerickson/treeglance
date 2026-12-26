package localgit

import (
	"context"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"wtreef/internal/pullrequest"
)

// Methodology: a real repository stands in for GitHub and is fetched over
// file://, which negotiates like a network remote, unlike a plain path.

func TestCommitStoreComparesWithoutHistoryOrCheckout(t *testing.T) {
	origin := newRepository(t)
	gitCommand(t, origin, "config", "uploadpack.allowAnySHA1InWant", "true")
	writeFile(t, origin, "keep.txt", "same\n")
	writeFile(t, origin, "src/edit.txt", "a\nb\n")
	writeFile(t, origin, "src/old.txt", strings.Repeat("moved line\n", 20))
	writeFile(t, origin, "gone.txt", "x\n")
	writeFile(t, origin, ".gitmodules", "[submodule \"lib\"]\n\tpath = lib\n\turl = https://example.com/lib\n\tignore = all\n")
	check(t, os.Symlink("keep.txt", filepath.Join(origin, "link.md")))
	gitCommand(t, origin, "add", ".")
	gitCommand(t, origin, "update-index", "--add", "--cacheinfo", "160000,"+strings.Repeat("1", 40)+",lib")
	gitCommand(t, origin, "commit", "-q", "-m", "older")
	gitCommand(t, origin, "commit", "-q", "--allow-empty", "-m", "base")
	base := commitSHA(t, origin)

	writeFile(t, origin, "src/edit.txt", "a\nB\nc\n")
	gitCommand(t, origin, "mv", "src/old.txt", "src/new.txt")
	gitCommand(t, origin, "rm", "-q", "gone.txt")
	// A symlink that became a file: GitHub lists this path twice.
	check(t, os.Remove(filepath.Join(origin, "link.md")))
	writeFile(t, origin, "link.md", "1\n2\n")
	gitCommand(t, origin, "add", "link.md", "src/edit.txt")
	gitCommand(t, origin, "update-index", "--cacheinfo", "160000,"+strings.Repeat("2", 40)+",lib")
	gitCommand(t, origin, "commit", "-q", "-m", "head")
	head := commitSHA(t, origin)

	ctx := context.Background()
	directory := filepath.Join(t.TempDir(), "owner", "repo.git")
	store, err := OpenCommitStore(ctx, directory)
	check(t, err)
	check(t, store.Fetch(ctx, "file://"+origin, "unused", "7", base, head, io.Discard))
	files, tree, err := store.Compare(ctx, base, head)
	check(t, err)

	want := []string{
		"gone.txt D +0 -1", "lib M +1 -1", "link.md M +2 -1", "src/edit.txt M +2 -1", "src/new.txt R +0 -0",
	}
	if got := describeFiles(files); !slices.Equal(got, want) {
		t.Fatalf("files =\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	wantTree := []string{".gitmodules 75", "keep.txt 5", "lib 0", "link.md 4", "src/edit.txt 6", "src/new.txt 220"}
	if got := describeTree(tree); !slices.Equal(got, wantTree) {
		t.Fatalf("tree = %v, want %v", got, wantTree)
	}
	if output, err := store.git(ctx, "rev-list", "--count", "--all"); err != nil || strings.TrimSpace(string(output)) != "2" {
		t.Fatalf("commits in the store = %q, error %v, want only base and head", output, err)
	}

	// Opened again, it already has both: the origin is not asked.
	store, err = OpenCommitStore(ctx, directory)
	check(t, err)
	check(t, store.Fetch(ctx, "file:///nowhere", "unused", "7", base, head, nil))

	// Pushed to since: only then is there something to fetch.
	writeFile(t, origin, "later.txt", "l\n")
	gitCommand(t, origin, "add", ".")
	gitCommand(t, origin, "commit", "-q", "-m", "pushed later")
	pushed := commitSHA(t, origin)
	err = store.Fetch(ctx, "file:///nowhere", "s3cret", "7", base, pushed, nil)
	if err == nil || !strings.Contains(err.Error(), "could not fetch file:///nowhere") || strings.Contains(err.Error(), "s3cret") {
		t.Fatalf("unreachable origin: error = %v", err)
	}
	check(t, store.Fetch(ctx, "file://"+origin, "unused", "7", base, pushed, nil))
	files, _, err = store.Compare(ctx, base, pushed)
	check(t, err)
	if len(files) != len(want)+1 {
		t.Fatalf("after a push: files = %v", describeFiles(files))
	}
}

func commitSHA(t *testing.T, root string) pullrequest.CommitSHA {
	t.Helper()
	output, err := exec.Command("git", "-C", root, "rev-parse", "HEAD").Output()
	check(t, err)
	sha, err := pullrequest.ParseCommitSHA(strings.TrimSpace(string(output)))
	check(t, err)
	return sha
}

func TestParseTreeListingRejectsWhatItCannotRead(t *testing.T) {
	for _, output := range []string{"100644 blob abc 12", "100644 blob\ta.txt\x00", "100644 blob abc -\ta.txt\x00"} {
		if _, _, err := parseTreeListing([]byte(output)); err == nil {
			t.Errorf("parseTreeListing(%q) succeeded", output)
		}
	}
}
