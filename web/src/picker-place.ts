// Where the reader is in the picker, written in its address so that Back and
// reload work: `/?repository=owner/repo&list=branches&for=branch:blobs-page`,
// `/?folder=/code/notes&list=branches` for a folder that is on this computer
// only, `/?on=github` for the list of the reader's own repositories there,
// `/?page=for-you` and `/?page=repositories` for the two other lists.
// Parsing is forgiving, as for a map's address: what makes no sense is left
// out, and no query at all is the list of what was opened before. Pure.

import { changeAddress, HOME_PATH } from "./address.ts";
import { isOwnerName, isRepoName, parsePullNumber, type RepositoryName } from "./route.ts";

export const LISTS = ["pulls", "branches", "commits", "tags", "folders"] as const;
export type ListKind = (typeof LISTS)[number];

/** Something can only be compared with a point in the repository's history: a branch, a tag or a commit. */
export const POINT_LISTS = ["branches", "commits", "tags"] as const;
export type PointList = (typeof POINT_LISTS)[number];

/** In the order the page offers them: what is open is what most readers came for. */
export const PULL_SHOWS = ["open", "merged", "closed", "all"] as const;
export type PullShow = (typeof PULL_SHOWS)[number];

/** Whose pull requests are listed: everybody's, the reader's own, or the ones that wait for the reader's review. */
export const PULL_WHOS = ["any", "mine", "review"] as const;
export type PullWho = (typeof PULL_WHOS)[number];

/**
 * The lists that belong to no repository: what was opened before, the pull requests that are the reader's or wait for them,
 * every repository in the rail, and the reader's own on GitHub, to add one from.
 */
export const PAGES = ["recent", "for-you", "repositories", "account"] as const;
export type PickerPage = (typeof PAGES)[number];

/** A folder that is on this computer only lists what git has: no pull requests. */
export const FOLDER_LISTS = ["branches", "commits", "tags", "folders"] as const;

/** The one item that the reader is choosing what to compare with. */
export type Subject =
  /** `head` is its branch, "" when the address does not say. */
  | { readonly kind: "pull"; readonly number: number; readonly head: string }
  | { readonly kind: "branch"; readonly name: string }
  | { readonly kind: "tag"; readonly name: string }
  | { readonly kind: "commit"; readonly sha: string }
  | { readonly kind: "folder"; readonly folder: string };

export interface PickerPlace {
  /** null for a list that belongs to no repository on GitHub. */
  readonly repository: RepositoryName | null;
  /** A folder that is on this computer only, whose lists git reads; "" for none. Never set together with `repository`. */
  readonly folder: string;
  /** Which list is shown when neither a repository nor a folder is named. */
  readonly page: PickerPage;
  /** On the account's list: the owner whose repositories are shown, "" for all. */
  readonly owner: string;
  readonly list: ListKind;
  /** Which pull requests are listed. */
  readonly show: PullShow;
  readonly who: PullWho;
  /** Set while the reader chooses what to compare it with. A folder's repository may not be known yet. */
  readonly subject: Subject | null;
}

export const RECENT: PickerPlace = { repository: null, folder: "", page: "recent", owner: "", list: "pulls", show: "open", who: "any", subject: null };
export const ACCOUNT: PickerPlace = { ...RECENT, page: "account" };
export const FOR_YOU: PickerPlace = { ...RECENT, page: "for-you" };
export const REPOSITORIES: PickerPlace = { ...RECENT, page: "repositories" };

/** A repository's list, as a click on it in the rail shows it. */
export function listOf(repository: RepositoryName, list: ListKind): PickerPlace {
  return { ...RECENT, repository, list };
}

/** A list of a folder that is on this computer only. */
export function folderListOf(folder: string, list: ListKind): PickerPlace {
  return { ...RECENT, folder, list: list === "pulls" ? "branches" : list };
}

/** Whether the place is one of the lists that belong to no repository and no folder. */
export function isPage(place: PickerPlace, page: PickerPage): boolean {
  return place.repository === null && place.folder === "" && place.subject === null && place.page === page;
}

const PARAMETER = { repository: "repository", folder: "folder", list: "list", show: "show", who: "who", subject: "for", head: "head", on: "on", page: "page", owner: "owner" } as const;
const ON_GITHUB = "github";

export function isPointList(list: ListKind): list is PointList {
  return (POINT_LISTS as readonly string[]).includes(list);
}

export function parsePickerPlace(search: string): PickerPlace {
  const parameters = new URLSearchParams(search);
  const repository = parseRepository(parameters.get(PARAMETER.repository) ?? "");
  const subject = parseSubject(parameters.get(PARAMETER.subject) ?? "", parameters.get(PARAMETER.head) ?? "");
  const asked = parameters.get(PARAMETER.list);
  if (repository === null) {
    if (subject?.kind === "folder") return { ...RECENT, list: "branches", subject };
    const folder = parameters.get(PARAMETER.folder) ?? "";
    if (folder !== "") return folderListOf(folder, FOLDER_LISTS.find((known) => known === asked) ?? "branches");
    if (parameters.get(PARAMETER.on) === ON_GITHUB) {
      const owner = parameters.get(PARAMETER.owner) ?? "";
      return { ...ACCOUNT, owner: isOwnerName(owner) ? owner : "" };
    }
    const page = PAGES.find((known) => known === parameters.get(PARAMETER.page)) ?? "recent";
    // The account's list has an address of its own, which says where its repositories are.
    return page === "account" ? RECENT : { ...RECENT, page };
  }
  const list = LISTS.find((known) => known === asked) ?? "pulls";
  if (subject !== null) return { ...listOf(repository, isPointList(list) ? list : "branches"), subject };
  if (list !== "pulls") return listOf(repository, list);
  const show = PULL_SHOWS.find((known) => known === parameters.get(PARAMETER.show)) ?? "open";
  const who = PULL_WHOS.find((known) => known === parameters.get(PARAMETER.who)) ?? "any";
  return { ...listOf(repository, list), show, who };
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
    if (place.list === "pulls" && subject === null) {
      if (place.show !== "open") parameters.set(PARAMETER.show, place.show);
      if (place.who !== "any") parameters.set(PARAMETER.who, place.who);
    }
  }
  if (subject !== null && (repository !== null || subject.kind === "folder")) {
    parameters.set(PARAMETER.subject, `${subject.kind}:${subjectValue(subject)}`);
    if (subject.kind === "pull" && subject.head !== "") parameters.set(PARAMETER.head, subject.head);
  } else if (repository === null && place.folder !== "") {
    parameters.set(PARAMETER.folder, place.folder);
    parameters.set(PARAMETER.list, place.list);
  } else if (repository === null && place.page === "account") {
    parameters.set(PARAMETER.on, ON_GITHUB);
    if (place.owner !== "") parameters.set(PARAMETER.owner, place.owner);
  } else if (repository === null && place.page !== "recent") {
    parameters.set(PARAMETER.page, place.page);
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
    return changeAddress({ kind: "folder", folder: subject.folder, base: list === "branches" ? `origin/${ref}` : ref, head: "" });
  }
  const head = subject.kind === "pull" ? subject.head : subject.kind === "commit" ? subject.sha : subject.name;
  if (head === "") return "";
  return changeAddress({ kind: "comparison", reference: { owner: repository.owner, repo: repository.repo, base: ref, head } });
}
