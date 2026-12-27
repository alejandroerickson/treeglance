// What the panel says about a change, and what a reader has to know to trust
// that they see all of it. A pull request and a folder read the same; only
// the first two lines differ. Pure.

import { type Branch, type ChangeSummary, FileStatus, NodeKind, type PullRequest, type PullRequestData, type Tree, type TreemapData } from "./decode.ts";
import { pullRequestUrl } from "./diff.ts";
import { formatChurn, formatCount, plural } from "./format.ts";
import type { ChangeFacts } from "./panel.ts";

/** Where GitHub's own list of a pull request's files stops. */
const GITHUB_FILES_MAX = 3000;

export interface ChangeDescription extends ChangeFacts {
  /** For the browser's tab. */
  readonly pageTitle: string;
}

export function describeChange(data: TreemapData): ChangeDescription {
  const facts = data.kind === "branch" ? describeBranch(data.branch) : describePullRequest(data);
  return { ...facts, notes: [...facts.notes, ...foldedIn(data.tree)] };
}

/** Every file has a tile of its own, unless the server found them too many; see "Which files are there" in docs/wire-format.md. */
function foldedIn(tree: Tree): string[] {
  if (!tree.kinds.includes(NodeKind.collapsedDirectory)) return [];
  const files = tree.fileCounts.reduce((sum, count, node) => sum + (tree.statuses[node] === FileStatus.deleted ? 0 : count), 0);
  return [`The repository has ${formatCount(files)} files, so its untouched folders are one tile each.`];
}

function describeBranch(branch: Branch): ChangeDescription {
  const head = branch.headRef === "" ? `Commit ${branch.headSha.slice(0, 7)}` : branch.headRef;
  const title = `${head}, compared with ${branch.baseRef}`;
  return {
    source: { strong: branch.repo, rest: branch.place, href: "" },
    title,
    pageTitle: `${branch.repo}: ${head}`,
    changedFiles: branch.changedFiles,
    additions: branch.additions,
    deletions: branch.deletions,
    notes: branch.uncommitted ? ["Commits and uncommitted edits"] : [],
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
    notes.push(`Not every file is here: GitHub lists only the first ${formatCount(GITHUB_FILES_MAX)}. wtreef on your own computer shows all of them.`);
  }
  if (data.truncatedTree) notes.push("The repository is too large for GitHub to list, so some untouched files are missing.");
  return notes;
}
