// Methodology: decode the picker's answers as docs/wire-format.md has them,
// then break one rule at a time and expect a throw that names it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeAccount, decodeForYou, decodeKnown, decodeLocalContents, decodeRepository, decodeRepositoryFolders } from "./decode-repository.ts";

const SHA = "81f6d0e53bf3b57632075b9e37590b3b37e50be3";
const AT = "2026-10-12T13:00:00Z";

const repository = () => ({
  owner: "l2beat",
  repo: "l2beat",
  defaultBranch: "main",
  login: "monalisa",
  totals: { pullsOpen: 204, pullsDone: 11654, branches: 409, tags: 3689, commits: 15677 },
  pulls: [
    { number: 13157, title: "Blobs page", state: "open", isDraft: false, baseRef: "main", headRef: "blobs-page", hasCounts: true, additions: 10859, deletions: 109, changedFiles: 95, updatedAt: AT, author: "ines-b", isOwn: false, asksReview: true },
  ],
  branches: [
    { name: "blobs-page", sha: SHA, committedAt: AT, subject: "Charts", pull: { number: 13157, state: "open", baseRef: "main" } },
    { name: "ideas", sha: SHA, committedAt: AT, subject: "Notes", pull: null },
  ],
  branchesMerged: 12,
  branchesRead: 100,
  tags: [{ name: "v1.2.0", sha: SHA, committedAt: AT }],
  commits: [
    { sha: SHA, subject: "Blobs page (#13000)", committedAt: AT, pull: 13000 },
    { sha: SHA, subject: "Bump", committedAt: AT, pull: 0 },
  ],
});

const folder = () => ({ folder: "/code/l2beat", place: "~/l2beat", headRef: "blobs-page", headSha: SHA, committedAt: AT, baseRef: "origin/main", ahead: 3, uncommitted: 30 });

test("decodes the repositories and folders Tree Glance knows", () => {
  const known = { repositories: [{ owner: "l2beat", repo: "l2beat", folders: 2 }], folders: [{ folder: "/code/notes", place: "~/code/notes" }], hasLogin: true };
  assert.deepEqual(decodeKnown(known), known);
  assert.deepEqual(decodeKnown({ repositories: [], folders: [], hasLogin: false }), { repositories: [], folders: [], hasLogin: false });
  assert.throws(() => decodeKnown({ ...known, repositories: [{ owner: "-", repo: "l2beat", folders: 0 }] }), /must name a repository/);
  assert.throws(() => decodeKnown({ ...known, repositories: [{ owner: "l2beat", repo: "l2beat", folders: -1 }] }), /folders must be at least 0/);
  assert.throws(() => decodeKnown({ ...known, folders: [{ folder: "", place: "" }] }), /folder must not be empty/);
  assert.throws(() => decodeKnown({ ...known, folders: undefined }), /folders must be an array/);
  assert.throws(() => decodeKnown({ ...known, hasLogin: "yes" }), /hasLogin must be a boolean/);
  assert.throws(() => decodeKnown([]), /must be an object/);
});

test("decodes what a repository has on GitHub", () => {
  const decoded = decodeRepository(repository());
  assert.deepEqual([decoded.owner, decoded.defaultBranch, decoded.branchesMerged, decoded.branchesRead, decoded.areBranchesNewest], ["l2beat", "main", 12, 100, false]);
  assert.equal(decoded.pulls[0]?.updatedAtMs, Date.parse(AT));
  assert.deepEqual([decoded.login, decoded.pulls[0]?.author, decoded.pulls[0]?.isOwn, decoded.pulls[0]?.asksReview], ["monalisa", "ines-b", false, true]);
  assert.deepEqual(decoded.totals, { pullsOpen: 204, pullsDone: 11654, branches: 409, tags: 3689, commits: 15677 });
  assert.deepEqual(decoded.branches.map((branch) => branch.pull?.number ?? null), [13157, null]);
  assert.deepEqual(decoded.commits.map((commit) => commit.pull), [13000, 0]);
  assert.equal(decodeRepository({ ...repository(), defaultBranch: "", pulls: [], branches: [], tags: [], commits: [] }).defaultBranch, "", "an empty repository");
});

test("rejects a repository that breaks the contract", () => {
  const broken: ReadonlyArray<[string, (json: ReturnType<typeof repository>) => unknown, RegExp]> = [
    ["a state GitHub does not have", (json) => ({ ...json, pulls: [{ ...json.pulls[0], state: "draft" }] }), /pulls\[\]\.state must be open, closed or merged/],
    ["a pull request without a number", (json) => ({ ...json, pulls: [{ ...json.pulls[0], number: 0 }] }), /pulls\[\]\.number/],
    ["a draft that is not said", (json) => ({ ...json, pulls: [{ ...json.pulls[0], isDraft: undefined }] }), /isDraft must be a boolean/],
    ["a branch without a name", (json) => ({ ...json, branches: [{ ...json.branches[1], name: "" }] }), /branches\[\]\.name must not be empty/],
    ["a branch whose pull request is left out", (json) => ({ ...json, branches: [{ name: "x", sha: SHA, committedAt: AT, subject: "" }] }), /branches\[\]\.pull must be an object/],
    ["a short hash", (json) => ({ ...json, tags: [{ ...json.tags[0], sha: "81f6d0e" }] }), /tags\[\]\.sha must be a commit hash/],
    ["a time that is none", (json) => ({ ...json, commits: [{ ...json.commits[0], committedAt: "yesterday" }] }), /committedAt must be a timestamp/],
    ["no count of merged branches", (json) => ({ ...json, branchesMerged: undefined }), /branchesMerged must be a number/],
    ["no totals", (json) => ({ ...json, totals: undefined }), /totals must be an object/],
    ["a negative total", (json) => ({ ...json, totals: { ...json.totals, tags: -1 } }), /totals\.tags must be at least 0/],
    ["no login", (json) => ({ ...json, login: undefined }), /login must be a string/],
    ["a pull request without an author", (json) => ({ ...json, pulls: [{ ...json.pulls[0], author: undefined }] }), /pulls\[\]\.author must be a string/],
    ["whose it is not said", (json) => ({ ...json, pulls: [{ ...json.pulls[0], isOwn: undefined }] }), /isOwn must be a boolean/],
  ];
  for (const [name, breakIt, message] of broken) assert.throws(() => decodeRepository(breakIt(repository())), message, name);
});

test("decodes a repository's folders on this computer", () => {
  const detached = { ...folder(), headRef: "", baseRef: "", ahead: 0, uncommitted: 0 };
  const folders = decodeRepositoryFolders({ folders: [folder(), detached] });
  assert.deepEqual(folders.map((one) => [one.place, one.headRef, one.ahead, one.uncommitted]), [["~/l2beat", "blobs-page", 3, 30], ["~/l2beat", "", 0, 0]]);
  assert.throws(() => decodeRepositoryFolders({ folders: [{ ...folder(), baseRef: "" }] }), /ahead must be 0 without a baseRef/);
  assert.throws(() => decodeRepositoryFolders({ folders: [{ ...folder(), folder: "" }] }), /folder must not be empty/);
  assert.throws(() => decodeRepositoryFolders({ folders: [{ ...folder(), uncommitted: true }] }), /uncommitted must be a number/);
});

const account = () => ({
  login: "octocat",
  total: 342,
  repositories: [
    { owner: "octocat", repo: "Hello-World", isPrivate: false, isFork: false, isArchived: false, pushedAt: AT, description: "My first repository", openPulls: 12 },
    { owner: "octo-org", repo: "secret.plans", isPrivate: true, isFork: true, isArchived: true, pushedAt: "", description: "", openPulls: 0 },
  ],
});

test("decodes the repositories of the reader's account", () => {
  const decoded = decodeAccount(account());
  assert.equal(decoded.login, "octocat");
  assert.equal(decoded.total, 342);
  assert.deepEqual(decoded.repositories[0], { owner: "octocat", repo: "Hello-World", isPrivate: false, isFork: false, isArchived: false, pushedAtMs: Date.parse(AT), description: "My first repository", openPulls: 12 });
  assert.equal(decoded.repositories[1]?.pushedAtMs, null, "one that nothing was pushed to has no time");
  assert.deepEqual(decodeAccount({ login: "octocat", total: 0, repositories: [] }).repositories, []);
});

test("rejects an account that breaks the contract", () => {
  const broken: ReadonlyArray<readonly [string, (value: ReturnType<typeof account>) => unknown]> = [
    ["no login", (value) => ({ ...value, login: "" })],
    ["a login that is no name", (value) => ({ ...value, login: "octo cat" })],
    ["a negative total", (value) => ({ ...value, total: -1 })],
    ["no list", (value) => ({ ...value, repositories: null })],
    ["a repository that is no name", (value) => ({ ...value, repositories: [{ ...value.repositories[0], owner: "-octocat" }] })],
    ["privacy unknown", (value) => ({ ...value, repositories: [{ ...value.repositories[0], isPrivate: undefined }] })],
    ["a time that is none", (value) => ({ ...value, repositories: [{ ...value.repositories[0], pushedAt: "yesterday" }] })],
    ["no description", (value) => ({ ...value, repositories: [{ ...value.repositories[0], description: null }] })],
    ["no count of open pull requests", (value) => ({ ...value, repositories: [{ ...value.repositories[0], openPulls: undefined }] })],
  ];
  for (const [name, change] of broken) assert.throws(() => decodeAccount(change(account())), name);
});

const forYou = () => ({
  login: "monalisa",
  source: "gh",
  searched: true,
  reviewTotal: 41,
  ownTotal: 0,
  own: [],
  review: [
    { owner: "Northwind", repo: "atlas", number: 468, title: "Remove the old importer", isDraft: false, baseRef: "main", headRef: "drop-importer", additions: 12, deletions: 6940, changedFiles: 57, updatedAt: AT, author: "ines-b" },
  ],
});

test("decodes what waits for the reader on GitHub", () => {
  const decoded = decodeForYou(forYou());
  assert.deepEqual([decoded.login, decoded.source, decoded.reviewTotal, decoded.ownTotal, decoded.own.length], ["monalisa", "gh", 41, 0, 0]);
  assert.deepEqual(decoded.review[0], { owner: "Northwind", repo: "atlas", number: 468, title: "Remove the old importer", isDraft: false, baseRef: "main", headRef: "drop-importer", additions: 12, deletions: 6940, changedFiles: 57, updatedAtMs: Date.parse(AT), author: "ines-b" });
  const broken: ReadonlyArray<readonly [string, (value: ReturnType<typeof forYou>) => unknown]> = [
    ["no login", (value) => ({ ...value, login: "" })],
    ["no list of the reader's own", (value) => ({ ...value, own: undefined })],
    ["a negative total", (value) => ({ ...value, reviewTotal: -1 })],
    ["a pull request without a number", (value) => ({ ...value, review: [{ ...value.review[0], number: 0 }] })],
    ["a pull request in no repository", (value) => ({ ...value, review: [{ ...value.review[0], owner: "" }] })],
    ["a branch without a name", (value) => ({ ...value, review: [{ ...value.review[0], headRef: "" }] })],
  ];
  for (const [name, change] of broken) assert.throws(() => decodeForYou(change(forYou())), name);
});

test("decodes what a folder's own git holds, as a repository with no pull requests", () => {
  const contents = {
    folder: "/code/notes",
    place: "~/code/notes",
    defaultBranch: "main",
    branches: [{ name: "chapter-4-draft", sha: SHA, committedAt: AT, subject: "Draft chapter four" }],
    tags: [{ name: "v2", sha: SHA, committedAt: AT }],
    commits: [{ sha: SHA, committedAt: AT, subject: "Chapter three" }],
    totals: { branches: 1, tags: 2, commits: 120 },
  };
  const decoded = decodeLocalContents(contents);
  assert.deepEqual([decoded.folder, decoded.place, decoded.defaultBranch, decoded.pulls.length, decoded.branchesMerged], ["/code/notes", "~/code/notes", "main", 0, 0]);
  assert.deepEqual([decoded.branchesRead, decoded.areBranchesNewest], [1, true]);
  assert.deepEqual(decoded.branches, [{ name: "chapter-4-draft", sha: SHA, committedAtMs: Date.parse(AT), subject: "Draft chapter four", pull: null }]);
  assert.deepEqual(decoded.commits, [{ sha: SHA, subject: "Chapter three", committedAtMs: Date.parse(AT), pull: 0 }]);
  assert.deepEqual(decoded.totals, { pullsOpen: 0, pullsDone: 0, branches: 1, tags: 2, commits: 120 });
  assert.throws(() => decodeLocalContents({ ...contents, folder: "" }), /folder must not be empty/);
  assert.throws(() => decodeLocalContents({ ...contents, branches: [{ ...contents.branches[0], sha: "81f6" }] }), /branches\[\]\.sha must be a commit hash/);
  assert.throws(() => decodeLocalContents({ ...contents, totals: undefined }), /totals must be an object/);
});
