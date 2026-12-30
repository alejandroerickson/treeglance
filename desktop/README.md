# wtreef as an app

One download that needs nothing else: a window of its own, with wtreef's
program, git and Chrome's engine inside it. Nothing is installed first, no
terminal is opened, and nothing keeps running after the last window closes.

It is built for the Mac so far. Windows and Linux are next.

## What is inside

- **The window** is [Electron](https://www.electronjs.org), which ships
  Chrome's engine, so the map is drawn the same on every computer.
- **wtreef's program** (`cmd/wtreef`, started as `wtreef home -app`) reads
  repositories and compares them, as it does from a terminal. The app starts
  it on a port that only this computer reaches, and it stops when the app
  does, however the app goes.
- **Git** is the build GitHub Desktop ships
  ([dugite-native](https://github.com/desktop/dugite-native)), fetched by
  `scripts/fetch-git.mjs` and checked against a checksum written there.
- **The GitHub login** is the app's own. It is kept in a file that only the
  system's keeper of secrets can open (the Keychain on a Mac), and never read
  from `gh`. See below.

The page is the same one a browser shows. It has the address `wtreef://app/…`
whatever port the program got, so that the look a reader chose is still there
the next time. What the app adds to the page is in `web/src/app-bridge.ts`.

## Build

```sh
npm ci                  # at the top of the repository
cd desktop && npm ci    # brings Electron, about 250 MB
cd ..
make app                # desktop/out/mac-arm64/wtreef.app, to try it
make app-package        # desktop/out/wtreef-<version>-arm64.dmg and .zip
```

`GOARCH=amd64 make app` builds for an Intel Mac. `make test` runs the app's
tests with the others; `make check` checks its types once `desktop/` has its
`npm ci`.

## Signing in to GitHub

The app signs in the way a program without a web server does: GitHub gives a
short code, and the reader types it on github.com in their own browser. For
that, the app has to be registered with GitHub once, by whoever publishes it:

1. On GitHub: Settings → Developer settings → OAuth Apps → New OAuth App.
   Any homepage and callback address will do; the callback is never used.
2. Tick **Enable Device Flow**.
3. Put its **Client ID** in `desktop/app.config.json`. It is not a secret.

Without one, the app takes a token instead: a personal access token that can
read the repositories somebody wants to see. That way stays in every build,
for organizations that let no program sign in by itself.

## Before it goes to other people

- **Signing.** The build is signed for this computer only. For macOS to open
  it elsewhere without a warning it needs an Apple developer certificate and
  Apple's check (notarization); `electron-builder` does both once the
  certificate is there. Until then, each new build asks for the Keychain
  again, because macOS takes it for another program.
- **Updates.** The app does not update itself yet. On a Mac that also needs
  the signature.

## What comes with it

`THIRD-PARTY.md` goes inside the app and names the licenses of git, Git LFS
and Electron.
