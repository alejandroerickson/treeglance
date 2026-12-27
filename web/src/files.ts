// The files of a change, as the map, the list and the filters use them. A
// tree's leaves become a flat list here: changed files, and, when tiles are
// sized by file size, the untouched files around them.

import { assert } from "./assert.ts";
import type { Preview } from "./decode-local.ts";
import { FileStatus, NodeKind, type Tree } from "./decode.ts";

/** Said the same way everywhere: "new", "edited", "deleted", "moved", "untouched". */
export const FileKind = { new: "new", edited: "edited", deleted: "deleted", moved: "moved", untouched: "untouched" } as const;
export type FileKind = (typeof FileKind)[keyof typeof FileKind];

/** In the order a reader thinks of them. */
export const CHANGED_KINDS: readonly FileKind[] = [FileKind.new, FileKind.edited, FileKind.deleted, FileKind.moved];

export const KIND_LABELS: Readonly<Record<FileKind, string>> = {
  new: "New",
  edited: "Edited",
  deleted: "Deleted",
  moved: "Moved",
  untouched: "Untouched",
};

/** One tile can stand for more than a file: an untouched folder, or the untouched files too small to name. */
export const LeafKind = { file: "file", folder: "folder", rest: "rest" } as const;
export type LeafKind = (typeof LeafKind)[keyof typeof LeafKind];

export interface MapFile {
  /** Its place in the list of files. */
  readonly index: number;
  readonly leaf: LeafKind;
  /** The full path; for the rest of a folder, that folder's. */
  readonly path: string;
  readonly name: string;
  readonly kind: FileKind;
  readonly additions: number;
  readonly deletions: number;
  /** How long it is now, estimated from its size when that is not known; 0 when it is gone. */
  readonly lines: number;
  readonly bytes: number;
  /** How many files it stands for. */
  readonly files: number;
  /** Where a moved file was, "" when that is not known. */
  readonly movedFrom: string;
}

/** Roughly how long a line of code is, for files whose length is not known. */
const BYTES_PER_LINE = 36;

const KIND_BY_STATUS: Readonly<Record<FileStatus, FileKind>> = {
  [FileStatus.unchanged]: FileKind.untouched,
  [FileStatus.added]: FileKind.new,
  [FileStatus.modified]: FileKind.edited,
  [FileStatus.deleted]: FileKind.deleted,
  [FileStatus.renamed]: FileKind.moved,
};

function kindOf(status: number): FileKind {
  const kind = KIND_BY_STATUS[status as FileStatus];
  assert(kind !== undefined, "the decoder lets only known statuses through");
  return kind;
}

function lineCount(lines: number, additions: number, bytes: number, kind: FileKind): number {
  if (kind === FileKind.deleted) return 0;
  if (kind === FileKind.new) return additions;
  return Math.max(additions, lines > 0 ? lines : Math.round(bytes / BYTES_PER_LINE));
}

export function filesOfTree(tree: Tree): MapFile[] {
  const paths: string[] = new Array<string>(tree.nodeCount).fill("");
  const files: MapFile[] = [];
  for (let node = 1; node < tree.nodeCount; node++) {
    const parentPath = paths[tree.parents[node] ?? 0] ?? "";
    const name = tree.names[node] ?? "";
    const nodeKind = tree.kinds[node];
    const isRest = nodeKind === NodeKind.rest;
    const path = isRest ? parentPath : parentPath === "" ? name : `${parentPath}/${name}`;
    paths[node] = path;
    if (nodeKind === NodeKind.directory) continue;
    const kind = kindOf(tree.statuses[node] ?? 0);
    const additions = tree.additions[node] ?? 0;
    const bytes = tree.bytes[node] ?? 0;
    files.push({
      index: files.length,
      leaf: isRest ? LeafKind.rest : nodeKind === NodeKind.collapsedDirectory ? LeafKind.folder : LeafKind.file,
      path,
      name,
      kind,
      additions,
      deletions: tree.deletions[node] ?? 0,
      lines: lineCount(tree.lines[node] ?? 0, additions, bytes, kind),
      bytes,
      files: tree.fileCounts[node] ?? 1,
      movedFrom: tree.movedFrom[node] ?? "",
    });
  }
  return files;
}

export function filesOfPreview(preview: Preview): MapFile[] {
  return preview.paths.map((path, index) => {
    const kind = kindOf(preview.statuses[index] ?? 0);
    const additions = preview.additions[index] ?? 0;
    return {
      index,
      leaf: LeafKind.file,
      path,
      name: path.slice(path.lastIndexOf("/") + 1),
      kind,
      additions,
      deletions: preview.deletions[index] ?? 0,
      lines: lineCount(preview.lines[index] ?? 0, additions, 0, kind),
      bytes: 0,
      files: 1,
      movedFrom: "",
    };
  });
}

export function isChanged(file: MapFile): boolean {
  return file.kind !== FileKind.untouched;
}

export function changedLines(file: MapFile): number {
  return file.additions + file.deletions;
}

/** The ending with its dot, or NO_EXTENSION for "Makefile" and ".gitignore". */
export const NO_EXTENSION = "no extension";

export function extensionOf(file: MapFile): string {
  const dot = file.name.lastIndexOf(".");
  return dot > 0 && dot < file.name.length - 1 ? file.name.slice(dot).toLowerCase() : NO_EXTENSION;
}

export interface ExtensionCount {
  readonly extension: string;
  readonly count: number;
}

/** The changed files' extensions, most common first and files without one last. */
export function countExtensions(files: readonly MapFile[]): ExtensionCount[] {
  const counts = new Map<string, number>();
  for (const file of files) {
    if (isChanged(file)) counts.set(extensionOf(file), (counts.get(extensionOf(file)) ?? 0) + 1);
  }
  return [...counts]
    .map(([extension, count]) => ({ extension, count }))
    .sort((a, b) => {
      const aLast = a.extension === NO_EXTENSION ? 1 : 0;
      const bLast = b.extension === NO_EXTENSION ? 1 : 0;
      return aLast - bLast || b.count - a.count || (a.extension < b.extension ? -1 : 1);
    });
}
