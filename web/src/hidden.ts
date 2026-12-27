// What the reader took off the map. It is kept as names, the way a link
// carries it: a folder ("src/api/"), a file ("src/api"; a deleted file and
// the folder that replaced it can share a path), one kind of file in a
// folder ("src/api/*new"), or the untouched files of one that are drawn as a
// single tile ("src/api/*rest").

import { LeafKind, type MapFile } from "./files.ts";
import { type MapNode, nodeKey } from "./map-tree.ts";

/** A link has to stay short enough to share. */
export const HIDDEN_MAX = 200;
const REST_NAME = "*rest";

/** The name to hide `node` by; "" for the whole change, which cannot be hidden. */
export function hiddenName(node: MapNode): string {
  if (node.file !== null) return node.file.leaf === LeafKind.rest ? folderPrefix(node.path) + REST_NAME : node.path;
  return node.group === null ? folderPrefix(node.path) : nodeKey(node);
}

function folderPrefix(folder: string): string {
  return folder === "" ? "" : `${folder}/`;
}

/** Every name that takes `file` off the map: its own, its kind's in its folder, and the folders it is in. */
function namesOf(file: MapFile): string[] {
  const isRest = file.leaf === LeafKind.rest;
  const folder = isRest ? file.path : file.path.slice(0, Math.max(0, file.path.lastIndexOf("/")));
  const prefix = folderPrefix(folder);
  const names = [isRest ? prefix + REST_NAME : file.path, `${prefix}*${file.kind}`];
  for (let above = folder; above !== ""; above = above.slice(0, Math.max(0, above.lastIndexOf("/")))) names.push(`${above}/`);
  return names;
}

export function isHiddenBy(names: ReadonlySet<string>, file: MapFile): boolean {
  return names.size > 0 && namesOf(file).some((name) => names.has(name));
}

/**
 * The names from a link that mean something in this change, so that no name
 * without a file stays in the address. Older links write a folder without
 * its "/".
 */
export function knownHiddenNames(asked: ReadonlySet<string>, files: readonly MapFile[]): ReadonlySet<string> {
  if (asked.size === 0) return asked;
  const names = new Set(files.flatMap(namesOf));
  const known = new Set<string>();
  for (const name of asked) {
    if (names.has(name)) known.add(name);
    else if (names.has(`${name}/`)) known.add(`${name}/`);
  }
  return known;
}
