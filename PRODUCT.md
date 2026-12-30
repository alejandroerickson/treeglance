# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Developers who have to understand a large change: a big pull request, a long-lived branch in a local
folder, or work written by agents. They look at the map to get an impression of the whole change, fly to the places
that look interesting, and tick those off in their head. They are not working through a checklist.

The first user is the fork's owner, on his own computer. The fork is public and is meant for anyone
who installs it, so a stranger has to be able to read the map without an explanation.

## Product Purpose

Tree Glance draws a change as a map of its files, so that a reader sees where the change lands and how
big each part is before reading any diff. Success is that the reader trusts they have seen the
complete picture: every changed file is on the map, and nothing was left out without saying so.

## Positioning

- The map shows every changed file. Tree Glance fetches a pull request with git itself, so it is not cut
  off at the 3,000 files where GitHub's API stops, and it says whether its totals match GitHub's.
- The map stays where it is. Moving around is a camera flying over one fixed layout, so a reader
  can remember where things are.
- It runs on the reader's own machine. Nothing leaves it.

## Operating Context

- A local server that is left running all the time, listening on this computer only. It has no
  login.
- The reader pastes a pull request URL into the page. If their GitHub access can read it (their
  `gh` login or `GITHUB_TOKEN`), Tree Glance fetches it into a working area of its own and shows it.
  Nothing is checked out into the reader's repositories.
- The reader drops a local folder onto any page of Tree Glance, or gives its path, and sees what its branch
  changed: commits and uncommitted edits. It looks and works the same as a pull request.
- Once Tree Glance knows a repository on GitHub, from a pull request or from a folder whose origin is there, its
  opening page is the picker: the repository's pull requests, branches, commits and tags, and its folders on this
  computer, which are the folders that were opened and their git worktrees. A click compares one with its usual
  other end, and any of them can be compared with a branch, a tag or a commit that the reader picks.
- A browser gives a page the name of a dropped folder, not its path, so the server has to find it. When
  more than one folder fits, the page asks which.
- A desktop browser, used with a trackpad or mouse and the keyboard.
- macOS, Windows, WSL and other Linux distributions. Installing has to work on all of them.

## Capabilities and Constraints

Kept from the tool as it is today:

- One Go binary that uses only the standard library. The client is plain TypeScript with no runtime
  dependencies: the map is drawn on a canvas and the rest is DOM.
- Tiles can be sized by lines changed, or by file size.
- A panel on the right with the filters and the list of changed files.
- Hiding a file or folder, and undoing that.
- Opening a file's diff on GitHub.
- A link remembers the view.

Decided for the redesign:

- The layout is made once. Zooming, panning and flying never rearrange it.
- Pinch, or scroll while holding Ctrl or Command, zooms about the pointer. Dragging pans. Arrow keys
  move to the next area in that direction, Enter goes in and Escape goes out.
- A click anywhere inside an area means that area. A file can be picked only once the reader is
  inside its folder.
- An area is labeled with its partial path, its number of files and its added and deleted lines.
- Zoom alone gives focus. Nothing outside the current area is dimmed.
- There is no guided walk and no list of areas to tick off.
- The right-hand panel lies over the map. Opening or closing it moves nothing: no tile, no label, not
  the camera. Hidden, it leaves one icon at the top right, which fades while the pointer is far.
- Finding files, the file-type buttons, the kinds of change, the list of changed files and the choice
  of colors live in the panel. There is no toolbar across the top.
- The map is always the whole repository, untouched files included. There is no switch for it: the
  owner asked to be able to zoom out to all of it every time. It opens on the part that changed, and
  one button goes between that and the whole repository.
- By lines changed, untouched files have no size of their own. They are drawn small, so that a large
  change keeps about two thirds of the map, and a change of a few files looks as small as it is.
- Zoom, the change or the whole repository, and keys are always at the bottom center, outside the panel.
- File types are buttons, not checkboxes.
- Dark and light themes.
- The reader chooses the pair of colors. GitHub's green and red is the default, because it is what
  people know. Blue and amber, and lime and violet, are the other two.
- A reader can tell a new file, an edited file, a deleted file, a moved file and an untouched file
  apart without relying on color alone.
- Colors keep one meaning each. No coloring by folder or by anything else.
- Pasting a pull request URL works for GitHub.com.
- An edited file is one color, from faint to full: its hue is the balance of lines added and deleted, and
  its strength how much of the file changed. New files have a still gloss. The file that is pointed at
  opens into what was left alone, added and deleted.
- In each folder, new files sit together and edited files sit together.
- In every folder, what changed comes first and the untouched rest sits together after it.
- One Find box takes the place of the Include and Exclude patterns. It finds changed files.
- The list of files follows the camera, and is ordered by most changed or by path.
- Tree Glance keeps running: `treeglance service install` starts it at every sign-in with what each system has for
  that. Starting it is one command, never a surprise.
- `treeglance serve`, the website for public pull requests, stays, with the same page.
- Find keeps every tile in place and fades the ones that do not match.
- Both kinds of change are compared on the reader's computer. A pull request is fetched with git into
  a folder of Tree Glance's own, which holds both versions of every changed file.
- Opening a file in a pull request shows its diff on GitHub, or an untouched file itself. In a local folder, which has no diff on
  GitHub, it opens the file in the reader's editor.
- When the map first opens, the panel may cover its right quarter.
- The picker and the map are separate pages. Back, at the top of the panel, returns to the picker, and arrows beside
  it go to the row above or below in the list the reader came from.
- What a thing is compared with is chosen for that thing alone, never for a whole list. The owner asked for that.
- Two commits that went separate ways are compared from where they split, as a pull request is, and the panel says
  how far the other has moved since. Conflicts are not shown.
- A repository's lists come from GitHub. A branch that was never pushed shows as its folder.
- A small map is drawn on a row only for what was opened before. Fetching one for every row would cost a download
  each.

Not decided:

- Whether an open map should follow a folder as it changes. Today the page is reloaded.
- GitHub Enterprise and other hosts.
- A repository with more than 100 branches: GitHub gives them by name, not by date, so some are missing from the
  list. A repository that is not on GitHub has no lists, only its folder.
- Where people download it. Today it is built from source; the `wtreef` package on npm is the original program, not this one.

## Brand Commitments

- The name is Tree Glance. It started as a fork of wtreef, and says so in `NOTICE.md`.
- The owner asked for these, and they are binding: a floating right-hand panel of frosted glass in
  a very dark gray that blurs the map behind it, with corners that are only slightly rounded; a
  light theme; and a display that is not busy.

## Evidence on Hand

- The running application and its tests.
- A design canvas with live mockups, kept outside this repository. It draws a private pull request
  of 2,334 files. That pull request's file names must never be copied into this repository, which
  is public.
- There are no users to quote and no measurements yet. Do not invent either.

## Product Principles

1. **The whole change, nothing missing.** If something is left out, hidden or cut short, the page
   says so.
2. **The map stays put.** Moving around, searching, and opening or closing the panel never move a file.
   Only a new window size, hiding files, or sizing tiles another way draws the map again.
3. **Glance first, then fly.** The first view has to give the impression. Everything else is for
   going closer.
4. **One meaning for each color.** Add a mark or a shape before adding a color.
5. **A stranger can read it.** If a control or a color needs explaining, it is not finished.

## Accessibility & Inclusion

- The kind of change is never shown by color alone.
- Each pair of colors is checked for how well it separates for colorblind readers. The default, green
  and red, is weak for red and green color blindness, so the order of the layers and the hatch on
  deleted files always back it up, and the blue and amber button says it is easier to tell apart.
- Everything the pointer can do on the map, the keyboard can do.
- Motion is replaced by a jump for readers who ask for reduced motion.
