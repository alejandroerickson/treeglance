// Where a file is on GitHub, which anchors each one in a pull request's "Files
// changed" tab at #diff-{sha256hex(path)}. The hash is computed here, at once:
// a click on a tile must call window.open synchronously or popup blockers
// step in.

import { assert } from "./assert.ts";
import type { PullRequestReference } from "./route.ts";
import { sha256Hex } from "./sha256.ts";

export function pullRequestUrl(reference: PullRequestReference): string {
  return `https://github.com/${encodeURIComponent(reference.owner)}/${encodeURIComponent(reference.repo)}/pull/${reference.number}`;
}

/** A file that the pull request leaves alone has no diff there, only itself. */
export function fileUrl(reference: PullRequestReference, commit: string, path: string): string {
  assert(path !== "", "only files have a page");
  return `https://github.com/${encodeURIComponent(reference.owner)}/${encodeURIComponent(reference.repo)}/blob/${commit}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

export function diffUrl(reference: PullRequestReference, path: string): string {
  assert(path !== "", "only files have a diff");
  return `${pullRequestUrl(reference)}/files#diff-${sha256Hex(path)}`;
}
