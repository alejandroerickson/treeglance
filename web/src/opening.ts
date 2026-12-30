// The page without a map: one box that takes a link from GitHub or a folder's
// path, what was opened before, and, while a change is read or when it cannot
// be, what is happening and what to do about it. Once Tree Glance knows a
// repository, this page becomes the picker (picker.ts), around the same box.

import { type FoundFolder, type ChangeKey, type Problem } from "./decode-local.ts";
import type { Known } from "./decode-repository.ts";
import { type Answer, chooseFolder, type DroppedFolder, fetchHome, fetchKnown, fetchRepository, findFolders, openFolder } from "./api-local.ts";
import { changeAddress, changeName, isFindText, parseTypedChange } from "./address.ts";
import { appBridge } from "./app-bridge.ts";
import { append, button, element } from "./dom.ts";
import { attachDropZone, takeHandedOverDrop } from "./drop-zone.ts";
import { formatAgo, formatWait } from "./format.ts";
import { icon, mark } from "./icons.ts";
import type { Look } from "./look.ts";
import { type AccessNotice, createAccessNotice, createNotice, NO_ACCESS, NO_LOGIN } from "./notice.ts";
import { createPicker, mayPass, type Picker } from "./picker.ts";
import { ACCOUNT, listOf, parsePickerPlace, pickerAddress } from "./picker-place.ts";
import { createRecentRows, showFolderHint } from "./recent.ts";
import type { RepositoryLink, RepositoryName } from "./route.ts";
import { createSteps, type Step } from "./steps.ts";
import { createAccessStep, createWelcome, hasSeenAccess, hasSeenWelcome, rememberAccess, rememberWelcome } from "./welcome.ts";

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
  brand.append(mark(20), "Tree Glance");
  const heading = element("h1", "opening-title", "See what changed");

  const form = element("form", "opening-form");
  form.noValidate = true;
  const label = element("label", "opening-label", hasFolders ? "Link from GitHub, or a folder's path" : "Pull request link");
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
  // In the desktop app: that it has no GitHub login, and the way to one.
  const account = element("div", "opening-account");
  const steps = createSteps();
  steps.root.hidden = true;
  const hint = element("p", "opening-hint");
  const list = element("section", "opening-list");
  const column = append(element("main", "opening-column"), heading, form, notice, account, steps.root, hint, list);
  append(page, brand, column);
  root.replaceChildren(page);

  /** What the button does for as long as the box says the same as when it went wrong. */
  let retry: { readonly text: string; readonly run: () => void } | null = null;
  let waitTimer = 0;
  /** The change that was last read, whose repository a problem is about. */
  let asked: ChangeKey | null = null;
  /** In the app, the notice that waits for GitHub to let a repository be read. */
  let access: AccessNotice | null = null;
  /** Set once Tree Glance knows a repository, on the page where a change is chosen. */
  let picker: Picker | null = null;

  /**
   * One of the app's first pages (welcome.ts), for somebody who has not signed in or has not chosen
   * repositories on GitHub: how it stops, how it is remembered, and what the page does once it is left.
   */
  let welcome: { readonly root: HTMLElement; readonly stop: () => void; readonly remember: () => void; readonly begin: () => void } | null = null;

  /** Whatever the page does next takes the welcome's place, and it does not come back. */
  const leaveWelcome = (): void => {
    if (welcome === null) return;
    const { root, stop, remember, begin } = welcome;
    welcome = null;
    stop();
    root.remove();
    page.classList.remove("is-welcome");
    remember();
    begin();
  };

  const settle = (): void => {
    leaveWelcome();
    window.clearInterval(waitTimer);
    access?.stop();
    access = null;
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
    account.hidden = false;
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
    account.hidden = true;
    hint.hidden = true;
    list.hidden = true;
  };

  /** `repository` is the one that the problem is about, when it is about one on GitHub. */
  const showProblem = (problem: Problem, retryAfterSeconds: number | null, run: (() => void) | null, repository: RepositoryName | null = null): void => {
    settle();
    if (problem.code === NO_LOGIN && account.childElementCount > 0) {
      // The page says so already, with the way to sign in: that is where to go.
      account.querySelector<HTMLElement>("button, input")?.focus();
      return;
    }
    let waits = false;
    if (appBridge !== null && problem.code === NO_ACCESS && run !== null && repository !== null) {
      // Choosing repositories on GitHub is what ends this, so the page waits for it and then reads the change again by itself.
      access = createAccessNotice(problem, appBridge, becameReadable(repository), run);
      notice.replaceChildren(access.root);
      waits = true;
    } else {
      showNotice(notice, problem, "alert");
    }
    notice.setAttribute("role", "alert");
    field.classList.add("is-wrong");
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", notice.id);
    if (run === null) return;
    retry = { text: input.value, run };
    // Where the page tries again by itself, the button does not ask the reader to.
    if (waits) return;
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
        (folder) => window.location.assign(changeAddress({ kind: "folder", folder, base, head: "" })),
      ),
    );
  };

  const find = (dropped: DroppedFolder): void => {
    input.value = "";
    if (dropped.path !== undefined) {
      goToFolder(dropped.path, "");
      return;
    }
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

  /**
   * A repository is not a change: the picker lists what it holds, on the page GitHub's link named. GitHub is asked first,
   * so that a name it does not know leaves the page as it was, with what was typed still in the box.
   */
  const goToRepository = (link: RepositoryLink): void => {
    const name = { owner: link.owner, repo: link.repo };
    const place = listOf(name, link.page === "" ? "pulls" : link.page);
    const work = showWork(`Asking GitHub about ${link.owner}/${link.repo}`);
    void fetchRepository(name).then((answer) => {
      if (work.signal.aborted) return;
      if (answer.kind === "problem") {
        // Trying a name again says the same, except where the app waits for GitHub to let it in.
        const canTryAgain = mayPass(answer.problem) || (appBridge !== null && answer.problem.code === NO_ACCESS);
        showProblem(answer.problem, null, canTryAgain ? () => goToRepository(link) : null, name);
        // The name stays in the box to be put right, and the list is as it was before the name was typed.
        picker?.find("");
        return;
      }
      if (picker === null) {
        window.location.assign(pickerAddress(place));
        return;
      }
      settle();
      picker.show(place, answer);
    });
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
    // Words that are not a link or a path are for the picker's list: Show opens the first row they find.
    if (picker !== null && isFindText(input.value, window.location.host)) {
      const found = picker.openFirst();
      if (found === "opened") return;
      // `owner/repo` that the list has nothing by the name of is a repository to go to. Any other words go nowhere, and the box says what would.
      if (typed.kind !== "repository") {
        const message = found === "nothing" ? `Nothing in this list is called “${input.value.trim()}”.` : "There is no list here to find that in.";
        showProblem({ code: "bad_request", message, advice: "A link from GitHub, or a folder's path, goes there from any list." }, null, null);
        return;
      }
    }
    if (typed.kind === "pullRequest") {
      window.location.assign(changeAddress(typed.key));
    } else if (typed.kind === "repository") {
      goToRepository(typed.repository);
    } else if (typed.kind === "folder") {
      goToFolder(typed.text, "");
    } else {
      showProblem(typed.problem, null, null);
    }
  });
  input.addEventListener("input", () => {
    settle();
    picker?.find(isFindText(input.value, window.location.host) ? input.value.trim() : "");
  });

  // Back from a map, the browser shows this page as it was left: busy.
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted || !page.isConnected) return;
    settle();
    if (picker !== null) picker.refresh();
    else if (hasFolders) void showRecent(list, hint, look, choose);
  });

  /** The page where a change is chosen: the picker when Tree Glance knows a repository, and otherwise as it always was. */
  const startChoosing = async (): Promise<void> => {
    // Until the server says which of the two it is, neither is shown.
    page.classList.add("is-waiting");
    const [answer, login] = await Promise.all([fetchKnown(), appBridge === null ? null : appBridge.login()]);
    // GitHub is only asked by somebody who is signed in through the app and was not shown this before.
    const lacksAccess = appBridge !== null && login !== null && login.signedIn && login.installAddress !== "" && !hasSeenAccess() && (await appBridge.access()) === "none";
    page.classList.remove("is-waiting");
    const known: Known = answer.kind === "done" ? answer.value : { repositories: [], folders: [], hasLogin: false };
    const begin = (): void => {
      void showAccount(account);
      const asked = parsePickerPlace(window.location.search);
      const isSomewhere = asked.repository !== null || asked.folder !== "" || asked.subject !== null || asked.page !== "recent";
      const hasSomething = known.repositories.length > 0 || known.folders.length > 0;
      // The app knows whether somebody is signed in; in a browser, the program says whether it has a login to use.
      const hasLogin = login === null ? known.hasLogin : login.signedIn;
      if (!hasSomething && !isSomewhere && !hasLogin) {
        // Nothing to list and nobody to list it for: the page with the box alone.
        start();
      } else {
        // Somebody who is logged in and has no repository here yet starts on the list of their own on GitHub, with nothing to click first.
        if (!hasSomething && !isSomewhere) window.history.replaceState(window.history.state, "", pickerAddress(ACCOUNT));
        picker = createPicker({ page, brand, column, heading, label, input, hint, list, look, chooseFolder: choose }, known);
      }
      input.focus({ preventScroll: true });
    };
    if (appBridge !== null && login !== null && !login.signedIn && !hasSeenWelcome()) {
      // In the app, somebody who is not signed in meets the way to sign in first, and not after a click that needed it.
      const root = createWelcome(appBridge, leaveWelcome);
      welcome = { root, stop: () => {}, remember: rememberWelcome, begin };
      page.classList.add("is-welcome");
      page.append(root);
    } else if (appBridge !== null && login !== null && lacksAccess) {
      // Signed in, and GitHub has a second page before anything can be read. The app leads there itself.
      const step = createAccessStep(appBridge, login, leaveWelcome, leaveWelcome);
      welcome = { root: step.root, stop: step.stop, remember: rememberAccess, begin };
      page.classList.add("is-welcome");
      page.append(step.root);
    } else {
      begin();
    }
    const dropped = takeHandedOverDrop();
    if (dropped !== null) {
      leaveWelcome();
      find(dropped);
    }
  };

  const start = (): void => {
    if (hasFolders) {
      void showRecent(list, hint, look, choose);
    } else {
      showExamples(list, hint);
    }
  };

  if (hasFolders) {
    attachDropZone(page, (dropped) => {
      leaveWelcome();
      find(dropped);
    });
  }

  return {
    showLoading: (key, current, onCancel) => {
      // Most folders are read before anyone could see this, so it only appears after a moment.
      page.classList.add("is-arriving");
      input.value = changeName(key);
      asked = key;
      showSteps(current, onCancel);
      return (next) => steps.show(next);
    },
    showProblem: (problem, retryAfterSeconds, run) => {
      page.classList.remove("is-arriving");
      showProblem(problem, retryAfterSeconds, run, asked === null || asked.kind === "folder" ? null : asked.reference);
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
      if (hasFolders) {
        void startChoosing();
        return;
      }
      start();
      input.focus();
    },
  };
}

function showNotice(notice: HTMLElement, problem: Problem, sign: "alert" | "folder"): void {
  notice.replaceChildren(createNotice(problem, sign));
}

/**
 * Asks whether a repository that GitHub did not let Tree Glance read can be
 * read now. It is asked once at the start: a pull request that is not there,
 * in a repository that can be read, says the same as one that may not be
 * read, and then nothing that GitHub's page changes would end it.
 */
function becameReadable(repository: RepositoryName): () => Promise<true | null> {
  const isUnreadable = async (): Promise<boolean> => {
    const answer = await fetchRepository(repository);
    return answer.kind === "problem" && answer.problem.code === NO_ACCESS;
  };
  const wasUnreadable = isUnreadable();
  return async () => {
    if (!(await wasUnreadable)) return null;
    const answer = await fetchRepository(repository);
    if (answer.kind === "done") return true;
    // Anything but "not yet" is not finding out, which ends the asking.
    if (answer.problem.code !== NO_ACCESS) throw new Error(answer.problem.code);
    return null;
  };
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

const SIGNED_OUT: Problem = { code: NO_LOGIN, message: "Tree Glance is not signed in to GitHub.", advice: "Sign in to see pull requests, branches and private repositories." };

async function showAccount(account: HTMLElement): Promise<void> {
  if (appBridge === null) return;
  const login = await appBridge.login();
  if (!login.signedIn) account.replaceChildren(createNotice(SIGNED_OUT, "alert"));
}

async function showRecent(list: HTMLElement, hint: HTMLElement, look: Look, choose: () => void): Promise<void> {
  const answer = await fetchHome();
  const home = answer.kind === "done" ? answer.value : { canChooseFolder: false, recent: [] };
  // Somebody with no repository yet has no rail, which is where the way to their own on GitHub is.
  showFolderHint(hint, home.canChooseFolder, choose, pickerAddress(ACCOUNT));
  if (home.recent.length === 0) {
    list.replaceChildren();
    return;
  }
  const title = element("h2", "opening-list-title", "Recent");
  title.id = "recent-title";
  title.tabIndex = -1;
  list.replaceChildren(title, createRecentRows(home.recent, look, title, () => {}));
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

