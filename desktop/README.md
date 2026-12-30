# Tree Glance as an app

One download that needs nothing else: a window of its own, with Tree Glance's
program, git and Chrome's engine inside it. Nothing is installed first, no
terminal is opened, and nothing keeps running after the last window closes.

It is built for the Mac so far. Windows and Linux are next.
[`INSTALL.md`](../INSTALL.md#the-mac-app) says how to download and open it.
This page is about how it is made.

## What is inside

- **The window** is [Electron](https://www.electronjs.org), which ships
  Chrome's engine, so the map is drawn the same on every computer.
- **Tree Glance's program** (`cmd/treeglance`, started as `treeglance home -app`) reads
  repositories and compares them, as it does from a terminal. The app starts
  it on a port that only this computer reaches, and it stops when the app
  does, however the app goes.
- **Git** is the build GitHub Desktop ships
  ([dugite-native](https://github.com/desktop/dugite-native)), fetched by
  `scripts/fetch-git.mjs` and checked against a checksum written there.
- **The GitHub login** is the app's own. It is kept in a file that only the
  system's keeper of secrets can open (the Keychain on a Mac), and never read
  from `gh`. See below.

The page is the same one a browser shows. It has the address `treeglance://app/…`
whatever port the program got, so that the look a reader chose is still there
the next time. What the app adds to the page is in `web/src/app-bridge.ts`.

## Build

```sh
npm ci                  # at the top of the repository
cd desktop && npm ci    # brings Electron, about 250 MB
cd ..
make app                # desktop/out/mac-arm64/Tree Glance.app, to try it
make app-package        # desktop/out/TreeGlance-arm64.dmg and .zip
```

Building replaces the app in `desktop/out`, so quit it first. To build while
it is open, `TREEGLANCE_APP_OUT=<folder> make app` builds into another folder.

`GOARCH=amd64 make app` builds for an Intel Mac. `make test` runs the app's
tests with the others; `make check` checks its types once `desktop/` has its
`npm ci`.

### So that the Keychain does not ask after every build

A build is signed by nobody, so every build is another program to macOS, and
the Keychain asks again before the app may read its own GitHub login ("Tree
Glance wants to use your confidential information stored in Tree Glance Safe
Storage"). The Keychain lets in the program that stored the key, and tells
programs apart by their signature.

```sh
make app-certificate    # once
```

makes a certificate of this Mac's own, and `make app` signs with it from then
on. Every build is then the same program to the Keychain: it asks once more,
and **Always Allow** holds after that.

The certificate vouches for nothing. No other Mac knows it and macOS does not
trust it, so `make app-package` and the releases do not use it. It is kept in
a keychain of its own, `~/Library/Keychains/treeglance-signing.keychain-db`,
whose password is in your login keychain as "Tree Glance signing keychain".
`node desktop/scripts/signing.mjs remove` takes both away.

### Releases

Pushing a tag like `v0.1.0` builds what people download and publishes it:
`.github/workflows/release.yml` runs `make downloads` on a Mac, tries each
program on the system it is for, and puts them on the release's page with the
app's `.dmg`. `make downloads VERSION=0.1.0` does the building here, into
`bin/downloads`.

## Signing in to GitHub

The app signs in the way GitHub tells desktop apps to: GitHub gives a short
code, and one click copies it and opens github.com in the reader's own browser,
where they paste it and GitHub shows what Tree Glance asks for. The other way,
without a code, needs a secret that an app on somebody's computer cannot keep.

**A repository that somebody can open on GitHub opens in Tree Glance**, whoever
owns it: their own, their organization's, or another person's that they were
invited to. Signing in is all it takes. For that, Tree Glance is an **OAuth
App** there and asks for `repo`, as GitHub's own desktop app does. Version
0.1.0 was a GitHub App, which can ask to read and nothing more, but reads only
where the owner of each repository let it in. Nobody can do that for another
person's repository, so those could not be opened at all.

GitHub has no scope that only reads private repositories, so its page says that
Tree Glance may write as well. Tree Glance never does, and says both before
anybody gets to that page.

One thing is not up to the person who signs in. **An organization can let in
only the apps that its owners approved**, and new organizations start that way.
Its private repositories then can't be read until an owner approves Tree
Glance once, for everybody in it. The page says so, and links to GitHub's page
for asking, or for approving it as an owner; the app's menu has the same link.
GitHub tells the app nothing once that is done, so the page asks: whenever its
window comes back to the front, and every five seconds for three minutes after
the link was taken. Then the list shows itself, or the pull request is read,
and nobody has to try again. GitHub asks programs not to poll, so this is all
the asking there is: 36 requests at most for one opening of GitHub's page, and
none once asking has failed twice in a row.

Somebody who is not signed in meets signing in first, on a page of its own, and
"Not now" goes on without: folders on the computer need no login. When GitHub
cannot be reached, the app tries once more before it says so, and writes what
happened to a log that **Help > Show Log** finds.

A login may run out after eight hours: GitHub decides that by when the app was
registered. The app then renews it by itself, with a second token that GitHub
gives for that, and nobody notices.

The app has to be registered once, by whoever publishes it:

1. On GitHub: Settings → Developer settings → OAuth Apps → New OAuth App.
2. A name, which people see when they sign in, and a homepage. The callback
   address is not used by this way of signing in: the homepage will do.
3. Tick **Enable Device Flow**, and register it.
4. Put its **Client ID** in `desktop/app.config.json` as `githubClientId`. It
   is not a secret, and no client secret is needed.
5. Upload `desktop/art/github-app-logo.png` as its logo, and set **Badge
   background color** to the logo's navy, `#0f1836`, so that GitHub's page
   shows the mark in a navy circle and not a placeholder.

Without a client ID, the app takes a token instead: a personal access token
that can read the repositories somebody wants to see. That way stays in every
build as "Use a token instead".

## Before it goes to other people

- **Signing.** The download is signed by nobody. macOS refuses to open it
  the first time, and [`INSTALL.md`](../INSTALL.md#the-mac-app) says how to
  let it. For macOS to open it without that, it needs an Apple developer
  certificate and Apple's check (notarization); `electron-builder` does both
  once the certificate is there. Until then the Keychain also asks once after
  each new version, because macOS takes each for another program.
- **Updates.** The app does not update itself yet. On a Mac that also needs
  the signature.

## What comes with it

`LICENSE` and `NOTICE.md` go inside the app, beside the license texts of what
it carries: git and Git LFS in `licenses/`, Electron and Chromium in the files
that Electron ships. **Help > Licenses** shows the first two.
