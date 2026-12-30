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

/** A folder that is on this computer only: no checkout of a repository on GitHub. */
export interface LocalFolder {
  /** Its full path. */
  readonly folder: string;
  /** As people write it, with `~` for the home folder. */
  readonly place: string;
}

/** What the rail lists: the repositories on GitHub, the one used most recently first, and the folders that are on this computer only. */
export interface Known {
  readonly repositories: readonly KnownRepository[];
  readonly folders: readonly LocalFolder[];
  /** Whether Tree Glance has a GitHub login to use. GitHub was not asked whether it still takes it. */
  readonly hasLogin: boolean;
}

export interface RepositoryPull {
  readonly number: number;
  readonly title: string;
  readonly state: PullRequestState;
  readonly isDraft: boolean;
  readonly baseRef: string;
  readonly headRef: string;
  /** False for a merged or closed one, whose counts GitHub is not asked for: then the three below are 0. */
  readonly hasCounts: boolean;
  /** GitHub's own counts. */
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
  readonly updatedAtMs: number;
  /** Who wrote it, "" for an account that is gone. */
  readonly author: string;
  /** Written by the GitHub login that Tree Glance uses. */
  readonly isOwn: boolean;
  /** Waits for a review by that login, or by a team it is in. */
  readonly asksReview: boolean;
}

/** Everything of a kind that the repository has on GitHub. The lists hold the most recent of each. */
export interface RepositoryTotals {
  readonly pullsOpen: number;
  /** The merged and the closed ones together. */
  readonly pullsDone: number;
  /** With the default branch and those whose pull request was merged. */
  readonly branches: number;
  readonly tags: number;
  /** Of the default branch. */
  readonly commits: number;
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

/** What can be compared in a repository, wherever it is read from: GitHub, or a folder's own git. */
export interface Listed {
  /** "" for an empty repository. */
  readonly defaultBranch: string;
  /** The open ones that were updated most recently, and the merged and closed ones that were: the one updated most recently first. */
  readonly pulls: readonly RepositoryPull[];
  readonly totals: RepositoryTotals;
  /** Newest commit first, without the default branch and without those whose pull request was merged. */
  readonly branches: readonly RepositoryBranch[];
  readonly branchesMerged: number;
  /** How many branches the lists were made from: all of them, unless there are more than are read at once. */
  readonly branchesRead: number;
  /** Whether the branches that were read are the ones with the newest commits. GitHub gives them in no order of use. */
  readonly areBranchesNewest: boolean;
  /** Newest commit first. */
  readonly tags: readonly RepositoryTag[];
  /** Of the default branch, newest first. */
  readonly commits: readonly RepositoryCommit[];
}

export interface Repository extends RepositoryName, Listed {
  /** Whose GitHub login asked, "" when GitHub did not say. */
  readonly login: string;
}

/** What a folder's own git holds, for a folder that is on this computer only. It has no pull requests, and none of its branches is left out. */
export interface LocalContents extends Listed {
  readonly folder: string;
  readonly place: string;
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
  /** How many pull requests are open in it. */
  readonly openPulls: number;
}

/** An open pull request, with the repository it is in. */
export interface ForYouPull extends RepositoryName {
  readonly number: number;
  readonly title: string;
  readonly isDraft: boolean;
  readonly baseRef: string;
  readonly headRef: string;
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
  readonly updatedAtMs: number;
  /** Who wrote it, "" for an account that is gone. */
  readonly author: string;
}

/** Whose GitHub login Tree Glance uses, and what waits for it on GitHub. */
export interface ForYou {
  readonly login: string;
  /** "app" for the desktop app's own login, "gh" for the login of GitHub's command, otherwise the variable that holds a token. */
  readonly source: string;
  /** False when GitHub named the login and failed at looking for its pull requests: then both lists are empty, and that says nothing. */
  readonly searched: boolean;
  /** The open pull requests that wait for the login's review, the one updated most recently first. */
  readonly review: readonly ForYouPull[];
  /** The open pull requests that the login wrote, the one updated most recently first. */
  readonly own: readonly ForYouPull[];
  /** All of each kind, listed or not. */
  readonly reviewTotal: number;
  readonly ownTotal: number;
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
        openPulls: expectCount(one["openPulls"], "repositories[].openPulls"),
      };
    }),
  };
}

export function decodeForYou(json: unknown): ForYou {
  const object = expectObject(json, "for you");
  const login = expectString(object["login"], "login");
  assert(isOwnerName(login), "login must be an account's name on GitHub");
  const pulls = (name: "review" | "own"): ForYouPull[] =>
    expectArray(object[name], name).map((value) => {
      const one = expectObject(value, `${name}[]`);
      return {
        ...decodeName(one, `${name}[]`),
        number: expectPullNumber(one["number"], `${name}[].number`),
        title: expectString(one["title"], `${name}[].title`),
        isDraft: expectBoolean(one["isDraft"], `${name}[].isDraft`),
        baseRef: expectRef(one["baseRef"], `${name}[].baseRef`),
        headRef: expectRef(one["headRef"], `${name}[].headRef`),
        additions: expectCount(one["additions"], `${name}[].additions`),
        deletions: expectCount(one["deletions"], `${name}[].deletions`),
        changedFiles: expectCount(one["changedFiles"], `${name}[].changedFiles`),
        updatedAtMs: expectTime(one["updatedAt"], `${name}[].updatedAt`),
        author: expectString(one["author"], `${name}[].author`),
      };
    });
  return {
    login,
    source: expectString(object["source"], "source"),
    searched: expectBoolean(object["searched"], "searched"),
    review: pulls("review"),
    own: pulls("own"),
    reviewTotal: expectCount(object["reviewTotal"], "reviewTotal"),
    ownTotal: expectCount(object["ownTotal"], "ownTotal"),
  };
}

export function decodeKnown(json: unknown): Known {
  const object = expectObject(json, "repositories");
  return {
    repositories: expectArray(object["repositories"], "repositories").map((value) => {
      const one = expectObject(value, "repositories[]");
      return { ...decodeName(one, "repositories[]"), folders: expectCount(one["folders"], "repositories[].folders") };
    }),
    folders: expectArray(object["folders"], "folders").map((value) => {
      const one = expectObject(value, "folders[]");
      const folder = expectString(one["folder"], "folders[].folder");
      assert(folder !== "", "folders[].folder must not be empty");
      return { folder, place: expectString(one["place"], "folders[].place") };
    }),
    hasLogin: expectBoolean(object["hasLogin"], "hasLogin"),
  };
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
    login: expectString(object["login"], "login"),
    pulls: expectArray(object["pulls"], "pulls").map(decodePull),
    totals: decodeTotals(object["totals"]),
    branches: expectArray(object["branches"], "branches").map(decodeBranch),
    branchesMerged: expectCount(object["branchesMerged"], "branchesMerged"),
    branchesRead: expectCount(object["branchesRead"], "branchesRead"),
    areBranchesNewest: false,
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
    hasCounts: expectBoolean(object["hasCounts"], "pulls[].hasCounts"),
    additions: expectCount(object["additions"], "pulls[].additions"),
    deletions: expectCount(object["deletions"], "pulls[].deletions"),
    changedFiles: expectCount(object["changedFiles"], "pulls[].changedFiles"),
    updatedAtMs: expectTime(object["updatedAt"], "pulls[].updatedAt"),
    author: expectString(object["author"], "pulls[].author"),
    isOwn: expectBoolean(object["isOwn"], "pulls[].isOwn"),
    asksReview: expectBoolean(object["asksReview"], "pulls[].asksReview"),
  };
}

function decodeTotals(value: unknown): RepositoryTotals {
  const object = expectObject(value, "totals");
  return {
    pullsOpen: expectCount(object["pullsOpen"], "totals.pullsOpen"),
    pullsDone: expectCount(object["pullsDone"], "totals.pullsDone"),
    branches: expectCount(object["branches"], "totals.branches"),
    tags: expectCount(object["tags"], "totals.tags"),
    commits: expectCount(object["commits"], "totals.commits"),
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

/** A folder's own git has no pull requests: the lists are a repository's with none. */
export function decodeLocalContents(json: unknown): LocalContents {
  const object = expectObject(json, "contents");
  const folder = expectString(object["folder"], "folder");
  assert(folder !== "", "folder must not be empty");
  const totals = expectObject(object["totals"], "totals");
  const branches = expectArray(object["branches"], "branches").map((value) => {
    const one = expectObject(value, "branches[]");
    return {
      name: expectRef(one["name"], "branches[].name"),
      sha: expectSha(one["sha"], "branches[].sha"),
      committedAtMs: expectTime(one["committedAt"], "branches[].committedAt"),
      subject: expectString(one["subject"], "branches[].subject"),
      pull: null,
    };
  });
  return {
    folder,
    place: expectString(object["place"], "place"),
    defaultBranch: expectString(object["defaultBranch"], "defaultBranch"),
    pulls: [],
    branches,
    branchesMerged: 0,
    branchesRead: branches.length,
    areBranchesNewest: true,
    tags: expectArray(object["tags"], "tags").map(decodeTag),
    commits: expectArray(object["commits"], "commits").map((value) => {
      const one = expectObject(value, "commits[]");
      return {
        sha: expectSha(one["sha"], "commits[].sha"),
        subject: expectString(one["subject"], "commits[].subject"),
        committedAtMs: expectTime(one["committedAt"], "commits[].committedAt"),
        pull: 0,
      };
    }),
    totals: {
      pullsOpen: 0,
      pullsDone: 0,
      branches: expectCount(totals["branches"], "totals.branches"),
      tags: expectCount(totals["tags"], "totals.tags"),
      commits: expectCount(totals["commits"], "totals.commits"),
    },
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
