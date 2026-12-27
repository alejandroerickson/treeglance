// Methodology: a fill is checked by what it says: one hue per balance of
// lines added and deleted, one strength per share of the file, and an opened
// tile whose parts are as tall as those shares and fill it exactly.

import { test } from "node:test";
import assert from "node:assert/strict";
import { changedShare, editFill, fileFill, hasParts, tileParts } from "./fill.ts";
import { FileKind } from "./files.ts";
import { resolveLook } from "./look.ts";
import { makeFile } from "./test-support.ts";

const LOOK = resolveLook("dark", "green-red");

test("the share counts the lines that are gone as part of the file", () => {
  assert.equal(changedShare(makeFile("a", { additions: 10, deletions: 0, lines: 100 })), 0.1);
  assert.equal(changedShare(makeFile("a", { additions: 0, deletions: 100, lines: 100 })), 0.5);
  assert.equal(changedShare(makeFile("a", { additions: 0, deletions: 0 })), 0);
  assert.equal(changedShare(makeFile("a", { additions: 50, deletions: 0, lines: 0 })), 1, "a length that is not known never makes it more than all");
  assert.equal(changedShare(makeFile("a", { kind: FileKind.new, additions: 0, lines: 0 })), 1);
});

test("new and deleted files have the full colors, and no edit has more", () => {
  assert.equal(fileFill(LOOK, makeFile("a", { kind: FileKind.new })), LOOK.add);
  assert.equal(fileFill(LOOK, makeFile("a", { kind: FileKind.deleted })), LOOK.del);
  assert.equal(fileFill(LOOK, makeFile("a", { kind: FileKind.untouched })), LOOK.still);
  assert.equal(editFill(LOOK, 10, 0, 1), LOOK.add);
  assert.equal(editFill(LOOK, 0, 10, 1), LOOK.del);
  assert.equal(editFill(LOOK, 10, 10, 1), LOOK.even, "as much added as deleted has no hue");
  assert.equal(editFill(LOOK, 0, 0, 0), LOOK.same, "moved, and otherwise the same");
});

test("only what changed lines has parts to show", () => {
  assert.ok(hasParts(makeFile("a")));
  assert.ok(hasParts(makeFile("a", { kind: FileKind.moved })));
  assert.ok(!hasParts(makeFile("a", { kind: FileKind.moved, additions: 0 })));
  assert.ok(!hasParts(makeFile("a", { kind: FileKind.new })));
});

test("an opened tile is filled from top to bottom by its shares", () => {
  const parts = tileParts(LOOK, makeFile("a", { additions: 30, deletions: 10, lines: 90 }), 200);
  assert.deepEqual(parts.map((part) => Math.round(part.height)), [120, 60, 20]);
  assert.deepEqual(parts.map((part) => part.color), [LOOK.same, LOOK.add, LOOK.del]);
});

test("a part that would be too thin to see is not, and the parts still fill the tile", () => {
  for (const height of [3, 10, 80]) {
    for (const [additions, deletions, lines] of [[1, 1, 100_000], [100_000, 1, 100_000], [1, 0, 5000]] as const) {
      const parts = tileParts(LOOK, makeFile("a", { additions, deletions, lines }), height);
      const total = parts.reduce((sum, part) => sum + part.height, 0);
      assert.ok(Math.abs(total - height) < 1e-6 && parts.every((part) => part.height >= 0), `${total} of ${height}`);
      assert.ok((parts[1]?.height ?? 0) >= Math.min(2, height / 4) * 0.99);
    }
  }
});
