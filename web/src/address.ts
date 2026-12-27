// The address of each page, and what a reader can type to get to one. Pure.

import type { ChangeKey, Problem } from "./decode-local.ts";
import { parsePullRequestInput, parseRoute, pullRequestPath } from "./route.ts";

export const HOME_PATH = "/";
const FOLDER_PATH = "/folder";

export type Page = { readonly kind: "home" } | { readonly kind: "change"; readonly key: ChangeKey } | { readonly kind: "notFound" };

/** What the address needs besides the view, whatever the view is. */
export function ownParameters(key: ChangeKey): URLSearchParams {
  const parameters = new URLSearchParams();
  if (key.kind === "folder") {
    parameters.set("path", key.folder);
    if (key.base !== "") parameters.set("base", key.base);
  }
  return parameters;
}

export function changeAddress(key: ChangeKey): string {
  return key.kind === "pullRequest" ? pullRequestPath(key.reference) : `${FOLDER_PATH}?${ownParameters(key).toString().replace(/%2F/g, "/")}`;
}

export function parsePage(pathname: string, search: string, hasFolders: boolean): Page {
  if (hasFolders && pathname === FOLDER_PATH) {
    const parameters = new URLSearchParams(search);
    const folder = parameters.get("path") ?? "";
    return folder === "" ? { kind: "notFound" } : { kind: "change", key: { kind: "folder", folder, base: parameters.get("base") ?? "" } };
  }
  const route = parseRoute(pathname);
  if (route.kind === "landing") return { kind: "home" };
  return route.kind === "pullRequest" ? { kind: "change", key: { kind: "pullRequest", reference: route.reference } } : route;
}

/** A change as people name it: "owner/repo#123", or a folder's path. */
export function changeName(key: ChangeKey): string {
  if (key.kind === "folder") return key.folder;
  return `${key.reference.owner}/${key.reference.repo}#${key.reference.number}`;
}

export type TypedChange =
  | { readonly kind: "pullRequest"; readonly key: ChangeKey }
  /** As it was typed: the server knows the computer's folders. */
  | { readonly kind: "folder"; readonly text: string }
  | { readonly kind: "wrong"; readonly problem: Problem };

const ISSUE_PATTERN = /^(?:https?:\/\/)?(?:www\.)?github\.com\/[^/\s]+\/[^/\s]+\/issues(?:\/|$)/i;
const LINK_PATTERN = /^(?:https?:\/\/|(?:www\.)?github\.com(?:\/|$))/i;
const LINK_ADVICE = "A pull request link ends in `/pull/` and a number.";

function wrong(message: string, advice: string): TypedChange {
  return { kind: "wrong", problem: { code: "bad_request", message, advice } };
}

export function parseTypedChange(input: string, ownHost: string, hasFolders: boolean): TypedChange {
  const text = input.trim();
  const reference = parsePullRequestInput(text, ownHost);
  if (reference !== null) return { kind: "pullRequest", key: { kind: "pullRequest", reference } };
  if (text === "") return wrong("There is nothing in the box yet.", hasFolders ? "Paste a pull request link, or a folder's path." : "Paste a pull request link.");
  if (ISSUE_PATTERN.test(text)) return wrong("That link is to an issue.", LINK_ADVICE);
  if (LINK_PATTERN.test(text)) return wrong("That link is not to a pull request.", LINK_ADVICE);
  if (hasFolders) return { kind: "folder", text };
  return wrong("That is not a pull request link.", "Try `owner/repo/pull/123` or `owner/repo#123`.");
}
