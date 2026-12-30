# Tree Glance

See a whole change at a glance. Every file of a pull request or a branch is on
one map, as large as the lines it changed, with the rest of the repository
around it.

![A pull request on Tree Glance's map. New files are blue, deleted ones are amber with stripes, and edited ones shade from blue through gray to amber. The untouched files of the repository are dark tiles around them. A panel on the right has the pull request's title, a box to find files, buttons for the kinds of change and the file types, and the list of changed files.](docs/images/map.png)

A pull request to Astro,
[withastro/astro#17636](https://github.com/withastro/astro/pull/17636), with
118 changed files. New files are blue and deleted ones are amber and striped.
Edited ones shade between the two. The dark tiles are the rest of the
repository.

**[Download the Mac app](https://github.com/alejandroerickson/treeglance/releases/latest/download/TreeGlance-arm64.dmg)**,
or [install it](#install) on macOS, Linux or Windows.

## What it does

- **Shows any pull request.** Paste its link. Tree Glance fetches it with git,
  so no file is left out, however large the change is.
- **Shows your own work.** Drop a folder on the page and see what its branch
  changed since it left the default branch, uncommitted edits included.
- **Lists what is current.** A repository's pull requests, branches, commits
  and tags, your own open pull requests, and the ones that wait for your
  review.
- **Keeps the map still.** Find files by name, or show only one kind of change
  or one type of file. The rest fades and nothing moves, so you remember where
  things are. A file opens on GitHub, at its diff, or in your editor.
- **Stays on your computer.** It reads GitHub with the login you already have,
  private repositories included, and sends nothing anywhere else.

The colors are GitHub's green and red unless you choose others. Blue and
amber, as here, are easier to tell apart with color blindness. The page is
dark or light.

![A repository's open pull requests in Tree Glance. Each row has a small map of the change, its title, who wrote it, its branches and how many files and lines it changed. A list on the left has the repositories used most recently, and under the open one its pull requests, branches, commits, tags and folders.](docs/images/pull-requests.png)

## Install

**The Mac app** has everything inside it, git included.
[Download it](https://github.com/alejandroerickson/treeglance/releases/latest/download/TreeGlance-arm64.dmg),
open the file and drag Tree Glance to Applications. It is for Macs with Apple
silicon. Apple has not checked it yet, so macOS refuses to open it the first
time: [INSTALL.md](INSTALL.md#the-mac-app) says how to let it.

**On macOS, Linux and WSL**, from a terminal:

```sh
curl -fsSL https://github.com/alejandroerickson/treeglance/releases/latest/download/install.sh | sh
treeglance service install
```

The second line keeps Tree Glance running and prints its address, which is
<http://localhost:3753> unless that one was taken. It needs git, and it reads
GitHub with your [`gh`](https://cli.github.com) login or `GITHUB_TOKEN`.

**On Windows**, and for every other download, updating, uninstalling and
building it yourself, see [INSTALL.md](INSTALL.md).

## Where it came from

Tree Glance started as a fork of
[wtreef](https://github.com/mateuszradomski/wtreef) by Mateusz Radomski, which
had the idea and most of the code below the map. It is a separate program now.

MIT, in [`LICENSE`](LICENSE): copyright Mateusz Radomski for wtreef, and
Alejandro Erickson for the work since. [`NOTICE.md`](NOTICE.md) says what else
a copy of Tree Glance holds.
