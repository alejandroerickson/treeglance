// Methodology: decode answers as docs/wire-format.md has them, then break
// one rule at a time and expect a throw that names it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeFoundFolders, decodeHome, decodeJob, decodeLocalProgress, decodeProblem, encodeChangeKey } from "./decode-local.ts";

// a.ts is new, and lib is a folder of three files that nothing changed in.
const preview = {
  names: ["", "a.ts", "lib"],
  parents: [-1, 0, 0],
  kinds: [0, 1, 2],
  statuses: [0, 1, 0],
  bytes: [0, 90, 400],
  additions: [0, 5, 0],
  deletions: [0, 0, 0],
  fileCounts: [0, 1, 3],
  lines: [0, 0, 0],
  movedFrom: ["", "", ""],
};
const counts = { title: "t", changedFiles: 1, additions: 5, deletions: 0, openedAt: "2026-12-26T10:00:00Z", preview };
const home = () => ({
  version: 1,
  canChooseFolder: true,
  recent: [
    { ...counts, pullRequest: { owner: "a", repo: "b", number: 7 }, place: "" },
    { ...counts, folder: "/code/app", base: "main", place: "~/app" },
    { ...counts, folder: "/code/app", place: "~/app" },
    { ...counts, comparison: { owner: "a", repo: "b", base: "main", head: "feature/x" }, place: "" },
    { ...counts, comparison: { owner: "a", repo: "b", base: "", head: "81f6d0e" }, place: "" },
  ],
});

test("decodes the opening page's list", () => {
  const { recent, canChooseFolder } = decodeHome(home());
  assert.equal(canChooseFolder, true);
  assert.deepEqual(recent.map((change) => change.key), [
    { kind: "pullRequest", reference: { owner: "a", repo: "b", number: 7 } },
    { kind: "folder", folder: "/code/app", base: "main", head: "" },
    { kind: "folder", folder: "/code/app", base: "", head: "" },
    { kind: "comparison", reference: { owner: "a", repo: "b", base: "main", head: "feature/x" } },
    { kind: "comparison", reference: { owner: "a", repo: "b", base: "", head: "81f6d0e" } },
  ]);
  assert.equal(recent[0]?.openedAtMs, Date.parse("2026-12-26T10:00:00Z"));
  assert.deepEqual([recent[0]?.preview.nodeCount, recent[0]?.preview.fileCounts[2]], [3, 3]);
  assert.deepEqual(encodeChangeKey(recent[1]!.key), { folder: "/code/app", base: "main" });
  // A branch of the folder's own git, compared without the files on the disk, goes there and back.
  const ofGit = decodeHome({ ...home(), recent: [{ ...counts, folder: "/code/app", base: "main", head: "draft", place: "~/app" }] }).recent[0]!.key;
  assert.deepEqual(ofGit, { kind: "folder", folder: "/code/app", base: "main", head: "draft" });
  assert.deepEqual(encodeChangeKey(ofGit), { folder: "/code/app", base: "main", head: "draft" });
  assert.deepEqual(encodeChangeKey(recent[3]!.key), { comparison: { owner: "a", repo: "b", base: "main", head: "feature/x" } });
});

test("rejects a list that breaks the contract", () => {
  assert.throws(() => decodeHome({ ...home(), version: 2 }), /version/);
  const uneven = { ...home(), recent: [{ ...counts, folder: "/a", place: "", preview: { ...preview, lines: [] } }] };
  assert.throws(() => decodeHome(uneven), /one entry per node/);
  const nameless = { ...home(), recent: [{ ...counts, pullRequest: { owner: "-", repo: "b", number: 7 }, place: "" }] };
  assert.throws(() => decodeHome(nameless), /must name one/);
  const headless = { ...home(), recent: [{ ...counts, comparison: { owner: "a", repo: "b", base: "main", head: "" }, place: "" }] };
  assert.throws(() => decodeHome(headless), /at each end/);
  const dotted = { ...home(), recent: [{ ...counts, comparison: { owner: "a", repo: "b", base: "a..b", head: "x" }, place: "" }] };
  assert.throws(() => decodeHome(dotted), /at each end/);
});

test("decodes progress, folders, jobs and problems", () => {
  assert.equal(decodeLocalProgress({ stage: "fetching", changedFiles: 3, objects: 5, objectsTotal: 9 }).objects, 5);
  assert.throws(() => decodeLocalProgress({ stage: "fetching", changedFiles: 3, objects: 10, objectsTotal: 9 }), /at most 9/);
  assert.throws(() => decodeLocalProgress({ stage: "resting", changedFiles: 3, objects: 0, objectsTotal: 0 }), /known stage/);
  assert.throws(() => decodeFoundFolders({ folders: [] }), /not an empty list/);
  assert.equal(decodeJob({ id: "0af3" }), "0af3");
  assert.throws(() => decodeJob({ id: "../x" }), /hexadecimal/);
  assert.deepEqual(decodeProblem({ error: "busy", message: "Wait." }), { code: "busy", message: "Wait.", advice: "" });
});
