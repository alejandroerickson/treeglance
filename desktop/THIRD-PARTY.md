# What comes inside the wtreef app

wtreef itself is under the MIT license, in the file `LICENSE` beside this one.

The app also carries these programs, unchanged, each under its own license:

- **Git**, under the GNU General Public License version 2. It is the build
  that GitHub Desktop ships, release `v2.56.1-1` of
  https://github.com/desktop/dugite-native, where its source and build scripts
  are. wtreef runs it as a separate program. Git's own source is at
  https://git-scm.com. Git Credential Manager is left out of the folder.
- **Git LFS**, under the MIT license, from the same release:
  https://github.com/git-lfs/git-lfs.
- **Electron**, under the MIT license, with Chromium and Node.js inside it:
  https://github.com/electron/electron. Their licenses are in the files
  `LICENSE` and `LICENSES.chromium.html` of the app.
