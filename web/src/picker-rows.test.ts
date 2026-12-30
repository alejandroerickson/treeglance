// Methodology: one made-up repository, and for each list what its rows say
// and where a click on each leads, as the picker's reader would check them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { changeAddress } from "./address.ts";
import type { Account, Repository, RepositoryFolder } from "./decode-repository.ts";
import { accountRows, branchRows, commitRows, completeSubject, countOpenPulls, folderRows, matchesFind, type PickerRow, pullRows, tagRows, targetRows } from "./picker-rows.ts";

const sha = (digit: string): string => digit.repeat(40);
const AT = Date.parse("2026-10-12T13:00:00Z");
const counts = { additions: 5, deletions: 2, changedFiles: 3 };

const REPOSITORY: Repository = {
  owner: "l2beat",
  repo: "l2beat",
  defaultBranch: "main",
  pulls: [
    { number: 9, title: "Blobs page", state: "open", isDraft: true, baseRef: "main", headRef: "blobs-page", updatedAtMs: AT, ...counts },
    { number: 8, title: "New router", state: "merged", isDraft: false, baseRef: "release", headRef: "router", updatedAtMs: AT, ...counts },
    { number: 7, title: "One table", state: "closed", isDraft: false, baseRef: "main", headRef: "one-table", updatedAtMs: AT, ...counts },
  ],
  branches: [
    { name: "blobs-page", sha: sha("a"), committedAtMs: AT, subject: "Charts", pull: { number: 9, state: "open", baseRef: "main" } },
    { name: "hotfix", sha: sha("b"), committedAtMs: AT, subject: "Fix the date", pull: { number: 6, state: "closed", baseRef: "release" } },
    { name: "ideas", sha: sha("c"), committedAtMs: AT, subject: "Notes", pull: null },
  ],
  branchesMerged: 2,
  tags: [
    { name: "v1.2.0", sha: sha("1"), committedAtMs: AT },
    { name: "v1.1.0", sha: sha("2"), committedAtMs: AT },
  ],
  commits: [
    { sha: sha("d"), subject: "New router (#8)", committedAtMs: AT + 5, pull: 8 },
    { sha: sha("e"), subject: "Bump", committedAtMs: AT, pull: 0 },
  ],
};

const said = (rows: readonly PickerRow[]): string[] => rows.map((row) => `${row.name} | ${row.detail} | ${row.key === null ? "asks" : changeAddress(row.key)}`);

test("a pull request is compared with the branch it goes into", () => {
  assert.deepEqual(said(pullRows(REPOSITORY, "all")), [
    "#9 Blobs page | blobs-page into main · open · draft | /l2beat/l2beat/pull/9",
    "#8 New router | router into release · merged | /l2beat/l2beat/pull/8",
    "#7 One table | one-table into main · closed | /l2beat/l2beat/pull/7",
  ]);
  assert.deepEqual(said(pullRows(REPOSITORY, "merged")), ["#8 New router | router into release | /l2beat/l2beat/pull/8"], "under one state, a row does not repeat it");
  assert.deepEqual(pullRows(REPOSITORY, "open")[0]?.subject, { kind: "pull", number: 9, head: "blobs-page" });
  assert.equal(pullRows(REPOSITORY, "all")[0]?.counts?.changedFiles, 3);
  assert.equal(countOpenPulls(REPOSITORY), 1);
});

test("a branch is compared with its pull request's base, or else the default branch", () => {
  assert.deepEqual(said(branchRows(REPOSITORY)), [
    "blobs-page | Compared with main · #9 open | /l2beat/l2beat/compare/main...blobs-page",
    "hotfix | Compared with release · #6 closed | /l2beat/l2beat/compare/release...hotfix",
    "ideas | Compared with main | /l2beat/l2beat/compare/main...ideas",
  ]);
  assert.deepEqual(said(branchRows({ ...REPOSITORY, defaultBranch: "" })).at(-1), "ideas | Nothing to compare with yet | asks");
});

test("a commit is compared with the one before it", () => {
  assert.deepEqual(said(commitRows(REPOSITORY)), [`New router (#8) | ddddddd · #8 | /l2beat/l2beat/commit/${sha("d")}`, `Bump | eeeeeee | /l2beat/l2beat/commit/${sha("e")}`]);
});

test("a tag is compared with the tag before it, and what is in no tag yet comes first", () => {
  const rows = tagRows(REPOSITORY);
  assert.deepEqual(said(rows), [
    "main | Compared with v1.2.0 | /l2beat/l2beat/compare/v1.2.0...main",
    "v1.2.0 | Compared with v1.1.0 | /l2beat/l2beat/compare/v1.1.0...v1.2.0",
    "v1.1.0 | No earlier tag is listed | asks",
  ]);
  assert.equal(rows[0]?.whenMs, AT + 5, "the default branch is as new as its newest commit");
  assert.deepEqual(tagRows({ ...REPOSITORY, tags: [] }), []);
});

test("folders with something new come apart from the rest", () => {
  const folder: RepositoryFolder = { folder: "/code/l2beat", place: "~/l2beat", headRef: "blobs-page", headSha: sha("a"), committedAtMs: AT, baseRef: "origin/main", ahead: 3, uncommitted: 1 };
  const { fresh, rest } = folderRows([
    folder,
    { ...folder, folder: "/code/b", place: "~/b", ahead: 1, uncommitted: 0 },
    { ...folder, folder: "/code/c", place: "~/c", ahead: 0, uncommitted: 2 },
    { ...folder, folder: "/code/d", place: "~/d", headRef: "", baseRef: "", ahead: 0, uncommitted: 0 },
  ]);
  assert.deepEqual(said(fresh), [
    "~/l2beat | blobs-page · 1 file not committed · 3 commits ahead of origin/main | /folder?path=/code/l2beat",
    "~/b | blobs-page · 1 commit ahead of origin/main | /folder?path=/code/b",
    "~/c | blobs-page · 2 files not committed | /folder?path=/code/c",
  ]);
  assert.deepEqual(said(rest), ["~/d | Commit aaaaaaa · nothing new | /folder?path=/code/d"]);
});

test("what something can be compared with leaves itself out, and has the default branch first", () => {
  const names = (list: "branches" | "commits" | "tags", subject: Parameters<typeof targetRows>[2]): string[] => targetRows(REPOSITORY, list, subject).map((row) => `${row.name} (${row.detail}) ${row.ref}`);
  assert.deepEqual(names("branches", { kind: "branch", name: "hotfix" }), ["main (The default branch) main", "blobs-page (#9 open) blobs-page", "ideas (Notes) ideas"]);
  assert.deepEqual(names("branches", { kind: "pull", number: 9, head: "blobs-page" }), ["main (The default branch) main", "hotfix (#6 closed) hotfix", "ideas (Notes) ideas"]);
  assert.equal(names("branches", { kind: "branch", name: "main" }).includes("main (The default branch) main"), false);
  assert.equal(names("branches", { kind: "tag", name: "ideas" }).length, 4, "a tag may be called as a branch is");
  assert.deepEqual(names("tags", { kind: "tag", name: "v1.2.0" }), [`v1.1.0 (2222222) v1.1.0`]);
  assert.deepEqual(names("commits", { kind: "commit", sha: sha("d") }), [`Bump (eeeeeee) ${sha("e")}`]);
  assert.equal(names("commits", { kind: "folder", folder: "/code/l2beat" }).length, 2);
});

test("a pull request named only by its number gets its branch from the list", () => {
  assert.deepEqual(completeSubject({ kind: "pull", number: 8, head: "" }, REPOSITORY), { kind: "pull", number: 8, head: "router" });
  assert.deepEqual(completeSubject({ kind: "pull", number: 8, head: "as-the-map-said" }, REPOSITORY), { kind: "pull", number: 8, head: "as-the-map-said" });
  assert.deepEqual(completeSubject({ kind: "pull", number: 5, head: "" }, REPOSITORY), { kind: "pull", number: 5, head: "" });
});

test("words in the box find rows by either line", () => {
  const row = { name: "#9 Blobs page", detail: "blobs-page into main · open" };
  for (const find of ["blobs", "PAGE main", "#9", "open blobs"]) assert.equal(matchesFind(row, find), true, find);
  for (const find of ["router", "blobs merged"]) assert.equal(matchesFind(row, find), false, find);
});

test("the account's repositories say what sets each apart, then what it is", () => {
  const plain = { isPrivate: false, isFork: false, isArchived: false, pushedAtMs: AT, description: "" };
  const account: Account = {
    login: "octocat",
    total: 4,
    repositories: [
      { ...plain, owner: "octocat", repo: "Hello-World", description: "My first repository" },
      { ...plain, owner: "octo-org", repo: "plans", isPrivate: true, description: "What comes next" },
      { ...plain, owner: "octocat", repo: "old-fork", isFork: true, isArchived: true, pushedAtMs: null },
      { ...plain, owner: "octocat", repo: "bare" },
    ],
  };
  const rows = accountRows(account);
  assert.deepEqual(
    rows.map((row) => `${row.name} | ${row.detail} | ${row.whenMs}`),
    [`octocat/Hello-World | My first repository | ${AT}`, `octo-org/plans | Private · What comes next | ${AT}`, "octocat/old-fork | Fork · Archived | null", `octocat/bare |  | ${AT}`],
  );
  // The box finds by the name and by what GitHub says of it.
  assert.deepEqual(rows.filter((row) => matchesFind(row, "private next")).map((row) => row.name), ["octo-org/plans"]);
  assert.deepEqual(rows.filter((row) => matchesFind(row, "octocat/")).map((row) => row.repository.repo), ["Hello-World", "old-fork", "bare"]);
});
