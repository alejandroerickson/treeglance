# Wire format and HTTP contract

This is the contract between the Go server and the browser client. Both sides
assert the invariants listed here; a violation is a bug, not a recoverable error.

## Modes

One binary serves the page in two modes. `index.html` carries
`<meta name="treeglance-mode" content="{{MODE}}">`; the server replaces
`{{MODE}}` with `web` or `local`, and the client picks its app from it.

- **web** (`treeglance serve`): the routes below, pull requests from GitHub.
- **local** (every other way of starting it): see [Local mode](#local-mode).

## Routes (web)

| Route                                   | Response                                   |
|-----------------------------------------|--------------------------------------------|
| `GET /`                                 | `index.html` (landing page)                |
| `GET /{owner}/{repo}/pull/{number}`     | `index.html` (treemap view)                |
| `GET /{owner}/{repo}/pull/{number}/...` | same as above; GitHub sub-tabs (`/files`, `/commits`) are accepted so a pasted URL always works |
| `GET /assets/{name}`                    | files from `web/dist` except `index.html`  |
| `GET /api/pr/{owner}/{repo}/{number}`   | JSON, see below                            |
| `GET /api/progress/{owner}/{repo}/{number}` | JSON, see [Progress](#get-apiprogressownerreponumber) |
| `GET /healthz`                          | `200 ok`                                   |
| `GET /licenses.txt`                     | the license and the notices, as text       |
| anything else                           | `404`                                      |

`index.html` references assets as `/assets/app.js?v={{VERSION}}`,
`/assets/style.css?v={{VERSION}}` and `/assets/favicon.svg?v={{VERSION}}`. The server replaces every `{{VERSION}}` at
startup with a short content hash of the assets, so assets are served with
`Cache-Control: public, max-age=31536000, immutable` and `index.html` with
`Cache-Control: no-cache`.

Content-Security-Policy is strict (`script-src 'self'; style-src 'self'`).
The client must never use inline `<script>`, inline `style="..."` attributes,
or `setAttribute("style", ...)`. Setting `element.style.foo` (CSSOM) is fine.

### Path parsing

- `owner`: 1–39 chars, `[A-Za-z0-9-]`, must not start or end with `-`.
- `repo`: 1–100 chars, `[A-Za-z0-9._-]`, must not be `.` or `..`.
- `number`: decimal, no sign, no leading zero, `1 ≤ n ≤ 2147483647`.

Anything else is `400 bad_request` on the API and `404` on page routes.

## `GET /api/pr/{owner}/{repo}/{number}`

### 200 response

```jsonc
{
  "version": 1,
  "pullRequest": {
    "owner": "l2beat",              // canonical casing as returned by GitHub
    "repo": "l2beat",
    "number": 13157,
    "title": "Blobs page: ...",
    "url": "https://github.com/l2beat/l2beat/pull/13157",
    "author": "someone",            // "" when the account was deleted
    "state": "open",                // "open" | "closed" | "merged"
    "baseRef": "main",
    "headRef": "blobs-page",
    "baseSha": "9da73dfae06746bd429870df0e9ac7099ae248a0",
    "headSha": "81f6d0e53bf3b57632075b9e37590b3b37e50be3",
    "additions": 10859,
    "deletions": 109,
    "changedFiles": 95
    // local mode only, see below: "onGitHub": { "additions": …, "deletions": …, "changedFiles": … }
  },
  "tree": {
    "names":      ["", "packages", "frontend", "index.ts", ...],
    "parents":    [-1, 0, 1, 2, ...],
    "kinds":      [0, 0, 0, 1, ...],
    "statuses":   [0, 0, 0, 2, ...],
    "bytes":      [0, 0, 0, 1820, ...],
    "additions":  [0, 0, 0, 40, ...],
    "deletions":  [0, 0, 0, 3, ...],
    "fileCounts": [0, 0, 0, 1, ...],
    "lines":      [0, 0, 0, 52, ...],
    "movedFrom":  ["", "", "", "", ...]
  },
  "truncated": {
    "files": false,   // GitHub returned fewer changed files than changedFiles
    "tree": false     // GitHub truncated the recursive tree; context is partial
  },
  "fetchedAt": "2026-10-12T13:00:00Z"
}
```

### The tree

Nodes are stored as parallel arrays (struct of arrays). All ten arrays have
the same length `N ≥ 1`. Node `i` is described by the `i`-th element of each.

**Kinds**

| kind | name                 | meaning                                                         |
|------|----------------------|-----------------------------------------------------------------|
| 0    | directory            | a directory whose children are listed                           |
| 1    | file                 | a single file, changed or unchanged                             |
| 2    | collapsed directory  | an unchanged directory shown as a single leaf, only in a very large repository |
| 3    | rest                 | aggregate of unchanged entries of its parent that have no node of their own |

**Statuses**: `0` unchanged, `1` added, `2` modified, `3` deleted, `4` renamed.
GitHub's `COPIED` maps to `1`, `CHANGED` (mode change) maps to `2`.

**Invariants**

- Node 0 is the root: `names[0] == ""`, `parents[0] == -1`, `kinds[0] == 0`.
- For `i ≥ 1`: `0 ≤ parents[i] < i`, and `kinds[parents[i]] == 0`.
  Parents always come first, so a single reverse pass aggregates leaf values
  into directories with no recursion.
- Directories (kind 0) carry no values: `bytes`, `additions`, `deletions`,
  `fileCounts`, `statuses` are all `0`. The client aggregates.
- Files (kind 1): `fileCounts == 1`. `statuses` in `0..4`. Unchanged files have
  `additions == deletions == 0`.
- Collapsed directories (kind 2) and rest nodes (kind 3): `statuses == 0`,
  `additions == deletions == 0`, `fileCounts ≥ 1`, `bytes` is the sum of the
  files they represent.
- A directory other than the root has at least one child.
- Rest nodes have `names == ""`. At most one rest node per directory.
- Bytes of a name that are not UTF-8 are written as `\xe9`, in `names` and
  `movedFrom`.
- Every other node has a non-empty name without `/`, unique among its siblings,
  with one exception: a changed file may have the name of an expanded
  directory (see *File/directory replacement* below).
- `lines` is how long an edited or moved file is in the head commit, `0` when
  that is not known (always, on the website) and for every other node.
- `movedFrom` is the full path a moved file had, `""` when that is not known
  and for every other node.
- `bytes` of a file is its blob size in the head commit. It is `0` for deleted
  files, submodules, and changed files missing from a truncated tree.
- The full path of a node is its ancestors' names joined with `/`, excluding
  the root. Rest nodes have no path.

**Which files are there** (server side, deterministic)

Every changed file and every file of the head commit is a file node, and all of
their ancestors are directories.

Only a repository with more than 120,000 unchanged files is cut down, and the
page says so:

1. Every changed file becomes a file node; all of its ancestors become
   expanded directories.
2. Each expanded directory additionally gets up to 32 of its unchanged
   children (files as kind 1, subdirectories as kind 2), chosen by largest
   `bytes`, ties broken by name ascending.
3. Remaining unchanged children of that directory, if any, are merged into one
   rest node.

Then the node count is bounded by `changedFiles + expandedDirectories × 34`.

**Edge cases**

- *File/directory replacement*: a path can be a file on one side of the diff
  and a directory on the other (`lib` deleted, `lib/x.ts` added, or the
  reverse). Both hold changes, so both are nodes, with the same parent and
  name. An unchanged entry whose name is taken otherwise is merged into its
  parent's rest node, so byte totals stay correct.
- *Sibling order* is unspecified. The server happens to emit depth-first with
  children sorted by name and the rest node last; clients must not rely on it.
- *Zero-byte leaves*: deleted files and submodules have `bytes == 0`. A client
  sizing by bytes must give changed files a non-zero estimated area or they
  disappear.

### Error responses

All errors are JSON: `{ "error": "<code>", "message": "<human readable>" }`.

| status | code                  | when                                                         |
|--------|-----------------------|--------------------------------------------------------------|
| 400    | `bad_request`         | path does not parse                                          |
| 404    | `not_found`           | repo or PR does not exist, **or the repo is private**        |
| 429    | `too_many_requests`   | per-client rate limit hit; `Retry-After` header is set       |
| 502    | `upstream_error`      | GitHub failed or returned something unexpected               |
| 503    | `github_rate_limited` | the server's GitHub token is out of budget; `Retry-After` set |
| 500    | `internal_error`      | a bug in Tree Glance: building the response panicked. The server logs the stack and keeps running |

## `GET /api/progress/{owner}/{repo}/{number}`

How far the server has come building the response for that pull request,
so the loading page can show a progress bar while `GET /api/pr/…` is
pending. The page polls it a few times a second, so it does not count
against the per-client rate limit. Always `Cache-Control: no-store`.

```jsonc
{
  "stage": "files",      // "idle" | "pullRequest" | "files" | "tree"
  "filesFetched": 1200,  // changed files listed so far, ≤ filesTotal
  "filesTotal": 2800,    // changed files GitHub will list (≤ 3000); 0 until the first page arrives
  "treeEntries": 0       // files of the repository tree read so far; its total is unknown until the end
}
```

| stage         | meaning                                                              |
|---------------|----------------------------------------------------------------------|
| `idle`        | no build is running: not started yet, finished, or served from cache |
| `pullRequest` | waiting for the metadata and the first page of changed files        |
| `files`       | fetching the remaining pages of changed files                       |
| `tree`        | reading the head commit's tree; skipped when it is already stored    |

Counts are `0` where they do not apply. Within one build the stage only moves
forward. A private repository's build fails on its first page, so its
progress never shows more than `pullRequest`. A path that does not parse is
`400 bad_request`; nothing else is an error.

## Local mode

One server shows any folder or pull request that the person at the computer
asks for.

| Route                               | Response                                    |
|-------------------------------------|---------------------------------------------|
| `GET /`                             | `index.html` (the picker, where a change is chosen; its query is the page's own) |
| `GET /folder?path=…&base=…`         | `index.html` (the map of a folder)          |
| `GET /{owner}/{repo}/pull/{number}` | `index.html` (the map of a pull request)    |
| `GET /{owner}/{repo}/compare/{base}...{head}` | `index.html` (the map of a comparison) |
| `GET /{owner}/{repo}/commit/{sha}`  | `index.html` (the map of one commit)        |
| `GET /assets/…`, `GET /healthz`, `GET /licenses.txt` | as in web mode             |
| `GET /api/repositories`             | the repositories Tree Glance knows               |
| `GET /api/account/repositories`     | the repositories of the GitHub login's account   |
| `GET /api/repositories/{owner}/{repo}` | what a repository has on GitHub          |
| `GET /api/repositories/{owner}/{repo}/folders` | its folders on this computer     |
| `GET /api/status`                   | which Tree Glance this is                        |
| `GET /api/home`                     | what was opened before                      |
| `POST /api/folders/open`            | opens a folder by its path                  |
| `POST /api/folders/find`            | the folders that a dropped one can be       |
| `POST /api/folders/choose`          | shows the computer's window for choosing one |
| `POST /api/recent/remove`           | takes a change off the list                 |
| `POST /api/editor`                  | opens a folder's file in the person's editor |
| `POST /api/changes`                 | starts reading a change                     |
| `GET /api/changes/{id}`             | the change, or how far it is                |
| `DELETE /api/changes/{id}`          | stops reading it                            |
| anything else                       | `404`                                       |

Every answer of the API is JSON with `Cache-Control: no-store`, or `204` with
no body where there is nothing to say. Bodies are JSON and must say so with
`Content-Type: application/json`.

### Who is answered

There is no login, so the server is careful about who asks:

- A `Host` that is not a loopback name (`localhost`, `127.0.0.1`, `::1`) gets
  `403`, so a web page cannot reach the server by pointing its own host name
  at 127.0.0.1 (DNS rebinding). Started with `-listen` on another address,
  that address is allowed too; on `0.0.0.0` any host is.
- API requests that a browser sends for another website
  (`Sec-Fetch-Site`, `Origin`) get `403`, except for `GET /api/status`.
- Other computers, where `-listen` lets them in, can only read the change that
  was named on the command line. Everything else in the API is for the
  computer that Tree Glance runs on: requests from a loopback address, with a
  loopback `Host` whatever `-listen` allows.
- Other accounts on that computer get `403` for everything but
  `GET /api/status` and `/healthz`, by which one account's Tree Glance knows that
  another's has the port. The system says whose program made a connection on
  macOS and Linux. The administrator is let in, and so is a connection whose
  account is not known, which on Windows is all of them.
- A folder is read only after somebody opened it by hand (`/api/folders/open`)
  or while it is on the list. A link from elsewhere to `/folder?path=…` makes
  the page ask first, because git can run programs that a folder's
  configuration names.

### Naming a change

A change is `{ "pullRequest": { "owner", "repo", "number" } }`,
`{ "folder": "/full/path", "base": "origin/main" }` or
`{ "comparison": { "owner", "repo", "base", "head" } }`. A folder's `base` is
left out, or `""`, for the default: origin/HEAD, then origin/main,
origin/master, main, master.

A folder can also carry a `head`: a branch, a tag or a commit of its own git,
named under the same rules as a comparison's. Then the two are compared from
where they split, as GitHub compares two branches, and the files on the disk
play no part; an empty `base` is then the commit before `head`. Its page is
`/folder?path=…&base=…&head=…`. This is how a folder that is on no repository
on GitHub has its branches, tags and commits compared.

A comparison's `base` and `head` each name a branch, a tag or a commit of the
repository on GitHub, as GitHub's own compare page takes them. They are at most
255 bytes, hold no control character, no space, and no `..`, and do not start
with `-`. An empty `base` means the first parent of `head`: one commit by
itself. Its page is `/{owner}/{repo}/compare/{base}...{head}`, cut at the first
`...`, or `/{owner}/{repo}/commit/{head}` when `base` is empty.

### Problems

```jsonc
{ "error": "not_a_repository", "message": "There is no git repository in notes.", "advice": "Tree Glance needs one …" }
```

`message` says what happened and `advice` what to do, for the page to show as
they are. Words between backquotes are something to type.

| status | code                 | when                                                    |
|--------|----------------------|---------------------------------------------------------|
| 400    | `bad_request`        | the body or a path in it makes no sense                 |
| 401    | `no_login`           | there is no GitHub login to use; in the app, the page offers to sign in |
| 403    | `forbidden`          | see [Who is answered](#who-is-answered)                 |
| 403    | `another_account`    | it is another account's Tree Glance                          |
| 403    | `folder_not_opened`  | the folder has to be opened first; the page asks        |
| 404    | `not_found`          | no such folder, pull request, file or job, or no access |
| 404    | `no_access`          | in the app: GitHub shows the login nothing by that name; the page offers to let Tree Glance read more, and asks again by itself until it may |
| 404    | `not_a_folder`       | the path is a file                                      |
| 404    | `not_a_repository`   | the folder is not in a git repository                   |
| 409    | `nothing_to_compare` | no commits, or no branch to compare with                |
| 409    | `cancelled`          | somebody stopped it                                     |
| 409, 503 | `busy`             | a folder window is open already, or too much is being read |
| 500    | `local_error`        | git, the editor or the system failed                    |
| 500    | `internal_error`     | a bug in Tree Glance; the server logs the stack and goes on  |
| 502    | `github_error`       | GitHub failed, or asks to wait                          |

### `GET /api/status`

`{ "app": "treeglance", "api": 1, "version": "…", "pid": 123, "user": "501" }`,
with the system's id for the account it runs as. A Tree Glance that is started asks
this on the default port: when one with the same `api` and `user` is running,
it is told to open the folder and nothing else is started.

### `GET /api/home`

```jsonc
{
  "version": 1,
  "canChooseFolder": true,        // the computer has a window for it
  "recent": [                     // newest first, at most 30
    {
      "folder": "/Users/me/app",  // or "pullRequest", as in Naming a change
      "place": "~/app",           // the folder as people write it, "" for a pull request
      "title": "my-branch, compared with origin/main",
      "changedFiles": 9, "additions": 120, "deletions": 14,
      "openedAt": "2026-12-26T10:00:00Z",
      "preview": { "names": ["", …], … }  // a tree, for a small map; see below
    }
  ]
}
```

`preview` is a tree as a change has it, of the whole repository, but cut down
for a map the size of a stamp: the 300 files that changed most are in it one by
one, a folder on the way to them shows its 6 largest unchanged children, and
the rest of what did not change is in collapsed directories and rest nodes. A
change that was last opened before Tree Glance kept the repository has only its
changed files, until it is opened again.

### Folders

- `open` takes `{ "folder", "base" }`, with the folder as somebody typed it
  (`~`, a `file://` link and, in WSL, a Windows path are fine). It answers
  `{ "folder", "base" }` with the full path of the checkout it is in.
- `find` takes what a browser says about a dropped folder,
  `{ "name", "entries" }`: its name, and some of the names in it. A browser
  does not say where the folder is. It answers `{ "folders": [{ "folder",
  "place", "headRef", "usedAt" }] }`, likeliest first and never empty.
- `choose` answers `{ "folder" }` once the window is closed, `""` when nothing
  was chosen.

`POST /api/editor` takes `{ "folder", "path" }`, the path relative to the
folder and with `/`.

### Reading a change

`POST /api/changes` takes a change and answers `{ "id" }`. A page that asks
for one that is being read already shares the work, with an `id` of its own.
`DELETE` gives that back, and the work stops once no page wants it. `GET /api/changes/{id}` answers
when it is read, or after 0.7 seconds with `202` and how far it is:

```jsonc
{
  "stage": "fetching",   // "asking" GitHub | "fetching" with git | "comparing" with git
  "changedFiles": 186,   // GitHub's count, 0 until it has answered
  "objects": 31480,      // received by git so far, ≤ objectsTotal
  "objectsTotal": 51200  // 0 until git says
}
```

The `200` body of a pull request is that of
[`GET /api/pr/…`](#get-apiprownerreponumber). Its files are listed with
`git diff -M`, so `truncated` is always false and the counts are git's;
`pullRequest.onGitHub` has GitHub's own, which can differ because GitHub pairs
moved files in its own way. A folder's body has a `branch` instead of the
`pullRequest`:

```jsonc
{
  "version": 1,
  "branch": {
    "repo": "treeglance",             // the checkout's directory name
    "folder": "/Users/me/treeglance",
    "place": "~/treeglance",
    "headRef": "local-mode",      // "" when HEAD is detached
    "baseRef": "origin/main",
    "baseSha": "…",               // merge base of baseRef and HEAD (40 or 64 hex)
    "headSha": "…",
    "uncommitted": true,          // the working tree differs from HEAD, untracked files included
    "additions": 120,
    "deletions": 14,
    "changedFiles": 9
  },
  "tree": { … },                                   // exactly as in web mode
  "truncated": { "files": false, "tree": false },  // always false
  "fetchedAt": "2026-10-12T13:00:00Z"
}
```

The changes are `git diff -M <merge base>` against the working tree (staged
and unstaged alike) plus untracked, non-ignored files as added. A file that
`git rm --cached` left on disk counts as deleted, not as both. The tree is
the index plus those untracked files, with `bytes` taken from the files on
disk now; files deleted from disk are absent, and submodules weigh `0`.

Nothing is cached: every request reads the folder again, or asks GitHub for
the pull request's head and merge base and fetches them if they are new.

### Repositories

The picker lists what a repository holds, so that the reader can choose what
to compare. A repository here is one on GitHub.com, named `owner/repo`.

`GET /api/repositories` answers with what the rail lists: the repositories
that a change was opened of and the ones whose lists were read, the one used
most recently first, each once whatever the casing, and the folders that are
on this computer only:

```jsonc
{
  "repositories": [ { "owner": "l2beat", "repo": "l2beat", "folders": 2 } ],
  "folders": [ { "folder": "/Users/me/notes", "place": "~/notes" } ],   // the one opened most recently first
  "hasLogin": true       // there is a GitHub login to use; GitHub was not asked whether it still takes it
}
```

A pull request and a comparison name their repository. A folder belongs to the
repository that its `origin` remote points at, when that is on github.com
(`https://github.com/o/r(.git)`, `git@github.com:o/r(.git)`,
`ssh://git@github.com/o/r(.git)`). `folders` counts the folders on the list
that belong to it. A folder whose `origin` is elsewhere, or that has none, is
in `folders`: it is on this computer only. One that git cannot read now is in
neither.

A repository is used when a change of it is opened, and when
`GET /api/repositories/{owner}/{repo}` answers with what it holds. The time of
that answer is kept, so one that somebody went to by its link is there the
next time though no change of it was opened. Fifty are kept, and the oldest
make room. One that GitHub does not answer for is not kept.

`POST /api/known/remove` takes `{ "owner", "repo" }` or `{ "folder" }` and
takes that repository, or that folder, off the rail; it answers `204`. The
changes that were opened of it stay on the list of recent changes. What was
used before then no longer counts: it is back once a change of it is opened
again, or its lists are read. What was fetched of a repository is freed, and
is fetched again when it is next needed. About once a day, when this list is
asked for, what was fetched of repositories that no recent change is of is
freed as well, unless something was fetched of it in the last day.

`GET /api/for-you` asks GitHub, with one request, whose login this is, which
open pull requests wait for that login's review (asked of the login or of a
team it is in), and which open ones the login wrote, in every repository it
reads. The answer is kept for a minute, so every page of the picker can ask:

```jsonc
{
  "login": "octocat",
  "source": "gh",        // "app" in the desktop app, "gh" for GitHub's command, or the variable that holds a token
  "searched": true,      // false when GitHub named the login and failed at the searches: then the lists are empty
  "review": [            // the one updated most recently first, at most 30
    { "owner": "l2beat", "repo": "l2beat", "number": 13157, "title": "Blobs page: …", "isDraft": false,
      "baseRef": "main", "headRef": "blobs-page", "additions": 10859, "deletions": 109, "changedFiles": 95,
      "updatedAt": "2026-10-12T13:00:00Z",
      "author": "ines-b" }                 // "" for an account that is gone
  ],
  "own": [],             // the same shape
  "reviewTotal": 41,     // all of each kind, listed or not
  "ownTotal": 0
}
```

`GET /api/account/repositories` asks GitHub, with one request, for the
repositories of the account that the login belongs to: its own, the ones it
was invited to, and those of its organizations. The page lists them for
somebody who chooses one to look at:

```jsonc
{
  "login": "octocat",
  "total": 342,          // every one that GitHub has for the account
  "repositories": [      // the hundred that were pushed to most recently, newest first
    { "owner": "octocat", "repo": "Hello-World", "isPrivate": false, "isFork": false, "isArchived": false,
      "pushedAt": "2026-12-30T06:11:01Z",   // "" when nothing was pushed to it
      "description": "",
      "openPulls": 12 }                     // its open pull requests
  ]
}
```

GitHub leaves out what the login may not read. The desktop app's login reads
only what the person let Tree Glance read, so there a private repository is
listed once they did. Nothing is kept of this list: a repository is on the
list above once it was looked at. Problems are those of a repository below.

`GET /api/repositories/{owner}/{repo}` asks GitHub, with one request, and
answers:

```jsonc
{
  "owner": "l2beat", "repo": "l2beat",   // GitHub's casing
  "defaultBranch": "main",               // "" for an empty repository
  "login": "octocat",                    // whose login asked, "" when GitHub did not say
  "pulls": [                             // the one updated most recently first
    { "number": 13157, "title": "Blobs page: …", "state": "open",   // "open" | "closed" | "merged"
      "isDraft": false, "baseRef": "main", "headRef": "blobs-page",
      "hasCounts": true,                 // false for a merged or closed one: then the three below are 0
      "additions": 10859, "deletions": 109, "changedFiles": 95,
      "updatedAt": "2026-10-12T13:00:00Z",
      "author": "ines-b",                // "" for an account that is gone
      "isOwn": false,                    // the login wrote it
      "asksReview": true }               // it waits for a review by the login, or by a team it is in
  ],
  "branches": [                          // newest commit first
    { "name": "blobs-page", "sha": "…", "committedAt": "…", "subject": "first line of its newest commit",
      "pull": { "number": 13157, "state": "open", "baseRef": "main" } }   // its newest pull request, or null
  ],
  "branchesMerged": 12,                  // left out of branches: their pull request was merged
  "branchesRead": 100,                   // the branches that GitHub gave, of which branches lists some
  "tags": [ { "name": "v1.2.0", "sha": "…", "committedAt": "…" } ],       // newest commit first, at most 50
  "commits": [                           // of the default branch, newest first, at most 50
    { "sha": "…", "subject": "…", "committedAt": "…", "pull": 13157 }     // the pull request it came in with, 0 for none
  ],
  "totals": {                            // everything of a kind that the repository has on GitHub
    "pullsOpen": 204, "pullsDone": 11654,   // the merged and the closed ones are counted together
    "branches": 409, "tags": 3689,
    "commits": 15677 }                   // of the default branch
}
```

`pulls` holds the 50 open pull requests that were updated most recently and
the 50 merged or closed ones that were, as one list. They are asked for apart,
so that a repository that merges a lot still lists what is open. Only the open
ones come with the counts of their files and lines: GitHub works those out as
it is asked, and for a hundred pull requests of a large repository that takes
longer than it gives one request. `asksReview` comes from a search in the same
request; when GitHub fails at the search alone, the lists are answered without
it. The page uses `totals` to say where a list stops.

GitHub gives branches by name, not by their commits, so only 100 of them are
read, from the end of the alphabet, and listed with the newest commit first. The default branch is
not among `branches`, and neither is one whose newest pull request was merged.
A tag's `sha` and `committedAt` are those of the commit it points at.

`GET /api/repositories/{owner}/{repo}/folders` reads the computer and answers:

```jsonc
{
  "folders": [
    { "folder": "/Users/me/l2beat", "place": "~/l2beat",
      "headRef": "blobs-page",        // "" when HEAD is detached
      "headSha": "…", "committedAt": "…",
      "baseRef": "origin/main",       // what a click compares it with, "" when there is none
      "ahead": 3,                     // commits of HEAD that baseRef lacks, 0 when there is no baseRef
      "uncommitted": 30 }             // files that differ from HEAD, untracked ones included
  ]
}
```

These are the folders on the list that belong to the repository and every
worktree that git lists for them (`git worktree list`), each once. Those with
`ahead` or `uncommitted` above zero come first, then the newest commit first. A
worktree that is gone from the disk is left out, and so is a folder without a
commit. Listing them opens them: they
are checkouts of a repository that somebody opened by hand.

`GET /api/folders/contents?path=/full/path` reads the git of a folder that was
opened, for a folder that is on no repository on GitHub, and answers with the
same lists:

```jsonc
{
  "folder": "/Users/me/notes", "place": "~/notes",
  "defaultBranch": "main",      // what the other branches are compared with: the folder's base, else the branch that is checked out, else ""
  "branches": [ { "name": "chapter-4-draft", "sha": "…", "committedAt": "…", "subject": "…" } ],   // without the default one, newest commit first, at most 100
  "tags": [ { "name": "v2", "sha": "…", "committedAt": "…" } ],                                    // those of commits, newest commit first, at most 50
  "commits": [ { "sha": "…", "committedAt": "…", "subject": "…" } ],                               // of the default branch, newest first, at most 50
  "totals": { "branches": 1, "tags": 2, "commits": 120 }
}
```

`GET /api/folders/worktrees?path=/full/path` answers with that folder and the
other worktrees of its repository, in the shape of a repository's folders
above. Both answer `403` with `folder_not_opened` for a folder that nobody
opened: git runs in it.

### A comparison

Its `200` body is that of a pull request with a `comparison` in place of the
`pullRequest`:

```jsonc
{
  "version": 1,
  "comparison": {
    "owner": "l2beat", "repo": "l2beat",
    "url": "https://github.com/l2beat/l2beat/compare/main...blobs-page",
    "baseRef": "main",              // as asked; a commit's first parent is its 40 hex digits
    "headRef": "blobs-page",
    "baseSha": "…",                 // where the two split: their merge base
    "headSha": "…",
    "title": "first line of head's commit message",
    "aheadBy": 3,                   // commits head has that base lacks
    "behindBy": 41,                 // commits base has that head lacks
    "swapped": false,
    "additions": 120, "deletions": 14, "changedFiles": 9
  },
  "tree": { … }, "truncated": { "files": false, "tree": false }, "fetchedAt": "…"
}
```

The two are compared from where they split, as a pull request is: the files are
`git diff -M <merge base> <head>`. `behindBy` says how far `base` has moved
since. When `head` has nothing that `base` lacks and `base` has commits that
`head` lacks, comparing them as asked would show nothing, so Tree Glance swaps them:
`swapped` is true, and `baseRef` and `headRef` are the other way around from
what was asked. Two that are the same commit are `409 nothing_to_compare`, and
so is a commit without a parent when `base` is empty.

On the list of what was opened a comparison is kept as it is shown, so the two
ways of asking for a swapped one are one entry. Its title is
`headRef compared with baseRef`, or the commit's own title when `base` was
empty.
