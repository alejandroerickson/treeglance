// Package recent remembers the changes that were shown, newest first, in one
// file of the person's own configuration. It holds what the opening page
// lists: names, totals, and enough of the repository to draw a small map.
package recent

import (
	"cmp"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"treeglance/internal/prune"
	"treeglance/internal/pullrequest"
)

const (
	// EntriesMax is more than anybody scrolls through.
	EntriesMax = 30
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
// what it is compared with. Exactly one of PullRequest, Comparison and Folder
// is set.
type Key struct {
	PullRequest *PullRequest `json:"pullRequest,omitempty"`
	Comparison  *Comparison  `json:"comparison,omitempty"`
	// Folder is the full path of a checkout.
	Folder string `json:"folder,omitempty"`
	// Base is what the person asked to compare a folder with, "" for the default.
	Base string `json:"base,omitempty"`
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
	return key.Folder == other.Folder && key.Base == other.Base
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

type file struct {
	Version int     `json:"version"`
	Entries []Entry `json:"entries"`
}

// NewStore keeps the list at path, which need not exist yet.
func NewStore(path string) *Store { return &Store{path: path} }

// List returns the entries, newest first.
func (store *Store) List() ([]Entry, error) {
	store.mutex.Lock()
	defer store.mutex.Unlock()
	return store.read()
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

func (store *Store) change(edit func(entries []Entry) []Entry) error {
	store.mutex.Lock()
	defer store.mutex.Unlock()
	entries, err := store.read()
	if err != nil {
		return err
	}
	return store.write(edit(entries))
}

// read treats a file it cannot make sense of as empty: the list is a
// convenience, and the next change replaces it.
func (store *Store) read() ([]Entry, error) {
	info, err := os.Stat(store.path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if info.Size() > fileBytesMax {
		return nil, nil
	}
	content, err := os.ReadFile(store.path)
	if err != nil {
		return nil, err
	}
	saved := file{}
	if err := json.Unmarshal(content, &saved); err != nil || saved.Version != fileVersion {
		return nil, nil
	}
	return slices.DeleteFunc(saved.Entries, func(entry Entry) bool { return !entry.isValid() }), nil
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
func (store *Store) write(entries []Entry) error {
	content, err := json.Marshal(file{Version: fileVersion, Entries: entries})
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
