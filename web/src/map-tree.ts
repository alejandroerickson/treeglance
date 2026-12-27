// The map's folders. A folder holds folders, files, and, when it has files
// of more than one kind, or files beside folders, a group for each kind, so
// that new files sit together instead of in a checkerboard with edited ones.
// A folder with nothing but one folder in it becomes one with it.

import { assert } from "./assert.ts";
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
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
  /** The folder it is in; null for the whole change. */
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

/** How much of the map a file gets; 0 leaves it off. */
export function weightOf(file: MapFile, size: SizeMode): number {
  if (size === SizeMode.bytes) {
    if (file.kind === FileKind.untouched) return file.bytes;
    return Math.max(file.bytes > 0 ? file.bytes : changedLines(file) * BYTES_PER_LINE, BYTES_MIN);
  }
  if (file.kind === FileKind.untouched) return 0;
  if (file.kind === FileKind.moved) return Math.max(changedLines(file), Math.round(file.lines * MOVED_SHARE), MOVED_LINES_MIN);
  return Math.max(changedLines(file), 1);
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
  readonly additions: number;
  readonly deletions: number;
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
  children.sort((a, b) => b.weight - a.weight);
  const totals = { weight: 0, additions: 0, deletions: 0, changedFiles: 0 };
  for (const child of children) {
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
  for (const file of files) {
    const weight = weightOf(file, size);
    if (weight <= 0 || isHidden(file)) continue;
    const folder = folderOf(root, file);
    folder.files.push(
      newNode(file.name, file.path, file, null, [], {
        weight,
        additions: file.additions,
        deletions: file.deletions,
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
 * opened until there is a readable number of comparable blocks.
 */
export function areasOf(node: MapNode): readonly MapNode[] {
  if (node.areas !== null) return node.areas;
  let areas = [...node.children];
  for (;;) {
    let largest: MapNode | null = null;
    for (const area of areas) {
      if (area.children.length === 0) continue;
      const share = area.children.every((child) => child.file !== null) ? OPEN_SHARE_FILES_ONLY : OPEN_SHARE;
      if (area.weight > node.weight * share && (largest === null || area.weight > largest.weight)) largest = area;
    }
    if (largest === null || areas.filter((area) => area.weight > node.weight * SEEN_SHARE).length >= READABLE_AREAS) break;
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

/** How many files are at or below `node`, those that one tile stands for included. */
export function countFiles(node: MapNode): number {
  let count = 0;
  eachFile(node, (_, file) => {
    count += file.files;
  });
  return count;
}

/** True when `node` is `folder` or somewhere in it. */
export function isWithin(node: MapNode, folder: MapNode): boolean {
  for (let current: MapNode | null = node; current !== null; current = current.parent) {
    if (current === folder) return true;
  }
  return false;
}

/** From the whole change down to `node`, through the areas the reader goes in and out of. */
export function areaTrail(node: MapNode): MapNode[] {
  const trail: MapNode[] = [];
  for (let current: MapNode | null = node; current !== null; current = current.area) trail.unshift(current);
  return trail;
}

/** Marks a group in a link, after its folder: "src/api/*new". No file is called that. */
const GROUP_MARK = "*";

/** How a link names a folder, a group or a file. The whole change is "". */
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

const FOLDER_PADDING_MAX = 2.5;
const FOLDER_PADDING_SHARE = 0.012;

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
  const { children } = node;
  if (children.length === 0) return;
  const padding = isRoot ? 0 : Math.min(FOLDER_PADDING_MAX, Math.min(width, height) * FOLDER_PADDING_SHARE);
  let left = x + padding;
  let top = y + padding;
  let roomWidth = width - 2 * padding;
  let roomHeight = height - 2 * padding;
  const scale = (roomWidth * roomHeight) / node.weight;
  for (let start = 0; start < children.length; ) {
    const side = Math.min(roomWidth, roomHeight);
    const { end, area } = growRow(children, start, side, scale);
    const isLastRow = end === children.length;
    const isColumn = roomWidth >= roomHeight;
    const thickness = isLastRow ? (isColumn ? roomWidth : roomHeight) : area / side;
    let along = 0;
    for (const child of children.slice(start, end)) {
      const length = area > 0 ? (side * child.weight * scale) / area : 0;
      if (isColumn) {
        place(child, left, top + along, thickness, length, false);
      } else {
        place(child, left + along, top, length, thickness, false);
      }
      along += length;
    }
    if (isColumn) {
      left += thickness;
      roomWidth -= thickness;
    } else {
      top += thickness;
      roomHeight -= thickness;
    }
    start = end;
  }
}

/** The row starting at `start` takes tiles for as long as the least square of them keeps getting squarer. */
function growRow(children: readonly MapNode[], start: number, side: number, scale: number): { readonly end: number; readonly area: number } {
  const largest = (children[start]?.weight ?? 0) * scale;
  let end = start;
  let area = 0;
  let worst = Number.POSITIVE_INFINITY;
  while (end < children.length) {
    const next = (children[end]?.weight ?? 0) * scale;
    const total = area + next;
    const ratio = Math.max((side * side * largest) / (total * total), (total * total) / (side * side * next));
    if (end > start && ratio > worst) break;
    area = total;
    worst = ratio;
    end++;
  }
  return { end, area };
}
