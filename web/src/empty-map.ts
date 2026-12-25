// What the map says when it has no tile to draw. "No files match these
// filters" is only true when there was something to filter: a branch with
// no changes has nothing to size by churn, whatever the filters.

import type { TreemapData } from "./decode.ts";
import { type Filters, SizeMode } from "./model.ts";

const FILTERED = "No files match these filters.";
const CONTEXT_HINT = "Switch Size to Context to see the whole repository.";

/** `changedFileCount` is how many changed files the tree holds, before any filter. */
export function emptyMapText(data: TreemapData, changedFileCount: number, filters: Filters): string {
  // Context draws unchanged files too, so there an empty map means they were filtered out.
  if (changedFileCount > 0 || filters.sizeMode === SizeMode.context) return FILTERED;
  // For a huge pull request GitHub can list none of the files it counts.
  if (data.kind === "pullRequest" && data.pullRequest.changedFiles > 0) return `GitHub did not list the changed files. ${CONTEXT_HINT}`;
  if (data.kind === "pullRequest") return `This pull request changes no files. ${CONTEXT_HINT}`;
  return `No changes compared with ${data.branch.baseRef}. ${CONTEXT_HINT}`;
}
