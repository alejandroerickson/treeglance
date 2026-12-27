// The map's folders: the whole repository, with the change in it. A folder
// holds folders, files, and, when it has files of more than one kind, or
// files beside folders, a group for each kind, so that new files sit together
// instead of in a checkerboard with edited ones. What changed comes first in
// every folder, and what did not sits together after it. A folder with nothing
// but one folder in it becomes one with it.

import { assert } from "./assert.ts";
import type { Rect } from "./camera.ts";
import { changedLines, FileKind, isChanged, LeafKind, type MapFile } from "./files.ts";

export const SizeMode = { lines: "lines", bytes: "bytes" } as const;
export type SizeMode = (typeof SizeMode)[keyof typeof SizeMode];

export interface MapNode {
  /** Below its parent on the map: "src/api" for a folder that became one with its parent. */
  readonly name: string;
  /** The full path; a group has its folder's. */
  readonly path: string;
  /** The file this tile draws, or null for a folder or a group. */
  readonly file: MapFile | null;
  /** The kind of file this groups, or null when it is no group. */
  readonly group: FileKind | null;
  readonly children: readonly MapNode[];
  readonly weight: number;
  /** The part of its weight that changed. */
  readonly changeWeight: number;
  readonly additions: number;
  readonly deletions: number;
  /** How many files are at or below it, those that one tile stands for included. */
  readonly files: number;
  readonly changedFiles: number;
  /** The folder it is in; null for the whole repository. */
  parent: MapNode | null;
  /** The area it is a part of when the reader is inside that; see areasOf. */
  area: MapNode | null;
  /** Where it is on the map, in pixels at zoom 1; see layOut. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Computed when first asked for; see areasOf and sharedPrefixOf. */
  areas: readonly MapNode[] | null;
  sharedPrefix: string | null;
}

/** A moved file with few edits still gets a tile that can be seen, a fifth as large as if all of it were new. */
const MOVED_SHARE = 0.2;
const MOVED_LINES_MIN = 8;
/** Files too small to matter by size, or whose size is not known. */
const BYTES_MIN = 60;
const BYTES_PER_LINE = 36;
/** By lines changed, a large change gets this much of the map, however large the repository around it is, */
const CHANGE_SHARE = 0.65;
/** and one with this many files half as much, so that a small change does not look like a large one. */
const CHANGE_FILES_HALF = 5;
/** Untouched files differ in size by at most this much, or pictures and generated files would take over the map. */
const UNTOUCHED_WEIGHT_MAX = 40;

/** How much of the map a file asks for. */
export function weightOf(file: MapFile, size: SizeMode): number {
  if (size === SizeMode.bytes) return Math.max(file.bytes > 0 ? file.bytes : changedLines(file) * BYTES_PER_LINE, BYTES_MIN * file.files);
  if (file.kind === FileKind.untouched) return untouchedWeight(file.bytes / file.files) * file.files;
  if (file.kind === FileKind.moved) return Math.max(changedLines(file), Math.round(file.lines * MOVED_SHARE), MOVED_LINES_MIN);
  return Math.max(changedLines(file), 1);
}

/** The square root of its size: a larger file has a larger tile, but not by as much. */
function untouchedWeight(bytes: number): number {
  return Math.min(Math.max(Math.sqrt(bytes / BYTES_PER_LINE), 1), UNTOUCHED_WEIGHT_MAX);
}

/**
 * What the weight of an untouched file is multiplied by. By lines changed it
 * has none of its own, so the repository is drawn as large as leaves the
 * change easy to see, and never with more room for a file than the changed
 * ones have on average.
 */
function untouchedScale(files: readonly MapFile[], size: SizeMode): number {
  const changed = { files: 0, weight: 0 };
  const untouched = { files: 0, weight: 0 };
  for (const file of files) {
    const sum = isChanged(file) ? changed : untouched;
    sum.files += file.files;
    sum.weight += weightOf(file, size);
  }
  // Without a change there is nothing to draw it around.
  if (changed.files === 0 || untouched.files === 0) return 0;
  if (size === SizeMode.bytes) return 1;
  const share = (CHANGE_SHARE * changed.files) / (changed.files + CHANGE_FILES_HALF);
  return (Math.min((1 - share) / share, untouched.files / changed.files) * changed.weight) / untouched.weight;
}

/** Folders by name while the tree is being built. */
interface Folder {
  readonly name: string;
  readonly path: string;
  readonly folders: Map<string, Folder>;
  readonly files: MapNode[];
}

function newFolder(name: string, path: string): Folder {
  return { name, path, folders: new Map(), files: [] };
}

interface Totals {
  readonly weight: number;
  readonly changeWeight: number;
  readonly additions: number;
  readonly deletions: number;
  readonly files: number;
  readonly changedFiles: number;
}

function newNode(name: string, path: string, file: MapFile | null, group: FileKind | null, children: readonly MapNode[], totals: Totals): MapNode {
  const node: MapNode = {
    name,
    path,
    file,
    group,
    children,
    ...totals,
    parent: null,
    area: null,
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    areas: null,
    sharedPrefix: null,
  };
  for (const child of children) child.parent = node;
  return node;
}

function newGroup(name: string, path: string, group: FileKind | null, children: MapNode[]): MapNode {
  // Heaviest first is what keeps tiles close to square; the sort is stable, so equals stay in path order.
  children.sort((a, b) => b.changeWeight - a.changeWeight || b.weight - a.weight);
  const totals = { weight: 0, changeWeight: 0, additions: 0, deletions: 0, files: 0, changedFiles: 0 };
  for (const child of children) {
    totals.changeWeight += child.changeWeight;
    totals.files += child.files;
    totals.weight += child.weight;
    totals.additions += child.additions;
    totals.deletions += child.deletions;
    totals.changedFiles += child.changedFiles;
  }
  return newNode(name, path, null, group, children, totals);
}

/** `isHidden` takes files off the map; the others share their room. */
export function buildMapTree(files: readonly MapFile[], size: SizeMode, isHidden: (file: MapFile) => boolean): MapNode {
  const root = newFolder("", "");
  const shown = files.filter((file) => !isHidden(file));
  const scale = untouchedScale(shown, size);
  for (const file of shown) {
    const weight = weightOf(file, size) * (isChanged(file) ? 1 : scale);
    if (weight === 0) continue;
    const folder = folderOf(root, file);
    folder.files.push(
      newNode(file.name, file.path, file, null, [], {
        weight,
        changeWeight: isChanged(file) ? weight : 0,
        additions: file.additions,
        deletions: file.deletions,
        files: file.files,
        changedFiles: isChanged(file) ? 1 : 0,
      }),
    );
  }
  return finishFolder(root, "", true);
}

function folderOf(root: Folder, file: MapFile): Folder {
  const folderPath = file.leaf === LeafKind.rest ? file.path : file.path.slice(0, Math.max(0, file.path.lastIndexOf("/")));
  if (folderPath === "") return root;
  let folder = root;
  let path = "";
  for (const name of folderPath.split("/")) {
    path = path === "" ? name : `${path}/${name}`;
    let next = folder.folders.get(name);
    if (next === undefined) {
      next = newFolder(name, path);
      folder.folders.set(name, next);
    }
    folder = next;
  }
  return folder;
}

function finishFolder(folder: Folder, name: string, isRoot: boolean): MapNode {
  const onlyFolder = folder.folders.size === 1 && folder.files.length === 0 ? [...folder.folders.values()][0] : undefined;
  if (!isRoot && onlyFolder !== undefined) return finishFolder(onlyFolder, `${name}/${onlyFolder.name}`, false);
  const folders = [...folder.folders.values()].map((child) => finishFolder(child, child.name, false));
  return newGroup(name, folder.path, null, [...folders, ...groupFiles(folder, isRoot)]);
}

function groupFiles(folder: Folder, isRoot: boolean): MapNode[] {
  const byKind = new Map<FileKind, MapNode[]>();
  for (const node of folder.files) {
    assert(node.file !== null, "a folder's files are files");
    const sameKind = byKind.get(node.file.kind);
    if (sameKind === undefined) {
      byKind.set(node.file.kind, [node]);
    } else {
      sameKind.push(node);
    }
  }
  // Alone in a folder, files of one kind are that folder.
  if (byKind.size <= 1 && folder.folders.size === 0) return folder.files;
  const where = isRoot ? "top level" : folder.name;
  return [...byKind].flatMap(([kind, nodes]) => (nodes.length === 1 ? nodes : [newGroup(`${where}/${kind} files`, folder.path, kind, nodes)]));
}

/** An area opens up while it is larger than this share of the one the reader is in, */
const OPEN_SHARE = 0.13;
/** or than this one when there are only files in it, which say more together. */
const OPEN_SHARE_FILES_ONLY = 0.85;
/** Once this many areas are large enough to see, no more are opened. */
const READABLE_AREAS = 18;
const SEEN_SHARE = 0.01;

/**
 * What a reader who is inside `node` can point at: its largest folders are
 * opened until there is a readable number of comparable blocks. Around a
 * change, a folder without any stays closed.
 */
export function areasOf(node: MapNode): readonly MapNode[] {
  if (node.areas !== null) return node.areas;
  let areas = [...node.children];
  const isUntouched = node.changedFiles === 0;
  const counts = (area: MapNode): boolean => isUntouched || area.changedFiles > 0;
  for (;;) {
    let largest: MapNode | null = null;
    for (const area of areas) {
      if (area.children.length === 0 || !counts(area)) continue;
      const share = area.children.every((child) => child.file !== null) ? OPEN_SHARE_FILES_ONLY : OPEN_SHARE;
      if (area.weight > node.weight * share && (largest === null || area.weight > largest.weight)) largest = area;
    }
    if (largest === null || areas.filter((area) => counts(area) && area.weight > node.weight * SEEN_SHARE).length >= READABLE_AREAS) break;
    const opened = largest;
    areas = areas.flatMap((area) => (area === opened ? opened.children : [area]));
  }
  // Inside a folder its own files are what the reader came for, one by one.
  areas = areas.flatMap((area) => (area.group !== null && area.parent === node ? area.children : [area]));
  for (const area of areas) area.area = node;
  node.areas = areas;
  return areas;
}

const NAME_PREFIX_PATTERN = /^[^_\-.]+[_-]/;
const PREFIX_FILES_MIN = 3;

/** The start that most files of an area share, such as "test_": their tiles can leave it out. "" when there is none. */
export function sharedPrefixOf(area: MapNode): string {
  if (area.sharedPrefix !== null) return area.sharedPrefix;
  const files = areasOf(area).filter((node) => node.file !== null);
  const counts = new Map<string, number>();
  for (const node of files) {
    const prefix = NAME_PREFIX_PATTERN.exec(node.name)?.[0];
    if (prefix !== undefined) counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
  }
  const [commonest] = [...counts].sort((a, b) => b[1] - a[1]);
  area.sharedPrefix = commonest !== undefined && commonest[1] >= PREFIX_FILES_MIN && commonest[1] * 2 >= files.length ? commonest[0] : "";
  return area.sharedPrefix;
}

/** Every file at or below `node`, in drawing order. */
export function eachFile(node: MapNode, visit: (node: MapNode, file: MapFile) => void): void {
  if (node.file !== null) {
    visit(node, node.file);
  } else {
    for (const child of node.children) eachFile(child, visit);
  }
}

/** The innermost area that holds everything that changed. */
export function changeArea(root: MapNode): MapNode {
  let area = root;
  for (;;) {
    const next = areasOf(area).find((inside) => inside.file === null && inside.changedFiles === root.changedFiles);
    if (next === undefined) return area;
    area = next;
  }
}

/** The part of the map that everything that changed is in, once it is laid out; null when nothing did. */
export function changeBounds(root: MapNode): Rect | null {
  if (root.changedFiles === 0) return null;
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  const visit = (node: MapNode): void => {
    if (node.changedFiles === 0) return;
    if (node.changedFiles < node.files) {
      for (const child of node.children) visit(child);
      return;
    }
    left = Math.min(left, node.x);
    top = Math.min(top, node.y);
    right = Math.max(right, node.x + node.width);
    bottom = Math.max(bottom, node.y + node.height);
  };
  visit(root);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** True when `node` is `folder` or somewhere in it. */
export function isWithin(node: MapNode, folder: MapNode): boolean {
  for (let current: MapNode | null = node; current !== null; current = current.parent) {
    if (current === folder) return true;
  }
  return false;
}

/** From the whole repository down to `node`, through the areas the reader goes in and out of. */
export function areaTrail(node: MapNode): MapNode[] {
  const trail: MapNode[] = [];
  for (let current: MapNode | null = node; current !== null; current = current.area) trail.unshift(current);
  return trail;
}

/** Marks a group in a link, after its folder: "src/api/*new". No file is called that. */
const GROUP_MARK = "*";

/** How a link names a folder, a group or a file. The whole repository is "". */
export function nodeKey(node: MapNode): string {
  if (node.group === null) return node.path;
  return node.path === "" ? `${GROUP_MARK}${node.group}` : `${node.path}/${GROUP_MARK}${node.group}`;
}

/** The areas to go through to reach what `key` names, ending as near to it as there is one. */
export function findArea(root: MapNode, key: string): MapNode {
  let area = root;
  for (;;) {
    const next = areasOf(area).find((candidate) => {
      if (candidate.file !== null) return false;
      const candidateKey = nodeKey(candidate);
      return candidateKey === key || (candidate.group === null && key.startsWith(`${candidate.path}/`));
    });
    if (next === undefined) return area;
    area = next;
    if (nodeKey(area) === key) return area;
  }
}

/** The area where `node` is a tile of its own. */
export function areaAround(root: MapNode, node: MapNode): MapNode {
  let area = root;
  for (;;) {
    const areas = areasOf(area);
    if (areas.includes(node)) return area;
    const next = areas.find((candidate) => candidate.file === null && isWithin(node, candidate));
    if (next === undefined) return area;
    area = next;
  }
}

/** Small, because it grows with the zoom: far in, the padding of the folders around is what separates neighbors. */
const FOLDER_PADDING_MAX = 1.5;
const FOLDER_PADDING_SHARE = 0.005;

/** The untouched parts of a folder with changes: they are laid out as one, so that they do not come between those. */
interface Cluster {
  readonly weight: number;
  readonly parts: readonly MapNode[];
}

type Block = MapNode | Cluster;

/**
 * Gives every tile its place in a map of this size: a squarified treemap
 * (Bruls, Huizing, van Wijk 2000). It is done once; moving around only moves
 * the camera.
 */
export function layOut(root: MapNode, width: number, height: number): void {
  place(root, 0, 0, width, height, true);
}

function place(node: MapNode, x: number, y: number, width: number, height: number, isRoot: boolean): void {
  node.x = x;
  node.y = y;
  node.width = width;
  node.height = height;
  if (node.children.length === 0) return;
  const padding = isRoot ? 0 : Math.min(FOLDER_PADDING_MAX, Math.min(width, height) * FOLDER_PADDING_SHARE);
  fill(blocksOf(node), node.weight, x + padding, y + padding, width - 2 * padding, height - 2 * padding);
}

function blocksOf(node: MapNode): readonly Block[] {
  const { children } = node;
  // They come last; see newGroup.
  const first = children.findIndex((child) => child.changedFiles === 0);
  if (first < 1 || first === children.length - 1) return children;
  const parts = children.slice(first);
  return [...children.slice(0, first), { weight: parts.reduce((sum, part) => sum + part.weight, 0), parts }];
}

function fill(blocks: readonly Block[], weight: number, left: number, top: number, width: number, height: number): void {
  const scale = (width * height) / weight;
  for (let start = 0; start < blocks.length; ) {
    const side = Math.min(width, height);
    const { end, area } = growRow(blocks, start, side, scale);
    const isLastRow = end === blocks.length;
    const isColumn = width >= height;
    const thickness = isLastRow ? (isColumn ? width : height) : area / side;
    let along = 0;
    for (const block of blocks.slice(start, end)) {
      const length = area > 0 ? (side * block.weight * scale) / area : 0;
      const x = isColumn ? left : left + along;
      const y = isColumn ? top + along : top;
      const blockWidth = isColumn ? thickness : length;
      const blockHeight = isColumn ? length : thickness;
      if ("parts" in block) fill(block.parts, block.weight, x, y, blockWidth, blockHeight);
      else place(block, x, y, blockWidth, blockHeight, false);
      along += length;
    }
    if (isColumn) {
      left += thickness;
      width -= thickness;
    } else {
      top += thickness;
      height -= thickness;
    }
    start = end;
  }
}

/** The row starting at `start` takes blocks for as long as the least square of them keeps getting squarer. */
function growRow(blocks: readonly Block[], start: number, side: number, scale: number): { readonly end: number; readonly area: number } {
  let largest = 0;
  let smallest = Number.POSITIVE_INFINITY;
  let end = start;
  let area = 0;
  let worst = Number.POSITIVE_INFINITY;
  while (end < blocks.length) {
    const next = (blocks[end]?.weight ?? 0) * scale;
    const total = area + next;
    // Not always the heaviest first: a folder with little change can have a lot of untouched files.
    largest = Math.max(largest, next);
    smallest = Math.min(smallest, next);
    const ratio = Math.max((side * side * largest) / (total * total), (total * total) / (side * side * smallest));
    if (end > start && ratio > worst) break;
    area = total;
    worst = ratio;
    end++;
  }
  return { end, area };
}
