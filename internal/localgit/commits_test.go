package localgit

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"treeglance/internal/pullrequest"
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
	store := NewCommitStore(directory)
	check(t, store.Fetch(ctx, "file://"+origin, "unused", "7", base, head, io.Discard))
	files, tree, err := store.Compare(ctx, base, head)
	check(t, err)

	want := []string{
		"gone.txt D +0 -1", "lib M +1 -1", "link.md M +2 -1", "src/edit.txt M +2 -1", "src/new.txt R +0 -0",
	}
	if got := describeFiles(files); !slices.Equal(got, want) {
		t.Fatalf("files =\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	for _, file := range files {
		want := map[string]int64{"src/edit.txt": 3, "src/new.txt": 20, "link.md": 2}[file.Path()]
		if file.Lines() != want {
			t.Errorf("%s has %d lines, want %d", file.Path(), file.Lines(), want)
		}
		if from := file.MovedFrom(); (file.Path() == "src/new.txt") != (from == "src/old.txt") {
			t.Errorf("%s moved from %q", file.Path(), from)
		}
	}
	wantTree := []string{".gitmodules 75", "keep.txt 5", "lib 0", "link.md 4", "src/edit.txt 6", "src/new.txt 220"}
	if got := describeTree(tree); !slices.Equal(got, wantTree) {
		t.Fatalf("tree = %v, want %v", got, wantTree)
	}
	if output, err := store.git(ctx, "rev-list", "--count", "--all"); err != nil || strings.TrimSpace(string(output)) != "2" {
		t.Fatalf("commits in the store = %q, error %v, want only base and head", output, err)
	}

	// Opened again, it already has both: the origin is not asked.
	store = NewCommitStore(directory)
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

	// Two are kept: dropping one keeps the store, dropping the other removes it.
	check(t, store.Fetch(ctx, "file://"+origin, "unused", "8", base, head, nil))
	check(t, store.Forget(ctx, "7"))
	if _, _, err := store.Compare(ctx, base, head); err != nil {
		t.Fatalf("8 is gone with 7: %v", err)
	}
	check(t, store.Forget(ctx, "8"))
	if _, err := os.Stat(directory); !os.IsNotExist(err) {
		t.Fatalf("the store is still there: %v", err)
	}
}

func TestFetchStopsWhenAskedAndCanStartAgain(t *testing.T) {
	origin := newRepository(t)
	gitCommand(t, origin, "config", "uploadpack.allowAnySHA1InWant", "true")
	writeFile(t, origin, "a.txt", "1\n")
	gitCommand(t, origin, "add", ".")
	gitCommand(t, origin, "commit", "-q", "-m", "only")
	head := commitSHA(t, origin)
	store := NewCommitStore(filepath.Join(t.TempDir(), "repo.git"))
	stopped, stop := context.WithCancel(context.Background())
	stop()
	if err := store.Fetch(stopped, "file://"+origin, "unused", "1", head, head, nil); !errors.Is(err, context.Canceled) {
		t.Fatalf("stopped fetch: error = %v", err)
	}
	check(t, store.Fetch(context.Background(), "file://"+origin, "unused", "1", head, head, nil))
}

// A fetch that ended with a crash or a power cut leaves its lock behind.
func TestFetchRemovesTheLocksOfTheDead(t *testing.T) {
	origin := newRepository(t)
	gitCommand(t, origin, "config", "uploadpack.allowAnySHA1InWant", "true")
	heads := make([]pullrequest.CommitSHA, 0, 4)
	for index := range 4 {
		writeFile(t, origin, "a.txt", strings.Repeat("line\n", index+1))
		gitCommand(t, origin, "add", ".")
		gitCommand(t, origin, "commit", "-q", "-m", "next")
		heads = append(heads, commitSHA(t, origin))
	}
	store := NewCommitStore(filepath.Join(t.TempDir(), "repo.git"))
	fetch := func(index int) error {
		return store.Fetch(context.Background(), "file://"+origin, "unused", "1", heads[index], heads[index], nil)
	}
	check(t, fetch(0))
	dead := exec.Command("git", "--version")
	check(t, dead.Run())
	for index, owner := range []string{strconv.Itoa(dead.Process.Pid), strconv.Itoa(os.Getpid())} {
		writeFile(t, store.directory, ownerName, owner)
		writeFile(t, store.directory, "shallow.lock", "")
		if err := fetch(index + 1); err != nil {
			t.Fatalf("with a lock left by %s: %v", owner, err)
		}
	}
	// Another Tree Glance that is alive keeps its lock, for as long as a fetch can take.
	alive := strconv.Itoa(os.Getppid())
	writeFile(t, store.directory, ownerName, alive)
	writeFile(t, store.directory, "shallow.lock", "")
	if err := fetch(3); err == nil {
		t.Fatal("it took the lock of one that is running")
	}
	long := time.Now().Add(-2 * abandonedAge)
	check(t, os.Chtimes(filepath.Join(store.directory, "shallow.lock"), long, long))
	check(t, fetch(3))
}

// A configured rewrite must not send the fetch, or the token, elsewhere.
func TestFetchKeepsToItsAddress(t *testing.T) {
	origin := newRepository(t)
	gitCommand(t, origin, "config", "uploadpack.allowAnySHA1InWant", "true")
	writeFile(t, origin, "a.txt", "1\n")
	gitCommand(t, origin, "add", ".")
	gitCommand(t, origin, "commit", "-q", "-m", "only")
	head := commitSHA(t, origin)
	configuration := filepath.Join(t.TempDir(), "gitconfig")
	check(t, os.WriteFile(configuration, []byte("[url \"file:///nowhere/\"]\n\tinsteadOf = file:///\n"), 0o600))
	t.Setenv("GIT_CONFIG_GLOBAL", configuration)
	store := NewCommitStore(filepath.Join(t.TempDir(), "repo.git"))
	check(t, store.Fetch(context.Background(), "file://"+origin, "unused", "1", head, head, nil))
}

func TestFetchProgressReadsWhatGitPrints(t *testing.T) {
	got := make([]string, 0)
	progress := &FetchProgress{OnObjects: func(done int64, total int64) { got = append(got, fmt.Sprintf("%d/%d", done, total)) }}
	// In pieces, as a pipe delivers it.
	for _, piece := range []string{
		"remote: Counting objects: 100% (12/12), done.\n", "Receiving obj", "ects:  50% (10/20)\rReceiving objects: 100% (20/20), 1.2 MiB",
		" | 3 MiB/s, done.\n", "Resolving deltas: 100% (3/3), done.\n",
	} {
		_, err := progress.Write([]byte(piece))
		check(t, err)
	}
	if !slices.Equal(got, []string{"10/20", "20/20"}) {
		t.Fatalf("progress = %v", got)
	}
	message := "remote: Counting objects: 100% (12/12), done.\nReceiving objects:  50% (10/20)\rfatal: early EOF\nerror: index-pack died"
	if got := withoutProgress(message); got != "fatal: early EOF\nerror: index-pack died" {
		t.Fatalf("withoutProgress = %q", got)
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
		if _, _, _, err := parseTreeListing([]byte(output)); err == nil {
			t.Errorf("parseTreeListing(%q) succeeded", output)
		}
	}
}
