---
name: Tree Glance
description: A change drawn as one fixed map of its files, with gray chrome and two data colors the reader chooses.
colors:
  # Dark theme, neutrals. Dark is the default theme.
  dark-ground: "#0e0f12"
  dark-glass: "rgba(24,25,30,.78)"
  dark-edge: "rgba(255,255,255,.10)"
  dark-shine: "rgba(255,255,255,.07)"
  dark-fg: "#ececef"
  dark-fg2: "#aeb1bb"
  dark-fg3: "#9a9da8"
  dark-line: "rgba(255,255,255,.11)"
  dark-hover: "rgba(255,255,255,.07)"
  dark-press: "rgba(255,255,255,.13)"
  dark-same: "#3e414c"
  dark-still: "#23252c"
  dark-plate: "rgba(14,15,18,.88)"
  # Light theme, neutrals.
  light-ground: "#eceef2"
  light-glass: "rgba(250,250,252,.78)"
  light-edge: "rgba(16,18,24,.11)"
  light-shine: "rgba(255,255,255,.75)"
  light-fg: "#14161b"
  light-fg2: "#4a4e59"
  light-fg3: "#555964"
  light-line: "rgba(16,18,24,.13)"
  light-hover: "rgba(16,18,24,.06)"
  light-press: "rgba(16,18,24,.11)"
  light-same: "#b7bbc5"
  light-still: "#d9dce2"
  light-plate: "rgba(247,248,250,.84)"
  # Labels drawn on a colored tile: whichever of these two contrasts more with the tile.
  tile-ink-dark: "#0b0c0f"
  tile-ink-light: "#ffffff"
  # Data pair 1, GitHub's green and red (the default). add = lines added, del = lines deleted.
  dark-add: "#238636"
  dark-del: "#da3633"
  dark-add-text: "#3fb950"
  dark-del-text: "#f85149"
  light-add: "#1f883d"
  light-del: "#cf222e"
  light-add-text: "#166b2e"
  light-del-text: "#b91c27"
  # Data pair 2, blue and amber.
  dark-add-blue-amber: "#4f86cc"
  dark-del-blue-amber: "#d08a4a"
  dark-add-text-blue-amber: "#84a9da"
  dark-del-text-blue-amber: "#dbac85"
  light-add-blue-amber: "#3a72ba"
  light-del-blue-amber: "#c2752b"
  light-add-text-blue-amber: "#2f5586"
  light-del-text-blue-amber: "#89572d"
  # Data pair 3, lime and violet.
  dark-add-lime-violet: "#8cab45"
  dark-del-lime-violet: "#8a7fd6"
  dark-add-text-lime-violet: "#abc283"
  dark-del-text-lime-violet: "#a9a4e0"
  light-add-lime-violet: "#6f9330"
  light-del-lime-violet: "#7565c9"
  light-add-text-lime-violet: "#516a2f"
  light-del-text-lime-violet: "#554c90"
  # The mark's own blue and amber, from the outside in. They are the brand, not data.
  dark-mark-disc: "#6f9bff"
  dark-mark-ring: "#3a5cc0"
  dark-mark-dot: "#ffb534"
  light-mark-disc: "#2450d8"
  light-mark-ring: "#8fadf7"
  light-mark-dot: "#f29a0c"
  # The mark on a ground it cannot know, such as a browser's tab.
  any-mark-disc: "#4a79f2"
  any-mark-ring: "#c3d3fd"
  any-mark-dot: "#f7a31a"
typography:
  page-title:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif'
    fontSize: "26px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.015em"
  title:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif'
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.005em"
  body:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif'
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.45
    fontFeature: '"tnum"'
  label:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif'
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.45
    fontFeature: '"tnum"'
  label-strong:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif'
    fontSize: "12px"
    fontWeight: 600
    lineHeight: 1.45
    fontFeature: '"tnum"'
  mono:
    fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace'
    fontSize: "0.94em"
    fontWeight: 400
rounded:
  tile: "2px"
  control: "4px"
  glass: "8px"
spacing:
  hair: "2px"
  chip-gap: "6px"
  row-gap: "8px"
  float-inset: "12px"
  panel-pad: "14px"
components:
  panel:
    backgroundColor: "{colors.dark-glass}"
    textColor: "{colors.dark-fg}"
    rounded: "{rounded.glass}"
    width: "320px"
    padding: "3px 14px 14px"
  glass-bar:
    backgroundColor: "{colors.dark-glass}"
    textColor: "{colors.dark-fg2}"
    typography: "{typography.label}"
    rounded: "{rounded.glass}"
    height: "34px"
  tooltip:
    backgroundColor: "{colors.dark-glass}"
    textColor: "{colors.dark-fg2}"
    typography: "{typography.label}"
    rounded: "{rounded.glass}"
    padding: "8px 10px"
  button:
    backgroundColor: "transparent"
    textColor: "{colors.dark-fg}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    height: "28px"
    padding: "0 10px"
  button-hover:
    backgroundColor: "{colors.dark-hover}"
  button-active:
    backgroundColor: "{colors.dark-press}"
  button-primary:
    backgroundColor: "{colors.dark-fg}"
    textColor: "{colors.dark-ground}"
    rounded: "{rounded.control}"
    height: "28px"
    padding: "0 10px"
  button-icon:
    backgroundColor: "transparent"
    textColor: "{colors.dark-fg2}"
    rounded: "{rounded.control}"
    width: "28px"
    height: "28px"
  chip:
    backgroundColor: "transparent"
    textColor: "{colors.dark-fg}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    height: "24px"
    padding: "0 8px"
  chip-hover:
    backgroundColor: "{colors.dark-hover}"
  chip-pressed:
    backgroundColor: "{colors.dark-fg}"
    textColor: "{colors.dark-ground}"
  seg-option:
    backgroundColor: "transparent"
    textColor: "{colors.dark-fg2}"
    typography: "{typography.label}"
    rounded: "{rounded.tile}"
    height: "22px"
    padding: "0 8px"
  seg-option-pressed:
    backgroundColor: "{colors.dark-fg}"
    textColor: "{colors.dark-ground}"
  field:
    backgroundColor: "{colors.dark-hover}"
    textColor: "{colors.dark-fg}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    height: "32px"
    padding: "0 8px 0 10px"
  kbd:
    backgroundColor: "transparent"
    textColor: "{colors.dark-fg2}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    height: "18px"
    padding: "0 4px"
  row:
    backgroundColor: "transparent"
    textColor: "{colors.dark-fg}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    height: "26px"
    padding: "0 8px"
  row-hover:
    backgroundColor: "{colors.dark-hover}"
  row-selected:
    backgroundColor: "{colors.dark-press}"
  tile-mini:
    backgroundColor: "{colors.dark-same}"
    rounded: "{rounded.tile}"
    size: "12px"
  area-label:
    backgroundColor: "{colors.dark-plate}"
    textColor: "{colors.dark-fg}"
    typography: "{typography.label-strong}"
    rounded: "{rounded.control}"
---

# Design System: Tree Glance

## Overview

**Creative North Star: "The Map That Stays Put"**

Tree Glance draws a change as one map of its files. The map is laid out once and fills the window. Everything the reader does afterwards moves a camera over it. What floats over the map never moves it, so a file is where it was last seen. The design exists to keep that map readable at a glance: the data is the only thing with color, and everything around it is gray.

The chrome is quiet on purpose. Buttons, chips, focus rings, selection and errors use only the ground color, the text color and the grays between them. The reader chooses which two colors mean "lines added" and "lines deleted", so the chrome cannot have a hue of its own without clashing with one of the pairs. What floats over the map (the panel, the controls, the where-you-are pill, the tooltip) is frosted glass, so the map still shows through it, blurred and darkened.

There are two themes, dark and light, with the same rules and different values. Dark is the default. The type is each operating system's own sans, because Tree Glance is one binary with no dependencies that has to work offline on four operating systems, so it ships no font.

**Key Characteristics:**
- One fixed map, edge to edge. Moving is a camera flight, never a new layout.
- Two data colors and gray. Each color has one meaning.
- Chrome has no hue. A toggled-on control is the inverse of the ground.
- The kind of change is shown by a gloss, a hatch or a dashed outline on top of the color, never by color alone.
- Frosted glass only where something floats over the map.
- The system sans in three sizes on the working screen, with tabular numerals.
- Corners are small: 8px on glass, 4px on controls, 2px on tiles.

## Colors

Gray everywhere, and one pair of data colors that the reader picks.

### Primary

The data pair. The first color means lines added, the second means lines deleted. There are three pairs, each with a dark and a light value.

- **Green and red** (`dark-add`, `dark-del`, `light-add`, `light-del`): the default pair, because it is what readers know from GitHub. The fills are GitHub's `bgColor-success-emphasis` and `bgColor-danger-emphasis`, and the numbers its `fgColor-success` and `fgColor-danger`; the light numbers are darker than GitHub's, which are for white: here tiles show through behind them. It is weak for red and green color blindness: about 6.3 delta E for deuteranopia in dark and 3.6 in light, where 8 is comfortable. So the gloss on new files, the hatch on deleted ones and the fixed order of an opened tile (added above deleted) must always be there, and the blue and amber button says that it is easier with color blindness.
- **Blue and amber** (`*-blue-amber`): colorblind readers can tell the two apart in both themes.
- **Lime and violet** (`*-lime-violet`): clear with red and green color blindness in both themes. It is weaker with the rare blue and yellow kind.
- **Text twins** (`*-add-text`, `*-del-text`): a number written in a data color (such as +1,204 or −88) never uses the tile color itself. Green and red use GitHub's own text colors, darkened in the light theme. The other pairs use a twin mixed toward the text color in OKLab: 34 percent in the dark theme (lighter), 30 percent in the light theme (darker). Every twin reaches at least 4.5:1 on the bare ground and on an area's plate over any tile.

### Neutral

Each name exists once per theme (`dark-…` and `light-…`).

- **Ground** (`ground`): the page and the gaps between tiles. A very dark, slightly cool gray; the light twin is a cool pale gray.
- **Text** (`fg`, `fg2`, `fg3`): main text; second lines, counts and group headings; placeholders and the folder part of a path.
- **Left alone** (`same`): a moved file with no edits, and the part of an opened tile that did not change.
- **Faint** and **even**: what an edited file's color is mixed from. Faint is near the ground (`#1b1d23` in dark, `#ffffff` in light) and is where a color fades to when little of the file changed. Even is a gray (`#9c9b9e`, `#85848a`) for as many lines added as deleted.
- **Untouched file** (`still`): a file with no change at all. It is the closest to the ground of all fills, so that the repository around a change stays in the background.
- **Glass** (`glass`), **edge** (`edge`), **shine** (`shine`): the fill of a floating surface at 78 percent, its hairline border, and the 1px highlight along its top inside edge.
- **Line** (`line`): borders of controls and dividers inside the panel.
- **Hover** (`hover`) and **press** (`press`): tints of the text color, laid over whatever is below. Hover is also the fill of a text field. Press is also the fill of the selected row in the file list.
- **Plate** (`plate`): the patch behind an area's label on the map, near the ground color at 88 percent in the dark theme and 84 in the light one.
- **Tile ink** (`tile-ink-dark`, `tile-ink-light`): a file name written on a colored tile uses whichever of the two contrasts more with that tile. It reaches at least 4.4:1 in every pair and theme, and it is never made fainter.

### Named Rules

**The One Meaning Rule.** Two data colors and gray. Each color means one thing: lines added, or lines deleted. An edited file is a mix of the two that never leaves the line between them: gray is as much of one as of the other. Nothing is colored by folder, file type or anything else. When a new distinction is needed, add a mark or a shape before a third color.

**The No Hue In Chrome Rule.** Buttons, chips, focus, selection and errors use only the ground, the text color and the grays. A data color appears in chrome only where it is data: a small tile, a count of lines, a color swatch for choosing the pair.

**The Mark's Own Colors.** The mark is the rings of a tree, which are also an eye glancing aside: a blue disc, a ring and an amber dot (`*-mark-disc`, `*-mark-ring`, `*-mark-dot`). It is blue and amber in both themes, whatever pair the reader chose for the map. It is the one hue in the chrome that is not data, and nothing else takes its colors: no button, link, focus ring or accent. The app's icon is the same drawing on navy.

**The Inverse Rule.** A control that is toggled on, and the primary button, are the inverse of the ground: text color as the fill, ground color as the text. A selected row in the file list is the press tint, and a selected tile on the map is a ring in the text color.

**The Twin Rule.** Text in a data color always uses the text twin, never the tile color. The tile colors are for filling tiles.

## Typography

**Display Font:** none shipped. The system sans (`-apple-system`, `BlinkMacSystemFont`, `Segoe UI Variable Text`, `Segoe UI`, `system-ui`).
**Body Font:** the same system sans.
**Label/Mono Font:** the system mono (`ui-monospace`, `SF Mono`, Menlo, Consolas), at 0.94em.

**Character:** Plain and native. Tree Glance is one binary with no dependencies, runs offline and installs on four operating systems, so it ships no font file and looks like the system it runs on.

### Hierarchy

- **Page title** (600, 26px, 1.2): the heading of a page that has no map, such as the page where a pull request link is pasted. It never appears on the working screen.
- **Title** (600, 15px, 1.3): the title of the change at the top of the panel, clamped to two lines. Also the wordmark.
- **Body** (400, 13px, 1.45): controls and running text. Explanatory text is kept to about 56 to 68 characters a line.
- **Label** (400, 12px): lists, counts, chips, keys, tooltips, the where-you-are pill and second lines. In the second text color unless it is the main thing in its row.
- **Label, strong** (600, 12px): group headings in the panel (in the second text color), area labels on the map, and totals. A file name on a tile is 12px at weight 500.
- **Mono** (400, 0.94em): only a link or a path typed as input, such as `owner/repo#123`, or a command the reader should type.

### Named Rules

**The Three Sizes Rule.** The working screen uses 15, 13 and 12 pixels and nothing else. Importance is shown with weight 600 and with the three text colors, not with a fourth size.

**The Lined-Up Numbers Rule.** All text uses tabular numerals (`font-variant-numeric: tabular-nums`), so counts line up down a list and do not jitter while the list follows the camera.

**The Mono Is Input Rule.** Mono marks something the reader types or pastes. File names in lists, labels and tooltips are in the sans.

## Layout

The map is laid out in the whole window, 12px inside its edges. The chrome floats over it and takes no space from it.

- **Panel:** 320px wide, 12px inside the top, right and bottom edges, full height. It covers the map. The reader can drag the map 332px to the left, also before zooming in, to see what is under it, or hide it with its icon or **P**.
- **Panel order, top to bottom:** Back, and the row above and below in the list the reader came from; where the change comes from, its title and its totals; what it is compared with, and Change; Find; the kinds of change (these chips are also the legend); file types; the files in the area the camera is in; then, at the foot, what sizes the tiles, the colors and the theme. Chips, swatches and the theme have no visible heading, only an accessible name.
- **The panel's icon:** one 34px button, 12px from the top right, for both hiding and showing. It never moves. With the panel hidden it is the only thing left there, on its own piece of glass. It is at 50 percent opacity while the pointer is more than 240px away and solid within 80px. It is always solid on touch screens and when it has the keyboard focus. A 6px dot on it says that a search, a filter or hidden files are changing the map while the panel is hidden.
- **Controls:** zoom out, zoom in, one button that goes to the whole change and from there to the whole repository, and keys, in a 34px glass bar at the bottom center of the window. It is not part of the panel and does not move when the panel comes or goes. The keys popover opens above it.
- **Where-you-are pill:** 34px high, 12px from the top left. It appears only once the reader is inside an area. Area labels on the map move out of its way.
- **The camera and the panel:** flying into an area lands it in the space left of an open panel, so the panel does not cover what the reader asked for. Opening or closing the panel does not move the camera.
- **Under 900px wide** the panel starts hidden, and opens above the controls. Pages without a map go to one column.
- **Inside the panel:** 14px side padding, 14px between sections, 6px between chips, 8px between the parts of a row. Sections of the list and the foot are divided by a 1px line.
- **On the map:** tiles are separated by a gap of at most 1px, and areas by a gap of at most 2px, both in the ground color. A file label is drawn only when its tile is at least 40 by 20px, an area label only at 52 by 28px. A file name is written whole, or without the start its neighbors share, or without its ending; a stump of a few letters is left out. Outside the current area only files covering at least 1.2 percent of the window are named, without counts, so a small change can be read from where it opens.
- **Pages without a map** use the bare ground, with no glass. The opening page of somebody new is a single column up to 720px wide.
- **The picker** is the opening page of somebody who has a repository, a folder or a GitHub login. A rail 264px wide on the left; a column up to 860px wide on the right with the box, a page title and one list. Where the reader is, is in the address. Under 900px the rail lies above the list.
  - **The rail**, top to bottom: Recent; For you, with how many pull requests wait; the seven repositories used most recently, each with its name first and its owner under it, and the lists of the chosen one (Pull requests, Branches, Commits, Tags, Folders, each with its count, Folders also at none); "All N repositories" when there are more than seven; **Add a repository**; "On this computer", the folders that are on no repository on GitHub, with the lists that git has for them; and at the foot, whose GitHub login this is, as a button that opens a menu. The menu holds the theme, and is where anything else about the reader goes.
  - **Taking a repository off:** a row's `×` shows while the row is pointed at or has the focus. The repository leaves the rail, what was fetched of it is freed, and the changes of it that were opened stay in Recent, where each can be taken off by itself. Using it again puts it back. The rail is the repositories in use, not a list to keep in order.
  - **The box has one rule.** A link, a change's name (`owner/repo#123`) or a folder's path goes there. Anything else finds in the list that is shown, by whether every word is somewhere in a row's two lines, and Show opens the first row. Words that find nothing say so under the box. `owner/repo` is written as a branch is, so it finds in the list too, and Show goes to the repository of that name when the list has nothing called so, which the list then says. No other grammar: nothing works only when asked the right way.
  - **A name that GitHub does not know** changes nothing: the notice is under the box, the name stays in the box, the page stays where it was, nothing is added to the rail, and there is nothing to try again. Names are exact; no near matches are offered.
  - **Pull requests** start with the open ones. Beside the title: buttons for the reader's own and for the ones that ask for the reader's review (each only when there are some), then Open, Merged, Closed, All. A row's second line names its author first.
  - **Where a list stops:** a list that holds less than GitHub has says so under its rows, in one sentence: "These are the 50 most recently updated of 148 open pull requests." With words in the box it says how many were found, among what. It says "most recent", never "last", which can mean the oldest. It does not offer to search the rest: Tree Glance is for what is current.
  - **Add a repository** lists the reader's own repositories on GitHub, the one pushed to most recently first, as plain rows that say Private, Fork or Archived before GitHub's description, with the open pull requests and how many ask for the reader's review at the row's end, and a mark on the ones that are in the rail. With more than one owner, a control beside the title shows one owner's. A click goes to that repository's pull requests. Somebody who is logged in and has no repository yet starts on this list. It has no link to GitHub's own pages.
  - **For you** has two parts, "Asks for your review" and "Yours, open", each row naming its repository.
  - **A list with nothing in it** that the reader can fill says how, with the way to do it: Folders at none has "Choose a folder".
- **The picker and the map are two pages.** Nothing of the picker lies over a map. Back on the map returns to the picker as it was left, with the row that was opened marked.
- **What a thing is compared with is chosen for that thing alone**, on its row (Compare with…, shown when the row is pointed at or has the focus) or on the map (Change). No control sets it for a whole list. While it is being chosen the page says for what, only branches, tags and commits can be picked, and the rows are plain: no small map, no counts.

## Elevation & Depth

There are two levels: the ground with the map on it, and glass floating above it. Nothing else casts a shadow. Controls inside the panel are flat and are told apart by a 1px line or a tint.

Glass is a 78 percent fill with a backdrop filter that blurs, desaturates and (in the dark theme) darkens the map behind it, so the glass stays a very dark gray over any tile color. In the light theme it brightens instead.

- **Dark glass:** `rgba(24,25,30,.78)` with `backdrop-filter: blur(24px) saturate(.55) brightness(.6)`.
- **Light glass:** `rgba(250,250,252,.78)` with `backdrop-filter: blur(24px) saturate(.45) brightness(1.08)`.

### Shadow Vocabulary

- **Glass, dark** (`box-shadow: inset 0 1px 0 rgba(255,255,255,.07), 0 18px 48px -14px rgba(0,0,0,.72), 0 2px 8px rgba(0,0,0,.36)`): every floating surface in the dark theme.
- **Glass, light** (`box-shadow: inset 0 1px 0 rgba(255,255,255,.75), 0 18px 44px -16px rgba(30,34,48,.38), 0 2px 6px rgba(30,34,48,.10)`): the same in the light theme.

### Named Rules

**The Overlay Rule.** What floats over the map never changes the map. Opening or closing it moves no tile, no label and not the camera: the map's picture is the same, pixel for pixel.

**The Glass Floats Over The Map Rule.** Glass is used only where something floats over the map: the panel, its icon when the panel is hidden, the controls, the where-you-are pill, the keys popover, the tooltip, the menu of a tile and the message after hiding or copying. A page with no map behind it has no glass.

**The Blurred, Never Clear Rule.** Glass always has its backdrop filter. A see-through surface without the blur lets tile colors show through and makes the text on it unreadable.

## Shapes

Corners are only slightly rounded, in three steps, and the step says what the thing is.

- **Glass** (8px): every floating surface.
- **Controls, rows and labels** (4px): buttons, chips, fields, the segmented control's frame, keys, list rows, color swatches, area labels and notices.
- **Tiles** (2px): file tiles on the map, the small tiles in the panel, and the options inside a segmented control.

Borders are 1px in the line color. The only heavier strokes are the 2px focus ring, the 2px error border and the ring around the selected tile. Icons are one family: 16px, a 1.5px stroke with round ends and joins, no fill, in the color of the text beside them.

## Components

Small, flat and gray, so the map stays the loudest thing on the screen.

### The map

The map is drawn on a canvas. Its layout is made once; a hover or selection only draws a ring, and opens the tile it is on when that was edited.

- **The repository around the change:** what changed starts at the top left of every folder, and what did not is laid out together after it, so gray never comes between two changes. By lines changed, a large change keeps about 65 percent of the map, and one of 5 files half of that; a repository of any size shares the rest, with files sized by the square root of their size. The map opens where the changed files fill the window, or on all of it when they are spread out.
- **Areas and labels:** an area is a folder. Its label sits top left on a plate (4px corners) with the partial path, the number of files, and the added and deleted lines written in the text twins. The folder part of the path is in the second text color and the last part in the main one. When a folder has untouched files too, its count reads "12 changed" instead of "12 files". An untouched folder has only its name, in the third text color with no plate, and is drawn as one block until its files have about 16 square pixels each.
- **Hover:** a 1.25px ring in the text color at 75 percent, over a 3.5px ring in the ground color.
- **Selected:** a 2px ring in the text color over a 5px ring in the ground color.
- **Filtered:** tiles that do not match the search or the chips drop to 13 percent opacity. Nothing else is ever dimmed.
- **The flight:** every move between areas is one camera move of 320ms with a quartic ease-out (fast at first, slow to land). Zoom and pan happen together in that one move. With reduced motion, or when the page is hidden, the camera jumps.

### Tiles: how a file is filled

A tile is one color, from faint to full. Three colors on every tile were tried first and made a map of a large change noisy.

- **New:** the added color with a still gloss: darker toward the bottom, and a 1px light along its top edge once it is 16px. Where names on it are dark (lime) the gloss lightens the top instead, so names always stay readable. Under 7px it is flat.
- **Edited:** one flat color. Its hue goes from the deleted color, through gray, to the added color, by the balance of the two: gray within 12 percent of even, then 60, 85 and 100 percent of the hue from 12, 40 and 70 percent. Its strength says how much of the file changed: 62, 74, 87 and 100 percent of the way from faint, stepping at 15, 40 and 90 percent of the file. So an edit is never quite the color of a new or deleted file unless all of it changed, and then it still has no gloss and no hatch.
- **Deleted:** the deleted color, with a diagonal hatch in the ground color at 42 percent. The hatch is drawn when the tile is at least 5px. A label on a deleted tile sits on a clear patch of the deleted color.
- **Moved:** the left-alone gray, or the color of its edits, with a 1px dashed outline (3px dashes) set 2.5px inside the tile at 70 percent. Drawn when the tile is at least 12px.
- **Untouched:** the untouched-file gray, flat.
- **Opened:** the edited tile that is pointed at or chosen shows its parts, from top to bottom: left alone, added, deleted. Each is as tall as its true share of the file, and never thinner than 2px. The ring goes 3px outside the tile, so that all three can be seen. A name that runs over two parts is written in the ink that suits each.
- **Together:** in every folder that holds files of more than one kind, or files beside folders, the files of each kind sit together in a group of their own, called after the folder ("src/new files"). It keeps new files from making a checkerboard with edited ones.
- **Small tile:** the same fill at 12 by 12px, used in chips, list rows and the tooltip. It is the legend. The Edited chip has a strip of five instead: all deleted, a little deleted, as much added as deleted, a little added, all added.

### Buttons

- **Shape:** 4px corners, 28px high, 10px side padding, 6px between icon and text.
- **Default:** transparent, 1px line border, main text color.
- **Primary:** the inverse of the ground, weight 600. Hover drops it to 90 percent opacity, press to 80.
- **Icon button:** 28 by 28px, no visible border, second text color; main text color on hover.
- **Hover / press:** the hover tint, then the press tint, over 120ms.
- **Focus:** a 2px outline in the text color, 2px away. The same on every focusable thing. The map has the focus from the start, so its outline (3px inside the window) shows only once the reader uses the keys, and only while no file is chosen: a chosen file has its own ring.
- **Disabled:** 45 percent opacity.

### Chips

File types and kinds of change are buttons, not checkboxes.

- **Style:** 24px high, 4px corners, 1px line border, 12px text, with a count in the third text color. Kind chips start with a small tile.
- **Pressed:** the inverse of the ground. The count keeps the same color at 72 percent.
- **More:** the five most common file types are shown, then a borderless chip with the number left.
- **Hover:** pointing at a chip, when no filter is on, previews that filter on the map.

### Segmented control

- **Style:** a 1px line frame with 4px corners and 1px of padding; options are 22px high with 2px corners, 12px text in the second text color.
- **Chosen option:** the inverse of the ground.

### Inputs / Fields

- **Style:** 32px high, 4px corners, 1px line border, the hover tint as fill, an icon on the left in the second text color.
- **Focus:** the border becomes the text color.
- **Error:** a 2px border in the text color, with a warning icon and a message beside the field that says what is wrong and how to fix it. Never a hue.
- **Mono:** only when the field takes a link or a path.

### File rows

- **Style:** 26px high, 4px corners, 12px text: a small tile, the file name, the folder in the third text color (only the part below the area in the heading, cut from the left so its end stays visible), then the added and deleted counts in the text twins.
- **Hover:** the hover tint. Pointing at a row also rings its tile on the map.
- **Selected:** the press tint, and a button appears in the row: Diff in a pull request, which opens the file's diff on GitHub, or Open in a local folder, which opens the file in the reader's editor.

### Keys

A key is 18px high with at least 18px width, a 1px line border and 4px corners, 12px in the second text color.

### Glass surfaces

- **Panel:** 320px wide, 8px corners. It slides in and out over 220ms (`cubic-bezier(.16,1,.3,1)`) while fading over 180ms. With reduced motion it does not animate. The list takes the room that is left and scrolls by itself; in a window too short for that the whole panel scrolls.
- **Pill and controls:** 34px high, 12px text.
- **Tooltip:** 8px by 10px padding, at most 380px wide: a small tile and the path in the main text color, what happened in the second (for an edited file, about how much of it), and what a click will do in the third. It never lies on the file it is about: it goes 8px below the tile, or else above it, and only at the pointer when the tile fills the window. For a folder it is at the pointer. It never lies over the panel either, unless the window is too narrow for both.
- **Menu:** on a right click, a long press or the menu key: the tile's path, then 28px rows (40px for a finger) with what can be done: go in or open it, hide it, copy its path. The row under the pointer or the keys has the press tint.
- **Message:** 34px high, above the controls, for six seconds: what was hidden, with Undo, or why something did not work.

### Dropping a folder

A folder can be dropped anywhere, on the opening page or on a map. While it is dragged over the window, the page is covered with the ground color at 88 percent and a 14px blur, with a 2px outline in the text color 12px inside the edges and one sentence in the middle at the page-title size. This cover is not glass: it hides the page rather than floating on it.

### Notices and progress

- **Message:** an icon, a strong first sentence that says what happened, and one more that says what to do. No box around it. Gray, like every message.
- **Progress:** a 4px bar, press tint as the track and the text color as the value. A step in progress shows a 16px ring that turns once every 0.9s; with reduced motion it stays still.

## Words

- Say each thing once. If the heading, the control or the row beside it already says it, leave it out.
- Name a button by what it does: Show, Cancel, Try again, Clear.
- The same words everywhere: *go in* and *go out*, *the whole change* (everything that changed), *the whole repository*, *lines added* and *lines deleted*, *new*, *edited*, *deleted*, *moved*, *untouched*.
- An error says what is wrong in its first sentence and what to do in its second.
- A pull request, a comparison and a local folder use the same screen and the same words. Only the first two lines differ: `owner/repo #123` and its title, `owner/repo` and the branch, tag or commit, or the folder and its branch.
- What a change is compared with is one line under the totals: *Compared with main*. Two that went separate ways are compared from where they split, and the line says so and how far the other has moved: *Since it split from main. main has 41 newer commits.*
- *Back* goes to the picker. *Change* is for what a thing is compared with, *Compare with…* starts it from a row.

## Do's and Don'ts

### Do:
- **Do** keep the map's layout fixed. Zooming, panning, flying and filtering never rearrange the tiles. The map is laid out again only when its shape or contents change: the window is resized, files are hidden, or the size mode is switched.
- **Do** show the kind of change by more than color: the gloss for new, the hatch for deleted, the dashed outline for moved.
- **Do** keep added above deleted in an opened tile, in every pair and theme.
- **Do** write numbers in a data color with the text twin.
- **Do** make a toggled-on control the inverse of the ground, and give every focusable thing the 2px outline in the text color.
- **Do** use the three corner sizes by role: 8px glass, 4px controls, rows and labels, 2px tiles.
- **Do** use the system sans at 15, 13 and 12 pixels with tabular numerals on the working screen.
- **Do** replace every movement with a jump when the reader asks for reduced motion.
- **Do** check any new or changed data pair for colorblind separation in both themes before it ships. A pair that is weak there, as green and red is, needs the gloss and the hatch, and a button that names an easier pair.

### Don't:
- **Don't** give chrome a hue. An error is a 2px border in the text color and a warning icon, never red.
- **Don't** split every tile into parts. Only the one that a reader points at or chose opens.
- **Don't** animate the gloss, or put it on anything but a new file.
- **Don't** add a third data color, or color anything by folder or file type.
- **Don't** let the panel, its icon or the controls push the map, its labels or each other around.
- **Don't** use glass on a page that has no map behind it, and don't use it without its blur.
- **Don't** ship or load a font. No web fonts, no font files in the binary.
- **Don't** use mono for file names in lists and labels. Mono is for what the reader types.
- **Don't** add a fourth type size to the working screen.
- **Don't** put a shadow on anything that is not glass.
- **Don't** use the tile colors for text. They are not checked for small text on glass.
