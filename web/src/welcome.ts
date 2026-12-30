// The desktop app's first pages for somebody whom GitHub does not yet let it
// read for. GitHub asks in two pages, and words the first so that it sounds
// like something else: signing in is "act on your behalf", and only the
// second, choosing repositories, shows what the app may do. So both are named
// here before either is met, and the app leads to the second itself instead
// of leaving it to be found when a list fails.
//
// Each is a page of its own with one button that goes on without. After that
// it does not come back: the opening page keeps the way to sign in under its
// box, and a list that cannot be read says where to choose.

import type { AppBridge, AppLogin } from "./app-bridge.ts";
import { append, button, element } from "./dom.ts";
import { icon } from "./icons.ts";
import { createSignIn } from "./sign-in.ts";

const SEEN_ITEM = "treeglance.welcome";
const ACCESS_ITEM = "treeglance.access";
/** How often GitHub is asked whether repositories were chosen, once its page was opened. */
const LOOK_EVERY_MS = 4000;

/** Storage that cannot be read counts as seen, so that a page never stands in the way twice. */
function has(item: string): boolean {
  try {
    return window.localStorage.getItem(item) !== null;
  } catch {
    return true;
  }
}

function remember(item: string): void {
  try {
    window.localStorage.setItem(item, "seen");
  } catch {
    // It is shown once more, which is the lesser harm.
  }
}

export const hasSeenWelcome = (): boolean => has(SEEN_ITEM);
export const rememberWelcome = (): void => remember(SEEN_ITEM);
export const hasSeenAccess = (): boolean => has(ACCESS_ITEM);
export const rememberAccess = (): void => remember(ACCESS_ITEM);

type Words = ReadonlyArray<HTMLElement | string>;

/** The two steps, with the one that is next in full color and a check on the one that is done. */
function steps(first: Words, second: Words, now: 1 | 2): HTMLElement {
  const one = append(element("li", now === 1 ? "is-now" : "is-done"), ...first);
  if (now === 2) one.prepend(icon("check"));
  const two = append(element("li", now === 2 ? "is-now" : ""), ...second);
  return append(element("ol", "welcome-steps"), one, two);
}

function without(label: string, words: string, onSkip: () => void): HTMLElement {
  const skip = button("text-button", label);
  skip.addEventListener("click", onSkip);
  return append(element("p", "welcome-without"), skip, element("span", "", words));
}

/** The first step: signing in. */
export function createWelcome(bridge: AppBridge, onSkip: () => void): HTMLElement {
  const title = element("h1", "welcome-title", "Sign in to GitHub");
  const list = steps(
    [element("b", "", "Sign in."), " GitHub words it as letting Tree Glance “act on your behalf”. It says who you are."],
    [element("b", "", "Choose repositories."), " There GitHub shows what it may do: read code and pull requests."],
    1,
  );
  return append(element("main", "welcome"), title, list, createSignIn(bridge), without("Not now", "Folders on this computer open without signing in.", onSkip));
}

export interface AccessStep {
  readonly root: HTMLElement;
  /** Stops asking GitHub. */
  readonly stop: () => void;
}

/**
 * The second step: choosing repositories on GitHub. `onDone` runs when GitHub
 * says that there are some, which is looked for whenever the window comes
 * back to the front and, once GitHub's page was opened, every few seconds.
 */
export function createAccessStep(bridge: AppBridge, login: AppLogin, onDone: () => void, onSkip: () => void): AccessStep {
  const title = element("h1", "welcome-title", "Choose what Tree Glance may read");
  const list = steps(
    ["Signed in as ", element("b", "", login.login), "."],
    [element("b", "", "Choose repositories."), " GitHub shows there what Tree Glance may do: read code and pull requests, nothing else."],
    2,
  );
  const choose = button("button is-primary", "Choose on GitHub");
  const waiting = element("span", "sign-in-waiting", "Waiting for GitHub");
  waiting.setAttribute("role", "status");
  waiting.hidden = true;

  let timer = 0;
  let stopped = false;
  const stop = (): void => {
    stopped = true;
    window.clearInterval(timer);
    window.removeEventListener("focus", look);
  };
  function look(): void {
    void bridge.access().then((access) => {
      if (stopped || access !== "some") return;
      stop();
      onDone();
    });
  }
  window.addEventListener("focus", look);
  choose.addEventListener("click", () => {
    // The app opens it in the person's browser, where they are signed in to GitHub.
    window.open(login.installAddress, "_blank", "noopener");
    waiting.hidden = false;
    if (timer === 0) timer = window.setInterval(look, LOOK_EVERY_MS);
  });

  const root = append(
    element("main", "welcome"),
    title,
    list,
    append(element("div", "sign-in"), append(element("div", "sign-in-row"), choose, waiting)),
    without("Not now", "It is also in the Tree Glance menu.", onSkip),
  );
  return { root, stop };
}
