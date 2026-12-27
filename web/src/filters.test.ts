// Methodology: a handful of files that differ in one respect each, and the
// paths that each filter leaves.

import { test } from "node:test";
import assert from "node:assert/strict";
import { FileKind } from "./files.ts";
import { type Filters, isFiltering, matchFiles, NO_FILTERS } from "./filters.ts";
import { makeFile, numbered } from "./test-support.ts";

const FILES = numbered([
  makeFile("src/Api/users.ts", { kind: FileKind.new }),
  makeFile("src/api/users.test.ts"),
  makeFile("src/ui/list.tsx"),
  makeFile("docs/api.md", { kind: FileKind.deleted }),
  makeFile("lib/new.ts", { kind: FileKind.moved, movedFrom: "legacy/old.ts" }),
  makeFile("api/untouched.ts", { kind: FileKind.untouched }),
]);

function found(filters: Partial<Filters>): string[] {
  const matches = matchFiles(FILES, { ...NO_FILTERS, ...filters });
  assert.ok(matches !== null);
  return FILES.filter((file) => matches[file.index] === 1).map((file) => file.path);
}

test("nothing asked for is not the same as nothing found", () => {
  assert.equal(matchFiles(FILES, NO_FILTERS), null);
  assert.ok(!isFiltering({ ...NO_FILTERS, find: "  " }));
  assert.deepEqual(found({ find: "nowhere" }), []);
});

test("all the words have to be in the path, in any case and order", () => {
  assert.deepEqual(found({ find: "api" }), ["src/Api/users.ts", "src/api/users.test.ts", "docs/api.md"]);
  assert.deepEqual(found({ find: " TEST  api " }), ["src/api/users.test.ts"]);
  assert.deepEqual(found({ find: "legacy" }), ["lib/new.ts"], "a moved file is found by where it was");
});

test("kinds and types add up within a row, and narrow each other", () => {
  assert.deepEqual(found({ kinds: new Set([FileKind.new, FileKind.deleted]) }), ["src/Api/users.ts", "docs/api.md"]);
  assert.deepEqual(found({ types: new Set([".md", ".tsx"]) }), ["src/ui/list.tsx", "docs/api.md"]);
  assert.deepEqual(found({ find: "api", kinds: new Set([FileKind.new, FileKind.deleted]), types: new Set([".ts"]) }), ["src/Api/users.ts"]);
});
