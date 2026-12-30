// Methodology: what the page says, for the cases where it would be easy to
// leave something out or to say it wrong: progress, failures, a change that
// is not all there, and tiles that stand for more than one file.

import { test } from "node:test";
import assert from "node:assert/strict";
import { decodePullRequestData, NodeKind } from "./decode.ts";
import { describeFailure } from "./failure.ts";
import { FileKind, LeafKind } from "./files.ts";
import { folderBelow, rowKeyTarget, sortFiles } from "./file-list.ts";
import { iconOpacity } from "./floating.ts";
import { splitMono } from "./notice.ts";
import { FileOrder } from "./query.ts";
import { folderSteps, localPullRequestSteps, webSteps } from "./steps.ts";
import { comparedWith, describeChange } from "./summary.ts";
import { loadFixtureJson, makeFile, numbered, TINY_FIXTURE } from "./test-support.ts";
import { buildMapTree, SizeMode } from "./map-tree.ts";
import { describeFile, describeFolder, placeTooltip } from "./tooltip.ts";

test("the steps say what is done, what is under way and how far", () => {
  const read = (steps: ReturnType<typeof folderSteps>): string => steps.map((step) => `${step.state}: ${step.label}${step.detail === "" ? "" : ` (${step.detail})`}`).join(", ");
  assert.equal(read(folderSteps()), "now: Comparing with git, later: Drawing the map");
  const fetching = localPullRequestSteps({ stage: "fetching", changedFiles: 186, objects: 500, objectsTotal: 2000 });
  assert.equal(read(fetching), "done: Found on GitHub (186 files), now: Fetching with git (500 of 2,000 objects), later: Drawing the map");
  assert.equal(fetching[1]?.fraction, 0.25);
  assert.equal(localPullRequestSteps({ stage: "fetching", changedFiles: 1, objects: 0, objectsTotal: 0 })[1]?.fraction, null);
  assert.equal(read(webSteps({ stage: "files", filesFetched: 100, filesTotal: 300, treeEntries: 0 })).split(", ")[1], "now: Listing the changed files (100 of 300)");
  assert.equal(webSteps({ stage: "tree", filesFetched: 300, filesTotal: 300, treeEntries: 5 }).length, 4);
});

test("a map that leaves something out says so", () => {
  const cut = decodePullRequestData(loadFixtureJson(TINY_FIXTURE));
  assert.deepEqual(describeChange(cut).notes, ["The repository has 57 files, so its untouched folders are one tile each."]);
  const data = { ...cut, tree: { ...cut.tree, kinds: cut.tree.kinds.map((kind) => (kind === NodeKind.collapsedDirectory ? NodeKind.file : kind)) } };
  assert.deepEqual(describeChange(data).notes, []);
  assert.match(describeChange({ ...data, truncatedFiles: true }).notes.join(" "), /Not every file is here/);
  const { pullRequest } = data;
  const same = { additions: pullRequest.additions, deletions: pullRequest.deletions, changedFiles: pullRequest.changedFiles };
  assert.deepEqual(describeChange({ ...data, pullRequest: { ...pullRequest, onGitHub: same } }).notes, []);
  assert.deepEqual(describeChange({ ...data, pullRequest: { ...pullRequest, onGitHub: { ...same, changedFiles: 8 } } }).notes, ["GitHub counts 8 files, +435 −378."]);
  const large = { ...pullRequest, changedFiles: 3412, onGitHub: { ...same, changedFiles: 3412 } };
  assert.deepEqual(describeChange({ ...data, pullRequest: large }).notes, ["All 3,412 files are on the map. GitHub's own list stops at 3,000."]);
});

test("a failure on the website says what to do", () => {
  const limited = describeFailure({ kind: "apiError", error: { code: "github_rate_limited", message: "", httpStatus: 503, retryAfterSeconds: 90 } }, "a/b#1");
  assert.equal(limited.retryAfterSeconds, 90);
  assert.match(limited.problem.advice, /in 2.min/);
  const missing = describeFailure({ kind: "apiError", error: { code: "not_found", message: "", httpStatus: 404, retryAfterSeconds: null } }, "a/b#1");
  assert.match(missing.problem.message, /a\/b#1/);
});

test("what happened to a file", () => {
  assert.equal(describeFile(makeFile("a", { additions: 10, lines: 100 })), "Edited, about 10% of the file");
  assert.equal(describeFile(makeFile("a", { additions: 1, lines: 10_000 })), "Edited, about 1% of the file");
  assert.equal(describeFile(makeFile("a", { additions: 0 })), "Edited, with no lines to count");
  assert.equal(describeFile(makeFile("a", { kind: FileKind.moved, additions: 0, movedFrom: "b/c.ts" })), "Moved from b/c.ts");
  assert.equal(describeFile(makeFile("a", { kind: FileKind.moved, additions: 50, movedFrom: "" })), "Moved, and edited, about 50% of the file");
  assert.equal(describeFile(makeFile("a", { kind: FileKind.untouched, leaf: LeafKind.folder, files: 12 })), "12 untouched files");
});

test("how many files of a folder changed", () => {
  const untouched = { kind: FileKind.untouched, additions: 0 };
  const files = numbered([makeFile("a/x"), makeFile("a/y", untouched), makeFile("b/x"), makeFile("b/y"), makeFile("c/x", untouched), makeFile("c/y", untouched)]);
  const root = buildMapTree(files, SizeMode.lines, () => false);
  const said = Object.fromEntries(root.children.map((folder) => [folder.name, describeFolder(folder)]));
  assert.deepEqual(said, { a: "1 of 2 files changed", b: "2 changed files", c: "2 untouched files" });
  assert.equal(describeFolder(root), "3 of 6 files changed");
});

test("words to type are told apart from the rest", () => {
  assert.deepEqual(splitMono("Run `gh auth login`, then try again."), [
    { text: "Run ", isMono: false },
    { text: "gh auth login", isMono: true },
    { text: ", then try again.", isMono: false },
  ]);
});

test("the tooltip keeps off its tile", () => {
  const size = { width: 200, height: 60 };
  const window = { width: 1000, height: 800 };
  assert.deepEqual(placeTooltip({ x: 100, y: 100, width: 50, height: 50 }, { x: 120, y: 120 }, size, window), { x: 100, y: 158 });
  assert.equal(placeTooltip({ x: 100, y: 700, width: 50, height: 80 }, { x: 120, y: 720 }, size, window).y, 632, "above when there is no room below");
  assert.equal(placeTooltip({ x: 0, y: -50, width: 900, height: 900 }, { x: 990, y: 300 }, size, window).y, 318, "at the pointer when the tile fills the window");
  assert.equal(placeTooltip(null, { x: 990, y: 790 }, size, window).x, 792, "never past the edge");
  assert.equal(placeTooltip(null, { x: 640, y: 400 }, size, { ...window, width: 668 }).x, 460, "nor over the panel, when the room ends there");
});

test("the panel's icon is solid near the pointer and faint far from it", () => {
  assert.equal(iconOpacity(10), 1);
  assert.equal(iconOpacity(80), 1);
  assert.equal(iconOpacity(160), 0.75);
  assert.equal(iconOpacity(Number.POSITIVE_INFINITY), 0.5);
});

test("rows say only what lies below the area, in the order asked for", () => {
  assert.equal(folderBelow("src/api/v1/a.ts", ""), "src/api/v1");
  assert.equal(folderBelow("src/api/v1/a.ts", "src/api"), "v1");
  assert.equal(folderBelow("src/api/a.ts", "src/api"), "");
  assert.equal(folderBelow("a.ts", ""), "");
  const files = [makeFile("b", { additions: 5 }), makeFile("a", { additions: 5 }), makeFile("c", { additions: 9 })];
  assert.deepEqual(sortFiles(files, FileOrder.mostChanged).map((file) => file.path), ["c", "a", "b"]);
  assert.deepEqual(sortFiles(files, FileOrder.path).map((file) => file.path), ["a", "b", "c"]);
});

test("keys move along the rows and stop at the ends", () => {
  assert.equal(rowKeyTarget("ArrowDown", 0, 3, 10), 1);
  assert.equal(rowKeyTarget("ArrowDown", 2, 3, 10), 2);
  assert.equal(rowKeyTarget("PageUp", 5, 30, 10), 0);
  assert.equal(rowKeyTarget("End", 5, 30, 10), 29);
  assert.equal(rowKeyTarget("x", 5, 30, 10), -1);
  assert.equal(rowKeyTarget("Home", 0, 0, 10), -1);
});

test("the panel says what a change is compared with, and how far that has moved since", () => {
  const read = (words: ReturnType<typeof comparedWith>): string => words.map((part) => (typeof part === "string" ? part : `[${part.strong}]`)).join("");
  assert.equal(read(comparedWith("main", 0)), "Compared with [main]");
  assert.equal(read(comparedWith("main", 1)), "Since it split from [main]. main has 1 newer commit.");
  assert.equal(read(comparedWith("release/2026", 1041)), "Since it split from [release/2026]. release/2026 has 1,041 newer commits.");
  const pull = decodePullRequestData(loadFixtureJson(TINY_FIXTURE));
  assert.equal(read(describeChange(pull).compared), "Compared with [main]");
  assert.equal(describeChange(pull).changeAddress, "", "the website has no picker to change it in");
  const local = describeChange(pull, { hasPicker: true, isOneCommit: false });
  assert.equal(local.changeAddress, "/?repository=treeglance/example&list=branches&for=pull:1&head=feature");
});

test("a comparison is called after its head, and one commit after what it says", () => {
  const { tree, fetchedAtMs } = decodePullRequestData(loadFixtureJson(TINY_FIXTURE));
  const sha = "81f6d0e53bf3b57632075b9e37590b3b37e50be3";
  const comparison = { owner: "l2beat", repo: "l2beat", url: "https://github.com/l2beat/l2beat/compare/main...blobs-page", baseRef: "main", headRef: "blobs-page", baseSha: sha, headSha: sha, title: "Charts for blobs", aheadBy: 3, behindBy: 2, swapped: false, additions: 1, deletions: 2, changedFiles: 3 };
  const data = { kind: "comparison", comparison, tree, truncatedFiles: false, truncatedTree: false, fetchedAtMs } as const;
  const compared = describeChange(data, { hasPicker: true, isOneCommit: false });
  assert.deepEqual([compared.title, compared.source.rest, compared.source.href], ["blobs-page", "l2beat/l2beat", comparison.url]);
  assert.equal(compared.changeAddress, "/?repository=l2beat/l2beat&list=branches&for=branch:blobs-page");
  const commit = describeChange({ ...data, comparison: { ...comparison, headRef: sha } }, { hasPicker: true, isOneCommit: true });
  assert.equal(commit.title, "Charts for blobs");
  assert.equal(describeChange({ ...data, comparison: { ...comparison, headRef: sha } }, { hasPicker: true, isOneCommit: false }).title, "81f6d0e", "a commit is known by the start of its hash");
  assert.deepEqual(comparedWith(sha, 0), ["Compared with ", { strong: "81f6d0e" }]);
  assert.equal(commit.changeAddress, `/?repository=l2beat/l2beat&list=branches&for=commit:${sha}`);
});
