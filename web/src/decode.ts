// Parse, don't validate: the API JSON becomes typed arrays here, every
// invariant from docs/wire-format.md is checked once, and the rest of the
// client trusts the types. A violation is a server bug, so it throws.

import { assert } from "./assert.ts";
import { isOwnerName, isPullNumber, isRepoName } from "./route.ts";

export const NodeKind = { directory: 0, file: 1, collapsedDirectory: 2, rest: 3 } as const;
export type NodeKind = (typeof NodeKind)[keyof typeof NodeKind];
const NODE_KIND_MAX = 3;

export const FileStatus = { unchanged: 0, added: 1, modified: 2, deleted: 3, renamed: 4 } as const;
export type FileStatus = (typeof FileStatus)[keyof typeof FileStatus];
const FILE_STATUS_MAX = 4;

export const PULL_REQUEST_STATES = ["open", "closed", "merged"] as const;
export type PullRequestState = (typeof PULL_REQUEST_STATES)[number];

export const API_ERROR_CODES = [
  "bad_request",
  "not_found",
  "too_many_requests",
  "upstream_error",
  "github_rate_limited",
  "internal_error",
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

const HTTP_STATUS_BY_ERROR_CODE: Readonly<Record<ApiErrorCode, number>> = {
  bad_request: 400,
  not_found: 404,
  too_many_requests: 429,
  upstream_error: 502,
  github_rate_limited: 503,
  internal_error: 500,
};

export interface PullRequest {
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly author: string;
  readonly state: PullRequestState;
  readonly baseRef: string;
  readonly headRef: string;
  readonly baseSha: string;
  readonly headSha: string;
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
  /** GitHub's own counts when the ones above are git's, or null when they are the same thing. */
  readonly onGitHub: ChangeSummary | null;
}

/** A local folder's branch: the working tree against where it left its base. */
export interface Branch {
  /** The checkout's directory name. */
  readonly repo: string;
  /** The checkout's full path. */
  readonly folder: string;
  /** The same as people write it, with "~" for home. */
  readonly place: string;
  /** "" when HEAD is detached. */
  readonly headRef: string;
  readonly baseRef: string;
  /** The merge base of baseRef and HEAD. */
  readonly baseSha: string;
  readonly headSha: string;
  readonly uncommitted: boolean;
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
}

/** Two points of a repository on GitHub, compared from where they split, as a pull request is. */
export interface Comparison {
  readonly owner: string;
  readonly repo: string;
  /** Its page on GitHub. */
  readonly url: string;
  /** As asked, or the other way around when `swapped`; a commit's first parent is its 40 hex digits. */
  readonly baseRef: string;
  readonly headRef: string;
  /** Where the two split: their merge base. */
  readonly baseSha: string;
  readonly headSha: string;
  /** The first line of head's commit message. */
  readonly title: string;
  /** Commits that head has and base lacks. */
  readonly aheadBy: number;
  /** Commits that base has and head lacks: how far base has moved since the two split. */
  readonly behindBy: number;
  /** As asked there was nothing to show, so base and head changed places. */
  readonly swapped: boolean;
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
}

/** A change as a whole. */
export interface ChangeSummary {
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
}

/** Struct of arrays; node `i` is the `i`-th element of every column. */
export interface Tree {
  readonly nodeCount: number;
  readonly names: readonly string[];
  readonly parents: Int32Array;
  readonly kinds: Uint8Array;
  readonly statuses: Uint8Array;
  readonly bytes: Float64Array;
  readonly additions: Uint32Array;
  readonly deletions: Uint32Array;
  readonly fileCounts: Uint32Array;
  /** How long an edited or moved file is now; 0 when that is not known. */
  readonly lines: Uint32Array;
  /** Where a moved file was; "" for the others, and when that is not known. */
  readonly movedFrom: readonly string[];
}

export interface PullRequestData {
  readonly kind: "pullRequest";
  readonly pullRequest: PullRequest;
  readonly tree: Tree;
  readonly truncatedFiles: boolean;
  readonly truncatedTree: boolean;
  readonly fetchedAtMs: number;
}

export interface BranchData {
  readonly kind: "branch";
  readonly branch: Branch;
  readonly tree: Tree;
  /** git lists everything, so nothing is ever missing. */
  readonly truncatedFiles: false;
  readonly truncatedTree: false;
  readonly fetchedAtMs: number;
}

export interface ComparisonData {
  readonly kind: "comparison";
  readonly comparison: Comparison;
  readonly tree: Tree;
  /** git lists everything, so nothing is ever missing. */
  readonly truncatedFiles: false;
  readonly truncatedTree: false;
  readonly fetchedAtMs: number;
}

/** Everything the map can show. */
export type TreemapData = PullRequestData | BranchData | ComparisonData;

export const LOAD_STAGES = ["idle", "pullRequest", "files", "tree"] as const;
export type LoadStage = (typeof LOAD_STAGES)[number];

/** How far the website has come building a pull request (GET /api/progress). */
export interface LoadProgress {
  readonly stage: LoadStage;
  readonly filesFetched: number;
  /** 0 until the first page of changed files arrives. */
  readonly filesTotal: number;
  /** The tree's size is unknown until it has all been read. */
  readonly treeEntries: number;
}

export interface ApiError {
  readonly code: ApiErrorCode;
  readonly message: string;
  readonly httpStatus: number;
  /** Seconds to wait before retrying, when the server said so. */
  readonly retryAfterSeconds: number | null;
}

const WIRE_FORMAT_VERSION = 1;
const UINT32_MAX = 4294967295;
/** GitHub lists at most this many changed files of a pull request. */
const LISTED_FILES_MAX = 3000;
const SHA_PATTERN = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const GITHUB_URL_PREFIX = "https://github.com/";

export type JsonObject = Readonly<Record<string, unknown>>;
type IntegerColumn = Int32Array | Uint8Array | Uint32Array | Float64Array;

export function decodePullRequestData(json: unknown): PullRequestData {
  const object = expectObject(json, "response");
  assert(object["version"] === WIRE_FORMAT_VERSION, `response.version must be ${WIRE_FORMAT_VERSION}`);
  const truncated = expectObject(object["truncated"], "truncated");
  const fetchedAtText = expectString(object["fetchedAt"], "fetchedAt");
  const fetchedAtMs = Date.parse(fetchedAtText);
  assert(Number.isFinite(fetchedAtMs), "fetchedAt must be a timestamp");
  return {
    kind: "pullRequest",
    pullRequest: decodePullRequest(object["pullRequest"]),
    tree: decodeTree(object["tree"]),
    truncatedFiles: expectBoolean(truncated["files"], "truncated.files"),
    truncatedTree: expectBoolean(truncated["tree"], "truncated.tree"),
    fetchedAtMs,
  };
}

/** The local server shows a folder's branch, or a pull request or a comparison that it read with git. */
export function decodeLocalData(json: unknown): TreemapData {
  const object = expectObject(json, "response");
  if ("pullRequest" in object) return decodePullRequestData(object);
  return "comparison" in object ? decodeComparisonData(object) : decodeBranchData(object);
}

export function decodeBranchData(json: unknown): BranchData {
  const object = expectObject(json, "response");
  return { kind: "branch", branch: decodeBranch(object["branch"]), ...decodeWholeChange(object, "a local branch") };
}

export function decodeComparisonData(json: unknown): ComparisonData {
  const object = expectObject(json, "response");
  return { kind: "comparison", comparison: decodeComparison(object["comparison"]), ...decodeWholeChange(object, "a comparison") };
}

/** What a change that git listed has besides its own facts. `what` names it when it breaks the contract. */
function decodeWholeChange(object: JsonObject, what: string): { readonly tree: Tree; readonly truncatedFiles: false; readonly truncatedTree: false; readonly fetchedAtMs: number } {
  assert(object["version"] === WIRE_FORMAT_VERSION, `response.version must be ${WIRE_FORMAT_VERSION}`);
  const truncated = expectObject(object["truncated"], "truncated");
  assert(truncated["files"] === false && truncated["tree"] === false, `${what} is never truncated`);
  const fetchedAtMs = Date.parse(expectString(object["fetchedAt"], "fetchedAt"));
  assert(Number.isFinite(fetchedAtMs), "fetchedAt must be a timestamp");
  return { tree: decodeTree(object["tree"]), truncatedFiles: false, truncatedTree: false, fetchedAtMs };
}

function decodeComparison(value: unknown): Comparison {
  const object = expectObject(value, "comparison");
  const owner = expectString(object["owner"], "comparison.owner");
  const repo = expectString(object["repo"], "comparison.repo");
  const url = expectString(object["url"], "comparison.url");
  const baseRef = expectString(object["baseRef"], "comparison.baseRef");
  const headRef = expectString(object["headRef"], "comparison.headRef");
  const baseSha = expectString(object["baseSha"], "comparison.baseSha");
  const headSha = expectString(object["headSha"], "comparison.headSha");
  assert(isOwnerName(owner), "comparison.owner must be a GitHub owner name");
  assert(isRepoName(repo), "comparison.repo must be a GitHub repository name");
  assert(url.startsWith(GITHUB_URL_PREFIX), "comparison.url must point at github.com");
  assert(baseRef !== "" && headRef !== "", "comparison.baseRef and headRef must not be empty");
  assert(SHA_PATTERN.test(baseSha), "comparison.baseSha must be a commit hash");
  assert(SHA_PATTERN.test(headSha), "comparison.headSha must be a commit hash");
  return {
    owner,
    repo,
    url,
    baseRef,
    headRef,
    baseSha,
    headSha,
    title: expectString(object["title"], "comparison.title"),
    aheadBy: expectInteger(object["aheadBy"], 0, Number.MAX_SAFE_INTEGER, "comparison.aheadBy"),
    behindBy: expectInteger(object["behindBy"], 0, Number.MAX_SAFE_INTEGER, "comparison.behindBy"),
    swapped: expectBoolean(object["swapped"], "comparison.swapped"),
    additions: expectInteger(object["additions"], 0, Number.MAX_SAFE_INTEGER, "comparison.additions"),
    deletions: expectInteger(object["deletions"], 0, Number.MAX_SAFE_INTEGER, "comparison.deletions"),
    changedFiles: expectInteger(object["changedFiles"], 0, Number.MAX_SAFE_INTEGER, "comparison.changedFiles"),
  };
}

function decodeBranch(value: unknown): Branch {
  const object = expectObject(value, "branch");
  const repo = expectString(object["repo"], "branch.repo");
  const baseRef = expectString(object["baseRef"], "branch.baseRef");
  const baseSha = expectString(object["baseSha"], "branch.baseSha");
  const headSha = expectString(object["headSha"], "branch.headSha");
  assert(repo !== "", "branch.repo must not be empty");
  assert(baseRef !== "", "branch.baseRef must not be empty");
  assert(SHA_PATTERN.test(baseSha), "branch.baseSha must be a commit hash");
  assert(SHA_PATTERN.test(headSha), "branch.headSha must be a commit hash");
  return {
    repo,
    folder: expectString(object["folder"], "branch.folder"),
    place: expectString(object["place"], "branch.place"),
    headRef: expectString(object["headRef"], "branch.headRef"),
    baseRef,
    baseSha,
    headSha,
    uncommitted: expectBoolean(object["uncommitted"], "branch.uncommitted"),
    additions: expectInteger(object["additions"], 0, Number.MAX_SAFE_INTEGER, "branch.additions"),
    deletions: expectInteger(object["deletions"], 0, Number.MAX_SAFE_INTEGER, "branch.deletions"),
    changedFiles: expectInteger(object["changedFiles"], 0, Number.MAX_SAFE_INTEGER, "branch.changedFiles"),
  };
}

function decodePullRequest(value: unknown): PullRequest {
  const object = expectObject(value, "pullRequest");
  const owner = expectString(object["owner"], "pullRequest.owner");
  const repo = expectString(object["repo"], "pullRequest.repo");
  const number = expectInteger(object["number"], 1, Number.MAX_SAFE_INTEGER, "pullRequest.number");
  const url = expectString(object["url"], "pullRequest.url");
  const state = expectString(object["state"], "pullRequest.state");
  const baseSha = expectString(object["baseSha"], "pullRequest.baseSha");
  const headSha = expectString(object["headSha"], "pullRequest.headSha");
  assert(isOwnerName(owner), "pullRequest.owner must be a GitHub owner name");
  assert(isRepoName(repo), "pullRequest.repo must be a GitHub repository name");
  assert(isPullNumber(number), "pullRequest.number must be a pull request number");
  assert(url.startsWith(GITHUB_URL_PREFIX), "pullRequest.url must point at github.com");
  assert(isPullRequestState(state), "pullRequest.state must be open, closed or merged");
  assert(SHA_PATTERN.test(baseSha), "pullRequest.baseSha must be a commit hash");
  assert(SHA_PATTERN.test(headSha), "pullRequest.headSha must be a commit hash");
  return {
    owner,
    repo,
    number,
    title: expectString(object["title"], "pullRequest.title"),
    url,
    author: expectString(object["author"], "pullRequest.author"),
    state,
    baseRef: expectString(object["baseRef"], "pullRequest.baseRef"),
    headRef: expectString(object["headRef"], "pullRequest.headRef"),
    baseSha,
    headSha,
    additions: expectInteger(object["additions"], 0, Number.MAX_SAFE_INTEGER, "pullRequest.additions"),
    deletions: expectInteger(object["deletions"], 0, Number.MAX_SAFE_INTEGER, "pullRequest.deletions"),
    changedFiles: expectInteger(object["changedFiles"], 0, Number.MAX_SAFE_INTEGER, "pullRequest.changedFiles"),
    onGitHub: object["onGitHub"] === undefined ? null : decodeSummary(object["onGitHub"], "pullRequest.onGitHub"),
  };
}

function decodeSummary(value: unknown, context: string): ChangeSummary {
  const object = expectObject(value, context);
  return {
    additions: expectInteger(object["additions"], 0, Number.MAX_SAFE_INTEGER, `${context}.additions`),
    deletions: expectInteger(object["deletions"], 0, Number.MAX_SAFE_INTEGER, `${context}.deletions`),
    changedFiles: expectInteger(object["changedFiles"], 0, Number.MAX_SAFE_INTEGER, `${context}.changedFiles`),
  };
}

function isPullRequestState(text: string): text is PullRequestState {
  return (PULL_REQUEST_STATES as readonly string[]).includes(text);
}

export function decodeTree(value: unknown): Tree {
  const object = expectObject(value, "tree");
  const namesJson = expectArray(object["names"], "tree.names");
  const nodeCount = namesJson.length;
  assert(nodeCount >= 1, "tree must contain at least the root");
  assert(nodeCount <= UINT32_MAX, "tree is too large to index");

  const tree: Tree = {
    nodeCount,
    names: decodeTextColumn(object["names"], nodeCount, "names"),
    parents: decodeColumn(object["parents"], new Int32Array(nodeCount), -1, 2147483647, "parents"),
    kinds: decodeColumn(object["kinds"], new Uint8Array(nodeCount), 0, NODE_KIND_MAX, "kinds"),
    statuses: decodeColumn(object["statuses"], new Uint8Array(nodeCount), 0, FILE_STATUS_MAX, "statuses"),
    bytes: decodeColumn(object["bytes"], new Float64Array(nodeCount), 0, Number.MAX_SAFE_INTEGER, "bytes"),
    additions: decodeColumn(object["additions"], new Uint32Array(nodeCount), 0, UINT32_MAX, "additions"),
    deletions: decodeColumn(object["deletions"], new Uint32Array(nodeCount), 0, UINT32_MAX, "deletions"),
    fileCounts: decodeColumn(object["fileCounts"], new Uint32Array(nodeCount), 0, UINT32_MAX, "fileCounts"),
    lines: decodeColumn(object["lines"], new Uint32Array(nodeCount), 0, UINT32_MAX, "lines"),
    movedFrom: decodeTextColumn(object["movedFrom"], nodeCount, "movedFrom"),
  };
  checkTreeInvariants(tree);
  return tree;
}

function decodeColumn<Column extends IntegerColumn>(
  value: unknown,
  column: Column,
  minimum: number,
  maximum: number,
  name: string,
): Column {
  const values = expectArray(value, `tree.${name}`);
  assert(values.length === column.length, `tree.${name} must have one entry per node`);
  const context = `tree.${name}[]`;
  for (let index = 0; index < values.length; index++) {
    column[index] = expectInteger(values[index], minimum, maximum, context);
  }
  return column;
}

function decodeTextColumn(value: unknown, length: number, name: string): string[] {
  const values = expectArray(value, `tree.${name}`);
  assert(values.length === length, `tree.${name} must have one entry per node`);
  return values.map((text) => expectString(text, `tree.${name}[]`));
}

/** Checks every tree invariant from the contract. */
function checkTreeInvariants(tree: Tree): void {
  assert(tree.names[0] === "", "root name must be empty");
  assert(tree.parents[0] === -1, "root parent must be -1");
  assert(tree.kinds[0] === NodeKind.directory, "root must be a directory");
  for (let index = 0; index < tree.nodeCount; index++) {
    checkNodeValues(tree, index);
  }
  checkParentsAndNames(tree);
  checkDirectoriesContainFiles(tree);
}

function checkNodeValues(tree: Tree, index: number): void {
  const kind = tree.kinds[index];
  const status = tree.statuses[index] ?? -1;
  const additions = tree.additions[index] ?? -1;
  const deletions = tree.deletions[index] ?? -1;
  const fileCount = tree.fileCounts[index] ?? -1;
  const bytes = tree.bytes[index] ?? -1;
  if (status === FileStatus.unchanged) assert(tree.lines[index] === 0, () => `unchanged node ${index} must not say how long it is`);
  if (status !== FileStatus.renamed) assert(tree.movedFrom[index] === "", () => `node ${index} did not move`);
  if (kind === NodeKind.directory) {
    assert(status === 0, () => `directory ${index} must not carry a status`);
    assert(bytes === 0, () => `directory ${index} must not carry bytes`);
    assert(additions === 0, () => `directory ${index} must not carry additions`);
    assert(deletions === 0, () => `directory ${index} must not carry deletions`);
    assert(fileCount === 0, () => `directory ${index} must not carry a file count`);
  } else if (kind === NodeKind.file) {
    assert(fileCount === 1, () => `file ${index} must count as one file`);
    if (status === FileStatus.unchanged) {
      assert(additions === 0, () => `unchanged file ${index} must have no additions`);
      assert(deletions === 0, () => `unchanged file ${index} must have no deletions`);
    }
  } else {
    assert(kind === NodeKind.collapsedDirectory || kind === NodeKind.rest, () => `node ${index} has an unknown kind`);
    assert(status === FileStatus.unchanged, () => `context node ${index} must be unchanged`);
    assert(additions === 0, () => `context node ${index} must have no additions`);
    assert(deletions === 0, () => `context node ${index} must have no deletions`);
    assert(fileCount >= 1, () => `context node ${index} must represent at least one file`);
  }
}

function checkParentsAndNames(tree: Tree): void {
  // Siblings by name, by parent. Rest nodes have empty names, so the same
  // maps also enforce at most one rest node per directory.
  const siblingsByParent = new Map<number, Map<string, number>>();
  for (let index = 1; index < tree.nodeCount; index++) {
    const parent = tree.parents[index] ?? -1;
    const name = tree.names[index] ?? "";
    assert(parent >= 0, () => `node ${index} must have a parent`);
    assert(parent < index, () => `node ${index} must come after its parent`);
    assert(tree.kinds[parent] === NodeKind.directory, () => `parent of node ${index} must be a directory`);
    if (tree.kinds[index] === NodeKind.rest) {
      assert(name === "", () => `rest node ${index} must be unnamed`);
    } else {
      assert(name !== "", () => `node ${index} must have a name`);
      assert(!name.includes("/"), () => `name of node ${index} must not contain "/"`);
    }
    let siblings = siblingsByParent.get(parent);
    if (siblings === undefined) {
      siblings = new Map();
      siblingsByParent.set(parent, siblings);
    }
    const namesake = siblings.get(name);
    if (namesake === undefined) {
      siblings.set(name, index);
      continue;
    }
    // No name has a "/", so this key marks a name as taken twice.
    const pairKey = `${name}/`;
    assert(replacesDirectory(tree, namesake, index) && !siblings.has(pairKey), () => `node ${index} duplicates a sibling`);
    siblings.set(pairKey, index);
  }
}

/** A changed file and an expanded directory may share a name, in either order: one replaced the other. */
function replacesDirectory(tree: Tree, a: number, b: number): boolean {
  const isDirectory = (node: number) => tree.kinds[node] === NodeKind.directory;
  const isChanged = (node: number) => tree.kinds[node] === NodeKind.file && tree.statuses[node] !== FileStatus.unchanged;
  return (isDirectory(a) && isChanged(b)) || (isChanged(a) && isDirectory(b));
}

function checkDirectoriesContainFiles(tree: Tree): void {
  const hasChildren = new Uint8Array(tree.nodeCount);
  for (let index = tree.nodeCount - 1; index >= 1; index--) {
    if (tree.kinds[index] === NodeKind.directory) assert(hasChildren[index] === 1, () => `directory ${index} must not be empty`);
    hasChildren[tree.parents[index] ?? 0] = 1;
  }
}

export function decodeLoadProgress(json: unknown): LoadProgress {
  const object = expectObject(json, "progress");
  const stage = expectString(object["stage"], "stage");
  assert(isLoadStage(stage), "stage must be a known stage");
  const filesTotal = expectInteger(object["filesTotal"], 0, LISTED_FILES_MAX, "filesTotal");
  return {
    stage,
    filesFetched: expectInteger(object["filesFetched"], 0, filesTotal, "filesFetched"),
    filesTotal,
    treeEntries: expectInteger(object["treeEntries"], 0, UINT32_MAX, "treeEntries"),
  };
}

function isLoadStage(text: string): text is LoadStage {
  return (LOAD_STAGES as readonly string[]).includes(text);
}

/** Decodes a non-200 response of the website. `json` is the parsed body. */
export function decodeApiError(httpStatus: number, json: unknown, retryAfterHeader: string | null, nowMs: number): ApiError {
  const object = expectObject(json, "error response");
  const code = expectString(object["error"], "error");
  assert(isApiErrorCode(code), "error must be a known code");
  assert(HTTP_STATUS_BY_ERROR_CODE[code] === httpStatus, `error ${code} must come with HTTP ${HTTP_STATUS_BY_ERROR_CODE[code]}`);
  return {
    code,
    message: expectString(object["message"], "message"),
    httpStatus,
    retryAfterSeconds: parseRetryAfter(retryAfterHeader, nowMs),
  };
}

function isApiErrorCode(text: string): text is ApiErrorCode {
  return (API_ERROR_CODES as readonly string[]).includes(text);
}

/** Retry-After is either delta-seconds or an HTTP date (RFC 9110 §10.2.3). */
export function parseRetryAfter(header: string | null, nowMs: number): number | null {
  if (header === null) return null;
  const text = header.trim();
  if (/^[0-9]{1,9}$/.test(text)) return Number(text);
  const dateMs = Date.parse(text);
  if (!Number.isFinite(dateMs)) return null;
  return Math.max(0, Math.ceil((dateMs - nowMs) / 1000));
}

export function expectObject(value: unknown, context: string): JsonObject {
  assert(typeof value === "object" && value !== null && !Array.isArray(value), `${context} must be an object`);
  return value as JsonObject;
}

export function expectArray(value: unknown, context: string): readonly unknown[] {
  assert(Array.isArray(value), `${context} must be an array`);
  return value;
}

export function expectString(value: unknown, context: string): string {
  assert(typeof value === "string", () => `${context} must be a string`);
  return value;
}

export function expectBoolean(value: unknown, context: string): boolean {
  assert(typeof value === "boolean", `${context} must be a boolean`);
  return value;
}

/** Called once per value of every tree column, so a valid value returns before any check builds its message. */
export function expectInteger(value: unknown, minimum: number, maximum: number, context: string): number {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= minimum && value <= maximum) return value;
  assert(typeof value === "number", `${context} must be a number`);
  assert(Number.isSafeInteger(value), `${context} must be an integer`);
  assert(value >= minimum, `${context} must be at least ${minimum}`);
  assert(value <= maximum, `${context} must be at most ${maximum}`);
  return value;
}
