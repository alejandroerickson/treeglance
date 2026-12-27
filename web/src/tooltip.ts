// What a tile is, beside it: its path, what happened to it, and what a click
// does. It never lies on the tile it is about.

import type { Rect } from "./camera.ts";
import { append, element } from "./dom.ts";
import { changedShare } from "./fill.ts";
import { changedLines, FileKind, KIND_LABELS, LeafKind, type MapFile } from "./files.ts";
import { formatAdditions, formatBytes, formatCount, formatDeletions, plural } from "./format.ts";
import type { Look } from "./look.ts";
import type { MapNode } from "./map-tree.ts";
import type { Size } from "./placement.ts";
import { smallTile } from "./small-tile.ts";

const EDGE_PX = 8;
const TILE_GAP_PX = 8;
const POINTER_BELOW_PX = 18;
const POINTER_ABOVE_PX = 12;

export interface Tooltip {
  readonly root: HTMLElement;
  /** It stays within the first `widthMax` pixels of the window; the panel is beyond them. */
  readonly show: (node: MapNode, tile: Rect, pointer: { readonly x: number; readonly y: number }, look: Look, isByBytes: boolean, next: string, widthMax: number) => void;
  readonly hide: () => void;
}

/** What happened to a file, in a few words. */
export function describeFile(file: MapFile): string {
  if (file.kind === FileKind.edited) return `Edited${shareText(file)}`;
  if (file.kind === FileKind.moved) {
    const from = file.movedFrom === "" ? "Moved" : `Moved from ${file.movedFrom}`;
    return changedLines(file) === 0 ? from : `${from}, and edited${shareText(file)}`;
  }
  if (file.kind === FileKind.untouched && file.leaf !== LeafKind.file) return `${plural(file.files, "untouched file", "untouched files")}`;
  return KIND_LABELS[file.kind];
}

function shareText(file: MapFile): string {
  if (changedLines(file) === 0) return ", with no lines to count";
  const percent = Math.round(changedShare(file) * 100);
  return `, about ${percent < 1 ? "1" : percent}% of the file`;
}

/** How many files are in a folder or a group, and how many of them changed. */
export function describeFolder(node: MapNode): string {
  if (node.changedFiles === 0) return plural(node.files, "untouched file", "untouched files");
  if (node.changedFiles === node.files) return plural(node.files, "changed file", "changed files");
  return `${formatCount(node.changedFiles)} of ${plural(node.files, "file", "files")} changed`;
}

/** The name of a folder, a group or a file, in full. */
export function nodeTitle(node: MapNode): string {
  if (node.file !== null) {
    if (node.file.leaf === LeafKind.rest) return node.path === "" ? "The other files" : `The other files in ${node.path}/`;
    return node.file.leaf === LeafKind.folder ? `${node.path}/` : node.path;
  }
  if (node.group === null) return node.path === "" ? "The whole repository" : `${node.path}/`;
  const kind = KIND_LABELS[node.group].toLowerCase();
  return node.path === "" ? `The ${kind} files at the top` : `The ${kind} files in ${node.path}/`;
}

export function createTooltip(): Tooltip {
  const root = element("div", "tooltip glass");
  // The live region in view.ts says the same to screen readers, once.
  root.setAttribute("aria-hidden", "true");
  root.hidden = true;
  return {
    root,
    show: (node, tile, pointer, look, isByBytes, next, widthMax) => {
      const title = element("b", "tooltip-title");
      if (node.file !== null) title.append(smallTile(look, node.file));
      title.append(element("span", "", nodeTitle(node)));
      const facts = append(element("span", "tooltip-facts"), element("span", "", node.file === null ? describeFolder(node) : describeFile(node.file)));
      if (node.additions > 0) facts.append(element("span", "add", formatAdditions(node.additions)));
      if (node.deletions > 0) facts.append(element("span", "del", formatDeletions(node.deletions)));
      // What makes the tile this large.
      if (isByBytes && node.file !== null && node.file.bytes > 0) facts.append(element("span", "", formatBytes(node.file.bytes)));
      root.replaceChildren(title, facts);
      if (next !== "") root.append(element("span", "tooltip-next", next));
      root.hidden = false;
      const size = { width: root.offsetWidth, height: root.offsetHeight };
      const room = { width: Math.min(widthMax, document.documentElement.clientWidth), height: document.documentElement.clientHeight };
      const place = placeTooltip(node.file === null ? null : tile, pointer, size, room);
      root.style.transform = `translate(${Math.round(place.x)}px, ${Math.round(place.y)}px)`;
    },
    hide: () => {
      root.hidden = true;
    },
  };
}

/** Within `room`: below the tile, or else above it, or else at the pointer. `tile` is null for a folder, which is large: then always at the pointer. */
export function placeTooltip(tile: Rect | null, pointer: { readonly x: number; readonly y: number }, size: Size, room: Size): { readonly x: number; readonly y: number } {
  const xMax = room.width - size.width - EDGE_PX;
  const x = Math.max(EDGE_PX, Math.min(xMax, pointer.x + (tile === null ? 14 : -20)));
  if (tile !== null) {
    const below = tile.y + tile.height + TILE_GAP_PX;
    if (below + size.height <= room.height - EDGE_PX) return { x, y: below };
    const above = tile.y - TILE_GAP_PX - size.height;
    if (above >= EDGE_PX) return { x, y: above };
  }
  const under = pointer.y + POINTER_BELOW_PX;
  return { x, y: under + size.height <= room.height - EDGE_PX ? under : Math.max(EDGE_PX, pointer.y - POINTER_ABOVE_PX - size.height) };
}
