// Methodology: decode the picker's answers as docs/wire-format.md has them,
// then break one rule at a time and expect a throw that names it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeAccount, decodeRepositories, decodeRepository, decodeRepositoryFolders } from "./decode-repository.ts";

const SHA = "81f6d0e53bf3b57632075b9e37590b3b37e50be3";
const AT = "2026-10-12T13:00:00Z";

const repository = () => ({
  owner: "l2beat",
  repo: "l2beat",
  defaultBranch: "main",
  pulls: [{ number: 13157, title: "Blobs page", state: "open", isDraft: false, baseRef: "main", headRef: "blobs-page", additions: 10859, deletions: 109, changedFiles: 95, updatedAt: AT }],
  branches: [
    { name: "blobs-page", sha: SHA, committedAt: AT, subject: "Charts", pull: { number: 13157, state: "open", baseRef: "main" } },
    { name: "ideas", sha: SHA, committedAt: AT, subject: "Notes", pull: null },
  ],
  branchesMerged: 12,
  tags: [{ name: "v1.2.0", sha: SHA, committedAt: AT }],
  commits: [
    { sha: SHA, subject: "Blobs page (#13000)", committedAt: AT, pull: 13000 },
    { sha: SHA, subject: "Bump", committedAt: AT, pull: 0 },
  ],
});

const folder = () => ({ folder: "/code/l2beat", place: "~/l2beat", headRef: "blobs-page", headSha: SHA, committedAt: AT, baseRef: "origin/main", ahead: 3, uncommitted: 30 });

test("decodes the repositories Tree Glance knows", () => {
  assert.deepEqual(decodeRepositories({ repositories: [{ owner: "l2beat", repo: "l2beat", folders: 2 }] }), [{ owner: "l2beat", repo: "l2beat", folders: 2 }]);
  assert.deepEqual(decodeRepositories({ repositories: [] }), []);
  assert.throws(() => decodeRepositories({ repositories: [{ owner: "-", repo: "l2beat", folders: 0 }] }), /must name a repository/);
  assert.throws(() => decodeRepositories({ repositories: [{ owner: "l2beat", repo: "l2beat", folders: -1 }] }), /folders must be at least 0/);
  assert.throws(() => decodeRepositories([]), /must be an object/);
});

test("decodes what a repository has on GitHub", () => {
  const decoded = decodeRepository(repository());
  assert.deepEqual([decoded.owner, decoded.defaultBranch, decoded.branchesMerged], ["l2beat", "main", 12]);
  assert.equal(decoded.pulls[0]?.updatedAtMs, Date.parse(AT));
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
    { owner: "octocat", repo: "Hello-World", isPrivate: false, isFork: false, isArchived: false, pushedAt: AT, description: "My first repository" },
    { owner: "octo-org", repo: "secret.plans", isPrivate: true, isFork: true, isArchived: true, pushedAt: "", description: "" },
  ],
});

test("decodes the repositories of the reader's account", () => {
  const decoded = decodeAccount(account());
  assert.equal(decoded.login, "octocat");
  assert.equal(decoded.total, 342);
  assert.deepEqual(decoded.repositories[0], { owner: "octocat", repo: "Hello-World", isPrivate: false, isFork: false, isArchived: false, pushedAtMs: Date.parse(AT), description: "My first repository" });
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
  ];
  for (const [name, change] of broken) assert.throws(() => decodeAccount(change(account())), name);
});
