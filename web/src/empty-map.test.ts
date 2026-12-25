// Methodology: an empty map has one of two causes, filters or nothing to
// draw; each case states which and checks that the text blames the right one.

import { test } from "node:test";
import assert from "node:assert/strict";
import { type BranchData, decodePullRequestData } from "./decode.ts";
import { emptyMapText } from "./empty-map.ts";
import { DEFAULT_FILTERS, SizeMode } from "./model.ts";
import { loadFixtureJson, TINY_FIXTURE } from "./test-support.ts";

const pullRequest = decodePullRequestData(loadFixtureJson(TINY_FIXTURE));
const branch: BranchData = {
  kind: "branch",
  branch: {
    repo: "wtreef", headRef: "main", baseRef: "origin/main", baseSha: "a".repeat(40), headSha: "a".repeat(40),
    uncommitted: false, additions: 0, deletions: 0, changedFiles: 0,
  },
  tree: pullRequest.tree,
  truncatedFiles: false,
  truncatedTree: false,
  fetchedAtMs: 0,
};
const context = { ...DEFAULT_FILTERS, sizeMode: SizeMode.context };

test("with changes to show, an empty map is the filters' doing", () => {
  assert.equal(emptyMapText(branch, 3, DEFAULT_FILTERS), "No files match these filters.");
  assert.equal(emptyMapText(pullRequest, 7, DEFAULT_FILTERS), "No files match these filters.");
});

test("without changes, it says so and how to see the repository anyway", () => {
  assert.equal(emptyMapText(branch, 0, DEFAULT_FILTERS), "No changes compared with origin/main. Switch Size to Context to see the whole repository.");
  const unchanged = { ...pullRequest, pullRequest: { ...pullRequest.pullRequest, changedFiles: 0 } };
  assert.match(emptyMapText(unchanged, 0, DEFAULT_FILTERS), /^This pull request changes no files\./);
});

test("changed files GitHub counts but does not list are not called no changes", () => {
  const unlisted = { ...pullRequest, truncatedFiles: true, pullRequest: { ...pullRequest.pullRequest, changedFiles: 5000 } };
  assert.match(emptyMapText(unlisted, 0, DEFAULT_FILTERS), /^GitHub did not list the changed files\./);
});

test("Context draws unchanged files, so there only filters can empty the map", () => {
  assert.equal(emptyMapText(branch, 0, context), "No files match these filters.");
});
