// Shared helpers for `node --test`. Never imported by the app bundle.

import { readFileSync } from "node:fs";
import { FileKind, LeafKind, type MapFile } from "./files.ts";

export const TINY_FIXTURE = "treeglance-example-1.json";
export const REAL_FIXTURE = "l2beat-l2beat-13157.json";

/** Returns a fresh parsed copy of a fixture, so tests can mutate it freely. */
export function loadFixtureJson(name: string): Record<string, unknown> {
  const text = readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");
  return JSON.parse(text) as Record<string, unknown>;
}

/** An edited file with 10 lines added, but for what `is` says. */
export function makeFile(path: string, is: Partial<MapFile> = {}): MapFile {
  return {
    index: 0,
    leaf: LeafKind.file,
    path,
    name: path.slice(path.lastIndexOf("/") + 1),
    kind: FileKind.edited,
    additions: 10,
    deletions: 0,
    lines: 100,
    bytes: 1000,
    files: 1,
    movedFrom: "",
    ...is,
  };
}

/** Files as filesOfTree gives them, each knowing its place in the list. */
export function numbered(files: readonly MapFile[]): MapFile[] {
  return files.map((file, index) => ({ ...file, index }));
}
