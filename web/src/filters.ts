// What the reader is looking for: words in a path, kinds of change, file
// types. A file that does not match stays where it is and fades. Pure.

import { extensionOf, type FileKind, isChanged, type MapFile } from "./files.ts";

export interface Filters {
  /** Words that must all be somewhere in the path, whatever their case. */
  readonly find: string;
  /** None means any, here and below. */
  readonly kinds: ReadonlySet<FileKind>;
  readonly types: ReadonlySet<string>;
}

export const NO_FILTERS: Filters = { find: "", kinds: new Set(), types: new Set() };

export function isFiltering(filters: Filters): boolean {
  return filters.find.trim() !== "" || filters.kinds.size > 0 || filters.types.size > 0;
}

/** 1 for each file that matches, by its index; null when nothing is looked for. Untouched files never match. */
export function matchFiles(files: readonly MapFile[], filters: Filters): Uint8Array | null {
  if (!isFiltering(filters)) return null;
  const { kinds, types } = filters;
  const words = filters.find.toLowerCase().split(/\s+/).filter((word) => word !== "");
  const matches = new Uint8Array(files.length);
  for (const file of files) {
    if (!isChanged(file)) continue;
    if (kinds.size > 0 && !kinds.has(file.kind)) continue;
    if (types.size > 0 && !types.has(extensionOf(file))) continue;
    if (words.length > 0) {
      const text = `${file.path} ${file.movedFrom}`.toLowerCase();
      if (!words.every((word) => text.includes(word))) continue;
    }
    matches[file.index] = 1;
  }
  return matches;
}
