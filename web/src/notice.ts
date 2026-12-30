// What went wrong, or what the page asks: an icon, a strong first sentence
// that says what happened, and one more that says what to do.

import { type AppBridge, appBridge } from "./app-bridge.ts";
import { createAskAgain } from "./ask-again.ts";
import type { Problem } from "./decode-local.ts";
import { append, element } from "./dom.ts";
import { icon } from "./icons.ts";
import { createSignIn } from "./sign-in.ts";

/** What the desktop app's program says when it has no GitHub login. The app can get one, so the notice offers to. */
export const NO_LOGIN = "no_login";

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

/**
 * What the desktop app's program says when an organization keeps Tree Glance
 * out of a repository that the login may read. Organizations can let in only
 * the apps that their owners approved, and GitHub has a page for asking them.
 */
export const NO_ACCESS = "no_access";

/**
 * Puts the way to GitHub's page, where an organization lets Tree Glance in or
 * is asked to, at the end of `box`. `onOpened` runs when it is taken, and
 * then the words beside it say that the page waits.
 */
export async function offerAccess(box: HTMLElement, bridge: AppBridge, onOpened: (() => void) | null): Promise<void> {
  const { organizationsAddress } = await bridge.login();
  if (organizationsAddress === "") return;
  const more = element("a", "notice-more", "Let Tree Glance in on GitHub");
  more.href = organizationsAddress;
  more.target = "_blank";
  more.rel = "noopener";
  const row = append(element("div", "notice-access"), more);
  if (onOpened !== null) {
    const waiting = element("span", "sign-in-waiting", "Waiting for GitHub");
    waiting.setAttribute("role", "status");
    waiting.hidden = true;
    row.append(waiting);
    more.addEventListener("click", () => {
      waiting.hidden = false;
      onOpened();
    });
  }
  box.append(row);
}

/** The icon and the words. `signIn` is the app, where the notice is also the way to sign in. */
function createBox(problem: Problem, sign: "alert" | "folder", signIn: AppBridge | null): HTMLElement {
  const text = append(element("p", "notice-text"), element("b", "", problem.message));
  if (problem.advice !== "") text.append(" ", ...withMono(problem.advice));
  const box = element("div", "notice");
  // A missing login is not something that went wrong.
  box.append(icon(signIn === null ? sign : "account"), text);
  if (signIn !== null) box.append(createSignIn(signIn));
  return box;
}

/** `offersSignIn` is false where the page already has the way to sign in, so that it is there once. */
export function createNotice(problem: Problem, sign: "alert" | "folder", offersSignIn: boolean = true): HTMLElement {
  const box = createBox(problem, sign, offersSignIn && problem.code === NO_LOGIN ? appBridge : null);
  if (appBridge !== null && problem.code === NO_ACCESS) void offerAccess(box, appBridge, null);
  return box;
}

export interface AccessNotice {
  readonly root: HTMLElement;
  /** Stops asking GitHub. */
  readonly stop: () => void;
}

/**
 * The app's notice for NO_ACCESS that also waits for it to end. Letting Tree
 * Glance in on GitHub's page is what ends it, and GitHub tells the app
 * nothing, so the notice asks: `ask` gives what there is to show once GitHub
 * lets it be read, and `done` shows it. Nobody is left to find a "Try again"
 * after they did.
 */
export function createAccessNotice<T>(problem: Problem, bridge: AppBridge, ask: () => Promise<T | null>, done: (value: T) => void): AccessNotice {
  const box = createBox(problem, "alert", null);
  // A notice that is no longer on the page has nobody to show anything to.
  const again = createAskAgain(() => (box.isConnected ? ask() : Promise.resolve(null)), done);
  void offerAccess(box, bridge, again.often);
  return { root: box, stop: again.stop };
}
