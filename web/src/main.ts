// Entry point: the server says which app this is. The website routes on the
// path to the landing page or a pull request; the local server only ever
// serves its one branch or pull request, at "/". The same script is also the worker that
// tries out path patterns (see pattern-check.ts), so there is one file to
// build, version and cache.

import { fetchLocalData, fetchPullRequestData, watchPullRequestProgress } from "./api.ts";
import { assert } from "./assert.ts";
import { mountLanding } from "./landing.ts";
import { parseRoute, type PullRequestReference } from "./route.ts";
import { servePatternChecks } from "./pattern-check.ts";
import { renderLocalFailure, renderLocalLoading, renderFailure, renderLoading, renderNotFoundPage } from "./states.ts";
import { mountTreemapView } from "./view.ts";

type Mode = "web" | "local";

/** This script's own address; known only while it first runs, and "" in the worker. */
const SCRIPT_URL = typeof document !== "undefined" && document.currentScript instanceof HTMLScriptElement ? document.currentScript.src : "";

function startPatternWorker(): Worker {
  return new Worker(SCRIPT_URL);
}

/** index.html carries `<meta name="wtreef-mode">`, filled in by the server. */
function readMode(): Mode {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="wtreef-mode"]');
  return meta?.content === "local" ? "local" : "web";
}

function main(): void {
  const root = document.getElementById("app");
  assert(root !== null, "index.html must contain #app");
  if (readMode() === "local") {
    void showLocal(root);
    return;
  }
  const route = parseRoute(window.location.pathname);
  if (route.kind === "landing") {
    mountLanding(root);
  } else if (route.kind === "pullRequest") {
    void showPullRequest(root, route.reference);
  } else {
    renderNotFoundPage(root);
  }
}

async function showPullRequest(root: HTMLElement, reference: PullRequestReference): Promise<void> {
  const showProgress = renderLoading(root, reference);
  const stopWatching = watchPullRequestProgress(reference, showProgress);
  const result = await fetchPullRequestData(reference);
  stopWatching();
  if (result.kind === "loaded") {
    await mountTreemapView(root, result.data, window.location.search, startPatternWorker);
  } else {
    renderFailure(root, result, reference, () => void showPullRequest(root, reference));
  }
}

async function showLocal(root: HTMLElement): Promise<void> {
  renderLocalLoading(root);
  const result = await fetchLocalData();
  if (result.kind === "loaded") {
    await mountTreemapView(root, result.data, window.location.search, startPatternWorker);
  } else {
    renderLocalFailure(root, result, () => void showLocal(root));
  }
}

// Workers have no document.
if (typeof document === "undefined") {
  servePatternChecks(self);
} else {
  main();
}
