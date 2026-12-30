// What the panel says about a change, and what a reader has to know to trust
// that they see all of it. A pull request, a comparison and a folder read the
// same; only the first lines differ. Pure.

import { type Branch, type ChangeSummary, type Comparison, FileStatus, NodeKind, type PullRequest, type PullRequestData, type Tree, type TreemapData } from "./decode.ts";
import { pullRequestUrl } from "./diff.ts";
import { formatChurn, formatCount, plural } from "./format.ts";
import type { ChangeFacts, Words } from "./panel.ts";
import { pickerAddress, shortSha, type Subject, subjectOfHead } from "./picker-place.ts";
import type { RepositoryName } from "./route.ts";

/** Where GitHub's own list of a pull request's files stops. */
const GITHUB_FILES_MAX = 3000;

export interface ChangeDescription extends ChangeFacts {
  /** For the browser's tab. */
  readonly pageTitle: string;
}

export interface DescribeOptions {
  /** The page is the picker's: the reader can go there to compare the change with something else. */
  readonly hasPicker: boolean;
  /** The comparison is one commit by itself, which is known by what it says and not by its hash. */
  readonly isOneCommit: boolean;
}

export function describeChange(data: TreemapData, options: DescribeOptions = { hasPicker: false, isOneCommit: false }): ChangeDescription {
  const facts = data.kind === "branch" ? describeBranch(data.branch) : data.kind === "comparison" ? describeComparison(data.comparison, options.isOneCommit) : describePullRequest(data);
  return { ...facts, changeAddress: options.hasPicker ? facts.changeAddress : "", notes: [...facts.notes, ...foldedIn(data.tree)] };
}

/**
 * What the change is compared with. Two that went separate ways are compared
 * from where they split, and the reader is told how far the other has moved
 * since: none of that is on the map.
 */
export function comparedWith(baseRef: string, behindBy: number): Words {
  // A commit is known by the start of its hash.
  const base = shortSha(baseRef);
  if (behindBy === 0) return ["Compared with ", { strong: base }];
  return ["Since it split from ", { strong: base }, `. ${base} has ${plural(behindBy, "newer commit", "newer commits")}.`];
}

/** The picker, asking what to compare `subject` with. A folder's repository is for the picker to find. */
function choosingAddress(repository: RepositoryName | null, subject: Subject): string {
  return pickerAddress({ repository, account: false, list: "branches", show: "all", subject });
}

/** Every file has a tile of its own, unless the server found them too many; see "Which files are there" in docs/wire-format.md. */
function foldedIn(tree: Tree): string[] {
  if (!tree.kinds.includes(NodeKind.collapsedDirectory)) return [];
  const files = tree.fileCounts.reduce((sum, count, node) => sum + (tree.statuses[node] === FileStatus.deleted ? 0 : count), 0);
  return [`The repository has ${formatCount(files)} files, so its untouched folders are one tile each.`];
}

function describeBranch(branch: Branch): ChangeDescription {
  const head = branch.headRef === "" ? `Commit ${branch.headSha.slice(0, 7)}` : branch.headRef;
  return {
    source: { strong: branch.repo, rest: branch.place, href: "" },
    // What it is compared with is on the line under the totals, where it can be changed.
    title: head,
    pageTitle: `${branch.repo}: ${head}`,
    changedFiles: branch.changedFiles,
    additions: branch.additions,
    deletions: branch.deletions,
    compared: comparedWith(branch.baseRef, 0),
    changeAddress: choosingAddress(null, { kind: "folder", folder: branch.folder }),
    notes: branch.uncommitted ? ["Commits and uncommitted edits"] : [],
  };
}

function describeComparison(comparison: Comparison, isOneCommit: boolean): ChangeDescription {
  const repository = `${comparison.owner}/${comparison.repo}`;
  const title = isOneCommit && comparison.title !== "" ? comparison.title : shortSha(comparison.headRef);
  return {
    source: { strong: "", rest: repository, href: comparison.url },
    title,
    pageTitle: `${title} · ${repository}`,
    changedFiles: comparison.changedFiles,
    additions: comparison.additions,
    deletions: comparison.deletions,
    compared: isOneCommit ? ["Compared with the commit before it"] : comparedWith(comparison.baseRef, comparison.behindBy),
    changeAddress: choosingAddress(comparison, isOneCommit ? { kind: "commit", sha: comparison.headSha } : subjectOfHead(comparison.headRef)),
    notes: [],
  };
}

function describePullRequest(data: PullRequestData): ChangeDescription {
  const { pullRequest } = data;
  const repository = `${pullRequest.owner}/${pullRequest.repo}`;
  return {
    source: { strong: `#${pullRequest.number}`, rest: repository, href: pullRequestUrl(pullRequest) },
    title: pullRequest.title,
    pageTitle: `${pullRequest.title} · ${repository} #${pullRequest.number}`,
    changedFiles: pullRequest.changedFiles,
    additions: pullRequest.additions,
    deletions: pullRequest.deletions,
    compared: comparedWith(pullRequest.baseRef, 0),
    changeAddress: choosingAddress(pullRequest, { kind: "pull", number: pullRequest.number, head: pullRequest.headRef }),
    notes: pullRequest.onGitHub === null ? missingFrom(data) : compareWithGitHub(pullRequest, pullRequest.onGitHub),
  };
}

/** git lists every file. Its counts can differ from GitHub's, which pairs moved files in its own way. */
function compareWithGitHub(pullRequest: PullRequest, onGitHub: ChangeSummary): string[] {
  const notes: string[] = [];
  if (pullRequest.changedFiles > GITHUB_FILES_MAX) {
    notes.push(`All ${formatCount(pullRequest.changedFiles)} files are on the map. GitHub's own list stops at ${formatCount(GITHUB_FILES_MAX)}.`);
  }
  const isSame = onGitHub.changedFiles === pullRequest.changedFiles && onGitHub.additions === pullRequest.additions && onGitHub.deletions === pullRequest.deletions;
  if (!isSame) notes.push(`GitHub counts ${plural(onGitHub.changedFiles, "file", "files")}, ${formatChurn(onGitHub.additions, onGitHub.deletions)}.`);
  return notes;
}

/** GitHub's API stops at some point, and the website has nothing else to go by. */
function missingFrom(data: PullRequestData): string[] {
  const notes: string[] = [];
  if (data.truncatedFiles) {
    notes.push(`Not every file is here: GitHub lists only the first ${formatCount(GITHUB_FILES_MAX)}. Tree Glance on your own computer shows all of them.`);
  }
  if (data.truncatedTree) notes.push("The repository is too large for GitHub to list, so some untouched files are missing.");
  return notes;
}
