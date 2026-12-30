package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"treeglance/internal/contain"
	"treeglance/internal/desktop"
	"treeglance/internal/localgit"
	"treeglance/internal/prune"
	"treeglance/internal/pullrequest"
	"treeglance/internal/recent"
)

const (
	changesPath    = "/api/changes"
	changesPrefix  = "/api/changes/"
	homeAPIPath    = "/api/home"
	findFolderPath = "/api/folders/find"
	choosePath     = "/api/folders/choose"
	forgetPath     = "/api/recent/remove"
	editorPath     = "/api/editor"

	localBodyBytesMax = 64 << 10
	forgetTimeout     = 5 * time.Minute
)

// Problem is a failure as the page tells it: what happened, then what to do.
// Words between backquotes are something to type.
type Problem struct {
	// Code is for the page to go by, one of those in docs/wire-format.md.
	Code   string
	Status int
	Title  string
	Advice string
}

func (problem *Problem) Error() string { return problem.Title + " " + problem.Advice }

// LocalFolderRequest is the body of OpenFolderPath, and names a folder to show.
type LocalFolderRequest struct {
	Folder string `json:"folder"`
	Base   string `json:"base"`
}

func (server *LocalServer) serveAPI(writer http.ResponseWriter, request *http.Request, path string) {
	writer.Header().Set("Cache-Control", "no-store")
	if path == StatusPath && request.Method == http.MethodGet {
		writeJSON(writer, http.StatusOK, server.config.Status)
		return
	}
	if !isFromOwnPage(request) {
		writeProblem(writer, &Problem{Code: "forbidden", Status: http.StatusForbidden, Title: "Another page asked for this.", Advice: "Tree Glance answers only to its own pages."})
		return
	}
	if id, isJob := strings.CutPrefix(path, changesPrefix); isJob {
		server.serveJob(writer, request, id)
		return
	}
	if path == changesPath && request.Method == http.MethodPost {
		server.answer(writer, request, server.startChange)
		return
	}
	if !isFromThisComputer(request) {
		writeProblem(writer, &Problem{Code: "forbidden", Status: http.StatusForbidden, Title: "This works only on the computer that Tree Glance runs on.", Advice: ""})
		return
	}
	if named, isRepository := strings.CutPrefix(path, repositoriesPrefix); isRepository {
		server.serveRepository(writer, request, named)
		return
	}
	switch request.Method + " " + path {
	case "GET " + homeAPIPath:
		server.answer(writer, request, server.home)
	case "GET " + repositoriesPath:
		server.answer(writer, request, server.listRepositories)
	case "GET " + accountRepositoriesPath:
		server.answer(writer, request, server.accountRepositories)
	case "GET " + forYouPath:
		server.answer(writer, request, server.forYou)
	case "POST " + takeOffPath:
		server.answer(writer, request, server.takeOff)
	case "GET " + folderContentsPath:
		server.answer(writer, request, server.folderContents)
	case "GET " + folderWorktreesPath:
		server.answer(writer, request, server.folderWorktrees)
	case "POST " + OpenFolderPath:
		server.answer(writer, request, server.openFolder)
	case "POST " + findFolderPath:
		server.answer(writer, request, server.findFolders)
	case "POST " + choosePath:
		// The window stays open for as long as the person looks for the folder.
		_ = http.NewResponseController(writer).SetWriteDeadline(time.Time{})
		server.answer(writer, request, server.chooseFolder)
	case "POST " + forgetPath:
		server.answer(writer, request, server.forget)
	case "POST " + editorPath:
		server.answer(writer, request, server.openInEditor)
	default:
		serveNotFound(writer, true)
	}
}

// answer writes what handle returns, or its failure as a Problem. A nil
// answer has no body.
func (server *LocalServer) answer(writer http.ResponseWriter, request *http.Request, handle func(request *http.Request) (any, error)) {
	body, err := handle(request)
	if err != nil {
		server.writeFailure(writer, request, err)
		return
	}
	if body == nil {
		writer.WriteHeader(http.StatusNoContent)
		return
	}
	writeJSON(writer, http.StatusOK, body)
}

func (server *LocalServer) writeFailure(writer http.ResponseWriter, request *http.Request, err error) {
	problem := &Problem{}
	if !errors.As(err, &problem) {
		problem = &Problem{Code: "local_error", Status: http.StatusInternalServerError, Title: "Something went wrong.", Advice: err.Error()}
		if errors.Is(err, contain.ErrPanicked) {
			problem = &Problem{Code: "internal_error", Status: http.StatusInternalServerError, Title: "Tree Glance hit a bug.", Advice: err.Error()}
		}
	}
	if problem.Status >= http.StatusInternalServerError && request.Context().Err() == nil {
		server.logger.Warn("request failed", "path", request.URL.Path, "error", err)
	}
	writeProblem(writer, problem)
}

func writeProblem(writer http.ResponseWriter, problem *Problem) {
	assert(problem.Status >= 400, "problems use error statuses")
	writeJSON(writer, problem.Status, struct {
		Error   string `json:"error"`
		Message string `json:"message"`
		Advice  string `json:"advice"`
	}{problem.Code, problem.Title, problem.Advice})
}

func writeJSON(writer http.ResponseWriter, status int, value any) {
	body, err := json.Marshal(value)
	assert(err == nil, "local answers always encode")
	writer.Header().Set("Content-Type", "application/json")
	writer.Header().Set("Cache-Control", "no-store")
	writeBody(writer, status, body)
}

func badRequest(title string) *Problem {
	return &Problem{Code: "bad_request", Status: http.StatusBadRequest, Title: title}
}

// readBody asks for JSON by name: a form on another website cannot send it.
func readBody(request *http.Request, into any) error {
	if kind, _, _ := strings.Cut(request.Header.Get("Content-Type"), ";"); strings.TrimSpace(kind) != "application/json" {
		return badRequest("This takes JSON.")
	}
	content, err := io.ReadAll(io.LimitReader(request.Body, localBodyBytesMax+1))
	if err != nil || len(content) > localBodyBytesMax {
		return badRequest("The request is too large.")
	}
	if err := json.Unmarshal(content, into); err != nil {
		return badRequest("The request does not make sense.")
	}
	return nil
}

/* ---- the opening page ---- */

type homeResponse struct {
	Version         int           `json:"version"`
	CanChooseFolder bool          `json:"canChooseFolder"`
	Recent          []recentEntry `json:"recent"`
}

type recentEntry struct {
	recent.Entry
	// Place is the folder as people write it, "" for a pull request.
	Place string `json:"place"`
}

func (server *LocalServer) home(*http.Request) (any, error) {
	entries, err := server.config.Recent.List()
	if err != nil {
		// The page is of use without the list.
		server.logger.Warn("reading the recent changes failed", "error", err)
	}
	response := homeResponse{Version: LocalAPIVersion, CanChooseFolder: server.config.Desktop.CanChooseFolder(), Recent: make([]recentEntry, 0, len(entries))}
	for _, entry := range entries {
		place := ""
		if entry.Folder != "" {
			place = server.config.Desktop.Place(entry.Folder)
		}
		response.Recent = append(response.Recent, recentEntry{Entry: entry, Place: place})
	}
	return response, nil
}

// forget takes a change off the list, and frees the room that a pull request
// or a comparison takes.
func (server *LocalServer) forget(request *http.Request) (any, error) {
	key, err := server.readKey(request)
	if err != nil {
		return nil, err
	}
	if err := server.config.Recent.Remove(key); err != nil {
		return nil, err
	}
	server.forgetFetched([]recent.Entry{{Key: key}})
	return nil, nil
}

/* ---- folders ---- */

// openedFolders are the ones the person named: only these are read. A link on
// another website can lead to a folder's page, but not make Tree Glance run git in
// a folder that somebody else chose.
type openedFolders struct {
	recent *recent.Store
	mutex  sync.Mutex
	paths  map[string]struct{}
}

func newOpenedFolders(store *recent.Store) *openedFolders {
	return &openedFolders{recent: store, paths: make(map[string]struct{})}
}

func (opened *openedFolders) add(path string) {
	opened.mutex.Lock()
	defer opened.mutex.Unlock()
	opened.paths[path] = struct{}{}
}

func (opened *openedFolders) has(path string) bool {
	opened.mutex.Lock()
	_, isOpened := opened.paths[path]
	opened.mutex.Unlock()
	if isOpened {
		return true
	}
	entries, err := opened.recent.List()
	if err != nil {
		return false
	}
	for _, entry := range entries {
		if entry.Folder == path {
			return true
		}
	}
	return false
}

func (server *LocalServer) openFolder(request *http.Request) (any, error) {
	asked := LocalFolderRequest{}
	if err := readBody(request, &asked); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(request.Context(), requestTimeout)
	defer cancel()
	path, err := server.config.Desktop.Folder(ctx, asked.Folder)
	if err != nil {
		return nil, describeFolderFailure(asked.Folder, err)
	}
	if info, err := os.Stat(path); err != nil {
		return nil, describeFolderFailure(path, err)
	} else if !info.IsDir() {
		return nil, &Problem{Code: "not_a_folder", Status: http.StatusNotFound, Title: "That is a file.", Advice: "Give the folder it is in."}
	}
	folder, err := server.config.OpenFolder(ctx, path, asked.Base)
	if err != nil {
		return nil, describeFolderFailure(path, err)
	}
	server.opened.add(folder.Root())
	return LocalFolderRequest{Folder: folder.Root(), Base: asked.Base}, nil
}

func describeFolderFailure(path string, err error) error {
	name := filepath.Base(path)
	problem := func(code string, status int, title string, advice string) error {
		return &Problem{Code: code, Status: status, Title: title, Advice: advice}
	}
	switch {
	case errors.Is(err, desktop.ErrRelativePath):
		return problem("bad_request", http.StatusBadRequest, "That is neither a pull request link nor a folder's full path.",
			"A link looks like `https://github.com/owner/repo/pull/123`, and a path starts with `/`, `~` or a drive's letter.")
	case errors.Is(err, fs.ErrNotExist):
		return problem("not_found", http.StatusNotFound, "There is no folder at that path.", "Check it, or drop the folder on this page.")
	case errors.Is(err, fs.ErrPermission):
		return problem("not_found", http.StatusNotFound, "Tree Glance is not allowed to read "+name+".", "Check who can open the folder.")
	case errors.Is(err, localgit.ErrNotRepository):
		return problem("not_a_repository", http.StatusNotFound, "There is no git repository in "+name+".",
			"Tree Glance needs one to know what changed. Drop a folder that has one.")
	case errors.Is(err, localgit.ErrNoCommits):
		return problem("nothing_to_compare", http.StatusConflict, "There are no commits in "+name+" yet.", "Make the first one, then try again.")
	case errors.Is(err, localgit.ErrNoBase):
		return problem("nothing_to_compare", http.StatusConflict, "Tree Glance can't tell what to compare "+name+" with.",
			"It has no main or master branch. Run `treeglance -base <branch>` in the folder to name another.")
	case errors.Is(err, localgit.ErrGitMissing):
		return problem("local_error", http.StatusInternalServerError, "Tree Glance can't find git.", "Install it, then try again.")
	case errors.Is(err, context.Canceled):
		return problem("cancelled", http.StatusConflict, "Cancelled.", "")
	case errors.Is(err, contain.ErrPanicked):
		return err
	}
	return problem("local_error", http.StatusInternalServerError, "git could not read "+name+".", err.Error())
}

type foundFolder struct {
	Folder  string `json:"folder"`
	Place   string `json:"place"`
	HeadRef string `json:"headRef"`
	UsedAt  string `json:"usedAt"`
}

// findFolders answers a dropped folder with the checkouts it can be.
func (server *LocalServer) findFolders(request *http.Request) (any, error) {
	dropped := struct {
		Name    string   `json:"name"`
		Entries []string `json:"entries"`
	}{}
	if err := readBody(request, &dropped); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(request.Context(), requestTimeout)
	defer cancel()
	paths := server.config.FindFolders(ctx, dropped.Name, dropped.Entries)
	found := make([]foundFolder, 0, len(paths))
	seen := make(map[string]struct{}, len(paths))
	var failure error
	for _, path := range paths {
		folder, err := server.config.OpenFolder(ctx, path, "")
		if err != nil {
			failure = describeFolderFailure(path, err)
			continue
		}
		if _, isSeen := seen[folder.Root()]; isSeen {
			continue
		}
		seen[folder.Root()] = struct{}{}
		headRef, usedAt := folder.Head(ctx)
		found = append(found, foundFolder{
			Folder: folder.Root(), Place: server.config.Desktop.Place(folder.Root()), HeadRef: headRef, UsedAt: usedAt.UTC().Format(time.RFC3339),
		})
	}
	if len(found) == 0 && failure != nil {
		return nil, failure
	}
	if len(found) == 0 {
		return nil, &Problem{Code: "not_found", Status: http.StatusNotFound, Title: "Tree Glance can't find where " + dropped.Name + " is.",
			Advice: "A browser passes on a folder's name, not its path. Paste its path here."}
	}
	return struct {
		Folders []foundFolder `json:"folders"`
	}{found}, nil
}

func (server *LocalServer) chooseFolder(request *http.Request) (any, error) {
	path, err := server.config.Desktop.ChooseFolder(request.Context())
	if errors.Is(err, desktop.ErrChooserBusy) {
		return nil, &Problem{Code: "busy", Status: http.StatusConflict, Title: "A folder window is already open.", Advice: "It may be behind this one."}
	}
	if err != nil {
		return nil, &Problem{Code: "local_error", Status: http.StatusInternalServerError, Title: "The folder window did not open.", Advice: "Paste the folder's path here. (" + err.Error() + ")"}
	}
	return struct {
		Folder string `json:"folder"`
	}{path}, nil
}

func (server *LocalServer) openInEditor(request *http.Request) (any, error) {
	asked := struct {
		Folder string `json:"folder"`
		Path   string `json:"path"`
	}{}
	if err := readBody(request, &asked); err != nil {
		return nil, err
	}
	if !server.opened.has(asked.Folder) || !pullrequest.IsPath(asked.Path) {
		return nil, badRequest("That file is not in a folder that was opened.")
	}
	path := filepath.Join(asked.Folder, filepath.FromSlash(asked.Path))
	if info, err := os.Stat(path); err != nil || !info.Mode().IsRegular() {
		return nil, &Problem{Code: "not_found", Status: http.StatusNotFound, Title: "That file is not there any more.", Advice: "Reload the page to see the folder as it is now."}
	}
	err := server.config.Desktop.OpenInEditor(path)
	if errors.Is(err, desktop.ErrNoEditor) {
		return nil, &Problem{Code: "local_error", Status: http.StatusInternalServerError, Title: "Tree Glance found no editor to open it with.",
			Advice: "Set `TREEGLANCE_EDITOR` to its command, and start Tree Glance again."}
	}
	if err != nil {
		return nil, &Problem{Code: "local_error", Status: http.StatusInternalServerError, Title: "The editor did not open.", Advice: err.Error()}
	}
	return nil, nil
}

/* ---- reading a change ---- */

func (server *LocalServer) readKey(request *http.Request) (recent.Key, error) {
	key := recent.Key{}
	if err := readBody(request, &key); err != nil {
		return recent.Key{}, err
	}
	if !key.NamesOne() {
		return recent.Key{}, badRequest("Name one pull request, comparison or folder.")
	}
	if key.PullRequest != nil {
		if _, err := pullRequestID(*key.PullRequest); err != nil {
			return recent.Key{}, badRequest("That is not a pull request.")
		}
	}
	if key.Comparison != nil && !key.Comparison.IsValid() {
		return recent.Key{}, badRequest("That is not a branch, tag or commit of a repository on GitHub.")
	}
	if key.Head != "" && (key.Folder == "" || !pullrequest.IsRef(key.Head) || (key.Base != "" && !pullrequest.IsRef(key.Base))) {
		return recent.Key{}, badRequest("That is not a branch, tag or commit of a folder.")
	}
	return key, nil
}

func pullRequestID(named recent.PullRequest) (pullrequest.ID, error) {
	return pullrequest.ParseID(named.Owner, named.Repo, strconv.Itoa(int(named.Number)))
}

func numberText(id pullrequest.ID) string { return strconv.Itoa(int(id.Number())) }

func (server *LocalServer) startChange(request *http.Request) (any, error) {
	key, err := server.readKey(request)
	if err != nil {
		return nil, err
	}
	if !isFromThisComputer(request) && !server.isShown(key) {
		return nil, &Problem{Code: "forbidden", Status: http.StatusForbidden, Title: "This change is not shared.", Advice: "Ask whoever runs Tree Glance for the address of the one that is."}
	}
	ticketID := ""
	if key.PullRequest != nil {
		id, err := pullRequestID(*key.PullRequest)
		assert(err == nil, "the key was checked")
		ticketID = server.jobs.start(key, pullRequestTimeout, func(ctx context.Context, progress *LoadProgress) ([]byte, error) {
			return server.readPullRequest(ctx, id, progress)
		})
	} else if key.Comparison != nil {
		asked := *key.Comparison
		repository, err := comparisonRepository(asked)
		assert(err == nil, "the key was checked")
		// The first fetch of a repository takes as long as a pull request's.
		ticketID = server.jobs.start(key, pullRequestTimeout, func(ctx context.Context, progress *LoadProgress) ([]byte, error) {
			return server.readComparison(ctx, repository, asked, progress)
		})
	} else {
		if !server.opened.has(key.Folder) {
			return nil, &Problem{Code: "folder_not_opened", Status: http.StatusForbidden, Title: "Show what changed in this folder?",
				Advice: "It was not opened here before. Go on only if you know the folder: git runs in it."}
		}
		ticketID = server.jobs.start(key, folderTimeout, func(ctx context.Context, _ *LoadProgress) ([]byte, error) {
			return server.readFolder(ctx, key)
		})
	}
	if ticketID == "" {
		return nil, &Problem{Code: "busy", Status: http.StatusServiceUnavailable, Title: "Tree Glance is busy with other changes.", Advice: "Try again when they are done."}
	}
	return struct {
		ID string `json:"id"`
	}{ticketID}, nil
}

func (server *LocalServer) isShown(key recent.Key) bool {
	shown := server.config.Shown
	if shown == nil {
		return false
	}
	if shown.PullRequest != nil && key.PullRequest != nil {
		return strings.EqualFold(shown.PullRequest.Owner, key.PullRequest.Owner) &&
			strings.EqualFold(shown.PullRequest.Repo, key.PullRequest.Repo) && shown.PullRequest.Number == key.PullRequest.Number
	}
	return shown.Equal(key)
}

// serveJob answers with the change once it is read, and with how far that has
// come until then. DELETE stops it.
func (server *LocalServer) serveJob(writer http.ResponseWriter, request *http.Request, id string) {
	asked := server.jobs.get(id)
	if asked == nil {
		writeProblem(writer, &Problem{Code: "not_found", Status: http.StatusNotFound, Title: "Tree Glance no longer knows about this.", Advice: "Reload the page."})
		return
	}
	switch request.Method {
	case http.MethodDelete:
		server.jobs.cancel(id)
		writer.WriteHeader(http.StatusNoContent)
		return
	case http.MethodGet:
	default:
		serveNotFound(writer, true)
		return
	}
	select {
	case <-asked.done:
	case <-request.Context().Done():
		return
	case <-time.After(jobPollWait):
		writeJSON(writer, http.StatusAccepted, asked.progress.read())
		return
	}
	if asked.err != nil {
		server.writeFailure(writer, request, asked.err)
		return
	}
	writer.Header().Set("Content-Type", "application/json")
	writeBody(writer, http.StatusOK, asked.body)
}

func (server *LocalServer) readPullRequest(ctx context.Context, id pullrequest.ID, progress *LoadProgress) ([]byte, error) {
	pull, tree, err := server.config.PullRequests.Load(ctx, id, progress)
	if err != nil {
		return nil, describePullRequestFailure(ctx, err)
	}
	assert(!tree.Truncated() && !pull.FilesTruncated(), "git lists everything")
	server.remember(recent.Entry{
		Key:   recent.Key{PullRequest: &recent.PullRequest{Owner: pull.Repository.Owner(), Repo: pull.Repository.Name(), Number: pull.Number}},
		Title: pull.Title, ChangedFiles: pull.ChangedFiles, Additions: pull.Additions, Deletions: pull.Deletions, Preview: recent.NewPreview(tree, pull.Files),
	})
	return prune.Marshal(prune.NewResponse(pull, tree, time.Now())), nil
}

func describePullRequestFailure(ctx context.Context, err error) error {
	problem := &Problem{}
	switch {
	case errors.As(err, &problem), errors.Is(err, contain.ErrPanicked):
		return err
	case errors.Is(ctx.Err(), context.DeadlineExceeded):
		return &Problem{Code: "local_error", Status: http.StatusInternalServerError, Title: "Fetching it took more than an hour.", Advice: "What has arrived is not kept. Try again on a faster connection."}
	case ctx.Err() != nil:
		return &Problem{Code: "cancelled", Status: http.StatusConflict, Title: "Cancelled.", Advice: ""}
	case describeGitHubError(err) != nil:
		return describeGitHubError(err)
	case errors.Is(err, localgit.ErrGitMissing):
		return describeFolderFailure("", err)
	}
	return &Problem{Code: "local_error", Status: http.StatusInternalServerError, Title: "git could not fetch it.", Advice: err.Error()}
}

func minutes(seconds int) string {
	if seconds <= 60 {
		return "a minute"
	}
	return fmt.Sprintf("%d minutes", (seconds+59)/60)
}

func (server *LocalServer) readFolder(ctx context.Context, key recent.Key) ([]byte, error) {
	started := time.Now()
	var snapshot localgit.Snapshot
	if key.Head == "" {
		folder, err := server.config.OpenFolder(ctx, key.Folder, key.Base)
		if err != nil {
			return nil, describeFolderFailure(key.Folder, err)
		}
		if snapshot, err = folder.Snapshot(ctx); err != nil {
			return nil, describeFolderFailure(key.Folder, err)
		}
	} else {
		// Two commits of the folder's own git: the files on the disk play no part.
		folder, err := server.config.OpenFolder(ctx, key.Folder, "")
		if err != nil {
			return nil, describeFolderFailure(key.Folder, err)
		}
		if snapshot, err = folder.Compare(ctx, key.Base, key.Head); err != nil {
			if errors.Is(err, localgit.ErrNoParent) {
				return nil, &Problem{Code: "nothing_to_compare", Status: http.StatusConflict, Title: key.Head + " is the first commit, so there is nothing before it.", Advice: "Choose a branch, a tag or a commit that came later."}
			}
			return nil, describeFolderFailure(key.Folder, err)
		}
	}
	response := prune.NewBranchResponse(prune.ResponseBranch{
		Repo:        snapshot.Name,
		Folder:      snapshot.Root,
		Place:       server.config.Desktop.Place(snapshot.Root),
		HeadRef:     snapshot.HeadRef,
		BaseRef:     snapshot.BaseRef,
		BaseSHA:     snapshot.BaseSHA,
		HeadSHA:     snapshot.HeadSHA,
		Uncommitted: snapshot.Uncommitted,
		Additions:   snapshot.Additions,
		Deletions:   snapshot.Deletions,
	}, snapshot.Tree, snapshot.Files, time.Now())
	title := shortRef(snapshot.HeadRef)
	if title == "" {
		title = snapshot.HeadSHA[:12]
	}
	server.remember(recent.Entry{
		Key: recent.Key{Folder: snapshot.Root, Base: key.Base, Head: key.Head}, Title: title + ", compared with " + shortRef(snapshot.BaseRef),
		ChangedFiles: int64(len(snapshot.Files)), Additions: snapshot.Additions, Deletions: snapshot.Deletions, Preview: recent.NewPreview(snapshot.Tree, snapshot.Files),
	})
	body := prune.MarshalBranch(response)
	server.logger.Debug("folder read", "folder", snapshot.Root, "base", snapshot.BaseRef, "files", len(snapshot.Files),
		"nodes", len(response.Tree.Names), "body_bytes", len(body), "duration_ms", time.Since(started).Milliseconds())
	return body, nil
}

// shortRef is a commit's hash as people write it; a name stays as it is.
func shortRef(ref string) string {
	if _, err := pullrequest.ParseCommitSHA(ref); err == nil {
		return ref[:12]
	}
	return ref
}

// remember puts a change on the opening page. Failing to costs only that.
func (server *LocalServer) remember(entry recent.Entry) {
	entry.OpenedAt = time.Now().UTC().Truncate(time.Second)
	dropped, err := server.config.Recent.Add(entry)
	if err != nil {
		server.logger.Warn("remembering a change failed", "error", err)
		return
	}
	server.forgetFetched(dropped)
}
