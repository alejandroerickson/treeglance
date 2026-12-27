// Package recent remembers the changes that were shown, newest first, in one
// file of the person's own configuration. It holds what the opening page
// lists: names, totals, and enough of the files to draw a small map.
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

	"wtreef/internal/pullrequest"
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

// Key tells changes apart: a pull request, or a folder with what it is
// compared with. Exactly one of PullRequest and Folder is set.
type Key struct {
	PullRequest *PullRequest `json:"pullRequest,omitempty"`
	// Folder is the full path of a checkout.
	Folder string `json:"folder,omitempty"`
	// Base is what the person asked to compare with, "" for the default.
	Base string `json:"base,omitempty"`
}

func (key Key) Equal(other Key) bool {
	if (key.PullRequest == nil) != (other.PullRequest == nil) {
		return false
	}
	if key.PullRequest != nil {
		return *key.PullRequest == *other.PullRequest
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

// Preview is the largest changed files as parallel arrays.
type Preview struct {
	Paths     []string             `json:"paths"`
	Statuses  []pullrequest.Status `json:"statuses"`
	Additions []int64              `json:"additions"`
	Deletions []int64              `json:"deletions"`
	Lines     []int64              `json:"lines"`
}

func NewPreview(files []pullrequest.ChangedFile) Preview {
	largest := slices.Clone(files)
	slices.SortStableFunc(largest, func(left pullrequest.ChangedFile, right pullrequest.ChangedFile) int {
		return cmp.Compare(right.Additions()+right.Deletions(), left.Additions()+left.Deletions())
	})
	largest = largest[:min(len(largest), PreviewFilesMax)]
	preview := Preview{Paths: []string{}, Statuses: []pullrequest.Status{}, Additions: []int64{}, Deletions: []int64{}, Lines: []int64{}}
	for _, file := range largest {
		preview.Paths = append(preview.Paths, file.Path())
		preview.Statuses = append(preview.Statuses, file.Status())
		preview.Additions = append(preview.Additions, file.Additions())
		preview.Deletions = append(preview.Deletions, file.Deletions())
		preview.Lines = append(preview.Lines, file.Lines())
	}
	return preview
}

// Store is the file. Another wtreef may share it, so every call reads it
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
	if (entry.PullRequest != nil) == (entry.Folder != "") {
		return false
	}
	count := len(entry.Preview.Paths)
	return len(entry.Preview.Statuses) == count && len(entry.Preview.Additions) == count &&
		len(entry.Preview.Deletions) == count && len(entry.Preview.Lines) == count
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
