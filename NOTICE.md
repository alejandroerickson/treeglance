# Notices

Tree Glance is under the MIT license, in the file `LICENSE`. This file says
where Tree Glance came from, and what else is in a copy of it.

## Where Tree Glance came from

Tree Glance started as a fork of **wtreef** by Mateusz Radomski,
https://github.com/mateuszradomski/wtreef, which is under the MIT license.
wtreef had the idea, and most of the code below the map is still its code. His
copyright line is in `LICENSE`, above the one for the work done since, and
that file is the license of both.

Tree Glance is a separate program. It is not wtreef, and wtreef's author has
no part in it and does not answer for it.

## What is built into the program

The program is written in Go, and every build has Go's standard library and
runtime in it, under this license:

    Copyright 2009 The Go Authors.

    Redistribution and use in source and binary forms, with or without
    modification, are permitted provided that the following conditions are
    met:

       * Redistributions of source code must retain the above copyright
    notice, this list of conditions and the following disclaimer.
       * Redistributions in binary form must reproduce the above
    copyright notice, this list of conditions and the following disclaimer
    in the documentation and/or other materials provided with the
    distribution.
       * Neither the name of Google LLC nor the names of its
    contributors may be used to endorse or promote products derived from
    this software without specific prior written permission.

    THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
    "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
    LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
    A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
    OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
    SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
    LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
    DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
    THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
    (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
    OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

The page that the program shows is Tree Glance's own code, with nothing from
anybody else in it.

## What comes inside the desktop app

The app also carries these programs, unchanged, each under its own license:

- **Git** 2.56.1, under the GNU General Public License version 2, which is in
  the file `licenses/git.txt` of the app. It is the build that GitHub Desktop
  ships, release `v2.56.1-1` of https://github.com/desktop/dugite-native,
  where its source and build scripts are. Git's own source is at
  https://github.com/git/git. Tree Glance runs it as a separate program. Git
  Credential Manager is left out of the folder.
- **Git LFS** 3.8.1, under the MIT license, which is in the file
  `licenses/git-lfs.txt` of the app. It comes from the same release, and its
  source is at https://github.com/git-lfs/git-lfs.
- **Electron**, under the MIT license, which is in the file
  `LICENSE.electron.txt` of the app: https://github.com/electron/electron.
  Chromium and Node.js are inside it, and their licenses are in the file
  `LICENSES.chromium.html` of the app.
