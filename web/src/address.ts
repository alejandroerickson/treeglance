// The address of each page, and what a reader can type to get to one. Pure.

import type { ChangeKey, Problem } from "./decode-local.ts";
import { comparisonPath, parseComparisonInput, parsePullRequestInput, parseRepositoryInput, parseRoute, pullRequestPath, type RepositoryLink } from "./route.ts";

export const HOME_PATH = "/";
const FOLDER_PATH = "/folder";

export type Page = { readonly kind: "home" } | { readonly kind: "change"; readonly key: ChangeKey } | { readonly kind: "notFound" };

/** What the address needs besides the view, whatever the view is. */
export function ownParameters(key: ChangeKey): URLSearchParams {
  const parameters = new URLSearchParams();
  if (key.kind === "folder") {
    parameters.set("path", key.folder);
    if (key.base !== "") parameters.set("base", key.base);
    if (key.head !== "") parameters.set("head", key.head);
  }
  return parameters;
}

export function changeAddress(key: ChangeKey): string {
  if (key.kind === "pullRequest") return pullRequestPath(key.reference);
  if (key.kind === "comparison") return comparisonPath(key.reference);
  return `${FOLDER_PATH}?${ownParameters(key).toString().replace(/%2F/g, "/")}`;
}

export function parsePage(pathname: string, search: string, hasFolders: boolean): Page {
  if (hasFolders && pathname === FOLDER_PATH) {
    const parameters = new URLSearchParams(search);
    const folder = parameters.get("path") ?? "";
    return folder === "" ? { kind: "notFound" } : { kind: "change", key: { kind: "folder", folder, base: parameters.get("base") ?? "", head: parameters.get("head") ?? "" } };
  }
  const route = parseRoute(pathname);
  if (route.kind === "landing") return { kind: "home" };
  if (route.kind === "pullRequest") return { kind: "change", key: { kind: "pullRequest", reference: route.reference } };
  // The website reads pull requests only.
  if (route.kind === "comparison" && hasFolders) return { kind: "change", key: { kind: "comparison", reference: route.reference } };
  return { kind: "notFound" };
}

/**
 * A change as people name it, and as the box takes it back: "owner/repo#123",
 * "owner/repo/compare/base...head", "owner/repo/commit/hash", or a folder's path.
 */
export function changeName(key: ChangeKey): string {
  if (key.kind === "folder") return key.folder;
  if (key.kind === "comparison") return comparisonPath(key.reference).slice(1);
  return `${key.reference.owner}/${key.reference.repo}#${key.reference.number}`;
}

export type TypedChange =
  /** A pull request or, on the reader's own computer, a comparison: something on GitHub. */
  | { readonly kind: "pullRequest"; readonly key: ChangeKey }
  /** On the reader's own computer, a repository on GitHub: the picker lists what it holds. */
  | { readonly kind: "repository"; readonly repository: RepositoryLink }
  /** As it was typed: the server knows the computer's folders. */
  | { readonly kind: "folder"; readonly text: string }
  | { readonly kind: "wrong"; readonly problem: Problem };

const ISSUE_PATTERN = /^(?:https?:\/\/)?(?:www\.)?github\.com\/[^/\s]+\/[^/\s]+\/issues(?:\/|$)/i;
const LINK_PATTERN = /^(?:https?:\/\/|(?:www\.)?github\.com(?:\/|$))/i;
const LINK_ADVICE = "A pull request link ends in `/pull/` and a number.";
const LOCAL_LINK_ADVICE = "A repository's link looks like `https://github.com/owner/repo`, and a pull request's ends in `/pull/` and a number.";
/** An issue has no files. What can be shown of its repository is at the repository's own link. */
const ISSUE_ADVICE = "An issue changes no files. Paste a pull request's link, or the repository's.";

function wrong(message: string, advice: string): TypedChange {
  return { kind: "wrong", problem: { code: "bad_request", message, advice } };
}

export function parseTypedChange(input: string, ownHost: string, hasFolders: boolean): TypedChange {
  const text = input.trim();
  const reference = parsePullRequestInput(text, ownHost);
  if (reference !== null) return { kind: "pullRequest", key: { kind: "pullRequest", reference } };
  const comparison = hasFolders ? parseComparisonInput(text, ownHost) : null;
  if (comparison !== null) return { kind: "pullRequest", key: { kind: "comparison", reference: comparison } };
  if (text === "") return wrong("There is nothing in the box yet.", hasFolders ? "Paste a link from GitHub, or a folder's path." : "Paste a pull request link.");
  if (ISSUE_PATTERN.test(text)) return wrong("That link is to an issue.", hasFolders ? ISSUE_ADVICE : LINK_ADVICE);
  // The website reads pull requests only. Here, a repository is somewhere to go: the picker lists what it holds.
  const repository = hasFolders ? parseRepositoryInput(text) : null;
  if (repository !== null) return { kind: "repository", repository };
  if (LINK_PATTERN.test(text)) return hasFolders ? wrong("That link is not to a repository or a pull request.", LOCAL_LINK_ADVICE) : wrong("That link is not to a pull request.", LINK_ADVICE);
  if (hasFolders) return { kind: "folder", text };
  return wrong("That is not a pull request link.", "Try `owner/repo/pull/123` or `owner/repo#123`.");
}

/** A path starts like one: `~`, `/`, `.`, a drive letter or `file:`. */
const PLACE_PATTERN = /^(?:[~/\\.]|[A-Za-z]:[\\/]|file:)/i;

/**
 * Whether what is in the box is words to find in the list that is shown, not
 * somewhere to go. The box has one rule: a link, a change's name
 * (`owner/repo#123`) and a folder's path go there, and anything else finds in
 * the list. `owner/repo` is words too, since a branch is written the same
 * way: it is looked for in the list, and Show goes to the repository of that
 * name when the list has nothing called so, which the list then says.
 */
export function isFindText(input: string, ownHost: string): boolean {
  const text = input.trim();
  if (text === "") return false;
  const typed = parseTypedChange(text, ownHost, true);
  if (typed.kind === "repository") return typed.repository.isBare;
  return typed.kind === "folder" && !PLACE_PATTERN.test(text);
}
