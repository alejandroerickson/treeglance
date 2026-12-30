package localgit

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"treeglance/internal/pullrequest"
)

const (
	// tokenVariable hands the token to credentialHelper through the
	// environment: arguments are visible to every user of the machine.
	tokenVariable = "TREEGLANCE_GIT_TOKEN"
	// ownerName holds the process id of the Tree Glance that last wrote to a store.
	ownerName = "treeglance.pid"
	// abandonedAge is longer than any fetch may take, so a lock this old is
	// nobody's, even when its process id is another program's by now.
	abandonedAge     = 2 * time.Hour
	credentialHelper = `!f() { test "$1" = get && echo username=x-access-token && echo "password=$` + tokenVariable + `"; }; f`
)

// CommitStore is a bare repository that holds commits to compare: each with
// all of its files but none of its history. It is a cache, safe to delete.
type CommitStore struct {
	directory string
}

// fetchSlots holds one slot per store directory. Two fetches into one
// repository at once would fight over its shallow.lock.
var fetchSlots sync.Map

func takeFetchSlot(ctx context.Context, directory string) (release func(), err error) {
	value, _ := fetchSlots.LoadOrStore(directory, make(chan struct{}, 1))
	slot := value.(chan struct{})
	release = func() { <-slot }
	select {
	case slot <- struct{}{}:
		return release, nil
	default:
	}
	select {
	case slot <- struct{}{}:
		return release, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

// NewCommitStore names the repository; the first Fetch creates it.
func NewCommitStore(directory string) *CommitStore {
	return &CommitStore{directory: directory}
}

// claim makes the store ready to be written to. Its slot must be held: with
// it, no other part of this process is writing.
func (store *CommitStore) claim(ctx context.Context) error {
	if err := os.MkdirAll(store.directory, 0o700); err != nil {
		return err
	}
	owner := filepath.Join(store.directory, ownerName)
	if content, err := os.ReadFile(owner); err == nil {
		pid, err := strconv.Atoi(strings.TrimSpace(string(content)))
		if err != nil || pid == os.Getpid() || !isRunning(pid) {
			store.removeLocks(0)
		}
	}
	store.removeLocks(abandonedAge)
	if err := os.WriteFile(owner, []byte(strconv.Itoa(os.Getpid())), 0o600); err != nil {
		return err
	}
	// Running init again is harmless. No template, so no hooks from it.
	_, err := runGit(ctx, store.directory, "init", "--quiet", "--bare", "--template=", ".")
	return err
}

// removeLocks removes the lock files that a git left behind when it was
// killed, or when the computer went down. One of them would stop every later
// fetch.
func (store *CommitStore) removeLocks(olderThan time.Duration) {
	_ = filepath.WalkDir(store.directory, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if entry.IsDir() && entry.Name() == "objects" {
			return filepath.SkipDir
		}
		if !strings.HasSuffix(entry.Name(), ".lock") || entry.IsDir() {
			return nil
		}
		if info, err := entry.Info(); err == nil && time.Since(info.ModTime()) >= olderThan {
			_ = os.Remove(path)
		}
		return nil
	})
}

func isRunning(pid int) bool {
	process, err := os.FindProcess(pid)
	if err != nil {
		return false
	}
	defer func() { _ = process.Release() }()
	if runtime.GOOS == "windows" {
		// There, only a running process is found.
		return true
	}
	err = process.Signal(syscall.Signal(0))
	return err == nil || errors.Is(err, syscall.EPERM)
}

// Fetch makes sure both commits are in the store, downloading only what it
// lacks. name keeps them from being cleaned up, until the next Fetch under
// the same name. progress, unless nil, gets git's own as it comes.
func (store *CommitStore) Fetch(
	ctx context.Context, url string, token string, name string, base pullrequest.CommitSHA, head pullrequest.CommitSHA, progress io.Writer,
) error {
	baseRef, headRef := "refs/treeglance/"+name+"/base", "refs/treeglance/"+name+"/head"
	if store.pointsAt(ctx, baseRef, base) && store.pointsAt(ctx, headRef, head) {
		return nil
	}
	release, err := takeFetchSlot(ctx, store.directory)
	if err != nil {
		return err
	}
	defer release()
	if err := store.claim(ctx); err != nil {
		return err
	}
	arguments := []string{
		"--git-dir=.",
		// The longest match wins, so this keeps a configured insteadOf from
		// sending the fetch, and with it the token, somewhere else.
		"-c", "url." + url + ".insteadOf=" + url,
		// The empty helper drops the configured ones, which may hold another account.
		"-c", "credential.helper=", "-c", "credential.https://github.com.helper=" + credentialHelper,
		"fetch", "--depth=1", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules",
	}
	if progress != nil {
		arguments = append(arguments, "--progress")
	}
	arguments = append(arguments, url, "+"+base.String()+":"+baseRef, "+"+head.String()+":"+headRef)
	options := gitOptions{environment: []string{"GIT_TERMINAL_PROMPT=0", tokenVariable + "=" + token}, progress: progress}
	_, err = runGitWith(ctx, store.directory, options, arguments...)
	if ctx.Err() != nil {
		// Where git could only be killed, as on Windows, its locks stay behind.
		store.removeLocks(0)
		return ctx.Err()
	}
	var failure *gitError
	if !errors.As(err, &failure) {
		return err
	}
	return fmt.Errorf("git could not fetch %s: %w: %s", url, failure.cause, failure.stderr)
}

// withoutProgress leaves out the progress that git printed before it failed.
func withoutProgress(stderr string) string {
	kept := make([]string, 0, 4)
	for _, line := range strings.FieldsFunc(stderr, func(character rune) bool { return character == '\n' || character == '\r' }) {
		if _, _, _, isProgress := parseProgressLine(line); !isProgress && !strings.HasPrefix(line, "remote: ") {
			kept = append(kept, line)
		}
	}
	return strings.Join(kept, "\n")
}

// Forget drops what a Fetch under name kept, and the whole store when nothing
// else is kept in it. What it held is fetched again when it is next needed.
func (store *CommitStore) Forget(ctx context.Context, name string) error {
	release, err := takeFetchSlot(ctx, store.directory)
	if err != nil {
		return err
	}
	defer release()
	if _, err := os.Stat(store.directory); errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err := store.claim(ctx); err != nil {
		return err
	}
	for _, ref := range []string{"refs/treeglance/" + name + "/base", "refs/treeglance/" + name + "/head"} {
		if _, err := store.git(ctx, "update-ref", "-d", ref); err != nil {
			return err
		}
	}
	output, err := store.git(ctx, "for-each-ref", "--count=1", "--format=%(refname)")
	if err != nil {
		return err
	}
	if len(output) == 0 {
		return os.RemoveAll(store.directory)
	}
	_, err = store.git(ctx, "gc", "--quiet", "--prune=now")
	return err
}

// Remove deletes the whole store. What it held is fetched again when it is
// next needed. A store that something is being fetched into right now, by
// another Tree Glance, is left as it is.
func (store *CommitStore) Remove(ctx context.Context) error {
	release, err := takeFetchSlot(ctx, store.directory)
	if err != nil {
		return err
	}
	defer release()
	if store.isBeingWritten() {
		return nil
	}
	return os.RemoveAll(store.directory)
}

// FetchedAt is when something was last fetched into the store, zero for a
// store that is not there or that no Tree Glance wrote to.
func (store *CommitStore) FetchedAt() time.Time {
	info, err := os.Stat(filepath.Join(store.directory, ownerName))
	if err != nil {
		return time.Time{}
	}
	return info.ModTime()
}

// isBeingWritten reports whether git holds a lock in the store that is not
// old enough to have been left behind.
func (store *CommitStore) isBeingWritten() bool {
	isLocked := false
	_ = filepath.WalkDir(store.directory, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if entry.IsDir() && entry.Name() == "objects" {
			return filepath.SkipDir
		}
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".lock") {
			return nil
		}
		if info, err := entry.Info(); err == nil && time.Since(info.ModTime()) < abandonedAge {
			isLocked = true
			return filepath.SkipAll
		}
		return nil
	})
	return isLocked
}

func (store *CommitStore) pointsAt(ctx context.Context, ref string, sha pullrequest.CommitSHA) bool {
	output, err := store.git(ctx, "rev-parse", "--verify", "--quiet", ref+"^{commit}")
	return err == nil && strings.TrimSpace(string(output)) == sha.String()
}

// Compare lists every file that differs between two fetched commits, and
// every file of head. Nothing is left out, or it is an error: submodules
// count even where .gitmodules or the user's config says to ignore them.
func (store *CommitStore) Compare(
	ctx context.Context, base pullrequest.CommitSHA, head pullrequest.CommitSHA,
) ([]pullrequest.ChangedFile, pullrequest.Tree, error) {
	return commitSource{directory: store.directory, prefix: []string{"--git-dir=."}}.compare(ctx, base.String(), head.String())
}

// commitSource is a repository whose commits are compared: where git runs,
// and the arguments that make it read the repository there.
type commitSource struct {
	directory string
	prefix    []string
}

func (source commitSource) git(ctx context.Context, arguments ...string) ([]byte, error) {
	return runGit(ctx, source.directory, append(slices.Clone(source.prefix), arguments...)...)
}

// compare lists every file that differs between two commits, named by their
// hashes, and every file of head.
func (source commitSource) compare(ctx context.Context, base string, head string) ([]pullrequest.ChangedFile, pullrequest.Tree, error) {
	files, err := diffFiles(ctx, source.git, "--ignore-submodules=none", "--no-relative", base, head)
	if err != nil {
		return nil, pullrequest.Tree{}, err
	}
	output, err := source.git(ctx, "ls-tree", "-r", "-l", "-z", "--full-tree", head)
	if err != nil {
		return nil, pullrequest.Tree{}, err
	}
	paths, sizes, objects, err := parseTreeListing(output)
	if err != nil {
		return nil, pullrequest.Tree{}, err
	}
	if err := source.addLines(ctx, files, paths, objects); err != nil {
		return nil, pullrequest.Tree{}, err
	}
	tree, err := pullrequest.ParseTree(false, paths, sizes)
	return files, tree, err
}

// addLines counts the lines of the edited and moved files, whose objects are
// looked up in the listing of head.
func (source commitSource) addLines(ctx context.Context, files []pullrequest.ChangedFile, paths []string, objects []string) error {
	fileByPath := make(map[string]int, len(files))
	for index, file := range files {
		if hasLinesLeft(file) {
			fileByPath[file.Path()] = index
		}
	}
	wanted := make([]int, 0, len(fileByPath))
	request := strings.Builder{}
	for index, path := range paths {
		if fileIndex, isWanted := fileByPath[path]; isWanted && objects[index] != "" {
			wanted = append(wanted, fileIndex)
			request.WriteString(objects[index] + "\n")
		}
	}
	if len(wanted) == 0 {
		return nil
	}
	read := func(output io.Reader) error {
		reader := bufio.NewReaderSize(output, 64<<10)
		for _, fileIndex := range wanted {
			lines, err := readBlobLines(reader)
			if err != nil {
				return fmt.Errorf("counting the lines of %s: %w", files[fileIndex].Path(), err)
			}
			files[fileIndex] = files[fileIndex].WithLines(lines)
		}
		return nil
	}
	options := gitOptions{input: strings.NewReader(request.String()), output: read}
	_, err := runGitWith(ctx, source.directory, options, append(slices.Clone(source.prefix), "cat-file", "--batch")...)
	return err
}

// readBlobLines reads one answer of `git cat-file --batch`: "<object> <type>
// <size>", then the content and a newline.
func readBlobLines(reader *bufio.Reader) (int64, error) {
	header, err := reader.ReadString('\n')
	if err != nil {
		return 0, err
	}
	fields := strings.Fields(header)
	if len(fields) != 3 {
		return 0, fmt.Errorf("git cat-file printed %q", header)
	}
	size, err := strconv.ParseInt(fields[2], 10, 64)
	if err != nil || size < 0 {
		return 0, fmt.Errorf("git cat-file printed %q", header)
	}
	content := io.LimitReader(reader, size)
	lines, err := countTextLines(content)
	if err != nil {
		return 0, err
	}
	if _, err := reader.Discard(1); err != nil {
		return 0, err
	}
	return lines, nil
}

// git names the repository instead of letting git discover it, which
// safe.bareRepository can forbid.
func (store *CommitStore) git(ctx context.Context, arguments ...string) ([]byte, error) {
	return runGit(ctx, store.directory, append([]string{"--git-dir=."}, arguments...)...)
}

// parseTreeListing reads `git ls-tree -r -l -z`: "<mode> <type> <object>
// <size>\t<path>", with the size padded, and "-" for submodules. It returns
// paths, sizes and objects; a submodule's object is not here, so it is "".
func parseTreeListing(output []byte) ([]string, []int64, []string, error) {
	entries := splitNUL(output)
	paths := make([]string, 0, len(entries))
	sizes := make([]int64, 0, len(entries))
	objects := make([]string, 0, len(entries))
	for _, entry := range entries {
		metadata, path, found := strings.Cut(entry, "\t")
		fields := strings.Fields(metadata)
		if !found || len(fields) != 4 {
			return nil, nil, nil, fmt.Errorf("git ls-tree printed %q", entry)
		}
		size, object := int64(0), ""
		if fields[0] != gitlinkMode {
			parsed, err := strconv.ParseInt(fields[3], 10, 64)
			if err != nil {
				return nil, nil, nil, errors.New("git ls-tree printed size " + strconv.Quote(fields[3]) + " for " + path)
			}
			size, object = parsed, fields[2]
		}
		paths = append(paths, path)
		sizes = append(sizes, size)
		objects = append(objects, object)
	}
	return paths, sizes, objects, nil
}
