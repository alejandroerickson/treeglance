// Where the reader is in the picker, written in its address so that Back and
// reload work: `/?repository=owner/repo&list=branches&for=branch:blobs-page`,
// or `/?on=github` for the list of the reader's own repositories there.
// Parsing is forgiving, as for a map's address: what makes no sense is left
// out, and no query at all is the list of what was opened before. Pure.

import { changeAddress, HOME_PATH } from "./address.ts";
import { isOwnerName, isRepoName, parsePullNumber, type RepositoryName } from "./route.ts";

export const LISTS = ["pulls", "branches", "commits", "tags", "folders"] as const;
export type ListKind = (typeof LISTS)[number];

/** Something can only be compared with a point in the repository's history: a branch, a tag or a commit. */
export const POINT_LISTS = ["branches", "commits", "tags"] as const;
export type PointList = (typeof POINT_LISTS)[number];

export const PULL_SHOWS = ["all", "open", "merged", "closed"] as const;
export type PullShow = (typeof PULL_SHOWS)[number];

/** The one item that the reader is choosing what to compare with. */
export type Subject =
  /** `head` is its branch, "" when the address does not say. */
  | { readonly kind: "pull"; readonly number: number; readonly head: string }
  | { readonly kind: "branch"; readonly name: string }
  | { readonly kind: "tag"; readonly name: string }
  | { readonly kind: "commit"; readonly sha: string }
  | { readonly kind: "folder"; readonly folder: string };

export interface PickerPlace {
  /** null for the list of what was opened before, and for the account's repositories. */
  readonly repository: RepositoryName | null;
  /** The list of the repositories that the reader's account has on GitHub, to choose one from. Then nothing else is set. */
  readonly account: boolean;
  readonly list: ListKind;
  /** Which pull requests are listed. */
  readonly show: PullShow;
  /** Set while the reader chooses what to compare it with. A folder's repository may not be known yet. */
  readonly subject: Subject | null;
}

export const RECENT: PickerPlace = { repository: null, account: false, list: "pulls", show: "all", subject: null };
export const ACCOUNT: PickerPlace = { ...RECENT, account: true };

/** A repository's list, as a click on it in the rail shows it. */
export function listOf(repository: RepositoryName, list: ListKind): PickerPlace {
  return { repository, account: false, list, show: "all", subject: null };
}

const PARAMETER = { repository: "repository", list: "list", show: "show", subject: "for", head: "head", on: "on" } as const;
const ON_GITHUB = "github";

export function isPointList(list: ListKind): list is PointList {
  return (POINT_LISTS as readonly string[]).includes(list);
}

export function parsePickerPlace(search: string): PickerPlace {
  const parameters = new URLSearchParams(search);
  const repository = parseRepository(parameters.get(PARAMETER.repository) ?? "");
  const subject = parseSubject(parameters.get(PARAMETER.subject) ?? "", parameters.get(PARAMETER.head) ?? "");
  if (repository === null) {
    if (subject?.kind === "folder") return { ...RECENT, list: "branches", subject };
    return parameters.get(PARAMETER.on) === ON_GITHUB ? ACCOUNT : RECENT;
  }
  const asked = parameters.get(PARAMETER.list);
  const list = LISTS.find((known) => known === asked) ?? "pulls";
  const show = PULL_SHOWS.find((known) => known === parameters.get(PARAMETER.show)) ?? "all";
  if (subject === null) return { repository, account: false, list, show: list === "pulls" ? show : "all", subject };
  return { repository, account: false, list: isPointList(list) ? list : "branches", show: "all", subject };
}

function parseRepository(text: string): RepositoryName | null {
  const [owner, repo, ...rest] = text.split("/");
  if (owner === undefined || repo === undefined || rest.length > 0) return null;
  return isOwnerName(owner) && isRepoName(repo) ? { owner, repo } : null;
}

/** `kind:value`, cut at the first colon: a folder's path and a branch's name may hold more of them. */
function parseSubject(text: string, head: string): Subject | null {
  const cut = text.indexOf(":");
  const kind = text.slice(0, cut);
  const value = text.slice(cut + 1);
  if (cut < 0 || value === "") return null;
  if (kind === "pull") {
    const number = parsePullNumber(value);
    return number === null ? null : { kind, number, head };
  }
  if (kind === "branch" || kind === "tag") return { kind, name: value };
  if (kind === "commit") return { kind, sha: value };
  return kind === "folder" ? { kind, folder: value } : null;
}

function subjectValue(subject: Subject): string {
  if (subject.kind === "pull") return String(subject.number);
  if (subject.kind === "commit") return subject.sha;
  return subject.kind === "folder" ? subject.folder : subject.name;
}

export function pickerAddress(place: PickerPlace): string {
  const { repository, subject } = place;
  const parameters = new URLSearchParams();
  if (repository !== null) {
    parameters.set(PARAMETER.repository, `${repository.owner}/${repository.repo}`);
    parameters.set(PARAMETER.list, place.list);
    if (place.list === "pulls" && place.show !== "all" && subject === null) parameters.set(PARAMETER.show, place.show);
  }
  if (subject !== null && (repository !== null || subject.kind === "folder")) {
    parameters.set(PARAMETER.subject, `${subject.kind}:${subjectValue(subject)}`);
    if (subject.kind === "pull" && subject.head !== "") parameters.set(PARAMETER.head, subject.head);
  } else if (repository === null && place.account) {
    parameters.set(PARAMETER.on, ON_GITHUB);
  }
  // These are legal in a query string; leaving them unescaped keeps the address readable.
  const text = parameters.toString().replace(/%2F/g, "/").replace(/%3A/g, ":").replace(/%7E/g, "~");
  return text === "" ? HOME_PATH : `${HOME_PATH}?${text}`;
}

/** What the reader is asked about, as the notice names it. */
export function subjectName(subject: Subject): string {
  if (subject.kind === "pull") return `#${subject.number}`;
  if (subject.kind === "commit") return shortSha(subject.sha);
  if (subject.kind !== "folder") return subject.name;
  const names = subject.folder.split(/[/\\]/).filter((name) => name !== "");
  return names[names.length - 1] ?? subject.folder;
}

const FULL_SHA_PATTERN = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/** A commit as people write it; anything that is not a whole hash stays as it is. */
export function shortSha(sha: string): string {
  return FULL_SHA_PATTERN.test(sha) ? sha.slice(0, 7) : sha;
}

/** What a comparison is "for" when the map sends its reader to choose again: its head, which is a commit when it is named by its hash. */
export function subjectOfHead(head: string): Subject {
  return FULL_SHA_PATTERN.test(head) ? { kind: "commit", sha: head } : { kind: "branch", name: head };
}

/**
 * The map of `subject` compared with what the reader picked: `ref` is a
 * branch's or a tag's name or a commit's hash, from `list`. "" when the
 * subject cannot be compared: a pull request whose branch is not known.
 */
export function pickedAddress(repository: RepositoryName, subject: Subject, list: PointList, ref: string): string {
  if (subject.kind === "folder") {
    // A folder is compared with what its own git has: GitHub's branches are its remote ones.
    return changeAddress({ kind: "folder", folder: subject.folder, base: list === "branches" ? `origin/${ref}` : ref });
  }
  const head = subject.kind === "pull" ? subject.head : subject.kind === "commit" ? subject.sha : subject.name;
  if (head === "") return "";
  return changeAddress({ kind: "comparison", reference: { owner: repository.owner, repo: repository.repo, base: ref, head } });
}
