---
version: 1
slug: "web-static-index-html"
primary_target: "web/static/index.html"
related_targets: ["web/src/view.ts"]
---

# The map and its panel

Scope: the main screen of Tree Glance (`web/static/index.html`, `web/src`), and the opening screen, where a pull request link or a local folder comes in. Visitor mode: Operate.

The reader is a developer looking at a large change on a desktop browser. The job is to get an impression of the whole change at a glance, then fly to what looks interesting. The design was approved as mockups on a design canvas outside this repository, and is built.

## Direction contract

THESIS: One fixed map fills the window; the reader glances, then flies over it. It refuses the diff viewer's usual shell: a toolbar across the top, a sidebar column that takes the map's space, and a treemap that rearranges on every click.

OWN-WORLD: A very dark, slightly cool gray ground, and a light twin. Each tile is one color, from faint to full, between added green and deleted red, in GitHub's own colors by default; new files have a still gloss, deleted ones a hatch, moved ones a dashed outline, and the tile pointed at opens into its parts. Chrome has no hue of its own, because the reader chooses the data pair; pressed and selected states are the inverse of the ground. Frosted glass with 8px corners, a hairline edge and an offset soft shadow; it stays a very dark gray over any tile color. Corners are 8px on glass, 4px on controls and 2px on tiles. Errors are a heavier border and a warning sign, never a hue. The system sans in three sizes with tabular numerals: Tree Glance is one binary with no dependencies that must work offline on four systems, so it ships no font and uses each system's own. Mono only for paths and links typed as input. Icons drawn at one 1.5px stroke.

STORY: The reader sees the whole change, tells new, edited, deleted and moved files apart by how each tile is filled, flies to an area, and opens a diff.

FIRST VIEWPORT: The map fills the window, edge to edge. A 320px glass panel lies over it, 12px inside the right edge at full height: the change and its totals, Find, the kinds of change (which are also the legend), file types, the files in view, and display choices at the foot. A where-you-are pill appears top left only inside an area. Zoom and keys are always at the bottom center. Hiding the panel moves nothing and leaves one icon at the top right, which fades while the pointer is far. The primary action is on the map itself: click an area.

SIGNATURE: The flight. Zoom and pan are one 320ms move with a quartic ease-out, and the file list follows the camera.

FORM: Pinned by the owner's words, so no roll was run and there is no seed key: "idea A with a map stays still and you fly over it"; "a kind of a glass morphism overlay with small, like slightly rounded rectangle, but not very much ... blur the background ... a very dark gray"; "we also need a light mode"; "I do like your blue-amber, but I think people are gonna wanna be able to choose"; later, "make the default color the regular GitHub colors" and "just overlays, does not affect any placements of anything".

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Unresolved

- Whether an open map should follow a folder as it changes.
