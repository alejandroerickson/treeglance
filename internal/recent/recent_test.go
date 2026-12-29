package recent

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"wtreef/internal/pullrequest"
)

func folderEntry(folder string) Entry {
	return Entry{Key: Key{Folder: folder}, Title: folder, OpenedAt: time.Unix(1, 0).UTC(), Preview: NewPreview(pullrequest.Tree{}, nil)}
}

func check(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func TestStoreKeepsNewestFirstAndSaysWhatNoLongerFits(t *testing.T) {
	path := filepath.Join(t.TempDir(), "wtreef", "recent.json")
	store := NewStore(path)
	if entries, err := store.List(); err != nil || len(entries) != 0 {
		t.Fatalf("a new store has %v, error %v", entries, err)
	}
	pull := Entry{Key: Key{PullRequest: &PullRequest{Owner: "cli", Repo: "cli", Number: 7}}, Preview: NewPreview(pullrequest.Tree{}, nil)}
	_, err := store.Add(pull)
	check(t, err)
	for index := range EntriesMax - 1 {
		dropped, err := store.Add(folderEntry(fmt.Sprintf("/code/%d", index)))
		check(t, err)
		if len(dropped) != 0 {
			t.Fatalf("dropped %v with room left", dropped)
		}
	}
	// Opened again, it moves to the front instead of being there twice.
	_, err = store.Add(folderEntry("/code/3"))
	check(t, err)
	dropped, err := store.Add(folderEntry("/code/new"))
	check(t, err)
	if len(dropped) != 1 || !dropped[0].Equal(pull.Key) {
		t.Fatalf("dropped = %v, want the pull request", dropped)
	}
	// Another process reads the same list.
	entries, err := NewStore(path).List()
	check(t, err)
	if len(entries) != EntriesMax || entries[0].Folder != "/code/new" || entries[1].Folder != "/code/3" {
		t.Fatalf("%d entries, first %q and %q", len(entries), entries[0].Folder, entries[1].Folder)
	}
	info, err := os.Stat(path)
	check(t, err)
	if info.Mode().Perm()&0o077 != 0 {
		t.Fatalf("others can read the list: %v", info.Mode())
	}
	check(t, store.Remove(Key{Folder: "/code/new"}))
	if entries, _ := store.List(); entries[0].Folder != "/code/3" {
		t.Fatalf("first after removing = %q", entries[0].Folder)
	}
}

func TestStoreStartsOverWhenItsFileMakesNoSense(t *testing.T) {
	path := filepath.Join(t.TempDir(), "recent.json")
	for _, content := range []string{"{", `{"version":9,"entries":[]}`, `{"version":1,"entries":[{"title":"neither"},{"folder":"/x","preview":{"paths":["a"]}}]}`} {
		check(t, os.WriteFile(path, []byte(content), 0o600))
		if entries, err := NewStore(path).List(); err != nil || len(entries) != 0 {
			t.Fatalf("%s: entries %v, error %v", content, entries, err)
		}
	}
	_, err := NewStore(path).Add(folderEntry("/code"))
	check(t, err)
}

func TestPreviewKeepsTheLargestFilesInTheRepositoryAroundThem(t *testing.T) {
	files := make([]pullrequest.ChangedFile, 0)
	paths := []string{"docs/guide.md", "docs/more/deep.md", "LICENSE"}
	sizes := []int64{700, 50, 30}
	for index := range PreviewFilesMax + 5 {
		file, err := pullrequest.NewChangedFile(fmt.Sprintf("src/f%d", index), pullrequest.StatusModified, int64(index), 1)
		check(t, err)
		files = append(files, file.WithLines(9))
		paths = append(paths, file.Path())
		sizes = append(sizes, 400)
	}
	tree, err := pullrequest.ParseTree(false, paths, sizes)
	check(t, err)
	preview := NewPreview(tree, files)
	changed, untouched, untouchedFiles := 0, map[string]int64{}, int64(0)
	for index, name := range preview.Names {
		if preview.Statuses[index] != pullrequest.StatusUnchanged {
			changed++
			if name == "f0" || preview.Lines[index] != 9 {
				t.Fatalf("%q is drawn as changed, %d lines long", name, preview.Lines[index])
			}
		} else if preview.FileCounts[index] > 0 {
			untouched[name] = preview.FileCounts[index]
			untouchedFiles += preview.FileCounts[index]
		}
	}
	// The five that changed least are drawn with what did not change.
	if changed != PreviewFilesMax || untouchedFiles != 3+5 || untouched["docs"] != 2 || untouched["LICENSE"] != 1 {
		t.Fatalf("%d changed files; untouched %v", changed, untouched)
	}
	if files[0].Path() != "src/f0" {
		t.Fatal("the caller's list was reordered")
	}
}

func TestListReadsAPreviewFromBeforeTheRepositoryWasInIt(t *testing.T) {
	path := filepath.Join(t.TempDir(), "recent.json")
	content := `{"version":1,"entries":[{"folder":"/code","title":"t","preview":{"paths":["src/a.ts","b.md"],"statuses":[2,1],"additions":[5,2],"deletions":[1,0],"lines":[40,0]}}]}`
	check(t, os.WriteFile(path, []byte(content), 0o600))
	entries, err := NewStore(path).List()
	check(t, err)
	if len(entries) != 1 {
		t.Fatalf("%d entries", len(entries))
	}
	preview := entries[0].Preview
	if fmt.Sprint(preview.Names) != "[ b.md src a.ts]" || preview.Additions[3] != 5 || preview.Lines[3] != 40 {
		t.Fatalf("names %q, additions %v, lines %v", preview.Names, preview.Additions, preview.Lines)
	}
	// Saved again, it is a tree.
	_, err = NewStore(path).Add(folderEntry("/other"))
	check(t, err)
	if entries, err = NewStore(path).List(); err != nil || len(entries) != 2 || len(entries[1].Preview.Names) != 4 {
		t.Fatalf("after saving: %v, error %v", entries, err)
	}
}
