// What the local server says besides the change itself: the opening page's
// list, the folders that a dropped one can be, how far a load has come, and
// what went wrong. See "Local mode" in docs/wire-format.md.

import { assert } from "./assert.ts";
import { decodeTree, expectArray, expectBoolean, expectInteger, expectObject, expectString, type Tree } from "./decode.ts";
import { type ComparisonReference, isOwnerName, isPullNumber, isRefName, isRepoName, type PullRequestReference } from "./route.ts";

const LOCAL_API_VERSION = 1;

/**
 * What a page shows: a pull request, a folder with what to compare it with ("" for the default), or two points of a
 * repository on GitHub. A folder's `head` is "" for the folder as it is on the disk, and otherwise a branch, a tag or a
 * commit of its own git, which is then compared without the files on the disk.
 */
export type ChangeKey =
  | { readonly kind: "pullRequest"; readonly reference: PullRequestReference }
  | { readonly kind: "folder"; readonly folder: string; readonly base: string; readonly head: string }
  | { readonly kind: "comparison"; readonly reference: ComparisonReference };

export interface RecentChange {
  readonly key: ChangeKey;
  /** The folder as people write it; "" for a pull request. */
  readonly place: string;
  readonly title: string;
  readonly changedFiles: number;
  readonly additions: number;
  readonly deletions: number;
  readonly openedAtMs: number;
  /** The files that changed most, in the repository around them: enough for a small map. */
  readonly preview: Tree;
}

export interface Home {
  readonly canChooseFolder: boolean;
  readonly recent: readonly RecentChange[];
}

export interface FoundFolder {
  readonly folder: string;
  readonly place: string;
  /** "" when no branch is checked out. */
  readonly headRef: string;
  readonly usedAtMs: number;
}

export const LOCAL_STAGES = ["asking", "fetching", "comparing"] as const;
export type LocalStage = (typeof LOCAL_STAGES)[number];

export interface LocalProgress {
  readonly stage: LocalStage;
  /** GitHub's count; 0 until it has answered. */
  readonly changedFiles: number;
  readonly objects: number;
  /** 0 until git says how many there are. */
  readonly objectsTotal: number;
}

/** What happened, then what to do. Words between backquotes are something to type. */
export interface Problem {
  readonly code: string;
  readonly message: string;
  readonly advice: string;
}

export function decodeHome(json: unknown): Home {
  const object = expectObject(json, "home");
  assert(object["version"] === LOCAL_API_VERSION, `home.version must be ${LOCAL_API_VERSION}`);
  return {
    canChooseFolder: expectBoolean(object["canChooseFolder"], "canChooseFolder"),
    recent: expectArray(object["recent"], "recent").map(decodeRecentChange),
  };
}

function decodeRecentChange(value: unknown): RecentChange {
  const object = expectObject(value, "recent[]");
  return {
    key: decodeChangeKey(object),
    place: expectString(object["place"], "recent[].place"),
    title: expectString(object["title"], "recent[].title"),
    changedFiles: expectCount(object["changedFiles"], "recent[].changedFiles"),
    additions: expectCount(object["additions"], "recent[].additions"),
    deletions: expectCount(object["deletions"], "recent[].deletions"),
    openedAtMs: expectTime(object["openedAt"], "recent[].openedAt"),
    preview: decodeTree(object["preview"]),
  };
}

function decodeChangeKey(object: Readonly<Record<string, unknown>>): ChangeKey {
  if (object["comparison"] !== undefined) {
    const named = expectObject(object["comparison"], "comparison");
    const owner = expectString(named["owner"], "comparison.owner");
    const repo = expectString(named["repo"], "comparison.repo");
    const base = expectString(named["base"], "comparison.base");
    const head = expectString(named["head"], "comparison.head");
    assert(isOwnerName(owner) && isRepoName(repo), "comparison must name a repository on GitHub");
    assert((base === "" || isRefName(base)) && isRefName(head), "comparison must name a branch, a tag or a commit at each end");
    return { kind: "comparison", reference: { owner, repo, base, head } };
  }
  if (object["pullRequest"] === undefined) {
    const folder = expectString(object["folder"], "folder");
    assert(folder !== "", "a change is a pull request, a comparison or a folder");
    const base = object["base"] === undefined ? "" : expectString(object["base"], "base");
    return { kind: "folder", folder, base, head: object["head"] === undefined ? "" : expectString(object["head"], "head") };
  }
  const named = expectObject(object["pullRequest"], "pullRequest");
  const owner = expectString(named["owner"], "pullRequest.owner");
  const repo = expectString(named["repo"], "pullRequest.repo");
  const number = expectInteger(named["number"], 1, Number.MAX_SAFE_INTEGER, "pullRequest.number");
  assert(isOwnerName(owner) && isRepoName(repo) && isPullNumber(number), "pullRequest must name one on GitHub");
  return { kind: "pullRequest", reference: { owner, repo, number } };
}

/** A change as the local server takes it; decodeChangeKey reads the same shape. */
export function encodeChangeKey(key: ChangeKey): Readonly<Record<string, unknown>> {
  if (key.kind === "pullRequest") return { pullRequest: key.reference };
  if (key.kind === "comparison") return { comparison: key.reference };
  return key.head === "" ? { folder: key.folder, base: key.base } : { folder: key.folder, base: key.base, head: key.head };
}

export function decodeFoundFolders(json: unknown): FoundFolder[] {
  const folders = expectArray(expectObject(json, "found")["folders"], "folders");
  assert(folders.length > 0, "finding nothing is an error, not an empty list");
  return folders.map((value) => {
    const object = expectObject(value, "folders[]");
    return {
      folder: expectString(object["folder"], "folders[].folder"),
      place: expectString(object["place"], "folders[].place"),
      headRef: expectString(object["headRef"], "folders[].headRef"),
      usedAtMs: expectTime(object["usedAt"], "folders[].usedAt"),
    };
  });
}

export function decodeFolder(json: unknown): string {
  return expectString(expectObject(json, "folder")["folder"], "folder");
}

export function decodeJob(json: unknown): string {
  const id = expectString(expectObject(json, "job")["id"], "id");
  assert(/^[0-9a-f]+$/.test(id), "id must be hexadecimal");
  return id;
}

export function decodeLocalProgress(json: unknown): LocalProgress {
  const object = expectObject(json, "progress");
  const stage = expectString(object["stage"], "stage");
  assert(isLocalStage(stage), "stage must be a known stage");
  const objectsTotal = expectCount(object["objectsTotal"], "objectsTotal");
  return {
    stage,
    changedFiles: expectCount(object["changedFiles"], "changedFiles"),
    objects: expectInteger(object["objects"], 0, objectsTotal, "objects"),
    objectsTotal,
  };
}

function isLocalStage(text: string): text is LocalStage {
  return (LOCAL_STAGES as readonly string[]).includes(text);
}

export function decodeProblem(json: unknown): Problem {
  const object = expectObject(json, "problem");
  return {
    code: expectString(object["error"], "error"),
    message: expectString(object["message"], "message"),
    advice: object["advice"] === undefined ? "" : expectString(object["advice"], "advice"),
  };
}

export function expectCount(value: unknown, context: string): number {
  return expectInteger(value, 0, Number.MAX_SAFE_INTEGER, context);
}

export function expectTime(value: unknown, context: string): number {
  const time = Date.parse(expectString(value, context));
  assert(Number.isFinite(time), `${context} must be a timestamp`);
  return time;
}
