// Package recent remembers the changes that were shown, newest first, in one
// file of the person's own configuration. It holds what the opening page
// lists: names, totals, and enough of the repository to draw a small map.
// It also remembers the repositories that the person looked at, so that one
// they went to by its link is still there when no change of it was opened,
// and what the person took off the list beside the page, so that it stays off
// until it is used again.
package recent

import (
	"cmp"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"treeglance/internal/prune"
	"treeglance/internal/pullrequest"
)

const (
	// EntriesMax is more than anybody scrolls through.
	EntriesMax = 30
	// RepositoriesMax is more than a list beside the page holds.
	RepositoriesMax = 50
	// RemovedMax is more than the entries and the repositories together, so
	// that nothing which was taken off comes back for want of room.
	RemovedMax = 200
	// lookStep is how long a repository's lists can be read again without
	// that being written down as another use of it.
	lookStep = 10 * time.Minute
	// PreviewFilesMax is more files than a map the size of a stamp can show.
	PreviewFilesMax = 300
	fileVersion     = 1
	fileBytesMax    = 32 << 20
)

// PullRequest names one on GitHub.
type PullRequest struct {
	Owner  string `json:"owner"`
	Repo   string `json:"repo"`
	Number int32  `json:"number"`
}

// Comparison names two of a repository's branches, tags or commits on GitHub.
type Comparison struct {
	Owner string `json:"owner"`
	Repo  string `json:"repo"`
	// Base is "" for the first parent of Head: one commit by itself.
	Base string `json:"base"`
	Head string `json:"head"`
}

// IsValid reports whether the comparison names a repository and refs that an
// address can carry; see pullrequest.IsRef.
func (comparison Comparison) IsValid() bool {
	if _, err := pullrequest.ParseRepository(comparison.Owner, comparison.Repo); err != nil {
		return false
	}
	return pullrequest.IsRef(comparison.Head) && (comparison.Base == "" || pullrequest.IsRef(comparison.Base))
}

// Key tells changes apart: a pull request, a comparison, or a folder with
// what it is compared with, and with the branch, tag or commit of its own git
// that is compared when it is not the folder as it is on the disk. Exactly one
// of PullRequest, Comparison and Folder is set.
type Key struct {
	PullRequest *PullRequest `json:"pullRequest,omitempty"`
	Comparison  *Comparison  `json:"comparison,omitempty"`
	// Folder is the full path of a checkout.
	Folder string `json:"folder,omitempty"`
	// Base is what the person asked to compare a folder with, "" for the default.
	Base string `json:"base,omitempty"`
	// Head is the branch, tag or commit of a folder's own git that is compared,
	// "" for the folder as it is on the disk. With a Head, an empty Base is the
	// commit before it.
	Head string `json:"head,omitempty"`
}

// NamesOne reports whether exactly one kind of change is named.
func (key Key) NamesOne() bool {
	named := 0
	for _, isNamed := range []bool{key.PullRequest != nil, key.Comparison != nil, key.Folder != ""} {
		if isNamed {
			named++
		}
	}
	return named == 1
}

func (key Key) Equal(other Key) bool {
	if (key.PullRequest == nil) != (other.PullRequest == nil) || (key.Comparison == nil) != (other.Comparison == nil) {
		return false
	}
	if key.PullRequest != nil {
		return *key.PullRequest == *other.PullRequest
	}
	if key.Comparison != nil {
		return *key.Comparison == *other.Comparison
	}
	return key.Folder == other.Folder && key.Base == other.Base && key.Head == other.Head
}

type Entry struct {
	Key
	Title        string    `json:"title"`
	ChangedFiles int64     `json:"changedFiles"`
	Additions    int64     `json:"additions"`
	Deletions    int64     `json:"deletions"`
	OpenedAt     time.Time `json:"openedAt"`
	Preview      Preview   `json:"preview"`
}

// Preview is a small map of a change: the files that changed most, in the
// repository around them. It is a tree as the wire format has it.
type Preview struct{ prune.Nodes }

// NewPreview draws files into tree, which is the whole repository.
func NewPreview(tree pullrequest.Tree, files []pullrequest.ChangedFile) Preview {
	largest := slices.Clone(files)
	slices.SortStableFunc(largest, func(left pullrequest.ChangedFile, right pullrequest.ChangedFile) int {
		return cmp.Compare(right.Additions()+right.Deletions(), left.Additions()+left.Deletions())
	})
	return Preview{prune.BuildPreview(tree, largest[:min(len(largest), PreviewFilesMax)])}
}

// UnmarshalJSON also reads what a list had before the repository was in it:
// the changed files alone, as parallel arrays. Such a change keeps its small
// map of only those until it is opened again.
func (preview *Preview) UnmarshalJSON(content []byte) error {
	saved := struct {
		prune.Nodes
		Paths []string `json:"paths"`
	}{}
	if err := json.Unmarshal(content, &saved); err != nil {
		return err
	}
	if saved.Names != nil || saved.Paths == nil {
		preview.Nodes = saved.Nodes
		return nil
	}
	count := len(saved.Paths)
	if len(saved.Statuses) != count || len(saved.Additions) != count || len(saved.Deletions) != count || len(saved.Lines) != count {
		// isValid turns it down.
		preview.Nodes = prune.Nodes{}
		return nil
	}
	files := make([]pullrequest.ChangedFile, 0, count)
	seen := make(map[string]bool, count)
	for index, path := range saved.Paths {
		file, err := pullrequest.NewChangedFile(path, saved.Statuses[index], saved.Additions[index], saved.Deletions[index])
		if err != nil || seen[path] || saved.Lines[index] < 0 {
			continue
		}
		seen[path] = true
		files = append(files, file.WithLines(saved.Lines[index]))
	}
	preview.Nodes = prune.BuildPreview(pullrequest.Tree{}, files)
	return nil
}

// Store is the file. Another Tree Glance may share it, so every call reads it
// again, and a change is written over whatever is there by then.
type Store struct {
	path  string
	mutex sync.Mutex
}

// Repository is one on GitHub that the person looked at.
type Repository struct {
	Owner string `json:"owner"`
	Repo  string `json:"repo"`
	// LookedAt is when its lists were last read. The file calls it addedAt,
	// from when only the first time was kept.
	LookedAt time.Time `json:"addedAt"`
}

// Removed is something that the person took off the list beside the page.
type Removed struct {
	// Name is a repository on GitHub as RepositoryName gives it, or the full
	// path of a folder.
	Name string `json:"name"`
	// At is when. Whatever was used before then no longer counts.
	At time.Time `json:"at"`
}

// RepositoryName is how a repository is named among what was taken off.
func RepositoryName(owner string, repo string) string {
	return strings.ToLower(owner + "/" + repo)
}

func (repository Repository) isValid() bool {
	_, err := pullrequest.ParseRepository(repository.Owner, repository.Repo)
	return err == nil
}

func (repository Repository) isSameAs(other Repository) bool {
	return strings.EqualFold(repository.Owner, other.Owner) && strings.EqualFold(repository.Repo, other.Repo)
}

type file struct {
	Version int     `json:"version"`
	Entries []Entry `json:"entries"`
	// Repositories is newest first. A file from before they were kept has none.
	Repositories []Repository `json:"repositories,omitempty"`
	// Removed is newest first.
	Removed []Removed `json:"removed,omitempty"`
}

// NewStore keeps the list at path, which need not exist yet.
func NewStore(path string) *Store { return &Store{path: path} }

// List returns the entries, newest first.
func (store *Store) List() ([]Entry, error) {
	store.mutex.Lock()
	defer store.mutex.Unlock()
	saved, err := store.read()
	return saved.Entries, err
}

// Repositories returns the repositories that were looked at, newest first.
func (store *Store) Repositories() ([]Repository, error) {
	store.mutex.Lock()
	defer store.mutex.Unlock()
	saved, err := store.read()
	return saved.Repositories, err
}

// AddRepository puts repository first, as looked at then. Nothing is written
// when it was looked at a moment before. The oldest make room for it.
func (store *Store) AddRepository(repository Repository) error {
	if !repository.isValid() {
		return errors.New("recent: not a repository on GitHub")
	}
	store.mutex.Lock()
	defer store.mutex.Unlock()
	saved, err := store.read()
	if err != nil {
		return err
	}
	if index := slices.IndexFunc(saved.Repositories, repository.isSameAs); index >= 0 {
		before := saved.Repositories[index].LookedAt
		if repository.LookedAt.Sub(before) < lookStep && !isRemovedSince(saved.Removed, RepositoryName(repository.Owner, repository.Repo), before) {
			return nil
		}
		saved.Repositories = slices.Delete(saved.Repositories, index, index+1)
	}
	saved.Repositories = append([]Repository{repository}, saved.Repositories...)
	saved.Repositories = saved.Repositories[:min(len(saved.Repositories), RepositoriesMax)]
	return store.write(saved)
}

// Removed returns what was taken off the list beside the page, newest first.
func (store *Store) Removed() ([]Removed, error) {
	store.mutex.Lock()
	defer store.mutex.Unlock()
	saved, err := store.read()
	return saved.Removed, err
}

// TakeOff writes down that name was taken off the list beside the page at
// that time. The changes that were opened stay on their own list.
func (store *Store) TakeOff(name string, at time.Time) error {
	if name == "" {
		return errors.New("recent: nothing to take off")
	}
	store.mutex.Lock()
	defer store.mutex.Unlock()
	saved, err := store.read()
	if err != nil {
		return err
	}
	saved.Removed = slices.DeleteFunc(saved.Removed, func(removed Removed) bool { return removed.Name == name })
	saved.Removed = append([]Removed{{Name: name, At: at}}, saved.Removed...)
	saved.Removed = saved.Removed[:min(len(saved.Removed), RemovedMax)]
	return store.write(saved)
}

// IsOff reports whether name was taken off after it was used at that time.
func IsOff(removed []Removed, name string, usedAt time.Time) bool {
	return isRemovedSince(removed, name, usedAt)
}

func isRemovedSince(removed []Removed, name string, usedAt time.Time) bool {
	return slices.ContainsFunc(removed, func(one Removed) bool { return one.Name == name && !usedAt.After(one.At) })
}

// Add puts entry first, in place of an older one with the same key, and
// returns the entries that no longer fit.
func (store *Store) Add(entry Entry) ([]Entry, error) {
	var dropped []Entry
	err := store.change(func(entries []Entry) []Entry {
		entries = append([]Entry{entry}, without(entries, entry.Key)...)
		if len(entries) > EntriesMax {
			dropped = slices.Clone(entries[EntriesMax:])
			entries = entries[:EntriesMax]
		}
		return entries
	})
	return dropped, err
}

func (store *Store) Remove(key Key) error {
	return store.change(func(entries []Entry) []Entry { return without(entries, key) })
}

func without(entries []Entry, key Key) []Entry {
	return slices.DeleteFunc(slices.Clone(entries), func(entry Entry) bool { return entry.Key.Equal(key) })
}

// change edits the entries and leaves the repositories as they are.
func (store *Store) change(edit func(entries []Entry) []Entry) error {
	store.mutex.Lock()
	defer store.mutex.Unlock()
	saved, err := store.read()
	if err != nil {
		return err
	}
	saved.Entries = edit(saved.Entries)
	return store.write(saved)
}

// read treats a file it cannot make sense of as empty: the list is a
// convenience, and the next change replaces it.
func (store *Store) read() (file, error) {
	empty := file{Version: fileVersion}
	info, err := os.Stat(store.path)
	if errors.Is(err, fs.ErrNotExist) {
		return empty, nil
	}
	if err != nil {
		return empty, err
	}
	if info.Size() > fileBytesMax {
		return empty, nil
	}
	content, err := os.ReadFile(store.path)
	if err != nil {
		return empty, err
	}
	saved := file{}
	if err := json.Unmarshal(content, &saved); err != nil || saved.Version != fileVersion {
		return empty, nil
	}
	saved.Entries = slices.DeleteFunc(saved.Entries, func(entry Entry) bool { return !entry.isValid() })
	saved.Repositories = slices.DeleteFunc(saved.Repositories, func(repository Repository) bool { return !repository.isValid() })
	saved.Removed = slices.DeleteFunc(saved.Removed, func(removed Removed) bool { return removed.Name == "" })
	return saved, nil
}

func (entry Entry) isValid() bool {
	if !entry.NamesOne() || (entry.Comparison != nil && !entry.Comparison.IsValid()) {
		return false
	}
	nodes := entry.Preview.Nodes
	count := len(nodes.Names)
	return count >= 1 && len(nodes.Parents) == count && len(nodes.Kinds) == count && len(nodes.Statuses) == count &&
		len(nodes.Bytes) == count && len(nodes.Additions) == count && len(nodes.Deletions) == count &&
		len(nodes.FileCounts) == count && len(nodes.Lines) == count && len(nodes.MovedFrom) == count
}

// write replaces the file in one step, readable by its owner only: it names
// private repositories and their files.
func (store *Store) write(saved file) error {
	saved.Version = fileVersion
	content, err := json.Marshal(saved)
	if err != nil {
		return err
	}
	directory := filepath.Dir(store.path)
	if err := os.MkdirAll(directory, 0o700); err != nil {
		return err
	}
	temporary, err := os.CreateTemp(directory, filepath.Base(store.path)+".*")
	if err != nil {
		return err
	}
	_, writeErr := temporary.Write(content)
	closeErr := temporary.Close()
	if err := errors.Join(writeErr, closeErr); err != nil {
		_ = os.Remove(temporary.Name())
		return err
	}
	if err := os.Rename(temporary.Name(), store.path); err != nil {
		_ = os.Remove(temporary.Name())
		return err
	}
	return nil
}
