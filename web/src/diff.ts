// Where a file is on GitHub, which anchors each one in a pull request's "Files
// changed" tab at #diff-{sha256hex(path)}. The hash is computed here, at once:
// a click on a tile must call window.open synchronously or popup blockers
// step in.

import { assert } from "./assert.ts";
import type { PullRequestReference, RepositoryName } from "./route.ts";
import { sha256Hex } from "./sha256.ts";

export function pullRequestUrl(reference: PullRequestReference): string {
  return `https://github.com/${encodeURIComponent(reference.owner)}/${encodeURIComponent(reference.repo)}/pull/${reference.number}`;
}

/** A file that the change leaves alone has no diff there, only itself. */
export function fileUrl(repository: RepositoryName, commit: string, path: string): string {
  assert(path !== "", "only files have a page");
  return `https://github.com/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.repo)}/blob/${commit}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

/** Where a pull request's diffs are. A comparison's are on its own page, with the same anchors. */
export function pullRequestDiffsUrl(reference: PullRequestReference): string {
  return `${pullRequestUrl(reference)}/files`;
}

/** `diffsUrl` is the page on GitHub that lists the change's diffs. */
export function fileDiffUrl(diffsUrl: string, path: string): string {
  assert(path !== "", "only files have a diff");
  return `${diffsUrl}#diff-${sha256Hex(path)}`;
}

export function diffUrl(reference: PullRequestReference, path: string): string {
  return fileDiffUrl(pullRequestDiffsUrl(reference), path);
}
