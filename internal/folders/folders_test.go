package folders

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
)

// newHome makes a home folder with files at the given paths.
func newHome(t *testing.T, files ...string) *Finder {
	t.Helper()
	home := t.TempDir()
	for _, file := range files {
		path := filepath.Join(home, filepath.FromSlash(file))
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, nil, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return &Finder{
		Home: home, Known: func() []string { return nil },
		Search: func(context.Context, string) []string { return nil },
	}
}

func find(t *testing.T, finder *Finder, name string, entries ...string) string {
	t.Helper()
	found := finder.Find(context.Background(), name, entries)
	for index, path := range found {
		relative, err := filepath.Rel(finder.Home, path)
		if err != nil {
			t.Fatal(err)
		}
		found[index] = filepath.ToSlash(relative)
	}
	return strings.Join(found, " ")
}

func TestFindTellsFoldersApartByWhatIsInThem(t *testing.T) {
	finder := newHome(t,
		"code/atlas/go.mod", "code/atlas/README.md", "archive/2024/atlas/go.mod", "archive/2024/atlas/README.md",
		"notes/atlas/map.png", "code/web/node_modules/atlas/go.mod", "code/web/node_modules/atlas/README.md", ".cache/atlas/go.mod",
	)
	if got := find(t, finder, "atlas", "go.mod", "README.md"); got != "code/atlas archive/2024/atlas" {
		t.Fatalf("found %q", got)
	}
	if got := find(t, finder, "atlas", "map.png"); got != "notes/atlas" {
		t.Fatalf("found %q", got)
	}
	if got := find(t, finder, "atlas", "nowhere"); got != "" {
		t.Fatalf("found %q", got)
	}
}

func TestFindLooksIntoGuardedFoldersLast(t *testing.T) {
	finder := newHome(t, "Documents/site/index.html", "code/site/index.html", "Documents/thesis/main.tex")
	if got := find(t, finder, "site", "index.html"); got != "code/site" {
		t.Fatalf("found %q, want only the one outside Documents", got)
	}
	if got := find(t, finder, "thesis", "main.tex"); got != "Documents/thesis" {
		t.Fatalf("found %q", got)
	}
	if runtime.GOOS == "darwin" {
		finder = newHome(t, "Library/app/index.html")
		if got := find(t, finder, "app", "index.html"); got != "" {
			t.Fatalf("looked into Library: %q", got)
		}
	}
}

func TestFindStartsWithKnownFoldersAndTheIndex(t *testing.T) {
	finder := newHome(t, "deep/a/b/c/one/x", "deep/a/b/c/two/x", "elsewhere/two/x", "third/two/x")
	finder.Known = func() []string { return []string{filepath.Join(finder.Home, "deep/a/b/c/one")} }
	finder.Search = func(context.Context, string) []string { return []string{filepath.Join(finder.Home, "elsewhere/two")} }
	// Beside a known one, and in the index: the walk, which would find a third, is not needed.
	if got := find(t, finder, "two", "x"); got != "deep/a/b/c/two elsewhere/two" {
		t.Fatalf("found %q", got)
	}
}

func TestFindRefusesNamesThatLeadElsewhere(t *testing.T) {
	finder := newHome(t, "code/app/x")
	for _, name := range []string{"", ".", "..", "code/app", `code\app`, "a\x00b"} {
		if got := finder.Find(context.Background(), name, nil); len(got) != 0 {
			t.Errorf("Find(%q) = %v", name, got)
		}
	}
	if got := plainNames([]string{"../../etc/passwd", "x", ".."}); !slices.Equal(got, []string{"x"}) {
		t.Fatalf("plainNames = %q", got)
	}
}
