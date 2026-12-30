package recent

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"treeglance/internal/pullrequest"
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
	path := filepath.Join(t.TempDir(), "treeglance", "recent.json")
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

func TestKeysTellTheThreeKindsOfChangeApart(t *testing.T) {
	comparison := func(base string, head string) Key {
		return Key{Comparison: &Comparison{Owner: "l2beat", Repo: "l2beat", Base: base, Head: head}}
	}
	pull := Key{PullRequest: &PullRequest{Owner: "l2beat", Repo: "l2beat", Number: 7}}
	folder := Key{Folder: "/code/l2beat", Base: "main"}
	keys := []Key{pull, folder, {Folder: "/code/l2beat"}, comparison("main", "blobs-page"), comparison("blobs-page", "main"), comparison("", "main")}
	for left := range keys {
		for right := range keys {
			if keys[left].Equal(keys[right]) != (left == right) {
				t.Errorf("%d and %d: Equal = %v", left, right, left != right)
			}
		}
	}
	if same := comparison("main", "blobs-page"); !same.Equal(keys[3]) {
		t.Error("two keys for one comparison differ")
	}
	for name, key := range map[string]Key{
		"nothing": {}, "a base alone": {Base: "main"}, "two kinds": {PullRequest: pull.PullRequest, Folder: "/code"},
		"all three": {PullRequest: pull.PullRequest, Comparison: keys[3].Comparison, Folder: "/code"},
	} {
		if key.NamesOne() {
			t.Errorf("%s names one change", name)
		}
	}
	for _, key := range keys {
		if !key.NamesOne() {
			t.Errorf("%+v does not name one change", key)
		}
	}
}

func TestComparisonIsValid(t *testing.T) {
	testCases := map[Comparison]bool{
		{Owner: "l2beat", Repo: "l2beat", Base: "main", Head: "feature/blobs-page"}: true,
		// One commit by itself.
		{Owner: "l2beat", Repo: "l2beat", Head: "9da73dfae06746bd429870df0e9ac7099ae248a0"}: true,
		{Owner: "l2beat", Repo: "l2beat", Base: "v1.0#1", Head: "50%"}:                      true,
		{Owner: "l2beat", Repo: "l2beat", Base: "main"}:                                     false,
		{Owner: "l2beat", Repo: "l2beat", Base: "main", Head: "a..b"}:                       false,
		{Owner: "l2beat", Repo: "l2beat", Base: "a b", Head: "main"}:                        false,
		{Owner: "l2beat", Repo: "l2beat", Base: "--upload-pack=x", Head: "main"}:            false,
		{Owner: "l2beat", Repo: "l2beat", Base: "main", Head: "line\nbreak"}:                false,
		{Owner: "l2beat", Repo: "l2beat", Base: "main", Head: strings.Repeat("a", 256)}:     false,
		{Owner: "-l2beat", Repo: "l2beat", Base: "main", Head: "topic"}:                     false,
		{Owner: "l2beat", Repo: "..", Base: "main", Head: "topic"}:                          false,
		{Owner: "l2beat/l2beat", Repo: "", Base: "main", Head: "topic"}:                     false,
	}
	for comparison, want := range testCases {
		if got := comparison.IsValid(); got != want {
			t.Errorf("%+v: IsValid = %v, want %v", comparison, got, want)
		}
	}
}

// Methodology: the first file is one that a Tree Glance from before comparisons
// wrote, byte for byte in its form; the list must read it and keep its
// entries when a comparison is added.
func TestStoreKeepsComparisonsBesideWhatItHadBefore(t *testing.T) {
	path := filepath.Join(t.TempDir(), "recent.json")
	preview := `{"names":[""],"parents":[-1],"kinds":[0],"statuses":[0],"bytes":[0],"additions":[0],"deletions":[0],"fileCounts":[0],"lines":[0],"movedFrom":[""]}`
	before := `{"version":1,"entries":[` +
		`{"pullRequest":{"owner":"l2beat","repo":"l2beat","number":7},"title":"Blobs page","changedFiles":9,"additions":120,"deletions":14,"openedAt":"2026-12-26T10:00:00Z","preview":` + preview + `},` +
		`{"folder":"/code/l2beat","base":"origin/develop","title":"t","changedFiles":1,"additions":1,"deletions":0,"openedAt":"2026-12-25T10:00:00Z","preview":` + preview + `}]}`
	check(t, os.WriteFile(path, []byte(before), 0o600))
	store := NewStore(path)
	entries, err := store.List()
	check(t, err)
	if len(entries) != 2 || entries[0].PullRequest.Number != 7 || entries[0].Additions != 120 || entries[1].Folder != "/code/l2beat" || entries[1].Base != "origin/develop" {
		t.Fatalf("entries = %+v", entries)
	}
	compared := Entry{
		Key:   Key{Comparison: &Comparison{Owner: "l2beat", Repo: "l2beat", Base: "", Head: "feature/blobs#1"}},
		Title: "Blobs page", OpenedAt: time.Unix(1, 0).UTC(), Preview: NewPreview(pullrequest.Tree{}, nil),
	}
	_, err = store.Add(compared)
	check(t, err)
	entries, err = NewStore(path).List()
	check(t, err)
	if len(entries) != 3 || !entries[0].Equal(compared.Key) || entries[0].Comparison.Head != "feature/blobs#1" || entries[1].PullRequest == nil || entries[2].Folder == "" {
		t.Fatalf("entries = %+v", entries)
	}
	// An empty base is written, so that the file says what was asked.
	if content, err := os.ReadFile(path); err != nil || !strings.Contains(string(content), `"comparison":{"owner":"l2beat","repo":"l2beat","base":"","head":"feature/blobs#1"}`) {
		t.Fatalf("file = %s, error %v", content, err)
	}
	check(t, store.Remove(compared.Key))
	if entries, _ := store.List(); len(entries) != 2 {
		t.Fatalf("%d entries after removing the comparison", len(entries))
	}
	// One that an address could not carry is not listed, and neither is one that names two changes.
	broken := strings.Replace(before, `"entries":[`, `"entries":[`+
		`{"comparison":{"owner":"l2beat","repo":"l2beat","base":"a..b","head":"main"},"preview":`+preview+`},`+
		`{"comparison":{"owner":"l2beat","repo":"l2beat","base":"main","head":"topic"},"folder":"/code","preview":`+preview+`},`, 1)
	check(t, os.WriteFile(path, []byte(broken), 0o600))
	if entries, err := store.List(); err != nil || len(entries) != 2 {
		t.Fatalf("entries = %+v, error %v", entries, err)
	}
}

func TestStoreRemembersTheRepositoriesThatWereLookedAt(t *testing.T) {
	path := filepath.Join(t.TempDir(), "treeglance", "recent.json")
	store := NewStore(path)
	at := func(minute int) time.Time { return time.Date(2026, 12, 29, 10, minute, 0, 0, time.UTC) }
	if repositories, err := store.Repositories(); err != nil || len(repositories) != 0 {
		t.Fatalf("a new store has %v, error %v", repositories, err)
	}
	check(t, store.AddRepository(Repository{Owner: "cli", Repo: "cli", LookedAt: at(1)}))
	check(t, store.AddRepository(Repository{Owner: "withastro", Repo: "astro", LookedAt: at(2)}))
	// Looked at again a moment later, spelled another way: nothing is written, and it stays where it was.
	check(t, store.AddRepository(Repository{Owner: "CLI", Repo: "Cli", LookedAt: at(3)}))
	// Changes come and go beside them.
	_, err := store.Add(folderEntry("/code/app"))
	check(t, err)
	check(t, store.Remove(Key{Folder: "/code/app"}))
	_, err = store.Add(folderEntry("/code/kept"))
	check(t, err)

	// Another process reads the same list.
	repositories, err := NewStore(path).Repositories()
	check(t, err)
	if len(repositories) != 2 || repositories[0].Owner != "withastro" || repositories[1].Owner != "cli" || repositories[1].Repo != "cli" ||
		!repositories[0].LookedAt.Equal(at(2)) || !repositories[1].LookedAt.Equal(at(1)) {
		t.Fatalf("repositories = %+v", repositories)
	}
	// Looked at again after a while: that is another use, and it comes first, as GitHub spells it now.
	check(t, store.AddRepository(Repository{Owner: "CLI", Repo: "cli", LookedAt: at(40)}))
	repositories, err = store.Repositories()
	check(t, err)
	if len(repositories) != 2 || repositories[0].Owner != "CLI" || !repositories[0].LookedAt.Equal(at(40)) || repositories[1].Owner != "withastro" {
		t.Fatalf("after another look, repositories = %+v", repositories)
	}
	if entries, err := store.List(); err != nil || len(entries) != 1 || entries[0].Folder != "/code/kept" {
		t.Fatalf("entries = %+v, error %v", entries, err)
	}
	if err := store.AddRepository(Repository{Owner: "not a name", Repo: "x", LookedAt: at(4)}); err == nil {
		t.Fatal("a name that GitHub cannot have was taken")
	}

	// The oldest make room.
	for index := range RepositoriesMax {
		check(t, store.AddRepository(Repository{Owner: "octo", Repo: fmt.Sprintf("r%d", index), LookedAt: at(5)}))
	}
	repositories, err = store.Repositories()
	check(t, err)
	if len(repositories) != RepositoriesMax || repositories[0].Repo != fmt.Sprintf("r%d", RepositoriesMax-1) || repositories[RepositoriesMax-1].Repo != "r0" {
		t.Fatalf("%d repositories, first %+v, last %+v", len(repositories), repositories[0], repositories[len(repositories)-1])
	}
}

func TestStoreRemembersWhatWasTakenOff(t *testing.T) {
	path := filepath.Join(t.TempDir(), "recent.json")
	store := NewStore(path)
	at := func(minute int) time.Time { return time.Date(2026, 12, 29, 10, minute, 0, 0, time.UTC) }
	check(t, store.AddRepository(Repository{Owner: "CLI", Repo: "cli", LookedAt: at(1)}))
	check(t, store.TakeOff(RepositoryName("CLI", "cli"), at(2)))
	check(t, store.TakeOff("/code/notes", at(3)))
	removed, err := NewStore(path).Removed()
	check(t, err)
	if len(removed) != 2 || removed[0].Name != "/code/notes" || removed[1].Name != "cli/cli" || !removed[1].At.Equal(at(2)) {
		t.Fatalf("removed = %+v", removed)
	}
	// What was used before it was taken off no longer counts; what is used after does.
	if !IsOff(removed, "cli/cli", at(1)) || !IsOff(removed, "cli/cli", at(2)) || IsOff(removed, "cli/cli", at(3)) || IsOff(removed, "other/one", at(1)) {
		t.Fatal("IsOff does not go by the time it was taken off")
	}
	// The repository stays on the list of those that were looked at, as it was.
	if repositories, err := store.Repositories(); err != nil || len(repositories) != 1 {
		t.Fatalf("repositories = %+v, error %v", repositories, err)
	}
	// A look a moment after the last one is written all the same, when the repository was taken off in between.
	check(t, store.AddRepository(Repository{Owner: "cli", Repo: "cli", LookedAt: at(4)}))
	repositories, err := store.Repositories()
	check(t, err)
	if len(repositories) != 1 || !repositories[0].LookedAt.Equal(at(4)) || IsOff(removed, "cli/cli", repositories[0].LookedAt) {
		t.Fatalf("after another look, repositories = %+v", repositories)
	}
	// Taken off again, it is on the list once, with the later time.
	check(t, store.TakeOff("cli/cli", at(5)))
	removed, err = store.Removed()
	check(t, err)
	if len(removed) != 2 || removed[0].Name != "cli/cli" || !removed[0].At.Equal(at(5)) {
		t.Fatalf("removed = %+v", removed)
	}
	if err := store.TakeOff("", at(6)); err == nil {
		t.Fatal("nothing was taken off, without an error")
	}
	// The oldest make room.
	for index := range RemovedMax {
		check(t, store.TakeOff(fmt.Sprintf("octo/r%d", index), at(7)))
	}
	if removed, err = store.Removed(); err != nil || len(removed) != RemovedMax || removed[RemovedMax-1].Name != "octo/r0" {
		t.Fatalf("%d removed, error %v", len(removed), err)
	}
}

func TestStoreReadsAListFromBeforeRepositoriesWereKept(t *testing.T) {
	path := filepath.Join(t.TempDir(), "recent.json")
	check(t, os.WriteFile(path, []byte(`{"version":1,"entries":[],"repositories":[{"owner":"cli","repo":"cli","addedAt":"2026-12-29T10:00:00Z"},{"owner":"","repo":"x"}]}`), 0o600))
	if repositories, err := NewStore(path).Repositories(); err != nil || len(repositories) != 1 || repositories[0].Owner != "cli" {
		t.Fatalf("repositories = %+v, error %v: one that is no repository is left out", repositories, err)
	}
	check(t, os.WriteFile(path, []byte(`{"version":1,"entries":[]}`), 0o600))
	store := NewStore(path)
	if repositories, err := store.Repositories(); err != nil || len(repositories) != 0 {
		t.Fatalf("repositories = %+v, error %v", repositories, err)
	}
	check(t, store.AddRepository(Repository{Owner: "cli", Repo: "cli", LookedAt: time.Unix(1, 0).UTC()}))
	if repositories, err := store.Repositories(); err != nil || len(repositories) != 1 {
		t.Fatalf("repositories = %+v, error %v", repositories, err)
	}
}
