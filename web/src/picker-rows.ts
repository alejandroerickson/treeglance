// What each of the picker's lists says, row by row, and what a click on a row
// shows. A pull request is compared with the branch it goes into, a branch
// with its pull request's base or the default branch, a commit with the one
// before it, a tag with the tag before it, and a folder with its own base.
// Pure: picker.ts draws these.

import type { ChangeKey } from "./decode-local.ts";
import type { ChangeSummary } from "./decode.ts";
import type { Account, AccountRepository, Repository, RepositoryFolder, RepositoryPull } from "./decode-repository.ts";
import { plural } from "./format.ts";
import type { IconName } from "./icons.ts";
import { type PointList, type PullShow, shortSha, type Subject } from "./picker-place.ts";
import { isRefName } from "./route.ts";

export interface PickerRow {
  readonly icon: IconName;
  /** The first line, in bold. */
  readonly name: string;
  readonly detail: string;
  /** GitHub's counts, where the list has them. */
  readonly counts: ChangeSummary | null;
  /** When it last changed; null when that is not known. */
  readonly whenMs: number | null;
  /** The change that a click shows; null when there is nothing to compare it with, and a click asks. */
  readonly key: ChangeKey | null;
  /** What "Compare with…" asks about. */
  readonly subject: Subject;
}

/** Something to compare with. `ref` is what the comparison's address names it by. */
export interface TargetRow {
  readonly icon: IconName;
  readonly name: string;
  readonly detail: string;
  readonly whenMs: number | null;
  readonly ref: string;
}

const SEPARATOR = " · ";

/** One of the account's repositories, to choose. */
export interface AccountRow {
  readonly repository: AccountRepository;
  readonly name: string;
  /** What sets it apart from an ordinary public one, then what GitHub says it is. */
  readonly detail: string;
  /** When it was last pushed to. */
  readonly whenMs: number | null;
}

export function accountRows(account: Account): AccountRow[] {
  return account.repositories.map((repository) => {
    const marks = [repository.isPrivate ? "Private" : "", repository.isFork ? "Fork" : "", repository.isArchived ? "Archived" : ""];
    const detail = [...marks, repository.description].filter((part) => part !== "").join(SEPARATOR);
    return { repository, name: `${repository.owner}/${repository.repo}`, detail, whenMs: repository.pushedAtMs };
  });
}

export function countOpenPulls(repository: Repository): number {
  return repository.pulls.filter((pull) => pull.state === "open").length;
}

/** `base` "" is the commit before `head`. null when a name cannot be in an address. */
function comparisonKey(repository: Repository, base: string, head: string): ChangeKey | null {
  if ((base !== "" && !isRefName(base)) || !isRefName(head)) return null;
  return { kind: "comparison", reference: { owner: repository.owner, repo: repository.repo, base, head } };
}

/** With every state listed, a row says its own. */
function pullDetail(pull: RepositoryPull, show: PullShow): string {
  const parts = [`${pull.headRef} into ${pull.baseRef}`];
  if (show === "all") parts.push(pull.state);
  if (pull.isDraft) parts.push("draft");
  return parts.join(SEPARATOR);
}

export function pullRows(repository: Repository, show: PullShow): PickerRow[] {
  return repository.pulls
    .filter((pull) => show === "all" || pull.state === show)
    .map((pull) => ({
      icon: "pull",
      name: `#${pull.number} ${pull.title}`,
      detail: pullDetail(pull, show),
      counts: { changedFiles: pull.changedFiles, additions: pull.additions, deletions: pull.deletions },
      whenMs: pull.updatedAtMs,
      key: { kind: "pullRequest", reference: { owner: repository.owner, repo: repository.repo, number: pull.number } },
      subject: { kind: "pull", number: pull.number, head: pull.headRef },
    }));
}

export function branchRows(repository: Repository): PickerRow[] {
  return repository.branches.map((branch) => {
    const base = branch.pull?.baseRef ?? repository.defaultBranch;
    const parts = [base === "" ? "Nothing to compare with yet" : `Compared with ${base}`];
    if (branch.pull !== null) parts.push(`#${branch.pull.number} ${branch.pull.state}`);
    return {
      icon: "branch",
      name: branch.name,
      detail: parts.join(SEPARATOR),
      counts: null,
      whenMs: branch.committedAtMs,
      key: base === "" ? null : comparisonKey(repository, base, branch.name),
      subject: { kind: "branch", name: branch.name },
    };
  });
}

export function commitRows(repository: Repository): PickerRow[] {
  return repository.commits.map((commit) => ({
    icon: "commit",
    name: commit.subject,
    detail: commit.pull === 0 ? shortSha(commit.sha) : `${shortSha(commit.sha)}${SEPARATOR}#${commit.pull}`,
    counts: null,
    whenMs: commit.committedAtMs,
    key: comparisonKey(repository, "", commit.sha),
    subject: { kind: "commit", sha: commit.sha },
  }));
}

/** What is not in a tag yet comes first: the default branch, compared with the newest tag. */
export function tagRows(repository: Repository): PickerRow[] {
  const { tags, defaultBranch } = repository;
  const rows: PickerRow[] = [];
  const [newest] = tags;
  if (newest !== undefined && defaultBranch !== "") {
    rows.push({
      icon: "branch",
      name: defaultBranch,
      detail: `Compared with ${newest.name}`,
      counts: null,
      whenMs: repository.commits[0]?.committedAtMs ?? null,
      key: comparisonKey(repository, newest.name, defaultBranch),
      subject: { kind: "branch", name: defaultBranch },
    });
  }
  tags.forEach((tag, index) => {
    // Several tags can name one commit, as when a release tags each of its packages.
    const older = tags.slice(index + 1).find((other) => other.sha !== tag.sha);
    rows.push({
      icon: "tag",
      name: tag.name,
      detail: older === undefined ? "No earlier tag is listed" : `Compared with ${older.name}`,
      counts: null,
      whenMs: tag.committedAtMs,
      key: older === undefined ? null : comparisonKey(repository, older.name, tag.name),
      subject: { kind: "tag", name: tag.name },
    });
  });
  return rows;
}

function folderRow(folder: RepositoryFolder): PickerRow {
  const parts = [folder.headRef === "" ? `Commit ${shortSha(folder.headSha)}` : folder.headRef];
  if (folder.uncommitted > 0) parts.push(`${plural(folder.uncommitted, "file", "files")} not committed`);
  if (folder.ahead > 0) parts.push(`${plural(folder.ahead, "commit", "commits")} ahead of ${folder.baseRef}`);
  if (parts.length === 1) parts.push("nothing new");
  return {
    icon: "folder",
    name: folder.place === "" ? folder.folder : folder.place,
    detail: parts.join(SEPARATOR),
    counts: null,
    whenMs: folder.committedAtMs,
    key: { kind: "folder", folder: folder.folder, base: "" },
    subject: { kind: "folder", folder: folder.folder },
  };
}

/** Folders with something new, then the rest, which the list keeps behind one line. */
export function folderRows(folders: readonly RepositoryFolder[]): { readonly fresh: PickerRow[]; readonly rest: PickerRow[] } {
  const hasNew = (folder: RepositoryFolder): boolean => folder.ahead > 0 || folder.uncommitted > 0;
  return { fresh: folders.filter(hasNew).map(folderRow), rest: folders.filter((folder) => !hasNew(folder)).map(folderRow) };
}

/** What `subject` can be compared with, from one list: everything in it but the subject itself. The default branch comes first among the branches. */
export function targetRows(repository: Repository, list: PointList, subject: Subject): TargetRow[] {
  const own = subject.kind === "pull" ? subject.head : subject.kind === "commit" ? subject.sha : subject.kind === "folder" ? "" : subject.name;
  const isOwn = (kind: Subject["kind"], ref: string): boolean => ref === own && (subject.kind === kind || (subject.kind === "pull" && kind === "branch"));
  if (list === "commits") {
    return repository.commits
      .filter((commit) => !isOwn("commit", commit.sha))
      .map((commit) => ({
        icon: "commit",
        name: commit.subject,
        detail: commit.pull === 0 ? shortSha(commit.sha) : `${shortSha(commit.sha)}${SEPARATOR}#${commit.pull}`,
        whenMs: commit.committedAtMs,
        ref: commit.sha,
      }));
  }
  if (list === "tags") {
    return repository.tags.filter((tag) => !isOwn("tag", tag.name)).map((tag) => ({ icon: "tag", name: tag.name, detail: shortSha(tag.sha), whenMs: tag.committedAtMs, ref: tag.name }));
  }
  const rows: TargetRow[] = [];
  const { defaultBranch } = repository;
  if (defaultBranch !== "" && !isOwn("branch", defaultBranch)) {
    rows.push({ icon: "branch", name: defaultBranch, detail: "The default branch", whenMs: repository.commits[0]?.committedAtMs ?? null, ref: defaultBranch });
  }
  for (const branch of repository.branches) {
    if (isOwn("branch", branch.name)) continue;
    const detail = branch.pull === null ? branch.subject : `#${branch.pull.number} ${branch.pull.state}`;
    rows.push({ icon: "branch", name: branch.name, detail, whenMs: branch.committedAtMs, ref: branch.name });
  }
  return rows;
}

/** A row matches when every word that the reader typed is somewhere in its two lines. */
export function matchesFind(row: { readonly name: string; readonly detail: string }, find: string): boolean {
  const text = `${row.name} ${row.detail}`.toLowerCase();
  return find
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

/** The pull request that the address names, with its branch from the list when the address did not say. */
export function completeSubject(subject: Subject, repository: Repository): Subject {
  if (subject.kind !== "pull" || subject.head !== "") return subject;
  const head = repository.pulls.find((pull) => pull.number === subject.number)?.headRef ?? "";
  return { ...subject, head };
}
