// The page without a map: one box that takes a pull request link or a
// folder's path, what was opened before, and, while a change is read or when
// it cannot be, what is happening and what to do about it.

import { type FoundFolder, type ChangeKey, type Problem, type RecentChange } from "./decode-local.ts";
import { type Answer, chooseFolder, type DroppedFolder, fetchHome, findFolders, forgetChange, openFolder } from "./api-local.ts";
import { changeAddress, changeName, parseTypedChange } from "./address.ts";
import { append, button, element } from "./dom.ts";
import { attachDropZone, takeHandedOverDrop } from "./drop-zone.ts";
import { filesOfPreview } from "./files.ts";
import { formatAdditions, formatAgo, formatDeletions, formatWait, plural } from "./format.ts";
import { icon, mark } from "./icons.ts";
import type { Look } from "./look.ts";
import { createSteps, type Step } from "./steps.ts";
import { createThumbnail, drawThumbnail } from "./thumbnail.ts";

const THUMBNAIL_WIDTH = 88;
const THUMBNAIL_HEIGHT = 52;
/** A retry countdown never runs longer than this, whatever the server says. */
const RETRY_WAIT_SECONDS_MAX = 6 * 60 * 60;

/** Public pull requests of different shapes. The notes name the shape and not the numbers: open ones keep changing. */
const EXAMPLES: ReadonlyArray<readonly [path: string, note: string]> = [
  ["l2beat/l2beat/pull/13157", "mostly additions"],
  ["denoland/deno/pull/36907", "mixed"],
  ["microsoft/vscode/pull/340789", "as much deleted as added"],
];

export type Mode = "web" | "local";

export interface Opening {
  /** Shows that `key` is being read. Returns the function that says how far that is. */
  readonly showLoading: (key: ChangeKey, steps: readonly Step[], onCancel: () => void) => (steps: readonly Step[]) => void;
  /** `retry` is what the button does while the box still says the same. */
  readonly showProblem: (problem: Problem, retryAfterSeconds: number | null, retry: (() => void) | null) => void;
  /** Asks before git runs in a folder that somebody else's link names. */
  readonly askAboutFolder: (key: ChangeKey, problem: Problem) => void;
  readonly start: () => void;
}

export function createOpening(root: HTMLElement, mode: Mode, look: Look): Opening {
  const hasFolders = mode === "local";
  const page = element("div", "opening");
  const brand = append(element("header", "opening-brand"));
  brand.append(mark(20), "wtreef");
  const heading = element("h1", "opening-title", "See what changed");

  const form = element("form", "opening-form");
  form.noValidate = true;
  const label = element("label", "opening-label", hasFolders ? "Pull request link, or a folder's path" : "Pull request link");
  const input = element("input", "field-input mono");
  input.id = "change";
  input.name = "change";
  input.type = "text";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("autocapitalize", "off");
  input.placeholder = "https://github.com/owner/repo/pull/123";
  label.htmlFor = input.id;
  const field = element("div", "field opening-field");
  field.append(icon("link"), input);
  const submit = button("button is-primary", "Show");
  submit.type = "submit";
  const cancel = button("button", "Cancel");
  cancel.hidden = true;
  append(form, label, append(element("div", "opening-go"), field, submit, cancel));

  const notice = element("div", "opening-notice");
  notice.id = "change-notice";
  notice.tabIndex = -1;
  const steps = createSteps();
  steps.root.hidden = true;
  const hint = element("p", "opening-hint");
  const list = element("section", "opening-list");
  const column = append(element("main", "opening-column"), heading, form, notice, steps.root, hint, list);
  append(page, brand, column);
  root.replaceChildren(page);

  /** What the button does for as long as the box says the same as when it went wrong. */
  let retry: { readonly text: string; readonly run: () => void } | null = null;
  let waitTimer = 0;

  const settle = (): void => {
    window.clearInterval(waitTimer);
    retry = null;
    input.readOnly = false;
    submit.hidden = false;
    submit.disabled = false;
    submit.textContent = "Show";
    cancel.hidden = true;
    steps.root.hidden = true;
    page.removeAttribute("aria-busy");
    field.classList.remove("is-wrong");
    input.removeAttribute("aria-invalid");
    input.removeAttribute("aria-describedby");
    notice.replaceChildren();
    notice.removeAttribute("role");
    hint.hidden = false;
    list.hidden = false;
  };

  const showSteps = (current: readonly Step[], onCancel: () => void): void => {
    settle();
    input.readOnly = true;
    submit.hidden = true;
    cancel.hidden = false;
    cancel.onclick = onCancel;
    steps.root.hidden = false;
    steps.show(current);
    page.setAttribute("aria-busy", "true");
    hint.hidden = true;
    list.hidden = true;
  };

  const showProblem = (problem: Problem, retryAfterSeconds: number | null, run: (() => void) | null): void => {
    settle();
    showNotice(notice, problem, "alert");
    notice.setAttribute("role", "alert");
    field.classList.add("is-wrong");
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", notice.id);
    if (run === null) return;
    retry = { text: input.value, run };
    submit.textContent = "Try again";
    if (retryAfterSeconds !== null && retryAfterSeconds > 0) waitTimer = countDown(submit, Math.min(Math.ceil(retryAfterSeconds), RETRY_WAIT_SECONDS_MAX));
  };

  /** A step that has no steps of its own: looking for a folder, or reading its path. */
  const showWork = (text: string): AbortController => {
    const work = new AbortController();
    showSteps([{ label: text, detail: "", state: "now", fraction: null }], () => {
      work.abort();
      settle();
      input.focus();
    });
    return work;
  };

  /** Shows what went wrong, or goes on; nothing when the reader cancelled in the meantime. */
  const take = <T>(work: AbortController, answer: Answer<T>, run: (() => void) | null, use: (value: T) => void): void => {
    if (work.signal.aborted) return;
    if (answer.kind === "problem") {
      showProblem(answer.problem, null, run);
    } else {
      use(answer.value);
    }
  };

  const goToFolder = (typed: string, base: string): void => {
    const work = showWork("Opening the folder");
    void openFolder(typed, base).then((answer) =>
      take(
        work,
        answer,
        () => goToFolder(typed, base),
        (folder) => window.location.assign(changeAddress({ kind: "folder", folder, base })),
      ),
    );
  };

  const find = (dropped: DroppedFolder): void => {
    input.value = "";
    const work = showWork(`Finding ${dropped.name} on this computer`);
    void findFolders(dropped).then((answer) =>
      take(work, answer, null, (found) => {
        const [only] = found;
        if (found.length === 1 && only !== undefined) {
          goToFolder(only.folder, "");
          return;
        }
        settle();
        notice.replaceChildren(...whichFolder(dropped.name, found, (folder) => goToFolder(folder, "")));
        notice.querySelector("button")?.focus();
      }),
    );
  };

  const choose = (): void => {
    const work = showWork("Waiting for the folder window");
    void chooseFolder().then((answer) =>
      take(work, answer, null, (folder) => {
        settle();
        if (folder !== "") goToFolder(folder, "");
      }),
    );
  };

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (submit.disabled || submit.hidden) return;
    if (retry !== null && retry.text === input.value) {
      retry.run();
      return;
    }
    const typed = parseTypedChange(input.value, window.location.host, hasFolders);
    if (typed.kind === "pullRequest") {
      window.location.assign(changeAddress(typed.key));
    } else if (typed.kind === "folder") {
      goToFolder(typed.text, "");
    } else {
      showProblem(typed.problem, null, null);
    }
  });
  input.addEventListener("input", settle);

  // Back from a map, the browser shows this page as it was left: busy.
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted || !page.isConnected) return;
    settle();
    if (hasFolders) void showRecent(list, hint, look, choose);
  });

  const start = (): void => {
    if (hasFolders) {
      void showRecent(list, hint, look, choose);
    } else {
      showExamples(list, hint);
    }
  };

  if (hasFolders) attachDropZone(page, find);

  return {
    showLoading: (key, current, onCancel) => {
      // Most folders are read before anyone could see this, so it only appears after a moment.
      page.classList.add("is-arriving");
      input.value = changeName(key);
      showSteps(current, onCancel);
      return (next) => steps.show(next);
    },
    showProblem: (problem, retryAfterSeconds, run) => {
      page.classList.remove("is-arriving");
      showProblem(problem, retryAfterSeconds, run);
      start();
    },
    askAboutFolder: (key, problem) => {
      page.classList.remove("is-arriving");
      settle();
      showNotice(notice, problem, "folder");
      input.value = changeName(key);
      if (key.kind === "folder") retry = { text: input.value, run: () => goToFolder(key.folder, key.base) };
      // Not the button: a key pressed for the page before this one would say yes.
      notice.focus();
      start();
    },
    start: () => {
      start();
      input.focus();
      const dropped = hasFolders ? takeHandedOverDrop() : null;
      if (dropped !== null) find(dropped);
    },
  };
}

function showNotice(notice: HTMLElement, problem: Problem, sign: "alert" | "folder"): void {
  const text = append(element("p", "notice-text"), element("b", "", problem.message));
  if (problem.advice !== "") text.append(" ", ...withMono(problem.advice));
  const box = element("div", "notice");
  box.append(icon(sign), text);
  notice.replaceChildren(box);
}

/** Words between backquotes are something to type, so they are in mono. */
export function splitMono(text: string): ReadonlyArray<{ readonly text: string; readonly isMono: boolean }> {
  return text
    .split("`")
    .map((part, index) => ({ text: part, isMono: index % 2 === 1 }))
    .filter((part) => part.text !== "");
}

function withMono(text: string): Array<HTMLElement | string> {
  return splitMono(text).map((part) => (part.isMono ? element("span", "mono", part.text) : part.text));
}

function whichFolder(name: string, found: readonly FoundFolder[], pick: (folder: string) => void): HTMLElement[] {
  const text = append(element("p", "notice-text"), element("b", "", `Which ${name} did you drop?`), " A browser passes on a folder's name, not where it is.");
  const question = element("div", "notice");
  question.append(icon("folder"), text);
  const choices = element("ul", "choices");
  for (const folder of found) {
    const branch = folder.headRef === "" ? "no branch checked out" : folder.headRef;
    const choice = button("choice", "");
    append(choice, element("span", "choice-place mono", folder.place), element("span", "choice-detail", `${branch}, last used ${formatAgo(folder.usedAtMs, Date.now())}`));
    choice.addEventListener("click", () => pick(folder.folder));
    choices.append(append(element("li", ""), choice));
  }
  return [question, choices];
}

function countDown(submit: HTMLButtonElement, seconds: number): number {
  let remaining = seconds;
  submit.disabled = true;
  const show = (): void => {
    submit.textContent = `Try again in ${formatWait(remaining)}`;
  };
  show();
  const timer = window.setInterval(() => {
    remaining -= 1;
    if (remaining > 0) {
      show();
      return;
    }
    window.clearInterval(timer);
    submit.disabled = false;
    submit.textContent = "Try again";
  }, 1000);
  return timer;
}

/* ---- below the box ---- */

async function showRecent(list: HTMLElement, hint: HTMLElement, look: Look, choose: () => void): Promise<void> {
  const answer = await fetchHome();
  const home = answer.kind === "done" ? answer.value : { canChooseFolder: false, recent: [] };
  hint.replaceChildren("Or drop a folder anywhere on this page");
  if (home.canChooseFolder) {
    const chooseButton = button("text-button", "choose one");
    chooseButton.addEventListener("click", choose);
    hint.append(", or ", chooseButton);
  }
  hint.append(".");
  if (home.recent.length === 0) {
    list.replaceChildren();
    return;
  }
  const title = element("h2", "opening-list-title", "Recent");
  title.id = "recent-title";
  title.tabIndex = -1;
  const rows = element("ul", "changes");
  rows.setAttribute("aria-labelledby", title.id);
  rows.append(...home.recent.map((change) => createRecentRow(change, look, title)));
  list.replaceChildren(title, rows);
}

function createRecentRow(change: RecentChange, look: Look, title: HTMLElement): HTMLElement {
  const { key } = change;
  const name = element("b", "change-name");
  if (key.kind === "folder") name.append(icon("folder"), change.place);
  else name.append(`${key.reference.owner}/${key.reference.repo} #${key.reference.number}`);
  const counts = append(element("span", "change-counts"), append(element("span", ""), element("b", "", String(plural(change.changedFiles, "file", "files")))));
  if (change.additions > 0) counts.append(element("span", "add", formatAdditions(change.additions)));
  if (change.deletions > 0) counts.append(element("span", "del", formatDeletions(change.deletions)));
  const thumbnail = createThumbnail();
  const anchor = element("a", "change");
  anchor.href = changeAddress(key);
  append(
    anchor,
    thumbnail,
    append(element("span", "change-text"), name, element("span", "change-title", change.title)),
    append(element("span", "change-facts"), counts, element("span", "", `Opened ${formatAgo(change.openedAtMs, Date.now())}`)),
  );
  drawThumbnail(thumbnail, filesOfPreview(change.preview), look, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT);
  const remove = button("button is-icon change-remove", "", `Take ${key.kind === "folder" ? change.place : changeName(key)} off this list`);
  remove.title = "Take it off this list";
  remove.append(icon("close"));
  const row = append(element("li", "change-row"), anchor, remove);
  remove.addEventListener("click", () => {
    void forgetChange(key).then((answer) => {
      if (answer.kind === "problem") return;
      const rows = row.parentElement;
      row.remove();
      if (rows?.childElementCount === 0) rows.parentElement?.replaceChildren();
      else title.focus();
    });
  });
  return row;
}

function showExamples(list: HTMLElement, hint: HTMLElement): void {
  hint.replaceChildren(
    "Or replace ",
    element("span", "mono", "github.com"),
    " with ",
    element("span", "mono", window.location.host),
    " in a pull request's address.",
  );
  const rows = element("ul", "examples");
  for (const [path, note] of EXAMPLES) {
    const [owner, repo, , number] = path.split("/");
    const anchor = element("a", "", `${owner}/${repo} #${number}`);
    anchor.href = `/${path}`;
    rows.append(append(element("li", ""), anchor, element("span", "example-note", note)));
  }
  list.replaceChildren(element("h2", "opening-list-title", "Examples"), rows);
}

