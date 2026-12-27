// What the local server says besides the change itself: the opening page's
// list, the folders that a dropped one can be, how far a load has come, and
// what went wrong. See "Local mode" in docs/wire-format.md.

import { assert } from "./assert.ts";
import { expectArray, expectBoolean, expectInteger, expectObject, expectString, FileStatus } from "./decode.ts";
import { isOwnerName, isPullNumber, isRepoName, type PullRequestReference } from "./route.ts";

const LOCAL_API_VERSION = 1;

/** What a page shows: a pull request, or a folder with what to compare it with ("" for the default). */
export type ChangeKey =
  | { readonly kind: "pullRequest"; readonly reference: PullRequestReference }
  | { readonly kind: "folder"; readonly folder: string; readonly base: string };

/** The largest files of a change, enough for a small map. */
export interface Preview {
  readonly paths: readonly string[];
  readonly statuses: readonly number[];
  readonly additions: readonly number[];
  readonly deletions: readonly number[];
  readonly lines: readonly number[];
}

export interface RecentChange {
  readonly key: ChangeKey;
  /** The folder as people write it; "" for a pull request. */
  readonly place: string;
  readonly title: string;
  readonly changedFiles: number;
  readonly additions: number;
  readonly deletions: number;
  readonly openedAtMs: number;
  readonly preview: Preview;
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
    preview: decodePreview(object["preview"]),
  };
}

function decodeChangeKey(object: Readonly<Record<string, unknown>>): ChangeKey {
  if (object["pullRequest"] === undefined) {
    const folder = expectString(object["folder"], "folder");
    assert(folder !== "", "a change is a pull request or a folder");
    return { kind: "folder", folder, base: object["base"] === undefined ? "" : expectString(object["base"], "base") };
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
  return key.kind === "pullRequest" ? { pullRequest: key.reference } : { folder: key.folder, base: key.base };
}

function decodePreview(value: unknown): Preview {
  const object = expectObject(value, "preview");
  const paths = expectArray(object["paths"], "preview.paths").map((path) => expectString(path, "preview.paths[]"));
  const column = (name: string, maximum: number): number[] => {
    const values = expectArray(object[name], `preview.${name}`);
    assert(values.length === paths.length, `preview.${name} must have one entry per path`);
    return values.map((entry) => expectInteger(entry, 0, maximum, `preview.${name}[]`));
  };
  return {
    paths,
    statuses: column("statuses", FileStatus.renamed),
    additions: column("additions", Number.MAX_SAFE_INTEGER),
    deletions: column("deletions", Number.MAX_SAFE_INTEGER),
    lines: column("lines", Number.MAX_SAFE_INTEGER),
  };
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

function expectCount(value: unknown, context: string): number {
  return expectInteger(value, 0, Number.MAX_SAFE_INTEGER, context);
}

function expectTime(value: unknown, context: string): number {
  const time = Date.parse(expectString(value, context));
  assert(Number.isFinite(time), `${context} must be a timestamp`);
  return time;
}
