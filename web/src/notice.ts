// What went wrong, or what the page asks: an icon, a strong first sentence
// that says what happened, and one more that says what to do.

import { type AppBridge, appBridge } from "./app-bridge.ts";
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
 * What the desktop app's program says when GitHub shows its login nothing by
 * that name. A login from Tree Glance's own sign-in reads only what the person let
 * Tree Glance read, and GitHub has a page for changing that.
 */
export const NO_ACCESS = "no_access";

async function offerAccess(box: HTMLElement, bridge: AppBridge): Promise<void> {
  const { installAddress } = await bridge.login();
  if (installAddress === "") return;
  const more = element("a", "notice-more", "Choose what Tree Glance may read");
  more.href = installAddress;
  more.target = "_blank";
  more.rel = "noopener";
  box.append(more);
}

/** `offersSignIn` is false where the page already has the way to sign in, so that it is there once. */
export function createNotice(problem: Problem, sign: "alert" | "folder", offersSignIn: boolean = true): HTMLElement {
  const text = append(element("p", "notice-text"), element("b", "", problem.message));
  if (problem.advice !== "") text.append(" ", ...withMono(problem.advice));
  const box = element("div", "notice");
  const bridge = offersSignIn && problem.code === NO_LOGIN ? appBridge : null;
  // A missing login is not something that went wrong.
  box.append(icon(bridge === null ? sign : "account"), text);
  if (bridge !== null) box.append(createSignIn(bridge));
  if (appBridge !== null && problem.code === NO_ACCESS) void offerAccess(box, appBridge);
  return box;
}
