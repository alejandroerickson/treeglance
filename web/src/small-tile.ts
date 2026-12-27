// A file's tile at 12px, for the list, the tooltip and the chips, where it is
// the legend of the map. Its color is the map's own (fill.ts); style.css adds
// the gloss, the hatch and the dashed outline.

import { element } from "./dom.ts";
import { editFill, fileFill } from "./fill.ts";
import { FileKind, type MapFile } from "./files.ts";
import type { Look } from "./look.ts";

function tile(kind: FileKind, color: string): HTMLElement {
  const created = element("span", `tile is-${kind}`);
  // CSSOM, not a style attribute: the CSP forbids inline styles but allows this.
  created.style.backgroundColor = color;
  created.setAttribute("aria-hidden", "true");
  return created;
}

export function smallTile(look: Look, file: MapFile): HTMLElement {
  return tile(file.kind, fileFill(look, file));
}

/** From a file that lost most of its lines to one that gained most of them, by way of small edits and an even one. */
const EDITS: ReadonlyArray<readonly [additions: number, deletions: number, share: number]> = [
  [0, 1, 1],
  [0, 1, 0.1],
  [1, 1, 1],
  [1, 0, 0.1],
  [1, 0, 1],
];

/** What the tiles of a kind look like. Edited files have a color each, so they get a strip of them. */
export function kindTile(look: Look, kind: FileKind): HTMLElement {
  if (kind === FileKind.new) return tile(kind, look.add);
  if (kind === FileKind.deleted) return tile(kind, look.del);
  if (kind === FileKind.moved) return tile(kind, look.same);
  if (kind === FileKind.untouched) return tile(kind, look.still);
  const strip = element("span", "tile-strip");
  strip.setAttribute("aria-hidden", "true");
  strip.append(...EDITS.map(([additions, deletions, share]) => tile(kind, editFill(look, additions, deletions, share))));
  return strip;
}
