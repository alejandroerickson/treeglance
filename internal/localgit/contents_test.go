package localgit

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"reflect"
	"testing"
)

// Methodology: a real repository made with the real git, with a branch that
// left main, a tag of each kind and work on the disk, because the answers are
// about what git says of it.

// commitAt commits everything with a date of its own, so that the order of
// the lists does not depend on how fast the test runs.
func commitAt(t *testing.T, root string, day string, message string) {
	t.Helper()
	gitCommand(t, root, "add", ".")
	command := exec.Command("git", "-C", root, "commit", "-q", "-m", message)
	when := "2026-10-" + day + "T12:00:00Z"
	command.Env = append(os.Environ(), "GIT_CONFIG_GLOBAL=/dev/null", "GIT_CONFIG_NOSYSTEM=1", "GIT_COMMITTER_DATE="+when, "GIT_AUTHOR_DATE="+when)
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("git commit: %v\n%s", err, output)
	}
}

func newNotes(t *testing.T) string {
	t.Helper()
	root := newRepository(t)
	writeFile(t, root, "chapter-1.md", "one\n")
	commitAt(t, root, "01", "Chapter one")
	gitCommand(t, root, "tag", "v1")
	writeFile(t, root, "chapter-2.md", "two\n")
	commitAt(t, root, "02", "Chapter two")
	gitCommand(t, root, "tag", "-a", "v2", "-m", "Second edition")
	// A tag of a file has nothing to compare.
	gitCommand(t, root, "tag", "a-file", "HEAD:chapter-1.md")
	gitCommand(t, root, "checkout", "-q", "-b", "chapter-4-draft")
	writeFile(t, root, "chapter-4.md", "four\nfour\n")
	writeFile(t, root, "chapter-1.md", "one, again\n")
	commitAt(t, root, "05", "Draft chapter four")
	gitCommand(t, root, "checkout", "-q", "main")
	writeFile(t, root, "chapter-3.md", "three\n")
	commitAt(t, root, "04", "Chapter three")
	gitCommand(t, root, "branch", "old-idea", "v1")
	// Work on the disk, which a comparison of two commits leaves out.
	writeFile(t, root, "scratch.md", "not committed\n")
	return root
}

func TestContentsListsWhatAFoldersGitHolds(t *testing.T) {
	root := newNotes(t)
	repository, err := Open(context.Background(), root, "")
	check(t, err)
	contents, err := repository.Contents(context.Background())
	check(t, err)
	names := func(refs []Ref) []string {
		said := make([]string, 0, len(refs))
		for _, ref := range refs {
			said = append(said, ref.Name+" "+ref.Subject+" "+ref.CommittedAt.Format("01-02"))
		}
		return said
	}
	if contents.DefaultBranch != "main" {
		t.Fatalf("default branch %q", contents.DefaultBranch)
	}
	// The newest commit first, without the default branch.
	if got, want := names(contents.Branches), []string{"chapter-4-draft Draft chapter four 10-05", "old-idea Chapter one 10-01"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("branches = %v", got)
	}
	// An annotated tag has its commit's date, and its own message is not the commit's subject; a tag of a file is left out.
	if got, want := names(contents.Tags), []string{"v2 Second edition 10-02", "v1 Chapter one 10-01"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("tags = %v", got)
	}
	if got, want := names(contents.Commits), []string{" Chapter three 10-04", " Chapter two 10-02", " Chapter one 10-01"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("commits = %v", got)
	}
	if contents.BranchesTotal != 2 || contents.TagsTotal != 2 || contents.CommitsTotal != 3 || len(contents.Commits[0].SHA) != 40 {
		t.Fatalf("totals = %d %d %d", contents.BranchesTotal, contents.TagsTotal, contents.CommitsTotal)
	}
}

func TestContentsOfARepositoryWithoutMain(t *testing.T) {
	root := newRepository(t)
	gitCommand(t, root, "checkout", "-q", "-b", "trunk")
	repository, err := Open(context.Background(), root, "")
	check(t, err)
	// Nothing committed yet: every list is empty, and none is missing.
	contents, err := repository.Contents(context.Background())
	if err != nil || contents.Branches == nil || contents.Tags == nil || contents.Commits == nil || len(contents.Commits) != 0 {
		t.Fatalf("contents = %+v, error %v", contents, err)
	}
	writeFile(t, root, "a.txt", "a\n")
	commitAt(t, root, "01", "First")
	// Without a branch of a usual name, the one that is checked out is what the others are compared with.
	contents, err = repository.Contents(context.Background())
	if err != nil || contents.DefaultBranch != "trunk" || len(contents.Branches) != 0 || len(contents.Commits) != 1 {
		t.Fatalf("contents = %+v, error %v", contents, err)
	}
}

func TestCompareReadsTwoCommitsOfAFolder(t *testing.T) {
	root := newNotes(t)
	repository, err := Open(context.Background(), root, "")
	check(t, err)
	// A branch against main, from where the two split: what main got since is no part of it, and neither is the disk.
	compared, err := repository.Compare(context.Background(), "main", "chapter-4-draft")
	check(t, err)
	if got, want := describeFiles(compared.Files), []string{"chapter-1.md M +1 -1", "chapter-4.md A +2 -0"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("files = %v", got)
	}
	if got, want := describeTree(compared.Tree), []string{"chapter-1.md 11", "chapter-2.md 4", "chapter-4.md 10"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("tree = %v", got)
	}
	if compared.HeadRef != "chapter-4-draft" || compared.BaseRef != "main" || compared.Additions != 3 || compared.Deletions != 1 || compared.Uncommitted ||
		len(compared.HeadSHA) != 40 || len(compared.BaseSHA) != 40 || compared.Root != repository.Root() {
		t.Fatalf("compared = %+v", compared)
	}
	// One commit by itself is compared with the one before it.
	one, err := repository.Compare(context.Background(), "", "main")
	check(t, err)
	if got, want := describeFiles(one.Files), []string{"chapter-3.md A +1 -0"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("one commit: files = %v", got)
	}
	// Two tags, the annotated one included.
	tags, err := repository.Compare(context.Background(), "v1", "v2")
	check(t, err)
	if got, want := describeFiles(tags.Files), []string{"chapter-2.md A +1 -0"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("tags: files = %v", got)
	}
	// A branch that has nothing of its own shows the repository with nothing changed.
	behind, err := repository.Compare(context.Background(), "main", "old-idea")
	if err != nil || len(behind.Files) != 0 || behind.Tree.Len() != 1 {
		t.Fatalf("behind = %+v, error %v", behind, err)
	}

	if _, err := repository.Compare(context.Background(), "", "v1"); !errors.Is(err, ErrNoParent) {
		t.Fatalf("the first commit: error = %v", err)
	}
	if _, err := repository.Compare(context.Background(), "main", "no-such-branch"); err == nil {
		t.Fatal("a head that is not there was compared")
	}
	if _, err := repository.Compare(context.Background(), "no-such-branch", "main"); err == nil {
		t.Fatal("a base that is not there was compared")
	}
	// A name that starts like an option is a name.
	if _, err := repository.Compare(context.Background(), "main", "--output=/tmp/x"); err == nil {
		t.Fatal("an option was taken for a name")
	}
}
