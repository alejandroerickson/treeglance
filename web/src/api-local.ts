// The local server's network calls. Each gives what was asked for, or the
// problem as the page tells it; see "Local mode" in docs/wire-format.md.

import { appBridge } from "./app-bridge.ts";
import {
  type ChangeKey,
  decodeFolder,
  decodeFoundFolders,
  decodeHome,
  decodeJob,
  decodeLocalProgress,
  decodeProblem,
  encodeChangeKey,
  type FoundFolder,
  type Home,
  type LocalProgress,
  type Problem,
} from "./decode-local.ts";
import { decodeLocalData, type TreemapData } from "./decode.ts";
import {
  type Account,
  decodeAccount,
  decodeForYou,
  decodeKnown,
  decodeLocalContents,
  decodeRepository,
  decodeRepositoryFolders,
  type ForYou,
  type Known,
  type LocalContents,
  type Repository,
  type RepositoryFolder,
} from "./decode-repository.ts";
import type { RepositoryName } from "./route.ts";

export type Answer<T> = { readonly kind: "done"; readonly value: T } | { readonly kind: "problem"; readonly problem: Problem };

export interface DroppedFolder {
  readonly name: string;
  /** Some of the names in it, to tell it from another folder of the same name. */
  readonly entries: readonly string[];
  /** Where it is, which only the desktop app is told. Then there is nothing to look for. */
  readonly path?: string;
}

const NOT_RUNNING: Problem = {
  code: "unreachable",
  message: "Tree Glance is not running.",
  advice: appBridge === null ? "Start it again with `treeglance home`, then try again." : "Quit Tree Glance and open it again.",
};
const NOT_UNDERSTOOD: Problem = { code: "not_understood", message: "Tree Glance gave an answer that this page can't read.", advice: "Reload the page: Tree Glance may have been updated." };

const HTTP_ACCEPTED = 202;
const HTTP_NO_CONTENT = 204;

interface RawAnswer {
  readonly status: number;
  /** null when there is no body. */
  readonly json: unknown;
}

async function ask(method: "GET" | "POST" | "DELETE", path: string, body: unknown): Promise<Answer<RawAnswer>> {
  let response: Response;
  let text: string;
  try {
    const content = body === null ? {} : { body: JSON.stringify(body), headers: { Accept: "application/json", "Content-Type": "application/json" } };
    response = await fetch(path, { method, cache: "no-store", credentials: "same-origin", ...content });
    text = await response.text();
  } catch {
    return { kind: "problem", problem: NOT_RUNNING };
  }
  return read(() => {
    const json: unknown = text === "" && response.status === HTTP_NO_CONTENT ? null : JSON.parse(text);
    if (!response.ok) return { kind: "problem", problem: decodeProblem(json) };
    return { kind: "done", value: { status: response.status, json } };
  });
}

/** A violation of the contract is a server bug: it goes to the console, and the page says something calm. */
function read<T>(decode: () => Answer<T>): Answer<T> {
  try {
    return decode();
  } catch (error) {
    console.error("treeglance: answer violates docs/wire-format.md", error);
    return { kind: "problem", problem: NOT_UNDERSTOOD };
  }
}

async function askFor<T>(method: "GET" | "POST", path: string, body: unknown, decode: (json: unknown) => T): Promise<Answer<T>> {
  const answer = await ask(method, path, body);
  if (answer.kind === "problem") return answer;
  return read(() => ({ kind: "done", value: decode(answer.value.json) }));
}

export function fetchHome(): Promise<Answer<Home>> {
  return askFor("GET", "/api/home", null, decodeHome);
}

/** The repositories that were used, the one used most recently first, and the folders that are on this computer only. */
export function fetchKnown(): Promise<Answer<Known>> {
  return askFor("GET", "/api/repositories", null, decodeKnown);
}

/** The repositories that the reader's account has on GitHub, the one pushed to most recently first. */
export function fetchAccount(): Promise<Answer<Account>> {
  return askFor("GET", "/api/account/repositories", null, decodeAccount);
}

/** Whose GitHub login Tree Glance uses, the open pull requests that wait for it, and the open ones it wrote. */
export function fetchForYou(): Promise<Answer<ForYou>> {
  return askFor("GET", "/api/for-you", null, decodeForYou);
}

/** Takes a repository, or a folder that is on this computer only, off the rail. Using it again puts it back. */
export function takeOff(what: RepositoryName | { readonly folder: string }): Promise<Answer<unknown>> {
  return ask("POST", "/api/known/remove", what);
}

function repositoryPath(name: RepositoryName): string {
  return `/api/repositories/${encodeURIComponent(name.owner)}/${encodeURIComponent(name.repo)}`;
}

/** What a repository has on GitHub: its pull requests, branches, tags and newest commits. */
export function fetchRepository(name: RepositoryName): Promise<Answer<Repository>> {
  return askFor("GET", repositoryPath(name), null, decodeRepository);
}

/** A repository's folders on this computer. The server reads each of them, which can take a second. */
export function fetchRepositoryFolders(name: RepositoryName): Promise<Answer<RepositoryFolder[]>> {
  return askFor("GET", `${repositoryPath(name)}/folders`, null, decodeRepositoryFolders);
}

/** What the git of a folder that was opened holds: its branches, tags and newest commits. */
export function fetchLocalContents(folder: string): Promise<Answer<LocalContents>> {
  return askFor("GET", `/api/folders/contents?path=${encodeURIComponent(folder)}`, null, decodeLocalContents);
}

/** A folder that was opened, and the other worktrees of its repository. */
export function fetchLocalWorktrees(folder: string): Promise<Answer<RepositoryFolder[]>> {
  return askFor("GET", `/api/folders/worktrees?path=${encodeURIComponent(folder)}`, null, decodeRepositoryFolders);
}

/** Opens a folder by its path as somebody typed it, which also lets Tree Glance read it. Gives its full path. */
export function openFolder(folder: string, base: string): Promise<Answer<string>> {
  return askFor("POST", "/api/folders/open", { folder, base }, decodeFolder);
}

export function findFolders(dropped: DroppedFolder): Promise<Answer<FoundFolder[]>> {
  return askFor("POST", "/api/folders/find", dropped, decodeFoundFolders);
}

/** Shows the computer's own window for choosing a folder. "" when it was closed without one. */
export function chooseFolder(): Promise<Answer<string>> {
  return askFor("POST", "/api/folders/choose", {}, decodeFolder);
}

export function forgetChange(key: ChangeKey): Promise<Answer<unknown>> {
  return ask("POST", "/api/recent/remove", encodeChangeKey(key));
}

export function openInEditor(folder: string, path: string): Promise<Answer<unknown>> {
  return ask("POST", "/api/editor", { folder, path });
}

/**
 * Reads a change, telling `onProgress` how far that is. The server answers
 * each question when it is done, or after a moment, so there is no wait
 * between them. Aborting stops the server's work too.
 */
export async function fetchChange(key: ChangeKey, onProgress: (progress: LocalProgress) => void, signal: AbortSignal): Promise<Answer<TreemapData>> {
  const started = await askFor("POST", "/api/changes", encodeChangeKey(key), decodeJob);
  if (started.kind === "problem") return started;
  const path = `/api/changes/${started.value}`;
  const cancel = (): void => void ask("DELETE", path, null);
  if (signal.aborted) cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      const answer = await ask("GET", path, null);
      if (answer.kind === "problem") return answer;
      const { status, json } = answer.value;
      if (status !== HTTP_ACCEPTED) return read(() => ({ kind: "done", value: decodeLocalData(json) }));
      const progress = read(() => ({ kind: "done", value: decodeLocalProgress(json) }));
      if (progress.kind === "problem") return progress;
      if (!signal.aborted) onProgress(progress.value);
    }
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
