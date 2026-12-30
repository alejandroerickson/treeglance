// Entry point. The server says which app this is: the local one, which reads
// pull requests and folders with git, or the website, which reads public
// pull requests with GitHub's API. Each page is read afresh when it opens.

import { changeName, HOME_PATH, parsePage } from "./address.ts";
import { fetchPullRequest } from "./api.ts";
import { fetchChange } from "./api-local.ts";
import { assert } from "./assert.ts";
import type { ChangeKey } from "./decode-local.ts";
import { describeFailure } from "./failure.ts";
import { applyLook, resolveLook } from "./look.ts";
import { createOpening, type Mode, type Opening } from "./opening.ts";
import { readPair, readThemeChoice, tellApp, themeOf, watchComputerTheme } from "./preferences.ts";
import type { PullRequestReference } from "./route.ts";
import { folderSteps, localPullRequestSteps, webSteps } from "./steps.ts";
import { mountView } from "./view.ts";
import { readPickerAddress } from "./way-back.ts";

/** index.html carries `<meta name="treeglance-mode">`, filled in by the server. */
function readMode(): Mode {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="treeglance-mode"]');
  return meta?.content === "local" ? "local" : "web";
}

function currentLook(): ReturnType<typeof resolveLook> {
  return resolveLook(themeOf(readThemeChoice()), readPair());
}

function main(): void {
  const root = document.getElementById("app");
  assert(root !== null, "index.html must contain #app");
  const look = currentLook();
  applyLook(document.documentElement, look);
  tellApp(look);
  watchComputerTheme(() => {
    const changed = currentLook();
    applyLook(document.documentElement, changed);
    tellApp(changed);
  });
  const mode = readMode();
  const page = parsePage(window.location.pathname, window.location.search, mode === "local");
  const opening = createOpening(root, mode, look);
  if (page.kind === "home") {
    document.title = "Tree Glance";
    opening.start();
  } else if (page.kind === "notFound") {
    document.title = "Not found · Tree Glance";
    opening.showProblem({ code: "not_found", message: "This page does not exist.", advice: "A map's address looks like `/owner/repo/pull/123`." }, null, null);
  } else {
    document.title = `${changeName(page.key)} · Tree Glance`;
    if (mode === "local") void showLocal(root, opening, page.key);
    else if (page.key.kind === "pullRequest") void showOnWebsite(root, opening, page.key.reference);
  }
}

async function showLocal(root: HTMLElement, opening: Opening, key: ChangeKey): Promise<void> {
  const cancelled = new AbortController();
  const steps = key.kind === "folder" ? folderSteps() : localPullRequestSteps({ stage: "asking", changedFiles: 0, objects: 0, objectsTotal: 0 });
  const showSteps = opening.showLoading(key, steps, () => {
    cancelled.abort();
    // Back to the list that the reader chose this from.
    window.location.assign(readPickerAddress());
  });
  const answer = await fetchChange(key, (progress) => showSteps(key.kind === "folder" ? folderSteps() : localPullRequestSteps(progress)), cancelled.signal);
  if (cancelled.signal.aborted) return;
  if (answer.kind === "done") {
    mountView(root, answer.value, key, "local");
  } else if (answer.problem.code === "folder_not_opened") {
    opening.askAboutFolder(key, answer.problem);
  } else {
    opening.showProblem(answer.problem, null, () => void showLocal(root, opening, key));
  }
}

async function showOnWebsite(root: HTMLElement, opening: Opening, reference: PullRequestReference): Promise<void> {
  const key: ChangeKey = { kind: "pullRequest", reference };
  const showSteps = opening.showLoading(key, webSteps({ stage: "idle", filesFetched: 0, filesTotal: 0, treeEntries: 0 }), () => window.location.assign(HOME_PATH));
  const result = await fetchPullRequest(reference, (progress) => showSteps(webSteps(progress)));
  if (result.kind === "loaded") {
    mountView(root, result.data, key, "web");
    return;
  }
  const failure = describeFailure(result, changeName(key));
  opening.showProblem(failure.problem, failure.retryAfterSeconds, () => void showOnWebsite(root, opening, reference));
}

main();
