// Methodology: table-driven checks of the path grammar from the contract and
// of the inputs the landing page accepts, including near-misses.

import { test } from "node:test";
import assert from "node:assert/strict";
import { comparisonPath, isRefName, parseComparisonInput, parsePullRequestInput, parseRepositoryInput, parseRoute, pullRequestPath } from "./route.ts";

test("routes the landing page and pull request pages", () => {
  assert.deepEqual(parseRoute("/"), { kind: "landing" });
  assert.deepEqual(parseRoute("/l2beat/l2beat/pull/13157"), {
    kind: "pullRequest",
    reference: { owner: "l2beat", repo: "l2beat", number: 13157 },
  });
  assert.equal(parseRoute("/l2beat/l2beat/pull/13157/files").kind, "pullRequest");
  assert.equal(parseRoute("/l2beat/l2beat/pull/13157/").kind, "pullRequest");
});

test("rejects paths outside the grammar", () => {
  const rejected = [
    "/l2beat",
    "/l2beat/l2beat/pulls/1",
    "/l2beat/l2beat/pull/0",
    "/l2beat/l2beat/pull/01",
    "/l2beat/l2beat/pull/+1",
    "/l2beat/l2beat/pull/2147483648",
    "/-l2beat/l2beat/pull/1",
    "/l2beat-/l2beat/pull/1",
    "/l2beat/../pull/1",
    "/l2beat/./pull/1",
    "/l2b_eat/l2beat/pull/1",
    `/${"a".repeat(40)}/r/pull/1`,
    `/o/${"r".repeat(101)}/pull/1`,
  ];
  for (const pathname of rejected) {
    assert.equal(parseRoute(pathname).kind, "notFound", pathname);
  }
  assert.equal(parseRoute(`/${"a".repeat(39)}/${"r".repeat(100)}/pull/2147483647`).kind, "pullRequest");
});

test("accepts pasted pull request references", () => {
  const expected = { owner: "l2beat", repo: "l2beat", number: 13157 };
  const accepted = [
    "https://github.com/l2beat/l2beat/pull/13157",
    "https://github.com/l2beat/l2beat/pull/13157/files",
    "https://github.com/l2beat/l2beat/pull/13157/files?w=1#diff-abc",
    "https://github.com/l2beat/l2beat/pull/13157#issuecomment-1",
    "http://www.github.com/l2beat/l2beat/pull/13157",
    "github.com/l2beat/l2beat/pull/13157",
    "l2beat/l2beat/pull/13157",
    "  l2beat/l2beat#13157  ",
  ];
  for (const input of accepted) {
    assert.deepEqual(parsePullRequestInput(input), expected, input);
  }
});

test("accepts pasted URLs from the host serving the page", () => {
  const expected = { owner: "l2beat", repo: "l2beat", number: 13157 };
  const input = "https://maps.example.com/l2beat/l2beat/pull/13157";
  assert.deepEqual(parsePullRequestInput(input, "maps.example.com"), expected);
  assert.equal(parsePullRequestInput(input), null);
});

test("rejects pasted text that is not a pull request", () => {
  const rejected = [
    "",
    "l2beat",
    "l2beat/l2beat",
    "https://github.com/l2beat/l2beat",
    "https://github.com/l2beat/l2beat/issues/1",
    "https://gitlab.com/l2beat/l2beat/pull/1",
    "l2beat/l2beat#0",
    "l2beat/l2beat#abc",
  ];
  for (const input of rejected) {
    assert.equal(parsePullRequestInput(input), null, input);
  }
});

test("builds the canonical page path", () => {
  assert.equal(pullRequestPath({ owner: "o", repo: "r", number: 7 }), "/o/r/pull/7");
});

test("routes a comparison and one commit, and writes their paths back", () => {
  const references = [
    { owner: "l2beat", repo: "l2beat", base: "main", head: "blobs-page" },
    { owner: "l2beat", repo: "l2beat", base: "release/2026", head: "feature/blobs#2" },
    { owner: "l2beat", repo: "l2beat", base: "v1.2.0", head: "50%-faster" },
    { owner: "l2beat", repo: "l2beat", base: "", head: "81f6d0e53bf3b57632075b9e37590b3b37e50be3" },
  ];
  for (const reference of references) {
    const path = comparisonPath(reference);
    assert.deepEqual(parseRoute(path), { kind: "comparison", reference }, path);
  }
  assert.equal(comparisonPath(references[1]!), "/l2beat/l2beat/compare/release/2026...feature/blobs%232");
  assert.equal(comparisonPath(references[3]!), "/l2beat/l2beat/commit/81f6d0e53bf3b57632075b9e37590b3b37e50be3");
});

test("rejects comparisons outside the grammar", () => {
  const rejected = [
    "/l2beat/l2beat/compare/main",
    "/l2beat/l2beat/compare/main..blobs-page",
    "/l2beat/l2beat/compare/...blobs-page",
    "/l2beat/l2beat/compare/main...",
    "/l2beat/l2beat/compare/main...a..b",
    "/l2beat/l2beat/compare/main...-x",
    "/l2beat/l2beat/compare/main...a%20b",
    "/l2beat/l2beat/compare/main...a%0Ab",
    "/l2beat/l2beat/compare/main...%E0%A4%A",
    `/l2beat/l2beat/compare/main...${"a".repeat(256)}`,
    "/l2beat/l2beat/commit/",
    "/l2beat/l2beat/commits/abc",
    "/-l2beat/l2beat/commit/abc",
  ];
  for (const pathname of rejected) assert.equal(parseRoute(pathname).kind, "notFound", pathname);
  assert.equal(isRefName("a".repeat(255)), true);
  assert.equal(isRefName("é".repeat(128)), false, "the limit is in bytes");
});

test("accepts pasted compare and commit links", () => {
  const compared = { owner: "l2beat", repo: "l2beat", base: "main", head: "blobs-page" };
  for (const input of ["https://github.com/l2beat/l2beat/compare/main...blobs-page", " github.com/l2beat/l2beat/compare/main...blobs-page?expand=1 ", "l2beat/l2beat/compare/main...blobs-page#diff-abc"]) {
    assert.deepEqual(parseComparisonInput(input), compared, input);
  }
  assert.deepEqual(parseComparisonInput("https://github.com/l2beat/l2beat/commit/81f6d0e"), { owner: "l2beat", repo: "l2beat", base: "", head: "81f6d0e" });
  for (const input of ["https://github.com/l2beat/l2beat/compare", "https://github.com/l2beat/l2beat/compare/main..blobs-page", "https://gitlab.com/l2beat/l2beat/commit/81f6d0e", "~/code/compare/a...b"]) {
    assert.equal(parseComparisonInput(input), null, input);
  }
});

test("accepts a repository as people paste or type it", () => {
  const link = (page: string, isBare = false): unknown => ({ owner: "withastro", repo: "astro", page, isBare });
  const cases: ReadonlyArray<readonly [string, unknown]> = [
    ["https://github.com/withastro/astro", link("")],
    ["  http://www.github.com/withastro/astro/  ", link("")],
    ["github.com/withastro/astro?tab=readme-ov-file#install", link("")],
    ["https://github.com/withastro/astro.git", link("")],
    ["git@github.com:withastro/astro.git", link("")],
    ["ssh://git@github.com/withastro/astro.git", link("")],
    ["https://github.com/withastro/astro/pulls", link("pulls")],
    ["https://github.com/withastro/astro/pulls?q=is%3Aopen", link("pulls")],
    ["https://github.com/withastro/astro/branches/all", link("branches")],
    ["https://github.com/withastro/astro/tags", link("tags")],
    ["https://github.com/withastro/astro/releases/tag/v1", link("tags")],
    ["https://github.com/withastro/astro/commits/main", link("commits")],
    // A branch's own page leads to the branches.
    ["https://github.com/withastro/astro/tree/main/packages", link("branches")],
    ["https://github.com/withastro/astro/tree/feature/x", link("branches")],
    // Every other page of a repository is the repository.
    ["https://github.com/withastro/astro/actions", link("")],
    ["https://github.com/withastro/astro/constructor", link("")],
    ["withastro/astro", link("", true)],
    ["https://github.com/a/b.c", { owner: "a", repo: "b.c", page: "", isBare: false }],
  ];
  for (const [input, expected] of cases) assert.deepEqual(parseRepositoryInput(input), expected, input);
});

test("rejects what is not a repository", () => {
  const inputs = [
    "",
    "astro",
    "https://github.com",
    "https://github.com/",
    "https://github.com/withastro",
    "https://gitlab.com/withastro/astro",
    "https://example.com/github.com/withastro/astro",
    "git@gitlab.com:withastro/astro.git",
    "withastro/astro/pulls",
    "withastro/astro#x",
    "with astro/astro",
    "-withastro/astro",
    "~/code",
    "./app",
    "/code/app",
    "C:/code",
  ];
  for (const input of inputs) assert.equal(parseRepositoryInput(input), null, input);
});
