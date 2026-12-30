package prune

import (
	"bytes"
	"encoding/json"
	"time"

	"treeglance/internal/pullrequest"
)

const WireFormatVersion = 1

// Response is the 200 body of GET /api/pr/{owner}/{repo}/{number}.
type Response struct {
	Version     int                 `json:"version"`
	PullRequest ResponsePullRequest `json:"pullRequest"`
	Tree        Nodes               `json:"tree"`
	Truncated   ResponseTruncated   `json:"truncated"`
	FetchedAt   string              `json:"fetchedAt"`
}

type ResponsePullRequest struct {
	Owner        string `json:"owner"`
	Repo         string `json:"repo"`
	Number       int32  `json:"number"`
	Title        string `json:"title"`
	URL          string `json:"url"`
	Author       string `json:"author"`
	State        string `json:"state"`
	BaseRef      string `json:"baseRef"`
	HeadRef      string `json:"headRef"`
	BaseSHA      string `json:"baseSha"`
	HeadSHA      string `json:"headSha"`
	Additions    int64  `json:"additions"`
	Deletions    int64  `json:"deletions"`
	ChangedFiles int64  `json:"changedFiles"`
	// OnGitHub is left out on the website, where the counts are GitHub's.
	OnGitHub *ResponseCounts `json:"onGitHub,omitempty"`
}

type ResponseCounts struct {
	Additions    int64 `json:"additions"`
	Deletions    int64 `json:"deletions"`
	ChangedFiles int64 `json:"changedFiles"`
}

type ResponseTruncated struct {
	Files bool `json:"files"`
	Tree  bool `json:"tree"`
}

func NewResponse(pull pullrequest.PullRequest, tree pullrequest.Tree, fetchedAt time.Time) Response {
	assert(!fetchedAt.IsZero(), "fetch time is set")
	var onGitHub *ResponseCounts
	if counts := pull.OnGitHub; counts != nil {
		onGitHub = &ResponseCounts{Additions: counts.Additions, Deletions: counts.Deletions, ChangedFiles: counts.ChangedFiles}
	}
	return Response{
		Version: WireFormatVersion,
		PullRequest: ResponsePullRequest{
			Owner:        pull.Repository.Owner(),
			Repo:         pull.Repository.Name(),
			Number:       pull.Number,
			Title:        pull.Title,
			URL:          pull.URL,
			Author:       pull.Author,
			State:        pull.State.String(),
			BaseRef:      pull.BaseRef,
			HeadRef:      pull.HeadRef,
			BaseSHA:      pull.BaseSHA.String(),
			HeadSHA:      pull.HeadSHA.String(),
			Additions:    pull.Additions,
			Deletions:    pull.Deletions,
			ChangedFiles: pull.ChangedFiles,
			OnGitHub:     onGitHub,
		},
		Tree:      Build(tree, pull.Files),
		Truncated: ResponseTruncated{Files: pull.FilesTruncated(), Tree: tree.Truncated()},
		FetchedAt: fetchedAt.UTC().Truncate(time.Second).Format(time.RFC3339),
	}
}

// BranchResponse is the body for a local folder: the same tree, around a
// branch instead of a pull request.
type BranchResponse struct {
	Version   int               `json:"version"`
	Branch    ResponseBranch    `json:"branch"`
	Tree      Nodes             `json:"tree"`
	Truncated ResponseTruncated `json:"truncated"`
	FetchedAt string            `json:"fetchedAt"`
}

type ResponseBranch struct {
	Repo string `json:"repo"`
	// Folder is the checkout's full path, and Place the same as people write
	// it, with "~" for their home folder.
	Folder      string `json:"folder"`
	Place       string `json:"place"`
	HeadRef     string `json:"headRef"`
	BaseRef     string `json:"baseRef"`
	BaseSHA     string `json:"baseSha"`
	HeadSHA     string `json:"headSha"`
	Uncommitted bool   `json:"uncommitted"`
	Additions   int64  `json:"additions"`
	Deletions   int64  `json:"deletions"`
	// ChangedFiles is filled in by NewBranchResponse.
	ChangedFiles int64 `json:"changedFiles"`
}

// NewBranchResponse never truncates: git lists everything.
func NewBranchResponse(
	branch ResponseBranch, tree pullrequest.Tree, files []pullrequest.ChangedFile, fetchedAt time.Time,
) BranchResponse {
	assert(!fetchedAt.IsZero(), "fetch time is set")
	assert(!tree.Truncated(), "local trees are complete")
	branch.ChangedFiles = int64(len(files))
	return BranchResponse{
		Version:   WireFormatVersion,
		Branch:    branch,
		Tree:      Build(tree, files),
		FetchedAt: fetchedAt.UTC().Truncate(time.Second).Format(time.RFC3339),
	}
}

// ComparisonResponse is the body for two commits of a repository on GitHub:
// that of a pull request, around a comparison instead.
type ComparisonResponse struct {
	Version    int                `json:"version"`
	Comparison ResponseComparison `json:"comparison"`
	Tree       Nodes              `json:"tree"`
	Truncated  ResponseTruncated  `json:"truncated"`
	FetchedAt  string             `json:"fetchedAt"`
}

type ResponseComparison struct {
	Owner   string `json:"owner"`
	Repo    string `json:"repo"`
	URL     string `json:"url"`
	BaseRef string `json:"baseRef"`
	HeadRef string `json:"headRef"`
	// BaseSHA is where the two split.
	BaseSHA      string `json:"baseSha"`
	HeadSHA      string `json:"headSha"`
	Title        string `json:"title"`
	AheadBy      int64  `json:"aheadBy"`
	BehindBy     int64  `json:"behindBy"`
	Swapped      bool   `json:"swapped"`
	Additions    int64  `json:"additions"`
	Deletions    int64  `json:"deletions"`
	ChangedFiles int64  `json:"changedFiles"`
}

// NewComparisonResponse never truncates: git lists everything. The counts are
// those of the files.
func NewComparisonResponse(comparison pullrequest.Comparison, tree pullrequest.Tree, fetchedAt time.Time) ComparisonResponse {
	assert(!fetchedAt.IsZero(), "fetch time is set")
	assert(!tree.Truncated(), "trees read with git are complete")
	assert(comparison.AheadBy >= 0 && comparison.BehindBy >= 0, "commit counts are not negative")
	response := ComparisonResponse{
		Version: WireFormatVersion,
		Comparison: ResponseComparison{
			Owner:        comparison.Repository.Owner(),
			Repo:         comparison.Repository.Name(),
			URL:          comparison.URL,
			BaseRef:      comparison.BaseRef,
			HeadRef:      comparison.HeadRef,
			BaseSHA:      comparison.BaseSHA.String(),
			HeadSHA:      comparison.HeadSHA.String(),
			Title:        comparison.Title,
			AheadBy:      comparison.AheadBy,
			BehindBy:     comparison.BehindBy,
			Swapped:      comparison.Swapped,
			ChangedFiles: int64(len(comparison.Files)),
		},
		Tree:      Build(tree, comparison.Files),
		FetchedAt: fetchedAt.UTC().Truncate(time.Second).Format(time.RFC3339),
	}
	for _, file := range comparison.Files {
		response.Comparison.Additions += file.Additions()
		response.Comparison.Deletions += file.Deletions()
	}
	return response
}

// Marshal encodes the response as JSON.
func Marshal(response Response) []byte {
	assert(response.Version == WireFormatVersion, "response comes from NewResponse")
	assert(len(response.Tree.Names) >= 1, "tree has a root")
	return encode(response)
}

func MarshalBranch(response BranchResponse) []byte {
	assert(response.Version == WireFormatVersion, "response comes from NewBranchResponse")
	assert(len(response.Tree.Names) >= 1, "tree has a root")
	return encode(response)
}

func MarshalComparison(response ComparisonResponse) []byte {
	assert(response.Version == WireFormatVersion, "response comes from NewComparisonResponse")
	assert(len(response.Tree.Names) >= 1, "tree has a root")
	return encode(response)
}

// encode requests HTML escaping explicitly so the body stays inert if
// anything ever renders it as HTML.
func encode(response any) []byte {
	buffer := bytes.Buffer{}
	encoder := json.NewEncoder(&buffer)
	encoder.SetEscapeHTML(true)
	err := encoder.Encode(response)
	assert(err == nil, "response types always encode")
	return buffer.Bytes()
}
