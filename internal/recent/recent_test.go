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
	return Entry{Key: Key{Folder: folder}, Title: folder, OpenedAt: time.Unix(1, 0).UTC(), Preview: NewPreview(nil)}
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
	pull := Entry{Key: Key{PullRequest: &PullRequest{Owner: "cli", Repo: "cli", Number: 7}}, Preview: NewPreview(nil)}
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

func TestPreviewKeepsTheLargestFiles(t *testing.T) {
	files := make([]pullrequest.ChangedFile, 0)
	for index := range PreviewFilesMax + 5 {
		file, err := pullrequest.NewChangedFile(fmt.Sprintf("f%d", index), pullrequest.StatusModified, int64(index), 1)
		check(t, err)
		files = append(files, file.WithLines(9))
	}
	preview := NewPreview(files)
	if len(preview.Paths) != PreviewFilesMax || preview.Paths[0] != "f304" || preview.Lines[0] != 9 {
		t.Fatalf("%d files, first %q", len(preview.Paths), preview.Paths[0])
	}
	if files[0].Path() != "f0" {
		t.Fatal("the caller's list was reordered")
	}
}
