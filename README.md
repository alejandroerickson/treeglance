# Tree Glance

See a whole change at a glance: every file of a pull request or a branch on
one map, as large as the lines it changed, with the rest of the repository
around it.

![A pull request to Astro in Tree Glance: a map of the repository with the 118 files that changed in it. New files are green and glossy, deleted ones red and striped, and edited ones shade from green through gray to red. Untouched files are dark gray around them. A panel on the right lists the changed files.](docs/images/map-astro-pull-request.png)

A pull request to Astro,
[withastro/astro#17636](https://github.com/withastro/astro/pull/17636): 118
files changed, among the 6,664 of the repository.

Tree Glance runs on your own computer, and stays running. You paste a pull
request's link, or drop a folder on the page, and fly over the map. git
fetches pull requests into a place of Tree Glance's own, so your checkouts are not
touched and no file is left out, however many there are. Nothing leaves your
computer.

It shows the pull requests, branches, commits and tags of a repository on
GitHub, and folders on your computer with their worktrees. It runs on macOS,
Linux, WSL and Windows, and there is an [app for the Mac](#the-mac-app).

Tree Glance started as a fork of [wtreef](https://github.com/mateuszradomski/wtreef)
by Mateusz Radomski, which had the idea and most of the code below the map. It
is a separate program now: the `wtreef` package on npm is his, not this.

[Install](#install) · [Use](#use) · [Reading the map](#reading-the-map) ·
[Moving around](#moving-around) · [Settings](#settings) · [License](#license)

## What you see

A crate moves in Deno
([denoland/deno#27688](https://github.com/denoland/deno/pull/27688)). The
code leaves `cli/standalone`, in red, and arrives in `cli/rt` and `cli/lib`,
in green. Files that only moved have a dashed outline.

![A pull request to Deno that moves code to another crate. The top left of the map is red, where files of cli/standalone lost their lines or were deleted. Below and beside it the map is green, where cli/rt and cli/lib got new files. A few gray tiles with a dashed outline are files that only moved.](docs/images/map-deno-moved-crate.png)

Inside a folder, with the pointer on an edited file: the dark part of its
tile was left alone, the green part was added and the red part was deleted.

![The same pull request to Astro, inside the folder packages/astro/src/core/fetch. The pointer is on fetch-state.ts, and its tile shows a large dark part that was left alone, a green part that was added and a red part that was deleted. A note beside the pointer says: edited, about 17% of the file, 141 lines added and 89 deleted.](docs/images/map-folder-and-file.png)

`handler` typed into Find: the files that match keep their colors, and every
tile stays where it is. The buttons for the kinds of change and for file
types work the same way.

![The same pull request with "handler" typed into Find. The 14 files that match keep their colors, the rest of the map is faded, and the list in the panel shows only those 14.](docs/images/map-find.png)

The same kind of map in blue and amber, on
[l2beat/l2beat#6766](https://github.com/l2beat/l2beat/pull/6766).

![A pull request to l2beat in blue and amber: new files are blue, deleted ones amber and striped, and edited ones shade from blue through gray to amber.](docs/images/map-l2beat-blue-amber.png)

## Install

There are no downloads yet, so you build it. You need git,
[Go](https://go.dev/dl/) 1.26 or later and [Node.js](https://nodejs.org) 22 or
later; Node is only used to build.

### macOS, Linux and WSL

```sh
git clone https://github.com/alejandroerickson/treeglance.git
cd treeglance
npm ci
node build.mjs
sudo make install          # copies bin/treeglance to /usr/local/bin
treeglance service install     # keeps it running, now and whenever you sign in
```

Without `make`, copy `bin/treeglance` to a folder on your `PATH` yourself.

To try it before installing anything, stop after `node build.mjs` and give
the program a pull request. It opens in your browser, and the program runs
until you press `Ctrl+C`. It needs a GitHub login: see
[Pull requests](#pull-requests).

```sh
bin/treeglance https://github.com/withastro/astro/pull/17636
```

In WSL, `treeglance service install` needs systemd. Newer distributions have it
on; if yours does not, the command says what to add to `/etc/wsl.conf`. The
page opens in your browser on Windows, and folders are the ones in Linux.

Several people can use Tree Glance on one computer. The program is there for all
of them; each runs `treeglance service install` once, signed in as themselves, and
gets their own Tree Glance, with their own GitHub login, at an address of its own.

### Windows

In PowerShell:

```powershell
git clone https://github.com/alejandroerickson/treeglance.git
cd treeglance
npm ci
node build.mjs
$folder = "$env:LOCALAPPDATA\Programs\treeglance"
New-Item -ItemType Directory -Force $folder
Copy-Item bin\treeglance.exe $folder
[Environment]::SetEnvironmentVariable("Path", [Environment]::GetEnvironmentVariable("Path", "User") + ";$folder", "User")
& "$folder\treeglance.exe" service install
```

New terminals find `treeglance` from then on.

### Pull requests

Tree Glance reads GitHub with the login you already have. Run `gh auth login` once
with the [GitHub CLI](https://cli.github.com), or set `GITHUB_TOKEN`. Whatever
that login can read, Tree Glance can show, private repositories included.

### Updating

```sh
git pull && npm ci && node build.mjs && sudo make install && treeglance service restart
```

Everyone else on the computer runs `treeglance service restart` too.

On Windows, run `treeglance service uninstall` before copying the new program: one
that is running cannot be replaced. Then run `treeglance service install` again.

### The Mac app

Tree Glance is also an app for the Mac: a window of its own, with the program
and git inside it and its own GitHub sign-in. It is new, and not signed yet,
so for now you build it too: [`desktop/README.md`](desktop/README.md) says how.

## Use

Open <http://localhost:3753>, or the address that `treeglance service install`
gave you if another account had that one first. Bookmark it: it stays yours.
Give it a change:

- paste a link from GitHub into the box at the top: a pull request, a
  comparison, a commit or a repository. The box also takes a repository's
  name as `owner/repo` and a folder's path, and any other words find in the
  list that is shown;
- pick a repository on the left, where the ones you used most recently are,
  and then one of its pull requests, branches, commits, tags or folders;
- choose **Add a repository** to pick one from your GitHub account;
- choose **For you** for the open pull requests that are yours, and the ones
  that wait for your review;
- drop a folder with a git repository anywhere on the page.

A repository's open pull requests come first, with their authors, and there
are buttons for your own and for the ones that ask for your review. Its
folders are its checkouts on this computer, with their worktrees. Folders
that are on no GitHub repository are under **On this computer**, with the
branches, commits and tags that git has for them. A list that holds less than
GitHub has says where it stops.

The list on the left holds the seven repositories you used most recently, and
the rest are one click away. Point at one and take it off with the `×`: what
Tree Glance fetched of it is freed, its changes stay in Recent, and it is back
when you use it again. At the foot is your GitHub login, with a menu that
holds the theme.

A folder shows everything its branch changed since it left the default
branch: commits, staged and unstaged edits, and untracked files. Reload the
page to see newer edits, or new commits on a pull request.

From a terminal, `treeglance` in a checkout and `treeglance <link>` open the same
pages. A pull request can also be given as `owner/repo#123`:

```sh
treeglance                                          # the checkout you are in
treeglance -base develop ~/code/app                 # against another branch
treeglance https://github.com/owner/repo/pull/123
```

### Reading the map

| A file that is | looks like |
|---|---|
| new | the first color, with a gloss |
| edited | one color. Its hue says whether more lines were added or deleted, with gray for as many of each. Its strength says how much of the file changed, from faint to full |
| deleted | the second color, with stripes |
| moved | gray, or the color of its edits, with a dashed outline |
| untouched | the darkest gray, or the lightest in the light theme |

The map is the whole repository, and it opens on the part that changed. A
changed file's tile is as large as the number of lines that changed. Untouched
files are drawn small, so that a change is easy to see in a repository of any
size. To see everything at its real size, choose *File size* in the panel.

Point at an edited file and its tile opens into three parts: what was left
alone, what was added and what was deleted.

The colors are GitHub's green and red. Blue and amber are easier to tell
apart with color blindness; lime and violet are there too. The page is dark,
light, or whatever your computer is.

### Moving around

The map never rearranges. You go closer to it.

| | |
|---|---|
| Click, or `Enter` | go into a folder, or select a file |
| Click it again | open the file: on GitHub, at its diff if it has one, or in your editor |
| `Esc` | go out |
| Arrow keys | the next folder or file that way |
| Pinch, or `Ctrl` / `⌘` and scroll | zoom |
| Drag, or scroll | move the map |
| `0` | see the whole change, and from there the whole repository |
| `/` | find changed files. The ones that don't match fade, and stay where they are |
| `H` | hide what the pointer is on |
| `P` | hide or show the panel |
| `O` | go back to the page where you chose the change |
| `J`, `K` | the next change in the list you came from, or the one above |

The panel says what the change is compared with. **Change**, beside that,
picks another branch, tag or commit to compare it with.

The page's address remembers where you are, so a link shows somebody else the
same place in the same pull request, if they run Tree Glance too.

## Settings

```
treeglance [flags] [directory or pull request]
treeglance home [flags]              the page where you choose a change
treeglance service install           keep it running (also: restart, status, uninstall)

-base REF      compare against REF (default: origin/HEAD, then origin/main,
               origin/master, main, master)
-editor CMD    opens a folder's files, such as "code -r" (default:
               $TREEGLANCE_EDITOR, then an editor that is installed)
-listen ADDR   address to serve on (default 127.0.0.1 and your account's own
               port: 3753, or the next free one if that was taken)
-open=false    don't open the browser
-version       print the version and exit
```

`treeglance service install` carries `TREEGLANCE_EDITOR` over from the terminal it
runs in. Run it again after changing that. A Tree Glance that is running already
keeps its own editor, so `-editor` counts only when nothing runs yet.

There is no login, because only your own account on your own computer can open
the page. Tree Glance asks the system whose browser it is, and turns other accounts
away. It cannot tell on Windows: there, somebody else who is signed in to the
same computer can open the page too, and see through it what your GitHub login
can read. With `-listen` on an address that other computers can reach, they
can open the one change you named on the command line, and nothing else.

### As a website

The same program can show public pull requests to anyone:

```sh
GITHUB_TOKEN=$(gh auth token) treeglance serve -cache-dir /var/cache/treeglance
```

Then open `/owner/repo/pull/123` on it. A fine-grained token with read access
to public repositories is enough. A website reads pull requests with GitHub's
API, which stops at 3,000 files; the page says so when that happens.
`treeglance serve -h` lists the flags.

## What it asks of GitHub

Tree Glance asks GitHub when you do something, and not otherwise:

| What you do                                   | Requests                         |
| --------------------------------------------- | -------------------------------- |
| open the page where you choose a change       | 1, for **For you** and whose login it is; the answer is kept for a minute |
| open a repository's lists                     | 1, for all of its lists          |
| open **Add a repository**                     | 1                                |
| open a pull request, a comparison or a commit | 2, and git fetches what is new   |
| leave a page open, or the program running     | none                             |

The one thing it asks about again by itself is in the desktop app, after you
opened GitHub's page to let it read more repositories: every five seconds for
three minutes, 36 times at most, and once whenever its window comes back to the
front. It stops asking often as soon as asking fails twice in a row.

The program holds itself to 60 requests a minute, whatever goes wrong: kept up
for an hour that is still under the 5,000 that GitHub gives a login. When
GitHub says to wait, it sends nothing until the time GitHub named. Signing in,
in the desktop app, asks at the pace that GitHub sets for it.

## Where it keeps things

Everything is in your own account's folders, where each system has programs
put theirs. Nothing is written beside the program or into your repositories.

| What                                                    | macOS                                       | Linux and WSL                    | Windows                     |
| ------------------------------------------------------- | ------------------------------------------- | -------------------------------- | --------------------------- |
| the list of what you opened, and your port              | `~/Library/Application Support/treeglance`  | `~/.config/treeglance`           | `%AppData%\treeglance`      |
| the desktop app's own files, in `app` inside that       | the same                                    | the same                         | the same                    |
| the commits of the pull requests on the list            | `~/Library/Caches/treeglance`               | `~/.cache/treeglance`            | `%LocalAppData%\treeglance` |
| what keeps it running (`treeglance service install`)    | `~/Library/LaunchAgents/treeglance.plist`   | `~/.config/systemd/user`         | your startup programs       |

The cache holds the pull requests and comparisons on the list. Taking one off
the list frees its room, and so does taking a repository off the list on the
left. About once a day Tree Glance frees what no change on the list uses any
more. The whole folder is safe to delete. The desktop
app's folder has its window's place, its log, and its GitHub login, which is
encrypted with a key that the system's keeper of secrets holds (the Keychain
on a Mac). On a Mac the service also writes `~/Library/Logs/treeglance.log`.

## Contributing

- **Server** (`cmd/`, `internal/`): one Go binary, standard library only.
  Locally it reads changes with `git` each time a page opens. `treeglance serve`
  takes them from GitHub's API and keeps trees on disk by commit. Both prune
  the tree around the changes (`internal/prune`) and serve it as compact JSON
  ([`docs/wire-format.md`](docs/wire-format.md)).
- **Client** (`web/`): plain TypeScript, no runtime dependencies. The map is
  drawn on a canvas; the rest is DOM.
- **Design**: [`PRODUCT.md`](PRODUCT.md) says what Tree Glance is for, and
  [`DESIGN.md`](DESIGN.md) how it looks and why. Read both before changing
  the page.
- **npm** (`npm/`): a launcher plus one optional package per platform holding
  the binary, as esbuild does it.
- **App** (`desktop/`): Tree Glance as one download for the Mac, with the program
  and git inside it and its own GitHub sign-in. It is new, and not signed
  yet: [`desktop/README.md`](desktop/README.md).

```sh
npm ci            # build-time tools only (esbuild, tsc)
make dev-local    # http://localhost:3752, the page rebuilt as you edit
make dev          # the website on http://127.0.0.1:8080, uses `gh auth token`
make test check
```

To release, `make npm VERSION=x.y.z` stages the packages in `bin/npm` and
`make npm-publish` publishes them. Publish exactly what one `make npm`
staged: Tree Glance's `checksums.json` pins that build's binaries. Nobody
has published Tree Glance under the names in `npm/` yet: check that they are
free before a first release.

## License

MIT, in [`LICENSE`](LICENSE): copyright Mateusz Radomski for wtreef, and
Alejandro Erickson for the work since. [`NOTICE.md`](NOTICE.md) says where
Tree Glance came from and what else a copy of it holds. `treeglance license`
prints both, and the page has them at `/licenses.txt`.
