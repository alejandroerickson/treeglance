// Methodology: hide each sort of thing by the name its tile gives, and check
// which files that takes off the map; then read names the way links have
// them, older links included.

import { test } from "node:test";
import assert from "node:assert/strict";
import { FileKind, LeafKind } from "./files.ts";
import { hiddenName, isHiddenBy, knownHiddenNames } from "./hidden.ts";
import { buildMapTree, eachFile, type MapNode, SizeMode } from "./map-tree.ts";
import { makeFile, numbered } from "./test-support.ts";

const FILES = numbered([
  makeFile("src/api/a.ts", { kind: FileKind.new }),
  makeFile("src/api/b.ts", { kind: FileKind.new }),
  makeFile("src/api/c.ts"),
  makeFile("src/api/d.ts"),
  makeFile("src/api", { leaf: LeafKind.rest, name: "", kind: FileKind.untouched, additions: 0, files: 9 }),
  makeFile("src/apis.ts"),
  makeFile("lib", { kind: FileKind.deleted, additions: 0, deletions: 5 }),
  makeFile("lib/x.ts", { kind: FileKind.new }),
  makeFile("top.md"),
]);

const hiddenPaths = (names: readonly string[]): string[] => FILES.filter((file) => isHiddenBy(new Set(names), file)).map((file) => file.path);

test("hiding what a tile or an area stands for takes off exactly its files", () => {
  const root = buildMapTree(FILES, SizeMode.bytes, () => false);
  const visit = (node: MapNode): void => {
    const own: number[] = [];
    eachFile(node, (_, file) => own.push(file.index));
    const name = hiddenName(node);
    if (node === root) assert.equal(name, "");
    else assert.deepEqual(FILES.filter((file) => isHiddenBy(new Set([name]), file)).map((file) => file.index), own.sort((a, b) => a - b), name);
    node.children.forEach(visit);
  };
  visit(root);
});

test("a folder's name takes what is below it, not what starts like it", () => {
  assert.deepEqual(hiddenPaths(["src/api/"]), ["src/api/a.ts", "src/api/b.ts", "src/api/c.ts", "src/api/d.ts", "src/api"]);
  assert.deepEqual(hiddenPaths(["src/api/*new"]), ["src/api/a.ts", "src/api/b.ts"]);
  assert.deepEqual(hiddenPaths(["src/api/*rest"]), ["src/api"]);
  assert.deepEqual(hiddenPaths(["lib"]), ["lib"], "the deleted file");
  assert.deepEqual(hiddenPaths(["lib/"]), ["lib/x.ts"], "the folder that took its place");
});

test("a link's names are kept when they mean something here", () => {
  assert.deepEqual([...knownHiddenNames(new Set(["src/api", "top.md", "gone.ts", "lib", "src/api/*new", "src/api/*deleted"]), FILES)], ["src/api/", "top.md", "lib", "src/api/*new"]);
  assert.equal(knownHiddenNames(new Set(), FILES).size, 0);
});
