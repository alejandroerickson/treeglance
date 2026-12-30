// What the picker lists: the repositories Tree Glance knows, the ones the
// reader's account has on GitHub, what one of them holds there, and its
// folders on this computer. See "Repositories" in docs/wire-format.md.

import { assert } from "./assert.ts";
import { expectArray, expectBoolean, expectInteger, expectObject, expectString, type JsonObject, PULL_REQUEST_STATES, type PullRequestState } from "./decode.ts";
import { expectCount, expectTime } from "./decode-local.ts";
import { isOwnerName, isPullNumber, isRepoName, type RepositoryName } from "./route.ts";

const SHA_PATTERN = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

export interface KnownRepository extends RepositoryName {
  /** How many folders on the list of what was opened belong to it. */
  readonly folders: number;
}

export interface RepositoryPull {
  readonly number: number;
  readonly title: string;
  readonly state: PullRequestState;
  readonly isDraft: boolean;
  readonly baseRef: string;
  readonly headRef: string;
  /** GitHub's own counts. */
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
  readonly updatedAtMs: number;
}

/** A branch's newest pull request. */
export interface BranchPull {
  readonly number: number;
  readonly state: PullRequestState;
  readonly baseRef: string;
}

export interface RepositoryBranch {
  readonly name: string;
  readonly sha: string;
  readonly committedAtMs: number;
  /** The first line of its last commit. */
  readonly subject: string;
  readonly pull: BranchPull | null;
}

export interface RepositoryTag {
  readonly name: string;
  /** The commit it points at. */
  readonly sha: string;
  readonly committedAtMs: number;
}

export interface RepositoryCommit {
  readonly sha: string;
  readonly subject: string;
  readonly committedAtMs: number;
  /** The pull request it came in with, 0 for none. */
  readonly pull: number;
}

export interface Repository extends RepositoryName {
  /** "" for an empty repository. */
  readonly defaultBranch: string;
  /** Updated last first. */
  readonly pulls: readonly RepositoryPull[];
  /** Newest commit first, without the default branch and without those whose pull request was merged. */
  readonly branches: readonly RepositoryBranch[];
  readonly branchesMerged: number;
  /** Newest commit first. */
  readonly tags: readonly RepositoryTag[];
  /** Of the default branch, newest first. */
  readonly commits: readonly RepositoryCommit[];
}

export interface RepositoryFolder {
  readonly folder: string;
  readonly place: string;
  /** "" when no branch is checked out. */
  readonly headRef: string;
  readonly headSha: string;
  readonly committedAtMs: number;
  /** What a click compares it with, "" when there is nothing. */
  readonly baseRef: string;
  /** Commits it has that baseRef lacks. */
  readonly ahead: number;
  /** Files that differ from its last commit, untracked ones included. */
  readonly uncommitted: number;
}

/** One of the repositories that the reader's account has on GitHub. */
export interface AccountRepository extends RepositoryName {
  readonly isPrivate: boolean;
  readonly isFork: boolean;
  readonly isArchived: boolean;
  /** null for a repository that nothing was pushed to. */
  readonly pushedAtMs: number | null;
  readonly description: string;
}

export interface Account {
  readonly login: string;
  /** Every repository that GitHub has for the account, listed or not. */
  readonly total: number;
  /** The ones pushed to last, newest first. */
  readonly repositories: readonly AccountRepository[];
}

export function decodeAccount(json: unknown): Account {
  const object = expectObject(json, "account");
  const login = expectString(object["login"], "login");
  assert(isOwnerName(login), "login must be an account's name on GitHub");
  return {
    login,
    total: expectCount(object["total"], "total"),
    repositories: expectArray(object["repositories"], "repositories").map((value) => {
      const one = expectObject(value, "repositories[]");
      return {
        ...decodeName(one, "repositories[]"),
        isPrivate: expectBoolean(one["isPrivate"], "repositories[].isPrivate"),
        isFork: expectBoolean(one["isFork"], "repositories[].isFork"),
        isArchived: expectBoolean(one["isArchived"], "repositories[].isArchived"),
        pushedAtMs: one["pushedAt"] === "" ? null : expectTime(one["pushedAt"], "repositories[].pushedAt"),
        description: expectString(one["description"], "repositories[].description"),
      };
    }),
  };
}

export function decodeRepositories(json: unknown): KnownRepository[] {
  return expectArray(expectObject(json, "repositories")["repositories"], "repositories").map((value) => {
    const object = expectObject(value, "repositories[]");
    return { ...decodeName(object, "repositories[]"), folders: expectCount(object["folders"], "repositories[].folders") };
  });
}

function decodeName(object: JsonObject, context: string): RepositoryName {
  const owner = expectString(object["owner"], `${context}.owner`);
  const repo = expectString(object["repo"], `${context}.repo`);
  assert(isOwnerName(owner) && isRepoName(repo), `${context} must name a repository on GitHub`);
  return { owner, repo };
}

export function decodeRepository(json: unknown): Repository {
  const object = expectObject(json, "repository");
  return {
    ...decodeName(object, "repository"),
    defaultBranch: expectString(object["defaultBranch"], "defaultBranch"),
    pulls: expectArray(object["pulls"], "pulls").map(decodePull),
    branches: expectArray(object["branches"], "branches").map(decodeBranch),
    branchesMerged: expectCount(object["branchesMerged"], "branchesMerged"),
    tags: expectArray(object["tags"], "tags").map(decodeTag),
    commits: expectArray(object["commits"], "commits").map(decodeCommit),
  };
}

function decodePull(value: unknown): RepositoryPull {
  const object = expectObject(value, "pulls[]");
  return {
    number: expectPullNumber(object["number"], "pulls[].number"),
    title: expectString(object["title"], "pulls[].title"),
    state: expectState(object["state"], "pulls[].state"),
    isDraft: expectBoolean(object["isDraft"], "pulls[].isDraft"),
    baseRef: expectRef(object["baseRef"], "pulls[].baseRef"),
    headRef: expectRef(object["headRef"], "pulls[].headRef"),
    additions: expectCount(object["additions"], "pulls[].additions"),
    deletions: expectCount(object["deletions"], "pulls[].deletions"),
    changedFiles: expectCount(object["changedFiles"], "pulls[].changedFiles"),
    updatedAtMs: expectTime(object["updatedAt"], "pulls[].updatedAt"),
  };
}

function decodeBranch(value: unknown): RepositoryBranch {
  const object = expectObject(value, "branches[]");
  return {
    name: expectRef(object["name"], "branches[].name"),
    sha: expectSha(object["sha"], "branches[].sha"),
    committedAtMs: expectTime(object["committedAt"], "branches[].committedAt"),
    subject: expectString(object["subject"], "branches[].subject"),
    pull: object["pull"] === null ? null : decodeBranchPull(object["pull"]),
  };
}

function decodeBranchPull(value: unknown): BranchPull {
  const object = expectObject(value, "branches[].pull");
  return {
    number: expectPullNumber(object["number"], "branches[].pull.number"),
    state: expectState(object["state"], "branches[].pull.state"),
    baseRef: expectRef(object["baseRef"], "branches[].pull.baseRef"),
  };
}

function decodeTag(value: unknown): RepositoryTag {
  const object = expectObject(value, "tags[]");
  return {
    name: expectRef(object["name"], "tags[].name"),
    sha: expectSha(object["sha"], "tags[].sha"),
    committedAtMs: expectTime(object["committedAt"], "tags[].committedAt"),
  };
}

function decodeCommit(value: unknown): RepositoryCommit {
  const object = expectObject(value, "commits[]");
  const pull = expectCount(object["pull"], "commits[].pull");
  assert(pull === 0 || isPullNumber(pull), "commits[].pull must be a pull request number, or 0");
  return {
    sha: expectSha(object["sha"], "commits[].sha"),
    subject: expectString(object["subject"], "commits[].subject"),
    committedAtMs: expectTime(object["committedAt"], "commits[].committedAt"),
    pull,
  };
}

export function decodeRepositoryFolders(json: unknown): RepositoryFolder[] {
  return expectArray(expectObject(json, "folders")["folders"], "folders").map((value) => {
    const object = expectObject(value, "folders[]");
    const folder = expectString(object["folder"], "folders[].folder");
    assert(folder !== "", "folders[].folder must not be empty");
    const baseRef = expectString(object["baseRef"], "folders[].baseRef");
    const ahead = expectCount(object["ahead"], "folders[].ahead");
    assert(baseRef !== "" || ahead === 0, "folders[].ahead must be 0 without a baseRef");
    return {
      folder,
      place: expectString(object["place"], "folders[].place"),
      headRef: expectString(object["headRef"], "folders[].headRef"),
      headSha: expectSha(object["headSha"], "folders[].headSha"),
      committedAtMs: expectTime(object["committedAt"], "folders[].committedAt"),
      baseRef,
      ahead,
      uncommitted: expectCount(object["uncommitted"], "folders[].uncommitted"),
    };
  });
}

function expectPullNumber(value: unknown, context: string): number {
  const number = expectInteger(value, 1, Number.MAX_SAFE_INTEGER, context);
  assert(isPullNumber(number), `${context} must be a pull request number`);
  return number;
}

function expectState(value: unknown, context: string): PullRequestState {
  const state = expectString(value, context);
  assert((PULL_REQUEST_STATES as readonly string[]).includes(state), `${context} must be open, closed or merged`);
  return state as PullRequestState;
}

function expectRef(value: unknown, context: string): string {
  const ref = expectString(value, context);
  assert(ref !== "", `${context} must not be empty`);
  return ref;
}

function expectSha(value: unknown, context: string): string {
  const sha = expectString(value, context);
  assert(SHA_PATTERN.test(sha), `${context} must be a commit hash`);
  return sha;
}
