# Installing Tree Glance

Tree Glance comes two ways. The **Mac app** is a window of its own with
everything inside it. The **program** stays running in the background and
shows its page in your browser, on macOS, Linux, WSL and Windows. Both are on
the [release page](https://github.com/alejandroerickson/treeglance/releases/latest).

- [The Mac app](#the-mac-app)
- [The program on macOS, Linux and WSL](#the-program-on-macos-linux-and-wsl)
- [The program on Windows](#the-program-on-windows)
- [Every download](#every-download)
- [Your GitHub login](#your-github-login)
- [Updating](#updating)
- [Uninstalling, and where it keeps things](#uninstalling-and-where-it-keeps-things)
- [Who can open the page](#who-can-open-the-page)
- [As a website](#as-a-website)
- [Building it yourself](#building-it-yourself)

## The Mac app

[Download TreeGlance-arm64.dmg](https://github.com/alejandroerickson/treeglance/releases/latest/download/TreeGlance-arm64.dmg),
open it, and drag Tree Glance to Applications. It needs nothing else: git is
inside it, and it signs in to GitHub itself.

It is for Macs with Apple silicon. On an Intel Mac, install the program
instead, or [build the app](desktop/README.md).

**The first time, macOS refuses to open it.** The app is not signed with an
Apple developer certificate yet, so Apple has not checked it. To open it
anyway, do one of these, once:

- Open it, and close what macOS says. Then open System Settings, go to
  Privacy & Security, scroll down to the line about Tree Glance, and choose
  **Open Anyway**.
- Or run this in a terminal:

  ```sh
  xattr -dr com.apple.quarantine "/Applications/Tree Glance.app"
  ```

The app keeps its GitHub login in a file that only the Keychain can open.
After each new version, macOS asks once whether Tree Glance may use it: choose
**Always Allow**.

The app does not update itself. To update, download it again and replace the
one in Applications.

## The program on macOS, Linux and WSL

It needs git.

```sh
curl -fsSL https://github.com/alejandroerickson/treeglance/releases/latest/download/install.sh | sh
treeglance service install
```

The first line downloads the program for your system, checks it against the
release's checksums, and puts it in `/usr/local/bin` if your account may write
there, and in `~/.local/bin` otherwise. It asks for no password, and it says
so when that folder is not on your `PATH`. To choose the folder or the
release:

```sh
curl -fsSL https://github.com/alejandroerickson/treeglance/releases/latest/download/install.sh | TREEGLANCE_BIN=~/bin TREEGLANCE_VERSION=v0.1.0 sh
```

The second line keeps Tree Glance running, now and whenever you sign in, and
prints its address: <http://localhost:3753>, or the next free one if another
account had that one first. Bookmark it: it stays yours.

To try it without keeping it running, give the program a pull request. It
opens in your browser, and the program runs until you press `Ctrl+C`:

```sh
treeglance https://github.com/withastro/astro/pull/17636
```

Several people can use Tree Glance on one computer. The program is there for
all of them. Each runs `treeglance service install` once, signed in as
themselves, and gets their own Tree Glance, with their own GitHub login, at an
address of its own.

In WSL, `treeglance service install` needs systemd. Newer distributions have
it on. If yours does not, the command says what to add to `/etc/wsl.conf`.
The page opens in your browser on Windows, and folders are the ones in Linux.

## The program on Windows

In PowerShell:

```powershell
$chip = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }
$folder = "$env:LOCALAPPDATA\Programs\treeglance"
New-Item -ItemType Directory -Force $folder | Out-Null
Invoke-WebRequest "https://github.com/alejandroerickson/treeglance/releases/latest/download/treeglance-windows-$chip.zip" -OutFile "$env:TEMP\treeglance.zip"
Expand-Archive -Force "$env:TEMP\treeglance.zip" "$env:TEMP\treeglance"
Copy-Item "$env:TEMP\treeglance\treeglance-windows-$chip\treeglance.exe" $folder
[Environment]::SetEnvironmentVariable("Path", [Environment]::GetEnvironmentVariable("Path", "User") + ";$folder", "User")
& "$folder\treeglance.exe" service install
```

New terminals find `treeglance` from then on. It needs
[git](https://git-scm.com/download/win).

## Every download

Each is at
`https://github.com/alejandroerickson/treeglance/releases/latest/download/` and
the name below.

| For | Download |
|---|---|
| Mac with Apple silicon, the app | `TreeGlance-arm64.dmg` |
| Mac with Apple silicon, the program | `treeglance-macos-arm64.tar.gz` |
| Mac with an Intel chip, the program | `treeglance-macos-x64.tar.gz` |
| Linux and WSL, x86-64 | `treeglance-linux-x64.tar.gz` |
| Linux and WSL, ARM | `treeglance-linux-arm64.tar.gz` |
| Windows, x86-64 | `treeglance-windows-x64.zip` |
| Windows, ARM | `treeglance-windows-arm64.zip` |
| The script that installs the program | `install.sh` |
| The SHA-256 of each file above | `checksums.txt` |

An archive holds one folder with the program, `LICENSE` and `NOTICE.md`. To
install by hand, unpack it and put `treeglance` in a folder on your `PATH`.

A program that a browser downloaded is held back by macOS and by Windows,
because nobody they know has signed it. On a Mac, run
`xattr -d com.apple.quarantine treeglance` on it. On Windows, choose **More
info** and then **Run anyway**. Downloading with `curl` or PowerShell, as
above, does not meet this.

## Your GitHub login

The program reads GitHub with the login you already have. Run `gh auth login`
once with the [GitHub CLI](https://cli.github.com), or set `GITHUB_TOKEN`.
Whatever that login can read, Tree Glance can show, private repositories
included. Folders on your computer need no login.

The Mac app has its own sign-in, and never reads `gh`. Every repository that
you can open on GitHub opens there too, private ones and other people's
included. GitHub has no sign-in that only reads private repositories, so it
says that Tree Glance may write as well, which Tree Glance never does.

An organization can let in only the apps that its owners approved. The app
says so when it meets one, with a link to ask for it.

### What it asks of GitHub

Tree Glance asks GitHub when you do something, and not otherwise:

| What you do                                   | Requests                         |
| --------------------------------------------- | -------------------------------- |
| open the page where you choose a change       | 1, for **For you** and whose login it is; the answer is kept for a minute |
| open a repository's lists                     | 1, for all of its lists          |
| open **Add a repository**                     | 1                                |
| open a pull request, a comparison or a commit | 2, and git fetches what is new   |
| leave a page open, or the program running     | none                             |

The one thing it asks about again by itself is in the Mac app, after you
opened GitHub's page to let it into an organization: every five seconds for
three minutes, 36 times at most, and once whenever its window comes back to
the front. It stops asking often as soon as asking fails twice in a row.

The program holds itself to 60 requests a minute, whatever goes wrong: kept up
for an hour that is still under the 5,000 that GitHub gives a login. When
GitHub says to wait, it sends nothing until the time GitHub named.

## Updating

Run the install line again, then start the new program in place of the one
that is running:

```sh
curl -fsSL https://github.com/alejandroerickson/treeglance/releases/latest/download/install.sh | sh
treeglance service restart
```

Everyone else on the computer runs `treeglance service restart` too.

On Windows, run `treeglance service uninstall` first, because a program that
is running cannot be replaced. Then run the lines of
[the program on Windows](#the-program-on-windows) again.

## Uninstalling, and where it keeps things

```sh
treeglance service uninstall     # stops it, and it no longer starts when you sign in
```

Then delete the program, and the folders below. For the Mac app, drag it to
the Trash and delete the same folders.

Everything is in your own account's folders, where each system has programs
put theirs. Nothing is written beside the program or into your repositories.

| What                                                    | macOS                                       | Linux and WSL                    | Windows                     |
| ------------------------------------------------------- | ------------------------------------------- | -------------------------------- | --------------------------- |
| the list of what you opened, and your port              | `~/Library/Application Support/treeglance`  | `~/.config/treeglance`           | `%AppData%\treeglance`      |
| the Mac app's own files, in `app` inside that           | the same                                    |                                  |                             |
| the commits of what is on the list                      | `~/Library/Caches/treeglance`               | `~/.cache/treeglance`            | `%LocalAppData%\treeglance` |
| what keeps it running (`treeglance service install`)    | `~/Library/LaunchAgents/treeglance.plist`   | `~/.config/systemd/user`         | your startup programs       |

The cache holds the pull requests and comparisons on the list. Taking one off
the list frees its room, and so does taking a repository off the list on the
left. About once a day Tree Glance frees what no change on the list uses any
more. The whole folder is safe to delete at any time.

The Mac app's folder has its window's place, its log, and its GitHub login,
which is encrypted with a key that the Keychain holds. On a Mac the service
also writes `~/Library/Logs/treeglance.log`.

## Who can open the page

There is no login, because only your own account on your own computer can open
the page. Tree Glance asks the system whose browser it is, and turns other
accounts away. It cannot tell on Windows: there, somebody else who is signed
in to the same computer can open the page too, and see through it what your
GitHub login can read.

`treeglance -h` lists the program's flags. With `-listen` on an address that
other computers can reach, they can open the one change you named on the
command line, and nothing else.

Files of a folder open in your editor. `treeglance service install` carries
`TREEGLANCE_EDITOR` over from the terminal it runs in, such as `code -r`. Run
it again after changing that.

## As a website

The same program can show public pull requests to anyone:

```sh
GITHUB_TOKEN=$(gh auth token) treeglance serve -cache-dir /var/cache/treeglance
```

Then open `/owner/repo/pull/123` on it. A fine-grained token with read access
to public repositories is enough. A website reads pull requests with GitHub's
API, which stops at 3,000 files, and the page says so when that happens.
`treeglance serve -h` lists the flags.

## Building it yourself

You need git, [Go](https://go.dev/dl/) 1.26 or later and
[Node.js](https://nodejs.org) 22 or later. Node is only used to build.

```sh
git clone https://github.com/alejandroerickson/treeglance.git
cd treeglance
npm ci
node build.mjs             # bin/treeglance, or bin\treeglance.exe on Windows
sudo make install          # copies it to /usr/local/bin
treeglance service install
```

Without `make`, copy the program to a folder on your `PATH` yourself.
[`desktop/README.md`](desktop/README.md) says how to build the Mac app.
