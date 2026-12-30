// The website's network calls (`treeglance serve`): a pull request, and how far
// building it has come. api-local.ts has the ones of the local server.
// Every outcome becomes a tagged result, so the page can say something
// specific for each and never sees a raw exception.

import { type ApiError, decodeApiError, decodeLoadProgress, decodePullRequestData, type LoadProgress, type TreemapData } from "./decode.ts";
import type { PullRequestReference } from "./route.ts";

export type FetchResult =
  | { readonly kind: "loaded"; readonly data: TreemapData }
  | { readonly kind: "apiError"; readonly error: ApiError }
  | { readonly kind: "unreachable" }
  | { readonly kind: "invalidResponse"; readonly httpStatus: number };

export type FetchFailure = Exclude<FetchResult, { readonly kind: "loaded" }>;

/** A cached pull request usually arrives before the first poll, which then never happens. */
const PROGRESS_POLL_DELAY_MS = 300;
const PROGRESS_POLL_INTERVAL_MS = 400;

function apiPath(route: "pr" | "progress", reference: PullRequestReference): string {
  const owner = encodeURIComponent(reference.owner);
  const repo = encodeURIComponent(reference.repo);
  return `/api/${route}/${owner}/${repo}/${reference.number}`;
}

/** `onProgress` is called now and then until the pull request is there. */
export async function fetchPullRequest(reference: PullRequestReference, onProgress: (progress: LoadProgress) => void): Promise<FetchResult> {
  const stopWatching = watchProgress(reference, onProgress);
  try {
    return await fetchData(apiPath("pr", reference));
  } finally {
    stopWatching();
  }
}

/** Progress is a nicety: a failed poll is skipped, never shown. */
function watchProgress(reference: PullRequestReference, onProgress: (progress: LoadProgress) => void): () => void {
  let stopped = false;
  let timer = 0;
  const poll = async (): Promise<void> => {
    const progress = await fetchProgress(apiPath("progress", reference));
    if (stopped) return;
    if (progress !== null) onProgress(progress);
    timer = window.setTimeout(() => void poll(), PROGRESS_POLL_INTERVAL_MS);
  };
  timer = window.setTimeout(() => void poll(), PROGRESS_POLL_DELAY_MS);
  return () => {
    stopped = true;
    window.clearTimeout(timer);
  };
}

async function fetchProgress(path: string): Promise<LoadProgress | null> {
  let json: unknown;
  try {
    const response = await fetch(path, { headers: { Accept: "application/json" }, credentials: "same-origin", cache: "no-store" });
    if (!response.ok) return null;
    json = await response.json();
  } catch {
    return null;
  }
  try {
    return decodeLoadProgress(json);
  } catch (error) {
    console.error("treeglance: progress violates docs/wire-format.md", error);
    return null;
  }
}

async function fetchData(path: string): Promise<FetchResult> {
  let response: Response;
  try {
    response = await fetch(path, { headers: { Accept: "application/json" }, credentials: "same-origin" });
  } catch {
    return { kind: "unreachable" };
  }
  let json: unknown;
  try {
    json = JSON.parse(await response.text());
  } catch {
    return { kind: "invalidResponse", httpStatus: response.status };
  }
  try {
    if (response.ok) return { kind: "loaded", data: decodePullRequestData(json) };
    const error = decodeApiError(response.status, json, response.headers.get("Retry-After"), Date.now());
    return { kind: "apiError", error };
  } catch (error) {
    // A contract violation is a server bug: surface it for whoever is debugging, show a calm message to everyone else.
    console.error("treeglance: response violates docs/wire-format.md", error);
    return { kind: "invalidResponse", httpStatus: response.status };
  }
}
