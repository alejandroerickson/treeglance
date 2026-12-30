// What each of the picker's lists says, row by row, and what a click on a row
// shows. A pull request is compared with the branch it goes into, a branch
// with its pull request's base or the default branch, a commit with the one
// before it, a tag with the tag before it, and a folder with its own base.
// Pure: picker.ts draws these.

import type { ChangeKey } from "./decode-local.ts";
import type { ChangeSummary } from "./decode.ts";
import type { Account, AccountRepository, ForYouPull, Listed, Repository, RepositoryFolder, RepositoryPull } from "./decode-repository.ts";
import { formatCount, plural } from "./format.ts";
import type { IconName } from "./icons.ts";
import { type ListKind, type PointList, type PullShow, type PullWho, shortSha, type Subject } from "./picker-place.ts";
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
  /** Its open pull requests, and how many of them wait for the reader: "10 open · 2 ask for your review". "" for none. */
  readonly pulls: string;
  /** When it was pushed to most recently. */
  readonly whenMs: number | null;
  /** In the rail already. */
  readonly isKept: boolean;
}

/** How a repository is named wherever two spellings of it must count as one. */
export function repositoryId(name: { readonly owner: string; readonly repo: string }): string {
  return `${name.owner}/${name.repo}`.toLowerCase();
}

/**
 * The account's repositories, or those of one `owner` ("" for all). `kept` are the ones in the rail, and `asking` says, by
 * repositoryId, how many pull requests of a repository wait for the reader's review.
 */
export function accountRows(account: Account, owner: string, kept: ReadonlySet<string>, asking: ReadonlyMap<string, number>): AccountRow[] {
  return account.repositories
    .filter((repository) => owner === "" || repository.owner.toLowerCase() === owner.toLowerCase())
    .map((repository) => {
      const marks = [repository.isPrivate ? "Private" : "", repository.isFork ? "Fork" : "", repository.isArchived ? "Archived" : ""];
      const detail = [...marks, repository.description].filter((part) => part !== "").join(SEPARATOR);
      const asks = asking.get(repositoryId(repository)) ?? 0;
      const pulls = [repository.openPulls > 0 ? `${formatCount(repository.openPulls)} open` : "", asks > 0 ? `${formatCount(asks)} ${asks === 1 ? "asks" : "ask"} for your review` : ""];
      return {
        repository,
        name: `${repository.owner}/${repository.repo}`,
        detail,
        pulls: pulls.filter((part) => part !== "").join(SEPARATOR),
        whenMs: repository.pushedAtMs,
        isKept: kept.has(repositoryId(repository)),
      };
    });
}

/** Whose repositories the account's list holds, and how many of each: the owner with the most first. */
export function accountOwners(account: Account): { readonly owner: string; readonly count: number }[] {
  const counts = new Map<string, { owner: string; count: number }>();
  for (const repository of account.repositories) {
    const id = repository.owner.toLowerCase();
    const counted = counts.get(id);
    if (counted === undefined) counts.set(id, { owner: repository.owner, count: 1 });
    else counted.count += 1;
  }
  return [...counts.values()].sort((left, right) => right.count - left.count || left.owner.localeCompare(right.owner));
}

/** How many of the pull requests that wait for the reader are in each repository, by repositoryId. */
export function countAsking(pulls: readonly ForYouPull[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const pull of pulls) counts.set(repositoryId(pull), (counts.get(repositoryId(pull)) ?? 0) + 1);
  return counts;
}

/** Open pull requests from anywhere on GitHub: each row names its repository, since the list is of none. */
export function forYouRows(pulls: readonly ForYouPull[]): PickerRow[] {
  return pulls.map((pull) => {
    const parts = [`${pull.owner}/${pull.repo}`, pull.author, `${pull.headRef} into ${pull.baseRef}`];
    if (pull.isDraft) parts.push("draft");
    return {
      icon: "pull",
      name: `#${pull.number} ${pull.title}`,
      detail: parts.filter((part) => part !== "").join(SEPARATOR),
      counts: { changedFiles: pull.changedFiles, additions: pull.additions, deletions: pull.deletions },
      whenMs: pull.updatedAtMs,
      key: { kind: "pullRequest", reference: { owner: pull.owner, repo: pull.repo, number: pull.number } },
      subject: { kind: "pull", number: pull.number, head: pull.headRef },
    };
  });
}

function isShown(pull: RepositoryPull, show: PullShow, who: PullWho): boolean {
  if (show !== "all" && pull.state !== show) return false;
  return who === "any" || (who === "mine" ? pull.isOwn : pull.asksReview);
}

/** Of the pull requests in one state, how many are the reader's own and how many wait for the reader's review. */
export function countPulls(repository: Repository, show: PullShow): { readonly mine: number; readonly review: number } {
  return {
    mine: repository.pulls.filter((pull) => isShown(pull, show, "mine")).length,
    review: repository.pulls.filter((pull) => isShown(pull, show, "review")).length,
  };
}

/** The change that is `head` compared with `base`, where `base` "" is the commit before `head`. null when a name cannot be in an address. */
export type Compare = (base: string, head: string) => ChangeKey | null;

/** Two points of a repository on GitHub, which Tree Glance fetches from there. */
export function githubCompare(repository: { readonly owner: string; readonly repo: string }): Compare {
  return (base, head) => {
    if ((base !== "" && !isRefName(base)) || !isRefName(head)) return null;
    return { kind: "comparison", reference: { owner: repository.owner, repo: repository.repo, base, head } };
  };
}

/** Two points of a folder's own git, which is read where it is. */
export function localCompare(folder: string): Compare {
  return (base, head) => ((base !== "" && !isRefName(base)) || !isRefName(head) ? null : { kind: "folder", folder, base, head });
}

/** Who wrote it, and that it waits for the reader when it does. "" for an account that is gone and asks nothing. */
export function pullAuthor(pull: { readonly author: string; readonly asksReview: boolean }): string {
  if (!pull.asksReview) return pull.author;
  return pull.author === "" ? "Asks for your review" : `${pull.author} asks for your review`;
}

/** With every state listed, a row says its own. */
function pullDetail(pull: RepositoryPull, show: PullShow): string {
  const parts = [pullAuthor(pull), `${pull.headRef} into ${pull.baseRef}`];
  if (show === "all") parts.push(pull.state);
  if (pull.isDraft) parts.push("draft");
  return parts.filter((part) => part !== "").join(SEPARATOR);
}

export function pullRows(repository: Repository, show: PullShow, who: PullWho = "any"): PickerRow[] {
  return repository.pulls
    .filter((pull) => isShown(pull, show, who))
    .map((pull) => ({
      icon: "pull",
      name: `#${pull.number} ${pull.title}`,
      detail: pullDetail(pull, show),
      counts: pull.hasCounts ? { changedFiles: pull.changedFiles, additions: pull.additions, deletions: pull.deletions } : null,
      whenMs: pull.updatedAtMs,
      key: { kind: "pullRequest", reference: { owner: repository.owner, repo: repository.repo, number: pull.number } },
      subject: { kind: "pull", number: pull.number, head: pull.headRef },
    }));
}

export function branchRows(repository: Listed, compare: Compare): PickerRow[] {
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
      key: base === "" ? null : compare(base, branch.name),
      subject: { kind: "branch", name: branch.name },
    };
  });
}

export function commitRows(repository: Listed, compare: Compare): PickerRow[] {
  return repository.commits.map((commit) => ({
    icon: "commit",
    name: commit.subject,
    detail: commit.pull === 0 ? shortSha(commit.sha) : `${shortSha(commit.sha)}${SEPARATOR}#${commit.pull}`,
    counts: null,
    whenMs: commit.committedAtMs,
    key: compare("", commit.sha),
    subject: { kind: "commit", sha: commit.sha },
  }));
}

/** What is not in a tag yet comes first: the default branch, compared with the newest tag. */
export function tagRows(repository: Listed, compare: Compare): PickerRow[] {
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
      key: compare(newest.name, defaultBranch),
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
      key: older === undefined ? null : compare(older.name, tag.name),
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
    key: { kind: "folder", folder: folder.folder, base: "", head: "" },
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

/* ---- where a list stops ---- */

/**
 * What a list was taken from, when GitHub has more of the kind than it was asked for: "the 50 most recently updated of 204
 * open pull requests". "" for a list that holds everything, and for folders, which are all on this computer.
 */
export function listedFrom(repository: Listed, list: ListKind, show: PullShow): string {
  const { totals } = repository;
  if (list === "pulls") {
    const openListed = repository.pulls.filter((pull) => pull.state === "open").length;
    const doneListed = repository.pulls.length - openListed;
    const open = totals.pullsOpen > openListed ? `the ${formatCount(openListed)} most recently updated of ${formatCount(totals.pullsOpen)} open pull requests` : "";
    const done = totals.pullsDone > doneListed ? `the ${formatCount(doneListed)} most recently updated of ${formatCount(totals.pullsDone)} merged and closed` : "";
    if (show === "open") return open;
    if (show !== "all" || open === "") return done === "" ? "" : `${done} pull requests`;
    return done === "" ? open : `${open} and ${done} ones`;
  }
  if (list === "commits") {
    const listed = repository.commits.length;
    return totals.commits > listed ? `the ${formatCount(listed)} most recent of ${formatCount(totals.commits)} commits on ${repository.defaultBranch}` : "";
  }
  if (list === "tags") {
    const listed = repository.tags.length;
    return totals.tags > listed ? `the ${formatCount(listed)} most recent of ${formatCount(totals.tags)} tags` : "";
  }
  if (list === "branches") {
    const read = repository.branchesRead;
    if (totals.branches <= read) return "";
    // GitHub has no order of use for branches, so more than it gives at once are not the most recent ones.
    return repository.areBranchesNewest ? `the ${formatCount(read)} most recent of ${formatCount(totals.branches)} branches` : `the ${formatCount(read)} branches that GitHub lists first, of ${formatCount(totals.branches)}`;
  }
  return "";
}

/**
 * The line under a list that does not hold everything. `isPart` is true when its rows are some of what `from` names, as the
 * merged pull requests are of the merged and closed ones. With words to find, it says how many rows they found, and among what.
 */
export function stopNote(from: string, isPart: boolean, find: string, found: number): string {
  if (from === "") return "";
  if (find !== "") return found === 0 ? `Nothing among ${from} is called “${find}”.` : `${formatCount(found)} found among ${from}.`;
  return `These are ${isPart ? "from " : ""}${from}.`;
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
