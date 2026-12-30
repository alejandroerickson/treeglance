// Methodology: one made-up repository, and for each list what its rows say
// and where a click on each leads, as the picker's reader would check them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { changeAddress } from "./address.ts";
import type { Account, ForYouPull, Repository, RepositoryFolder } from "./decode-repository.ts";
import {
  accountOwners,
  accountRows,
  branchRows,
  commitRows,
  completeSubject,
  countAsking,
  countPulls,
  folderRows,
  forYouRows,
  githubCompare,
  listedFrom,
  localCompare,
  matchesFind,
  type PickerRow,
  pullRows,
  stopNote,
  tagRows,
  targetRows,
} from "./picker-rows.ts";

const sha = (digit: string): string => digit.repeat(40);
const AT = Date.parse("2026-10-12T13:00:00Z");
const counts = { additions: 5, deletions: 2, changedFiles: 3 };

const REPOSITORY: Repository = {
  owner: "l2beat",
  repo: "l2beat",
  defaultBranch: "main",
  login: "monalisa",
  totals: { pullsOpen: 2, pullsDone: 2, branches: 6, tags: 2, commits: 2 },
  pulls: [
    { number: 9, title: "Blobs page", state: "open", isDraft: true, baseRef: "main", headRef: "blobs-page", updatedAtMs: AT, author: "ines-b", isOwn: false, asksReview: true, hasCounts: true, ...counts },
    { number: 8, title: "New router", state: "merged", isDraft: false, baseRef: "release", headRef: "router", updatedAtMs: AT, author: "monalisa", isOwn: true, asksReview: false, hasCounts: false, additions: 0, deletions: 0, changedFiles: 0 },
    { number: 7, title: "One table", state: "closed", isDraft: false, baseRef: "main", headRef: "one-table", updatedAtMs: AT, author: "", isOwn: false, asksReview: false, hasCounts: false, additions: 0, deletions: 0, changedFiles: 0 },
    { number: 6, title: "Prompt", state: "open", isDraft: false, baseRef: "main", headRef: "prompt", updatedAtMs: AT, author: "monalisa", isOwn: true, asksReview: false, hasCounts: true, ...counts },
  ],
  branches: [
    { name: "blobs-page", sha: sha("a"), committedAtMs: AT, subject: "Charts", pull: { number: 9, state: "open", baseRef: "main" } },
    { name: "hotfix", sha: sha("b"), committedAtMs: AT, subject: "Fix the date", pull: { number: 6, state: "closed", baseRef: "release" } },
    { name: "ideas", sha: sha("c"), committedAtMs: AT, subject: "Notes", pull: null },
  ],
  branchesMerged: 2,
  branchesRead: 6,
  areBranchesNewest: false,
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
const ON_GITHUB = githubCompare(REPOSITORY);

test("a pull request says who wrote it, and is compared with the branch it goes into", () => {
  assert.deepEqual(said(pullRows(REPOSITORY, "all")), [
    "#9 Blobs page | ines-b asks for your review · blobs-page into main · open · draft | /l2beat/l2beat/pull/9",
    "#8 New router | monalisa · router into release · merged | /l2beat/l2beat/pull/8",
    // The account that wrote it is gone.
    "#7 One table | one-table into main · closed | /l2beat/l2beat/pull/7",
    "#6 Prompt | monalisa · prompt into main · open | /l2beat/l2beat/pull/6",
  ]);
  assert.deepEqual(said(pullRows(REPOSITORY, "merged")), ["#8 New router | monalisa · router into release | /l2beat/l2beat/pull/8"], "under one state, a row does not repeat it");
  assert.deepEqual(pullRows(REPOSITORY, "open")[0]?.subject, { kind: "pull", number: 9, head: "blobs-page" });
  assert.equal(pullRows(REPOSITORY, "all")[0]?.counts?.changedFiles, 3);
  assert.equal(pullRows(REPOSITORY, "all")[1]?.counts, null, "a merged one comes without counts, and its row shows none");
});

test("the reader's own pull requests, and the ones that wait for the reader, can be listed alone", () => {
  const numbers = (rows: readonly PickerRow[]): string => rows.map((row) => row.name.split(" ")[0]).join(" ");
  assert.equal(numbers(pullRows(REPOSITORY, "open", "mine")), "#6");
  assert.equal(numbers(pullRows(REPOSITORY, "open", "review")), "#9");
  assert.equal(numbers(pullRows(REPOSITORY, "all", "mine")), "#8 #6");
  assert.equal(numbers(pullRows(REPOSITORY, "closed", "mine")), "");
  // The buttons count within the state that is shown.
  assert.deepEqual(countPulls(REPOSITORY, "open"), { mine: 1, review: 1 });
  assert.deepEqual(countPulls(REPOSITORY, "merged"), { mine: 1, review: 0 });
  assert.deepEqual(countPulls(REPOSITORY, "all"), { mine: 2, review: 1 });
});

test("a list says where it stops when GitHub has more than it holds", () => {
  // Everything is listed: nothing to say.
  for (const list of ["pulls", "branches", "commits", "tags", "folders"] as const) assert.equal(listedFrom(REPOSITORY, list, "all"), "", list);
  const large: Repository = { ...REPOSITORY, totals: { pullsOpen: 204, pullsDone: 11654, branches: 409, tags: 3689, commits: 15677 } };
  assert.equal(listedFrom(large, "pulls", "open"), "the 2 most recently updated of 204 open pull requests");
  assert.equal(listedFrom(large, "pulls", "merged"), "the 2 most recently updated of 11,654 merged and closed pull requests");
  assert.equal(listedFrom(large, "pulls", "closed"), listedFrom(large, "pulls", "merged"));
  assert.equal(listedFrom(large, "pulls", "all"), "the 2 most recently updated of 204 open pull requests and the 2 most recently updated of 11,654 merged and closed ones");
  assert.equal(listedFrom({ ...large, totals: { ...large.totals, pullsOpen: 2 } }, "pulls", "all"), "the 2 most recently updated of 11,654 merged and closed pull requests");
  assert.equal(listedFrom({ ...large, totals: { ...large.totals, pullsDone: 2 } }, "pulls", "all"), "the 2 most recently updated of 204 open pull requests");
  assert.equal(listedFrom(large, "commits", "all"), "the 2 most recent of 15,677 commits on main");
  assert.equal(listedFrom(large, "tags", "all"), "the 2 most recent of 3,689 tags");
  // GitHub gives branches in no order of use; a folder's own git gives the ones with the newest commits.
  assert.equal(listedFrom(large, "branches", "all"), "the 6 branches that GitHub lists first, of 409");
  assert.equal(listedFrom({ ...large, areBranchesNewest: true }, "branches", "all"), "the 6 most recent of 409 branches");
  assert.equal(listedFrom(large, "folders", "all"), "");

  const from = listedFrom(large, "pulls", "open");
  assert.equal(stopNote(from, false, "", 2), "These are the 2 most recently updated of 204 open pull requests.");
  assert.equal(stopNote(listedFrom(large, "pulls", "merged"), true, "", 1), "These are from the 2 most recently updated of 11,654 merged and closed pull requests.");
  // With words to find, it says how many rows they found, and among what.
  assert.equal(stopNote(from, false, "blobs", 1), "1 found among the 2 most recently updated of 204 open pull requests.");
  assert.equal(stopNote(from, false, "importer", 0), "Nothing among the 2 most recently updated of 204 open pull requests is called “importer”.");
  assert.equal(stopNote("", false, "importer", 0), "", "a list that holds everything says nothing of where it stops");
  for (const text of [from, stopNote(from, true, "", 2), stopNote(from, false, "x", 3)]) assert.doesNotMatch(text, /\blast\b/, "“last” can mean the oldest");
});

test("a branch is compared with its pull request's base, or else the default branch", () => {
  assert.deepEqual(said(branchRows(REPOSITORY, ON_GITHUB)), [
    "blobs-page | Compared with main · #9 open | /l2beat/l2beat/compare/main...blobs-page",
    "hotfix | Compared with release · #6 closed | /l2beat/l2beat/compare/release...hotfix",
    "ideas | Compared with main | /l2beat/l2beat/compare/main...ideas",
  ]);
  assert.deepEqual(said(branchRows({ ...REPOSITORY, defaultBranch: "" }, ON_GITHUB)).at(-1), "ideas | Nothing to compare with yet | asks");
});

test("what a folder's own git holds is compared in the folder, not on GitHub", () => {
  const inFolder = localCompare("/code/my notes");
  assert.deepEqual(said(branchRows(REPOSITORY, inFolder)).at(-1), "ideas | Compared with main | /folder?path=/code/my+notes&base=main&head=ideas");
  assert.deepEqual(said(commitRows(REPOSITORY, inFolder))[1], `Bump | eeeeeee | /folder?path=/code/my+notes&head=${sha("e")}`);
  assert.deepEqual(said(tagRows(REPOSITORY, inFolder))[1], "v1.2.0 | Compared with v1.1.0 | /folder?path=/code/my+notes&base=v1.1.0&head=v1.2.0");
  assert.equal(inFolder("main", "a..b"), null, "a name that an address cannot carry");
});

test("a commit is compared with the one before it", () => {
  assert.deepEqual(said(commitRows(REPOSITORY, ON_GITHUB)), [`New router (#8) | ddddddd · #8 | /l2beat/l2beat/commit/${sha("d")}`, `Bump | eeeeeee | /l2beat/l2beat/commit/${sha("e")}`]);
});

test("a tag is compared with the tag before it, and what is in no tag yet comes first", () => {
  const rows = tagRows(REPOSITORY, ON_GITHUB);
  assert.deepEqual(said(rows), [
    "main | Compared with v1.2.0 | /l2beat/l2beat/compare/v1.2.0...main",
    "v1.2.0 | Compared with v1.1.0 | /l2beat/l2beat/compare/v1.1.0...v1.2.0",
    "v1.1.0 | No earlier tag is listed | asks",
  ]);
  assert.equal(rows[0]?.whenMs, AT + 5, "the default branch is as new as its newest commit");
  assert.deepEqual(tagRows({ ...REPOSITORY, tags: [] }, ON_GITHUB), []);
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

test("the account's repositories say what sets each apart, what it is, and what is open in it", () => {
  const plain = { isPrivate: false, isFork: false, isArchived: false, pushedAtMs: AT, description: "", openPulls: 0 };
  const account: Account = {
    login: "octocat",
    total: 4,
    repositories: [
      { ...plain, owner: "octocat", repo: "Hello-World", description: "My first repository", openPulls: 10 },
      { ...plain, owner: "octo-org", repo: "plans", isPrivate: true, description: "What comes next", openPulls: 1 },
      { ...plain, owner: "octocat", repo: "old-fork", isFork: true, isArchived: true, pushedAtMs: null },
      { ...plain, owner: "Octocat", repo: "bare" },
    ],
  };
  const asking = new Map([
    ["octocat/hello-world", 2],
    ["octo-org/plans", 1],
  ]);
  const rows = accountRows(account, "", new Set(["octo-org/plans"]), asking);
  assert.deepEqual(
    rows.map((row) => `${row.name} | ${row.detail} | ${row.pulls} | ${row.whenMs} | ${row.isKept}`),
    [
      `octocat/Hello-World | My first repository | 10 open · 2 ask for your review | ${AT} | false`,
      `octo-org/plans | Private · What comes next | 1 open · 1 asks for your review | ${AT} | true`,
      "octocat/old-fork | Fork · Archived |  | null | false",
      `Octocat/bare |  |  | ${AT} | false`,
    ],
  );
  // The box finds by the name and by what GitHub says of it.
  assert.deepEqual(rows.filter((row) => matchesFind(row, "private next")).map((row) => row.name), ["octo-org/plans"]);
  assert.deepEqual(rows.filter((row) => matchesFind(row, "octocat/")).map((row) => row.repository.repo), ["Hello-World", "old-fork", "bare"]);
  // One owner's repositories alone, however the owner is spelled; the owner with the most comes first.
  assert.deepEqual(accountRows(account, "OCTOCAT", new Set(), new Map()).map((row) => row.repository.repo), ["Hello-World", "old-fork", "bare"]);
  assert.deepEqual(accountOwners(account), [{ owner: "octocat", count: 3 }, { owner: "octo-org", count: 1 }]);
});

test("what waits for the reader names its repository on every row", () => {
  const pull: ForYouPull = { owner: "Northwind", repo: "atlas", number: 468, title: "Remove the old importer", isDraft: false, baseRef: "main", headRef: "drop-importer", updatedAtMs: AT, author: "ines-b", ...counts };
  const rows = forYouRows([pull, { ...pull, number: 7, author: "", isDraft: true }]);
  assert.deepEqual(said(rows), [
    "#468 Remove the old importer | Northwind/atlas · ines-b · drop-importer into main | /Northwind/atlas/pull/468",
    "#7 Remove the old importer | Northwind/atlas · drop-importer into main · draft | /Northwind/atlas/pull/7",
  ]);
  assert.deepEqual([...countAsking([pull, pull, { ...pull, repo: "ledger" }])], [["northwind/atlas", 2], ["northwind/ledger", 1]]);
});
