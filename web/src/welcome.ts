// The desktop app's first page for somebody who is not signed in to GitHub.
// GitHub's own page says there that Tree Glance may also write, because GitHub
// has nothing smaller that reads private repositories. So this page says it
// first, and that Tree Glance never does.
//
// It is a page of its own with one button that goes on without. After that it
// does not come back: the opening page keeps the way to sign in under its box.

import type { AppBridge } from "./app-bridge.ts";
import { append, button, element } from "./dom.ts";
import { createSignIn } from "./sign-in.ts";

const SEEN_ITEM = "treeglance.welcome";

/** Storage that cannot be read counts as seen, so that the page never stands in the way twice. */
export function hasSeenWelcome(): boolean {
  try {
    return window.localStorage.getItem(SEEN_ITEM) !== null;
  } catch {
    return true;
  }
}

export function rememberWelcome(): void {
  try {
    window.localStorage.setItem(SEEN_ITEM, "seen");
  } catch {
    // It is shown once more, which is the lesser harm.
  }
}

export function createWelcome(bridge: AppBridge, onSkip: () => void): HTMLElement {
  const title = element("h1", "welcome-title", "Sign in to GitHub");
  const say = append(
    element("p", "welcome-say"),
    element("b", "", "Every repository you can open on GitHub opens here,"),
    " private ones and other people's too. GitHub will say that Tree Glance may also write, because it has no sign-in that only reads private repositories. Tree Glance never writes.",
  );
  const skip = button("text-button", "Not now");
  skip.addEventListener("click", onSkip);
  const without = append(element("p", "welcome-without"), skip, element("span", "", "Folders on this computer open without signing in."));
  return append(element("main", "welcome"), title, say, createSignIn(bridge), without);
}
