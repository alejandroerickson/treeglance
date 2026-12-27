// Draws the map as the camera sees it: every tile, then the labels, then the
// rings. It is drawn again whole on every frame of a flight; that takes a few
// milliseconds for thousands of files, because what is too small to see is
// drawn as one.

import { type Camera, type Rect } from "./camera.ts";
import { changedShare, editFill, fileFill, fileInk, hasParts, tileParts } from "./fill.ts";
import { FileKind, LeafKind, type MapFile } from "./files.ts";
import { formatAdditions, formatCount, formatDeletions, plural } from "./format.ts";
import type { Look } from "./look.ts";
import { paintOpenTile, paintTile } from "./map-paint.ts";
import { areasOf, eachFile, type MapNode, sharedPrefixOf } from "./map-tree.ts";
import { fitFileName, fitFolderPath } from "./text-fit.ts";

export const MAP_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';

export interface Scene {
  readonly root: MapNode;
  /** The area the reader is in. */
  readonly focus: MapNode;
  readonly selected: MapNode | null;
  readonly hovered: MapNode | null;
  readonly camera: Camera;
  readonly look: Look;
  /** 1 for each file that matches the search and filters, by its index; null when nothing is filtered. */
  readonly matches: Uint8Array | null;
  readonly width: number;
  readonly height: number;
  readonly pixelRatio: number;
  /** While it flies, tiles are drawn where they are; at rest, on whole pixels. */
  readonly isMoving: boolean;
  /** What floats over the map where a label could be. */
  readonly avoid: readonly Rect[];
  /** A small map in a list has none. */
  readonly hasLabels: boolean;
}

/** A folder smaller than this on screen is drawn as one. */
const FOLDER_SIDE_MIN = 2.5;
/** An untouched folder is drawn as one until its files have about this many square pixels each. */
const UNTOUCHED_TILE_AREA_MIN = 16;
const TILE_SIDE_MIN = 0.6;
const FADED_OPACITY = 0.13;
const TILE_GAP_MAX = 1;
const TILE_GAP_SHARE = 0.2;
const AREA_GAP_MAX = 2;
const AREA_GAP_SHARE = 0.08;
const FILE_RADIUS = 2;
const AREA_RADIUS = 4;
/** On a small map in a list, where the areas themselves are a few pixels wide. */
const SMALL_AREA_GAP = 0.5;
const SMALL_AREA_RADIUS = 1;
/** Too small to see whether its corners are round, and clipping costs. */
const ROUNDED_SIDE_MIN = 8;

const TEXT_SIZE = 12;
const LARGE_TEXT_SIZE = 13;
const FILE_FONT = `500 ${TEXT_SIZE}px ${MAP_FONT}`;
const COUNT_FONT = `${TEXT_SIZE}px ${MAP_FONT}`;
const FILE_LABEL_WIDTH_MIN = 40;
const FILE_LABEL_HEIGHT_MIN = 20;
const FILE_COUNTS_HEIGHT_MIN = 38;
const AREA_LABEL_WIDTH_MIN = 52;
const AREA_LABEL_HEIGHT_MIN = 28;
/** Outside the area the reader is in, only files this large (as a share of the window) say their names. */
const FAR_NAME_SHARE = 0.012;
const FAR_NAME_WIDTH_MIN = 84;
const FAR_NAME_HEIGHT_MIN = 44;
/** The ring around an opened tile goes outside it, so that all of its parts can be seen. */
const OPEN_RING_OUTSET = 3;

export function screenRect(camera: Camera, node: Rect): Rect {
  return {
    x: (node.x - camera.x) * camera.zoom,
    y: (node.y - camera.y) * camera.zoom,
    width: node.width * camera.zoom,
    height: node.height * camera.zoom,
  };
}

/** The pointed-at or chosen file shows its parts. */
export function isOpen(scene: Pick<Scene, "hovered" | "selected">, node: MapNode): boolean {
  return node.file !== null && (node === scene.hovered || node === scene.selected) && hasParts(node.file);
}

export function drawMap(context: CanvasRenderingContext2D, scene: Scene): void {
  context.setTransform(scene.pixelRatio, 0, 0, scene.pixelRatio, 0, 0);
  context.globalAlpha = 1;
  context.fillStyle = scene.look.ground;
  context.fillRect(0, 0, scene.width, scene.height);
  if (scene.root.children.length === 0) return;
  // From the reader's area outward: its own parts, then its neighbors, then theirs.
  const areas: MapNode[] = [];
  let inner: MapNode | null = null;
  for (let outer: MapNode | null = scene.focus; outer !== null; outer = outer.area) {
    for (const area of areasOf(outer)) {
      if (area !== inner) areas.push(area);
    }
    inner = outer;
  }
  areas.reverse();
  for (const area of areas) drawArea(context, scene, area);
  if (scene.hasLabels) {
    context.textBaseline = "alphabetic";
    for (const area of areas) {
      if (area.file !== null) {
        drawFileLabel(context, scene, area, area.file);
      } else {
        drawFarNames(context, scene, area, drawAreaLabel(context, scene, area));
      }
    }
  }
  if (scene.hovered !== null && scene.hovered !== scene.selected) drawRing(context, scene, scene.hovered, false);
  if (scene.selected !== null) drawRing(context, scene, scene.selected, true);
}

function isSeen(scene: Scene, rect: Rect): boolean {
  return rect.x < scene.width && rect.y < scene.height && rect.x + rect.width > 0 && rect.y + rect.height > 0;
}

function drawArea(context: CanvasRenderingContext2D, scene: Scene, area: MapNode): void {
  const rect = screenRect(scene.camera, area);
  if (!isSeen(scene, rect)) return;
  if (Math.min(rect.width, rect.height) < ROUNDED_SIDE_MIN) {
    drawTiles(context, scene, area);
    return;
  }
  const isFile = area.file !== null;
  const gapMax = scene.hasLabels ? AREA_GAP_MAX : SMALL_AREA_GAP;
  const gap = isFile ? 0 : Math.min(gapMax, rect.width * AREA_GAP_SHARE, rect.height * AREA_GAP_SHARE);
  const areaRadius = scene.hasLabels ? AREA_RADIUS : SMALL_AREA_RADIUS;
  context.save();
  context.beginPath();
  context.roundRect(rect.x + gap, rect.y + gap, rect.width - 2 * gap, rect.height - 2 * gap, isFile ? FILE_RADIUS : areaRadius);
  context.clip();
  drawTiles(context, scene, area);
  context.restore();
}

function drawTiles(context: CanvasRenderingContext2D, scene: Scene, node: MapNode): void {
  const rect = screenRect(scene.camera, node);
  if (!isSeen(scene, rect)) return;
  if (node.file !== null) {
    drawTile(context, scene, node, node.file, rect);
  } else if (node.changedFiles === 0 && rect.width * rect.height < node.files * UNTOUCHED_TILE_AREA_MIN) {
    const box = tileBox(scene, rect);
    context.globalAlpha = scene.matches === null ? 1 : FADED_OPACITY;
    context.fillStyle = scene.look.still;
    context.fillRect(box.x, box.y, box.width, box.height);
    context.globalAlpha = 1;
  } else if (Math.min(rect.width, rect.height) < FOLDER_SIDE_MIN) {
    context.globalAlpha = scene.matches !== null && countMatches(node, scene.matches) === 0 ? FADED_OPACITY : 1;
    context.fillStyle = folderFill(scene.look, node);
    context.fillRect(rect.x, rect.y, Math.max(TILE_SIDE_MIN, rect.width), Math.max(TILE_SIDE_MIN, rect.height));
    context.globalAlpha = 1;
  } else {
    for (const child of node.children) drawTiles(context, scene, child);
  }
}

/** On whole pixels, and with a gap to the next one. */
function tileBox(scene: Scene, rect: Rect): Rect {
  const snap = (value: number): number => (scene.isMoving ? value : Math.round(value));
  const x = snap(rect.x);
  const y = snap(rect.y);
  const gap = Math.min(TILE_GAP_MAX, rect.width * TILE_GAP_SHARE, rect.height * TILE_GAP_SHARE);
  return { x, y, width: Math.max(TILE_SIDE_MIN, snap(rect.x + rect.width) - x - gap), height: Math.max(TILE_SIDE_MIN, snap(rect.y + rect.height) - y - gap) };
}

function drawTile(context: CanvasRenderingContext2D, scene: Scene, node: MapNode, file: MapFile, rect: Rect): void {
  const { x, y, width, height } = tileBox(scene, rect);
  context.globalAlpha = isFaded(scene, file) ? FADED_OPACITY : 1;
  if (isOpen(scene, node)) {
    paintOpenTile(context, scene.look, file, x, y, width, height);
  } else {
    paintTile(context, scene.look, file, x, y, width, height);
  }
  context.globalAlpha = 1;
}

function isFaded(scene: Scene, file: MapFile): boolean {
  return scene.matches !== null && scene.matches[file.index] !== 1;
}

/** What a folder comes to when it is too small to show its files: a new file's color when it is all new, and so on. */
function folderFill(look: Look, folder: MapNode): string {
  let lines = 0;
  let kind: FileKind | null = null;
  let isOneKind = true;
  let example: MapFile | null = null;
  eachFile(folder, (_, file) => {
    lines += file.lines;
    if (kind === null) kind = file.kind;
    if (kind !== file.kind) isOneKind = false;
    example = file;
  });
  if (example !== null && isOneKind && kind !== FileKind.edited && kind !== FileKind.moved) return fileFill(look, example);
  const { additions, deletions } = folder;
  return editFill(look, additions, deletions, changedShare({ kind: FileKind.edited, additions, deletions, lines }));
}

export function countMatches(node: MapNode, matches: Uint8Array): number {
  let count = 0;
  if (node.changedFiles === 0) return count;
  eachFile(node, (_, file) => {
    count += matches[file.index] ?? 0;
  });
  return count;
}

/** Text widths by font. The fonts are the system's own, so none arrives later and changes one. */
const widthsByFont = new Map<string, Map<string, number>>();
/** Labels times the shorter forms tried for them; past this a font's widths start over. */
const WIDTHS_MAX = 50_000;

function textWidth(context: CanvasRenderingContext2D, font: string, text: string): number {
  let widths = widthsByFont.get(font);
  if (widths === undefined) {
    widths = new Map();
    widthsByFont.set(font, widths);
  }
  let width = widths.get(text);
  if (width === undefined) {
    context.font = font;
    width = context.measureText(text).width;
    if (widths.size >= WIDTHS_MAX) widths.clear();
    widths.set(text, width);
  }
  return width;
}

function overlapping(boxes: readonly Rect[], box: Rect): Rect | undefined {
  return boxes.find((other) => box.x < other.x + other.width && box.x + box.width > other.x && box.y < other.y + other.height && box.y + box.height > other.y);
}

/** Writes on a tile. Where its name runs over more than one part of an opened tile, each part gets the ink that suits it. */
function writeOnTile(context: CanvasRenderingContext2D, scene: Scene, node: MapNode, file: MapFile, write: () => void): void {
  if (!isOpen(scene, node)) {
    context.fillStyle = fileInk(scene.look, file);
    write();
    return;
  }
  const rect = screenRect(scene.camera, node);
  let top = rect.y;
  for (const part of tileParts(scene.look, file, rect.height)) {
    if (part.height > 0) {
      context.save();
      context.beginPath();
      context.rect(rect.x, top, rect.width, part.height);
      context.clip();
      context.fillStyle = part.ink;
      write();
      context.restore();
    }
    top += part.height;
  }
}

/** A deleted file is hatched, so its name sits on a clear patch of the same color. */
function clearPatch(context: CanvasRenderingContext2D, scene: Scene, file: MapFile, x: number, y: number, width: number, height: number): void {
  if (file.kind !== FileKind.deleted) return;
  context.fillStyle = scene.look.del;
  context.beginPath();
  context.roundRect(x, y, width, height, FILE_RADIUS);
  context.fill();
}

/** What a tile calls itself: an untouched folder ends in "/", and the rest of one says how many files it is. */
export function tileName(node: MapNode, file: MapFile): string {
  if (file.leaf === LeafKind.rest) return plural(file.files, "more file", "more files");
  return file.leaf === LeafKind.folder ? `${node.name}/` : node.name;
}

function drawFileLabel(context: CanvasRenderingContext2D, scene: Scene, node: MapNode, file: MapFile): void {
  const rect = screenRect(scene.camera, node);
  if (!isSeen(scene, rect) || isFaded(scene, file)) return;
  // A tile that runs off the window keeps its name in view.
  const x = Math.max(rect.x, 0);
  const y = Math.max(rect.y, 0);
  const width = Math.min(rect.x + rect.width, scene.width) - x;
  const height = rect.y + rect.height - y;
  if (width < FILE_LABEL_WIDTH_MIN || height < FILE_LABEL_HEIGHT_MIN) return;
  const room = width - 14;
  const name = fitFileName(tileName(node, file), node.area === null ? "" : sharedPrefixOf(node.area), (text) => textWidth(context, FILE_FONT, text) <= room);
  if (name === "") return;
  const counts = height > FILE_COUNTS_HEIGHT_MIN ? countsText(file) : "";
  const countsWidth = textWidth(context, COUNT_FONT, counts);
  const hasCounts = counts !== "" && countsWidth < room;
  const box = { x: x + 3, y: y + 4, width: Math.max(textWidth(context, FILE_FONT, name), hasCounts ? countsWidth : 0) + 8, height: hasCounts ? 33 : 18 };
  if (overlapping(scene.avoid, box) !== undefined) return;
  clearPatch(context, scene, file, box.x, box.y, box.width, box.height);
  writeOnTile(context, scene, node, file, () => {
    context.font = FILE_FONT;
    context.fillText(name, x + 7, y + 17);
    if (!hasCounts) return;
    context.font = COUNT_FONT;
    context.fillText(counts, x + 7, y + 32);
  });
}

function countsText(file: MapFile): string {
  const counts: string[] = [];
  if (file.additions > 0) counts.push(formatAdditions(file.additions));
  if (file.deletions > 0) counts.push(formatDeletions(file.deletions));
  return counts.join("  ");
}

/** The biggest files say their names before the reader goes in, so a small change can be read from where it opens. */
function drawFarNames(context: CanvasRenderingContext2D, scene: Scene, node: MapNode, label: Rect | null): void {
  const rect = screenRect(scene.camera, node);
  const least = scene.width * scene.height * FAR_NAME_SHARE;
  if (rect.width * rect.height < least || !isSeen(scene, rect)) return;
  if (node.file === null) {
    for (const child of node.children) drawFarNames(context, scene, child, label);
    return;
  }
  const { file } = node;
  if (rect.width < FAR_NAME_WIDTH_MIN || rect.height < FAR_NAME_HEIGHT_MIN || isFaded(scene, file)) return;
  const name = fitFileName(tileName(node, file), "", (text) => textWidth(context, FILE_FONT, text) <= rect.width - 14);
  if (name === "") return;
  const x = Math.max(rect.x, 0);
  let y = Math.max(rect.y, 0);
  const width = textWidth(context, FILE_FONT, name);
  if (x + width + 14 > rect.x + rect.width) return;
  const box = (top: number): Rect => ({ x: x + 3, y: top + 4, width: width + 8, height: 18 });
  // The area's own label comes first; a name under it moves down.
  if (label !== null && overlapping([label], box(y)) !== undefined) y = label.y + label.height + 1;
  if (y + 24 > rect.y + rect.height || overlapping(scene.avoid, box(y)) !== undefined) return;
  clearPatch(context, scene, file, x + 3, y + 4, width + 8, 18);
  writeOnTile(context, scene, node, file, () => {
    context.font = FILE_FONT;
    context.fillText(name, x + 7, y + 17);
  });
}

interface LabelPart {
  readonly text: string;
  readonly color: string;
}


/** The second line of an area's label: its files and lines, or how many of its files match. Untouched ones have only a name. */
function areaFacts(scene: Scene, area: MapNode): LabelPart[] {
  const { look, matches } = scene;
  if (area.changedFiles === 0) return [];
  if (matches !== null) {
    const count = countMatches(area, matches);
    return count === 0 ? [] : [{ text: `${formatCount(count)} of ${formatCount(area.changedFiles)} match`, color: look.fg2 }];
  }
  const count = area.changedFiles === area.files ? plural(area.files, "file", "files") : `${formatCount(area.changedFiles)} changed`;
  const facts = [{ text: count, color: look.fg2 }];
  if (area.additions > 0) facts.push({ text: formatAdditions(area.additions), color: look.addText });
  if (area.deletions > 0) facts.push({ text: formatDeletions(area.deletions), color: look.delText });
  return facts;
}

/** An area's path as seen from the area the reader is in. */
export function areaTitle(area: MapNode, focus: MapNode): string {
  if (area.group !== null) return area.name;
  return focus.path !== "" && area.path.startsWith(`${focus.path}/`) ? area.path.slice(focus.path.length + 1) : area.path;
}

/** Returns where the label is, or null when there is no room for one. */
function drawAreaLabel(context: CanvasRenderingContext2D, scene: Scene, area: MapNode): Rect | null {
  const { look } = scene;
  const rect = screenRect(scene.camera, area);
  if (!isSeen(scene, rect)) return null;
  let x = Math.max(rect.x, 0);
  let y = Math.max(rect.y, 0);
  const right = Math.min(rect.x + rect.width, scene.width);
  const bottom = rect.y + rect.height;
  const width = right - x;
  const height = bottom - y;
  if (width < AREA_LABEL_WIDTH_MIN || height < AREA_LABEL_HEIGHT_MIN) return null;
  const size = area.changedFiles > 0 && width > 190 && height > 110 ? LARGE_TEXT_SIZE : TEXT_SIZE;
  const titleFont = `${area.changedFiles > 0 ? 600 : 500} ${size}px ${MAP_FONT}`;
  const title = fitFolderPath(areaTitle(area, scene.focus), (text) => textWidth(context, titleFont, text) <= width - 24);
  if (title === "") return null;
  const facts = areaFacts(scene, area);
  const factGap = 7;
  const factsWidth = facts.reduce((sum, fact) => sum + textWidth(context, COUNT_FONT, fact.text), 0) + factGap * (facts.length - 1);
  const hasFacts = facts.length > 0 && height > size * 3.8 && factsWidth < width - 24;
  const boxWidth = Math.max(textWidth(context, titleFont, title), hasFacts ? factsWidth : 0) + 16;
  const boxHeight = hasFacts ? size + 27 : size + 10;
  const box = (): Rect => ({ x: x + 3, y: y + 3, width: boxWidth, height: boxHeight });
  // Clear of what floats there: below it, beside it, or not at all.
  const blocking = overlapping(scene.avoid, box());
  if (blocking !== undefined) {
    if (blocking.y + blocking.height + boxHeight + 8 < bottom) {
      y = blocking.y + blocking.height + 2;
    } else if (blocking.x + blocking.width + boxWidth + 8 < right) {
      x = blocking.x + blocking.width + 2;
    }
    if (overlapping(scene.avoid, box()) !== undefined) return null;
  }
  const placed = box();
  if (area.changedFiles > 0) {
    context.fillStyle = look.plate;
    context.beginPath();
    context.roundRect(placed.x, placed.y, placed.width, placed.height, AREA_RADIUS);
    context.fill();
  }
  const lastName = title.lastIndexOf("/") + 1;
  let textX = x + 11;
  context.font = titleFont;
  context.fillStyle = area.changedFiles > 0 ? look.fg2 : look.fg3;
  context.fillText(title.slice(0, lastName), textX, y + size + 6);
  textX += textWidth(context, titleFont, title.slice(0, lastName));
  context.font = titleFont;
  context.fillStyle = facts.length === 0 ? look.fg3 : look.fg;
  context.fillText(title.slice(lastName), textX, y + size + 6);
  if (hasFacts) {
    textX = x + 11;
    for (const fact of facts) {
      const factWidth = textWidth(context, COUNT_FONT, fact.text);
      context.font = COUNT_FONT;
      context.fillStyle = fact.color;
      context.fillText(fact.text, textX, y + size + 22);
      textX += factWidth + factGap;
    }
  }
  return placed;
}

function drawRing(context: CanvasRenderingContext2D, scene: Scene, node: MapNode, isStrong: boolean): void {
  const rect = screenRect(scene.camera, node);
  const outset = isOpen(scene, node) ? OPEN_RING_OUTSET : 0;
  const x = rect.x - outset + 1;
  const y = rect.y - outset + 1;
  const width = Math.max(1, rect.width + 2 * outset - (outset > 0 ? 3 : 2));
  const height = Math.max(1, rect.height + 2 * outset - (outset > 0 ? 3 : 2));
  context.beginPath();
  context.roundRect(x, y, width, height, node.file === null ? AREA_RADIUS : FILE_RADIUS);
  // The ground around it sets it off from any color.
  context.strokeStyle = scene.look.ground;
  context.lineWidth = isStrong ? 5 : 3.5;
  context.stroke();
  context.strokeStyle = scene.look.fg;
  context.globalAlpha = isStrong ? 1 : 0.75;
  context.lineWidth = isStrong ? 2 : 1.25;
  context.stroke();
  context.globalAlpha = 1;
}
