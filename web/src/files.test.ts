// Methodology: turn the hand-written fixture, which has every kind of node,
// into files and compare them one by one; then count extensions of names
// that are easy to get wrong.

import { test } from "node:test";
import assert from "node:assert/strict";
import { decodePullRequestData } from "./decode.ts";
import { countExtensions, extensionOf, FileKind, filesOfPreview, filesOfTree, LeafKind, NO_EXTENSION } from "./files.ts";
import { loadFixtureJson, makeFile, TINY_FIXTURE } from "./test-support.ts";

test("every leaf of the tree is a file on the map", () => {
  const files = filesOfTree(decodePullRequestData(loadFixtureJson(TINY_FIXTURE)).tree);
  assert.deepEqual(
    files.map((file) => [file.path, file.leaf, file.kind, file.files]),
    [
      ["package-lock.json", LeafKind.file, FileKind.edited, 1],
      ["README.md", LeafKind.file, FileKind.edited, 1],
      ["docs", LeafKind.folder, FileKind.untouched, 30],
      ["LICENSE", LeafKind.file, FileKind.untouched, 1],
      ["src/app.ts", LeafKind.file, FileKind.edited, 1],
      ["src/old.ts", LeafKind.file, FileKind.deleted, 1],
      ["src/new-name.ts", LeafKind.file, FileKind.moved, 1],
      ["src/index.ts", LeafKind.file, FileKind.untouched, 1],
      ["src/components", LeafKind.folder, FileKind.untouched, 12],
      ["src", LeafKind.rest, FileKind.untouched, 7],
      ["src/util/math.ts", LeafKind.file, FileKind.new, 1],
      ["src/util/math.test.ts", LeafKind.file, FileKind.new, 1],
    ],
  );
  assert.deepEqual(files.map((file) => file.index), files.map((_, index) => index));
  assert.deepEqual([files[0]?.lines, files[5]?.lines, files[10]?.lines], [3200, 0, 60], "known, gone, and all of a new one");
  assert.equal(files[7]?.lines, Math.round(300 / 36), "a length that is not known comes from the size");
  assert.equal(files[6]?.movedFrom, "src/old-name.ts");
});

test("a preview has files of the same sort", () => {
  const [file] = filesOfPreview({ paths: ["src/a.ts"], statuses: [2], additions: [5], deletions: [1], lines: [40] });
  assert.deepEqual([file?.name, file?.kind, file?.lines], ["a.ts", FileKind.edited, 40]);
});

test("extensions are counted for changed files, those without one last", () => {
  const paths = ["Makefile", ".gitignore", "a.TS", "b.ts", "c.test.ts", "d.md", "trailing.", "e.md", "f.md", "g.md"];
  assert.equal(extensionOf(makeFile("x/.env")), NO_EXTENSION);
  const files = [...paths.map((path) => makeFile(path)), makeFile("h.css", { kind: FileKind.untouched })];
  assert.deepEqual(countExtensions(files), [
    { extension: ".md", count: 4 },
    { extension: ".ts", count: 3 },
    { extension: NO_EXTENSION, count: 3 },
  ]);
});
