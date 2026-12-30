// Methodology: decode the committed fixtures (one hand-written, one built
// from a real PR) and check the typed output; then break one contract
// invariant at a time in a copy of the tiny fixture and expect a throw that
// names the broken rule.

import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeApiError, decodeBranchData, decodeComparisonData, decodeLoadProgress, decodeLocalData, decodePullRequestData, FileStatus, NodeKind, parseRetryAfter } from "./decode.ts";
import { filesOfTree, isChanged } from "./files.ts";
import { loadFixtureJson, REAL_FIXTURE, TINY_FIXTURE } from "./test-support.ts";

type TreeJson = Record<string, unknown[]>;

function tinyWithTree(mutate: (tree: TreeJson) => void): Record<string, unknown> {
  const json = loadFixtureJson(TINY_FIXTURE);
  mutate(json["tree"] as TreeJson);
  return json;
}

test("decodes the tiny fixture into typed columns", () => {
  const data = decodePullRequestData(loadFixtureJson(TINY_FIXTURE));
  assert.equal(data.pullRequest.owner, "treeglance");
  assert.equal(data.pullRequest.state, "merged");
  assert.equal(data.tree.nodeCount, 15);
  assert.ok(data.tree.parents instanceof Int32Array);
  assert.ok(data.tree.bytes instanceof Float64Array);
  assert.equal(data.tree.kinds[12], NodeKind.rest);
  assert.equal(data.tree.statuses[7], FileStatus.deleted);
  assert.equal(data.tree.deletions[7], 85);
  assert.equal(data.tree.lines[2], 3200);
  assert.equal(data.tree.movedFrom[8], "src/old-name.ts");
  assert.equal(data.pullRequest.onGitHub, null);
  assert.equal(data.truncatedFiles, false);
  assert.equal(data.fetchedAtMs, Date.parse("2026-10-12T13:00:00Z"));
});

test("decodes the real l2beat fixture", () => {
  const data = decodePullRequestData(loadFixtureJson(REAL_FIXTURE));
  assert.equal(data.pullRequest.number, 13157);
  assert.ok(data.tree.nodeCount > 100);
  let changedFiles = 0;
  for (let index = 0; index < data.tree.nodeCount; index++) {
    if (data.tree.statuses[index] !== FileStatus.unchanged) changedFiles++;
  }
  assert.equal(changedFiles, data.pullRequest.changedFiles);
});

/** The local server's body: the tiny fixture's tree around a branch instead of a pull request. */
function tinyBranchJson(): Record<string, unknown> {
  const json = loadFixtureJson(TINY_FIXTURE);
  const pullRequest = json["pullRequest"] as Record<string, unknown>;
  delete json["pullRequest"];
  json["branch"] = {
    repo: "treeglance",
    folder: "/code/treeglance",
    place: "~/treeglance",
    headRef: "local-mode",
    baseRef: "origin/main",
    baseSha: pullRequest["baseSha"],
    headSha: pullRequest["headSha"],
    uncommitted: true,
    additions: 10,
    deletions: 2,
    changedFiles: 3,
  };
  return json;
}

test("decodes a local branch", () => {
  const data = decodeBranchData(tinyBranchJson());
  assert.equal(data.kind, "branch");
  assert.equal(data.branch.headRef, "local-mode");
  assert.equal(data.branch.uncommitted, true);
  assert.deepEqual([data.branch.folder, data.branch.place], ["/code/treeglance", "~/treeglance"]);
  assert.equal(data.tree.nodeCount, 15);
});

test("the local server shows a branch or a pull request", () => {
  assert.equal(decodeLocalData(tinyBranchJson()).kind, "branch");
  assert.equal(decodeLocalData(loadFixtureJson(TINY_FIXTURE)).kind, "pullRequest");
});

test("a local branch must be whole and name its base", () => {
  const truncated = tinyBranchJson();
  truncated["truncated"] = { files: true, tree: false };
  assert.throws(() => decodeBranchData(truncated), /never truncated/);
  const baseless = tinyBranchJson();
  (baseless["branch"] as Record<string, unknown>)["baseRef"] = "";
  assert.throws(() => decodeBranchData(baseless), /baseRef/);
  assert.throws(() => decodeBranchData(loadFixtureJson(TINY_FIXTURE)), /branch/, "a pull request body is not a branch");
});

/** The local server's body for two points of a repository: the tiny fixture's tree around a comparison. */
function tinyComparisonJson(): Record<string, unknown> {
  const json = loadFixtureJson(TINY_FIXTURE);
  const pullRequest = json["pullRequest"] as Record<string, unknown>;
  delete json["pullRequest"];
  json["comparison"] = {
    owner: "l2beat",
    repo: "l2beat",
    url: "https://github.com/l2beat/l2beat/compare/main...blobs-page",
    baseRef: "main",
    headRef: "blobs-page",
    baseSha: pullRequest["baseSha"],
    headSha: pullRequest["headSha"],
    title: "Charts for blobs",
    aheadBy: 3,
    behindBy: 41,
    swapped: false,
    additions: 120,
    deletions: 14,
    changedFiles: 9,
  };
  return json;
}

test("decodes a comparison", () => {
  const data = decodeLocalData(tinyComparisonJson());
  assert.equal(data.kind, "comparison");
  assert.equal(data.kind === "comparison" && data.comparison.behindBy, 41);
  assert.equal(data.kind === "comparison" && data.comparison.headRef, "blobs-page");
  assert.equal(data.tree.nodeCount, 15);
});

test("rejects a comparison that breaks the contract", () => {
  const cases: ReadonlyArray<[string, unknown, RegExp]> = [
    ["owner", "-bad", /owner/],
    ["url", "https://example.com/x", /github\.com/],
    ["headRef", "", /headRef/],
    ["baseSha", "abc", /baseSha/],
    ["behindBy", -1, /at least 0/],
    ["swapped", "no", /swapped must be a boolean/],
    ["title", undefined, /title must be a string/],
  ];
  for (const [field, value, message] of cases) {
    const json = tinyComparisonJson();
    (json["comparison"] as Record<string, unknown>)[field] = value;
    assert.throws(() => decodeComparisonData(json), message, field);
  }
  const truncated = tinyComparisonJson();
  truncated["truncated"] = { files: false, tree: true };
  assert.throws(() => decodeComparisonData(truncated), /never truncated/);
});

const violations: ReadonlyArray<[string, (tree: TreeJson) => void, RegExp]> = [
  ["root with a name", (tree) => (tree["names"]![0] = "x"), /root name/],
  ["root with a parent", (tree) => (tree["parents"]![0] = 0), /root parent/],
  ["parent after child", (tree) => (tree["parents"]![6] = 9), /after its parent/],
  ["file as a parent", (tree) => (tree["parents"]![6] = 2), /must be a directory/],
  ["directory with bytes", (tree) => (tree["bytes"]![1] = 10), /must not carry bytes/],
  ["file counting twice", (tree) => (tree["fileCounts"]![3] = 2), /count as one file/],
  ["unchanged file with additions", (tree) => (tree["additions"]![5] = 1), /no additions/],
  ["collapsed directory with a status", (tree) => (tree["statuses"]![4] = 2), /must be unchanged/],
  ["rest node with no files", (tree) => (tree["fileCounts"]![12] = 0), /at least one file/],
  ["rest node with a name", (tree) => (tree["names"]![12] = "more"), /must be unnamed/],
  ["name with a slash", (tree) => (tree["names"]![6] = "a/b"), /must not contain/],
  ["empty file name", (tree) => (tree["names"]![6] = ""), /must have a name/],
  ["duplicate sibling", (tree) => (tree["names"]![7] = "app.ts"), /duplicates a sibling/],
  ["unknown kind", (tree) => (tree["kinds"]![5] = 4), /at most 3/],
  ["unknown status", (tree) => (tree["statuses"]![6] = 5), /at most 4/],
  ["negative bytes", (tree) => (tree["bytes"]![6] = -1), /at least 0/],
  ["fractional additions", (tree) => (tree["additions"]![6] = 1.5), /integer/],
  ["short column", (tree) => tree["deletions"]!.pop(), /one entry per node/],
  ["empty directory", (tree) => {
    const added = { names: "empty", parents: 0, movedFrom: "" };
    for (const [name, column] of Object.entries(tree)) column.push(name in added ? added[name as keyof typeof added] : 0);
  }, /must not be empty/],
];

for (const [name, mutate, message] of violations) {
  test(`rejects ${name}`, () => {
    assert.throws(() => decodePullRequestData(tinyWithTree(mutate)), message);
  });
}

test("a folder needs no changes to have its files listed", () => {
  const untouched = tinyWithTree((tree) => {
    for (const node of [13, 14]) tree["statuses"]![node] = tree["additions"]![node] = tree["deletions"]![node] = tree["lines"]![node] = 0;
  });
  assert.equal(decodePullRequestData(untouched).tree.nodeCount, 15);
});

// Node 9 is the expanded folder src/util, and 7 the deleted file src/old.ts beside it.
test("a changed file may have the name of a folder it replaced or was replaced by, once", () => {
  const { tree } = decodePullRequestData(tinyWithTree((columns) => (columns["names"]![7] = "util")));
  assert.equal(filesOfTree(tree).filter(isChanged).length, 7, "neither is dropped");
  const twice = tinyWithTree((columns) => (columns["names"]![6] = columns["names"]![7] = "util"));
  assert.throws(() => decodePullRequestData(twice), /duplicates a sibling/);
  const unchanged = tinyWithTree((columns) => (columns["names"]![11] = "util"));
  assert.throws(() => decodePullRequestData(unchanged), /duplicates a sibling/, "an unchanged folder may not");
});

test("rejects a second rest node in one directory", () => {
  const json = tinyWithTree((tree) => {
    tree["names"]!.push("");
    tree["parents"]!.push(1);
    tree["kinds"]!.push(3);
    tree["statuses"]!.push(0);
    tree["bytes"]!.push(10);
    tree["additions"]!.push(0);
    tree["deletions"]!.push(0);
    tree["fileCounts"]!.push(1);
    tree["lines"]!.push(0);
    tree["movedFrom"]!.push("");
  });
  assert.throws(() => decodePullRequestData(json), /duplicates a sibling/);
});

test("rejects bad pull request metadata", () => {
  const cases: ReadonlyArray<[string, unknown, RegExp]> = [
    ["owner", "-bad", /owner/],
    ["repo", "..", /repo/],
    ["state", "draft", /state/],
    ["headSha", "abc", /headSha/],
    ["url", "https://example.com/x", /github\.com/],
    ["additions", -1, /at least 0/],
  ];
  for (const [field, value, message] of cases) {
    const json = loadFixtureJson(TINY_FIXTURE);
    (json["pullRequest"] as Record<string, unknown>)[field] = value;
    assert.throws(() => decodePullRequestData(json), message, field);
  }
});

test("a pull request read with git carries GitHub's own counts beside it", () => {
  const json = loadFixtureJson(TINY_FIXTURE);
  (json["pullRequest"] as Record<string, unknown>)["onGitHub"] = { additions: 1, deletions: 2, changedFiles: 3 };
  assert.deepEqual(decodePullRequestData(json).pullRequest.onGitHub, { additions: 1, deletions: 2, changedFiles: 3 });
  (json["pullRequest"] as Record<string, unknown>)["onGitHub"] = { additions: 1, deletions: 2 };
  assert.throws(() => decodePullRequestData(json), /onGitHub\.changedFiles/);
});

test("rejects an unknown wire format version", () => {
  const json = loadFixtureJson(TINY_FIXTURE);
  json["version"] = 2;
  assert.throws(() => decodePullRequestData(json), /version/);
});

test("decodes error responses and pairs codes with HTTP statuses", () => {
  const nowMs = Date.parse("2026-10-12T13:00:00Z");
  const rateLimited = decodeApiError(429, { error: "too_many_requests", message: "slow down" }, "30", nowMs);
  assert.equal(rateLimited.code, "too_many_requests");
  assert.equal(rateLimited.retryAfterSeconds, 30);
  const notFound = decodeApiError(404, { error: "not_found", message: "nope" }, null, nowMs);
  assert.equal(notFound.retryAfterSeconds, null);
  assert.equal(decodeApiError(500, { error: "internal_error", message: "internal error" }, null, nowMs).code, "internal_error");
  assert.throws(() => decodeApiError(500, { error: "not_found", message: "x" }, null, nowMs), /HTTP 404/);
  assert.throws(() => decodeApiError(404, { error: "teapot", message: "x" }, null, nowMs), /known code/);
});

test("parses Retry-After as seconds or an HTTP date", () => {
  const nowMs = Date.parse("2026-10-12T13:00:00Z");
  assert.equal(parseRetryAfter("120", nowMs), 120);
  assert.equal(parseRetryAfter("Mon, 12 Oct 2026 13:01:30 GMT", nowMs), 90);
  assert.equal(parseRetryAfter("Mon, 12 Oct 2026 12:00:00 GMT", nowMs), 0);
  assert.equal(parseRetryAfter("soon", nowMs), null);
  assert.equal(parseRetryAfter(null, nowMs), null);
});

test("decodes progress and rejects counts that break the contract", () => {
  const valid = { stage: "files", filesFetched: 1200, filesTotal: 2800, treeEntries: 0 };
  assert.deepEqual(decodeLoadProgress(valid), valid);
  assert.equal(decodeLoadProgress({ stage: "idle", filesFetched: 0, filesTotal: 0, treeEntries: 0 }).stage, "idle");
  assert.throws(() => decodeLoadProgress({ ...valid, stage: "done" }), /stage must be a known stage/);
  assert.throws(() => decodeLoadProgress({ ...valid, filesFetched: 2801 }), /filesFetched must be at most 2800/);
  assert.throws(() => decodeLoadProgress({ ...valid, filesTotal: 3001 }), /filesTotal must be at most 3000/);
  assert.throws(() => decodeLoadProgress({ ...valid, treeEntries: -1 }), /treeEntries must be at least 0/);
});
