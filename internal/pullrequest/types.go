package pullrequest

import (
	"errors"
	"net/url"
	"strings"
)

const (
	CommitSHALength = 40
	// RefLengthMax is how long a file's name can be, which is how git keeps a ref.
	RefLengthMax = 255
	// PathLengthMax is far above git's practical limits; it bounds work per path.
	PathLengthMax = 4096
	// TreeEntriesMax leaves headroom over GitHub's 100k-entry recursive tree cap.
	TreeEntriesMax = 1_000_000
)

var (
	ErrCommitSHAInvalid   = errors.New("commit SHA must be 40 lowercase hexadecimal characters")
	ErrPathInvalid        = errors.New("path must be relative, without empty, '.' or '..' segments or NUL bytes")
	ErrChangedFileInvalid = errors.New("changed file must have a change status and non-negative line counts")
	ErrTreeInvalid        = errors.New("tree must have matching paths and non-negative sizes within bounds")
)

// CommitSHA is a full lowercase hexadecimal SHA-1 object name. It is safe to
// use as a file name.
type CommitSHA struct {
	hexadecimal string
}

// Status is a file's change status, numbered as in the wire format.
type Status int8

const (
	StatusUnchanged Status = 0
	StatusAdded     Status = 1
	StatusModified  Status = 2
	StatusDeleted   Status = 3
	StatusRenamed   Status = 4
)

type State int8

const (
	StateOpen   State = 1
	StateClosed State = 2
	StateMerged State = 3
)

// ChangedFile is one entry of a pull request's file list.
type ChangedFile struct {
	path      string
	status    Status
	additions int64
	deletions int64
	// lines is how long the file is at head, 0 when that is not known.
	lines int64
	// movedFrom is a renamed file's path at base, "" when not known.
	movedFrom string
}

// Counts are a change's totals.
type Counts struct {
	ChangedFiles int64
	Additions    int64
	Deletions    int64
}

// Tree is the head commit's file listing: blobs with their sizes and
// submodules with size 0. Directories are implied by paths.
type Tree struct {
	truncated bool
	paths     []string
	sizes     []int64
}

// PullRequest is the metadata and changed files of a public pull request.
type PullRequest struct {
	Repository   Repository
	Number       int32
	Title        string
	URL          string
	Author       string
	State        State
	BaseRef      string
	HeadRef      string
	BaseSHA      CommitSHA
	HeadSHA      CommitSHA
	Additions    int64
	Deletions    int64
	ChangedFiles int64
	Files        []ChangedFile
	// OnGitHub are GitHub's own counts, when the ones above are git's.
	OnGitHub *Counts
}

// Comparison is two commits of a repository on GitHub, compared from where
// they split.
type Comparison struct {
	// Repository has GitHub's casing.
	Repository Repository
	URL        string
	// BaseRef and HeadRef are the names that were asked for, the other way
	// around when Swapped. The first parent of a commit is named by its SHA.
	BaseRef string
	HeadRef string
	// BaseSHA is the merge base of the two.
	BaseSHA CommitSHA
	HeadSHA CommitSHA
	// Title is the first line of the head commit's message.
	Title string
	// AheadBy counts the commits head has that base lacks, BehindBy the reverse.
	AheadBy  int64
	BehindBy int64
	// Swapped is set when the two were asked for the other way around, where
	// head had nothing to show.
	Swapped bool
	Files   []ChangedFile
}

func ParseCommitSHA(hexadecimal string) (CommitSHA, error) {
	if !IsCommitSHA(hexadecimal) {
		return CommitSHA{}, ErrCommitSHAInvalid
	}
	return CommitSHA{hexadecimal: hexadecimal}, nil
}

func IsCommitSHA(hexadecimal string) bool {
	if len(hexadecimal) != CommitSHALength {
		return false
	}
	for index := 0; index < len(hexadecimal); index++ {
		character := hexadecimal[index]
		isDigit := character >= '0' && character <= '9'
		isLowerHex := character >= 'a' && character <= 'f'
		if !isDigit && !isLowerHex {
			return false
		}
	}
	return true
}

func (sha CommitSHA) String() string {
	assert(len(sha.hexadecimal) == CommitSHALength, "CommitSHA must come from ParseCommitSHA")
	return sha.hexadecimal
}

func (state State) String() string {
	switch state {
	case StateOpen:
		return "open"
	case StateClosed:
		return "closed"
	case StateMerged:
		return "merged"
	}
	panic("assertion failed: State must be open, closed, or merged")
}

// IsRef reports whether ref can name a branch, a tag or a commit in an address
// and in a request to GitHub: no control character, no space, no "..", which
// keeps "base...head" in one piece, and no leading "-", which git would take
// for an option.
func IsRef(ref string) bool {
	if len(ref) == 0 || len(ref) > RefLengthMax || ref[0] == '-' || strings.Contains(ref, "..") {
		return false
	}
	for index := 0; index < len(ref); index++ {
		if ref[index] <= ' ' || ref[index] == 0x7f {
			return false
		}
	}
	return true
}

// EscapeRef writes a ref into the path of an address. Its "/" stays, as
// GitHub has it, and what would end the path, like "#" and "?", is escaped.
func EscapeRef(ref string) string {
	return strings.ReplaceAll(url.PathEscape(ref), "%2F", "/")
}

// IsPath reports whether path is a well-formed git path: relative, with
// non-empty segments that are not "." or "..", and without NUL bytes.
func IsPath(path string) bool {
	if len(path) == 0 || len(path) > PathLengthMax {
		return false
	}
	segmentStart := 0
	for index := 0; index <= len(path); index++ {
		if index < len(path) && path[index] == 0 {
			return false
		}
		if index < len(path) && path[index] != '/' {
			continue
		}
		segment := path[segmentStart:index]
		if segment == "" || segment == "." || segment == ".." {
			return false
		}
		segmentStart = index + 1
	}
	return true
}

func NewChangedFile(path string, status Status, additions int64, deletions int64) (ChangedFile, error) {
	if !IsPath(path) {
		return ChangedFile{}, ErrPathInvalid
	}
	if status < StatusAdded || status > StatusRenamed {
		return ChangedFile{}, ErrChangedFileInvalid
	}
	if additions < 0 || deletions < 0 {
		return ChangedFile{}, ErrChangedFileInvalid
	}
	return ChangedFile{path: path, status: status, additions: additions, deletions: deletions}, nil
}

// WithLines adds how long the file is at head.
func (file ChangedFile) WithLines(lines int64) ChangedFile {
	assert(lines >= 0, "line counts are not negative")
	file.lines = lines
	return file
}

// WithMovedFrom adds where a renamed file was.
func (file ChangedFile) WithMovedFrom(path string) ChangedFile {
	assert(file.status == StatusRenamed, "only renamed files moved")
	assert(IsPath(path), "the old path is a path")
	file.movedFrom = path
	return file
}

func (file ChangedFile) Path() string {
	assert(file.path != "", "ChangedFile must come from NewChangedFile")
	return file.path
}

func (file ChangedFile) Status() Status   { return file.status }
func (file ChangedFile) Additions() int64 { return file.additions }
func (file ChangedFile) Deletions() int64 { return file.deletions }
func (file ChangedFile) Lines() int64     { return file.lines }
func (file ChangedFile) MovedFrom() string {
	return file.movedFrom
}

// ParseTree takes ownership of paths and sizes.
func ParseTree(truncated bool, paths []string, sizes []int64) (Tree, error) {
	if len(paths) != len(sizes) || len(paths) > TreeEntriesMax {
		return Tree{}, ErrTreeInvalid
	}
	for index := range paths {
		if !IsPath(paths[index]) {
			return Tree{}, ErrPathInvalid
		}
		if sizes[index] < 0 {
			return Tree{}, ErrTreeInvalid
		}
	}
	return Tree{truncated: truncated, paths: paths, sizes: sizes}, nil
}

func (tree Tree) Truncated() bool { return tree.truncated }
func (tree Tree) Len() int        { return len(tree.paths) }

func (tree Tree) Path(index int) string {
	assert(index >= 0, "tree index is not negative")
	assert(index < len(tree.paths), "tree index is in bounds")
	return tree.paths[index]
}

func (tree Tree) Size(index int) int64 {
	assert(index >= 0, "tree index is not negative")
	assert(index < len(tree.sizes), "tree index is in bounds")
	return tree.sizes[index]
}

// FilesTruncated reports that GitHub returned fewer files than it counted.
func (pull PullRequest) FilesTruncated() bool {
	return int64(len(pull.Files)) < pull.ChangedFiles
}
