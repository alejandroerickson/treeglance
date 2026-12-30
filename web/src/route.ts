// Path grammar from docs/wire-format.md ("Path parsing"). The decoder reuses
// these so the page route and the API payload agree on what a name is.

export interface PullRequestReference {
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
}

export interface RepositoryName {
  readonly owner: string;
  readonly repo: string;
}

/** Two points of a repository on GitHub, each a branch, a tag or a commit. An empty `base` is the commit before `head`: one commit by itself. */
export interface ComparisonReference extends RepositoryName {
  readonly base: string;
  readonly head: string;
}

export type Route =
  | { readonly kind: "landing" }
  | { readonly kind: "pullRequest"; readonly reference: PullRequestReference }
  /** Only the local server has these pages. */
  | { readonly kind: "comparison"; readonly reference: ComparisonReference }
  | { readonly kind: "notFound" };

const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;
const PULL_NUMBER_PATTERN = /^[1-9][0-9]{0,9}$/;
const PULL_NUMBER_MAX = 2147483647;
const PATH_SEGMENTS_MAX = 64;
const REF_BYTES_MAX = 255;
/** A space or a control character. */
const REF_FORBIDDEN_PATTERN = /[\u0000-\u0020\u007f]/;
/** What parts the two names of a comparison, as on GitHub. */
const COMPARISON_DIVIDER = "...";

export function isOwnerName(text: string): boolean {
  return OWNER_PATTERN.test(text);
}

export function isRepoName(text: string): boolean {
  if (text === "." || text === "..") return false;
  return REPO_PATTERN.test(text);
}

export function isPullNumber(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= PULL_NUMBER_MAX;
}

/** A branch, a tag or a commit as a comparison names it; see "Naming a change" in docs/wire-format.md. */
export function isRefName(text: string): boolean {
  if (text === "" || text.startsWith("-") || text.includes("..") || REF_FORBIDDEN_PATTERN.test(text)) return false;
  return new TextEncoder().encode(text).length <= REF_BYTES_MAX;
}

/** Returns the pull request number, or null when the text is not one. */
export function parsePullNumber(text: string): number | null {
  if (!PULL_NUMBER_PATTERN.test(text)) return null;
  const value = Number(text);
  if (!isPullNumber(value)) return null;
  return value;
}

export function pullRequestPath(reference: PullRequestReference): string {
  return `/${reference.owner}/${reference.repo}/pull/${reference.number}`;
}

/** Parses `owner/repo/pull/n[/anything]` segments, as used by both page routes and pasted URLs. */
function parseSegments(segments: readonly string[]): PullRequestReference | null {
  if (segments.length < 4) return null;
  if (segments.length > PATH_SEGMENTS_MAX) return null;
  const [owner, repo, pull, numberText] = segments;
  if (owner === undefined || repo === undefined || numberText === undefined) return null;
  if (pull !== "pull") return null;
  if (!isOwnerName(owner)) return null;
  if (!isRepoName(repo)) return null;
  const number = parsePullNumber(numberText);
  if (number === null) return null;
  return { owner, repo, number };
}

/** A name with `/` in it keeps its slashes in a path; everything else that an address cannot hold is escaped. */
function encodeRef(ref: string): string {
  return ref.split("/").map(encodeURIComponent).join("/");
}

export function comparisonPath(reference: ComparisonReference): string {
  const repository = `/${reference.owner}/${reference.repo}`;
  if (reference.base === "") return `${repository}/commit/${encodeRef(reference.head)}`;
  return `${repository}/compare/${encodeRef(reference.base)}${COMPARISON_DIVIDER}${encodeRef(reference.head)}`;
}

/**
 * Parses `owner/repo/compare/base...head` and `owner/repo/commit/head`
 * segments, still escaped as an address has them. A name may hold `/`, so
 * everything after the third segment belongs to the names.
 */
function parseComparisonSegments(segments: readonly string[]): ComparisonReference | null {
  if (segments.length < 4 || segments.length > PATH_SEGMENTS_MAX) return null;
  const [owner, repo, page] = segments;
  if (owner === undefined || repo === undefined || !isOwnerName(owner) || !isRepoName(repo)) return null;
  if (page !== "compare" && page !== "commit") return null;
  let names: string;
  try {
    names = decodeURIComponent(segments.slice(3).join("/"));
  } catch {
    return null;
  }
  if (page === "commit") return isRefName(names) ? { owner, repo, base: "", head: names } : null;
  // A name holds no "..", so the first divider is the only one.
  const cut = names.indexOf(COMPARISON_DIVIDER);
  if (cut < 0) return null;
  const base = names.slice(0, cut);
  const head = names.slice(cut + COMPARISON_DIVIDER.length);
  return isRefName(base) && isRefName(head) ? { owner, repo, base, head } : null;
}

export function parseRoute(pathname: string): Route {
  if (pathname === "/" || pathname === "") return { kind: "landing" };
  const segments = pathname.split("/").slice(1);
  const reference = parseSegments(segments);
  if (reference !== null) return { kind: "pullRequest", reference };
  const comparison = parseComparisonSegments(segments);
  return comparison === null ? { kind: "notFound" } : { kind: "comparison", reference: comparison };
}

const SHORT_FORM_PATTERN = /^([^/#?\s]+)\/([^/#?\s]+)#([0-9]+)$/;
const SCHEME_PREFIX_PATTERN = /^(?:https?:\/\/)?(?:www\.)?/i;
const GITHUB_HOST = "github.com";

/**
 * Accepts what people paste: `https://github.com/o/r/pull/n[/...]`, the same
 * on `ownHost` (where this page is served), `o/r/pull/n`, and
 * `o/r#n`. Returns null for anything else.
 */
export function parsePullRequestInput(input: string, ownHost = ""): PullRequestReference | null {
  const text = input.trim();
  const shortForm = SHORT_FORM_PATTERN.exec(text);
  if (shortForm !== null) {
    const [, owner, repo, numberText] = shortForm;
    if (owner === undefined || repo === undefined || numberText === undefined) return null;
    return parseSegments([owner, repo, "pull", numberText]);
  }
  return parseSegments(pastedSegments(text, ownHost));
}

/** The path of a pasted link, without the host it is on and without what follows `?` or `#`. */
function pastedSegments(text: string, ownHost: string): string[] {
  const withoutScheme = text.replace(SCHEME_PREFIX_PATTERN, "");
  const lowered = withoutScheme.toLowerCase();
  const host = [GITHUB_HOST, ownHost.toLowerCase()].find((name) => name !== "" && lowered.startsWith(`${name}/`));
  const withoutHost = host === undefined ? text : withoutScheme.slice(host.length + 1);
  const pathOnly = withoutHost.split(/[?#]/, 1)[0] ?? "";
  return pathOnly.split("/");
}

/** Accepts GitHub's compare links (`…/o/r/compare/a...b`) and commit links (`…/o/r/commit/sha`), with or without the host. */
export function parseComparisonInput(input: string, ownHost = ""): ComparisonReference | null {
  return parseComparisonSegments(pastedSegments(input.trim(), ownHost));
}

/** The pages of a repository on GitHub that are a list of what can be compared; "" for the repository itself and every other page of it. */
export type RepositoryPage = "" | "pulls" | "branches" | "tags" | "commits";

export interface RepositoryLink extends RepositoryName {
  readonly page: RepositoryPage;
  /** Written as `owner/repo` and nothing more, which is also how a branch with a `/` in its name is written. */
  readonly isBare: boolean;
}

/** What `git remote -v` shows for a clone over SSH. */
const SSH_REMOTE_PATTERN = /^(?:ssh:\/\/)?git@github\.com[:/]([^/\s]+)\/([^/\s]+?)\/?$/i;
const BARE_PATTERN = /^[^/#?\s]+\/[^/#?\s]+$/;
const GIT_SUFFIX = ".git";
/** A branch's own page (`/tree/name`) leads to the branches: which branch it names is not known before GitHub says which names the repository has. */
const PAGE_OF_SEGMENT: Readonly<Record<string, RepositoryPage>> = { pulls: "pulls", branches: "branches", tree: "branches", tags: "tags", releases: "tags", commits: "commits" };

function repositoryLink(owner: string | undefined, named: string | undefined, segment: string, isBare: boolean): RepositoryLink | null {
  if (owner === undefined || named === undefined) return null;
  const repo = named.toLowerCase().endsWith(GIT_SUFFIX) ? named.slice(0, -GIT_SUFFIX.length) : named;
  if (!isOwnerName(owner) || !isRepoName(repo)) return null;
  // Own keys only: a segment named like something every object has is no page.
  const page = Object.hasOwn(PAGE_OF_SEGMENT, segment) ? (PAGE_OF_SEGMENT[segment] ?? "") : "";
  return { owner, repo, page, isBare };
}

/**
 * Accepts a repository as people paste or type it: its link on GitHub, or the
 * link of any page of it (`…/o/r`, `…/o/r/pulls`, `…/o/r/tree/main`), what
 * `git remote` shows (`https://github.com/o/r.git`, `git@github.com:o/r.git`),
 * and `o/r`. Returns null for anything else, a link to another website included.
 */
export function parseRepositoryInput(input: string): RepositoryLink | null {
  const text = input.trim();
  const remote = SSH_REMOTE_PATTERN.exec(text);
  if (remote !== null) return repositoryLink(remote[1], remote[2], "", false);
  const withoutScheme = text.replace(SCHEME_PREFIX_PATTERN, "");
  if (!withoutScheme.toLowerCase().startsWith(`${GITHUB_HOST}/`)) {
    const [owner, repo] = text.split("/");
    return BARE_PATTERN.test(text) ? repositoryLink(owner, repo, "", true) : null;
  }
  const path = withoutScheme.slice(GITHUB_HOST.length + 1).split(/[?#]/, 1)[0] ?? "";
  const [owner, repo, segment] = path.split("/");
  return repositoryLink(owner, repo, segment ?? "", false);
}
