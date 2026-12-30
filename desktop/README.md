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

GitHub asks in two pages, and words the first so that it sounds like something
else. Signing in is "act on your behalf" and says nothing of reading. Only the
second, where the person chooses repositories, shows what Tree Glance may do.
So the app names both before either is met, and leads to the second itself as
soon as somebody is signed in: it asks GitHub whether any repositories were
chosen, and goes on by itself once they are.

Somebody who is not signed in meets this first, on a page of its own, and
"Not now" goes on without: folders on the computer need no login. When GitHub
cannot be reached, the app tries once more before it says so, and writes what
happened to a log that **Help > Show Log** finds.

 Tree Glance is a **GitHub App** there, not an
OAuth App, because only a GitHub App can ask to read and nothing more:

- It may read code and pull requests. It cannot write anywhere.
- It sees public repositories, and the private ones the person, or an owner
  of their organization, let it into on GitHub. When a private repository is
  not among them, the page links to GitHub's page for choosing them, and the
  app's menu has the same link. GitHub tells the app nothing once they are
  chosen, so the page asks: whenever its window comes back to the front, and
  every five seconds for three minutes after the link was taken. Then the list
  shows itself, or the pull request is read, and nobody has to try again.
  GitHub asks programs not to poll, so this is all the asking there is: 36
  requests at most for one opening of GitHub's page, and none once asking has
  failed twice in a row.
- Its login lasts eight hours. The app renews it by itself, with a second
  token that GitHub gives for that, and nobody notices.

The app has to be registered once, by whoever publishes it:

1. On GitHub: Settings → Developer settings → GitHub Apps → New GitHub App.
2. A name, which people see when they sign in, and a homepage. Leave the
   callback address empty; this way of signing in does not use it.
3. Tick **Enable Device Flow**. Untick **Active** under Webhook.
4. Repository permissions: **Contents: Read-only** and **Pull requests:
   Read-only**. Metadata comes with them. Nothing else.
5. "Where can this GitHub App be installed?": **Any account**.
6. Put its **Client ID** in `desktop/app.config.json` as `githubClientId`,
   and the name as its address has it (`github.com/apps/<this>`) as
   `githubAppSlug`. Neither is a secret, and no client secret is needed.
7. Under Display information, upload `desktop/art/github-app-logo.png` as its
   logo, so that GitHub's two pages show the mark and not a placeholder.

Without a client ID, the app takes a token instead: a personal access token
that can read the repositories somebody wants to see. That way stays in every
build as "Use a token instead", for organizations that let no app in.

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
