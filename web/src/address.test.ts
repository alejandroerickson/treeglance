// Methodology: every address a page can have is written and read back; what
// people type or paste is checked against what it should lead to.

import { test } from "node:test";
import assert from "node:assert/strict";
import { changeAddress, changeName, isFindText, parsePage, parseTypedChange } from "./address.ts";
import type { ChangeKey } from "./decode-local.ts";

const PULL: ChangeKey = { kind: "pullRequest", reference: { owner: "a", repo: "b.c", number: 7 } };

test("a change's address leads back to it", () => {
  const folders: ChangeKey[] = [
    { kind: "folder", folder: "/code/my app&co", base: "", head: "" },
    { kind: "folder", folder: "C:\\code\\ü+x", base: "origin/release#1", head: "" },
    // A branch of the folder's own git, compared with another; and one commit by itself.
    { kind: "folder", folder: "/code/notes", base: "main", head: "chapter-4/draft" },
    { kind: "folder", folder: "/code/notes", base: "", head: "81f6d0e53bf3b57632075b9e37590b3b37e50be3" },
  ];
  const comparisons: ChangeKey[] = [
    { kind: "comparison", reference: { owner: "a", repo: "b.c", base: "main", head: "feature/x" } },
    { kind: "comparison", reference: { owner: "a", repo: "b.c", base: "", head: "81f6d0e53bf3b57632075b9e37590b3b37e50be3" } },
  ];
  assert.deepEqual(comparisons.map(changeName), ["a/b.c/compare/main...feature/x", "a/b.c/commit/81f6d0e53bf3b57632075b9e37590b3b37e50be3"]);
  for (const key of [PULL, ...comparisons]) assert.deepEqual(parseTypedChange(changeName(key), "localhost:3753", true), { kind: "pullRequest", key }, "the box takes a name back");
  for (const key of [PULL, ...folders, ...comparisons]) {
    const url = new URL(changeAddress(key), "http://localhost:3753");
    assert.deepEqual(parsePage(url.pathname, url.search, true), { kind: "change", key }, url.href);
  }
  assert.equal(changeName(PULL), "a/b.c#7");
});

test("other addresses", () => {
  assert.deepEqual(parsePage("/", "", true), { kind: "home" });
  assert.deepEqual(parsePage("/folder", "", true), { kind: "notFound" });
  assert.deepEqual(parsePage("/folder", "?path=/code", false), { kind: "notFound" }, "the website has no folders");
  assert.deepEqual(parsePage("/a/b/issues/7", "", true), { kind: "notFound" });
  assert.deepEqual(parsePage("/a/b/compare/main...x", "", false), { kind: "notFound" }, "the website has no comparisons");
  assert.deepEqual(parsePage("/a/b/commit/81f6d0e", "", false), { kind: "notFound" });
});

test("what a reader types", () => {
  const kinds = (text: string): string => {
    const typed = parseTypedChange(text, "localhost:3753", true);
    return typed.kind === "wrong" ? typed.problem.message : typed.kind;
  };
  for (const text of ["https://github.com/a/b/pull/7/files?w=1#x", " a/b#7 ", "a/b/pull/7", "localhost:3753/a/b/pull/7"]) assert.equal(kinds(text), "pullRequest", text);
  for (const text of ["~/code", "/code/app", "C:\\code", "\\\\wsl.localhost\\Ubuntu\\home", "code"]) assert.equal(kinds(text), "folder", text);
  assert.equal(kinds("https://github.com/a/b/issues/7"), "That link is to an issue.");
  assert.equal(kinds("https://example.com/a/b/pull/7"), "That link is not to a repository or a pull request.");
  assert.equal(kinds("https://github.com/a"), "That link is not to a repository or a pull request.");
  for (const text of ["https://github.com/a/b", "github.com/a/b/pulls", "git@github.com:a/b.git", "a/b", "feature/x"]) assert.equal(kinds(text), "repository", text);
  assert.deepEqual(parseTypedChange("https://github.com/a/b/branches", "localhost:3753", true), { kind: "repository", repository: { owner: "a", repo: "b", page: "branches", isBare: false } });
  // The website has no picker, so there a repository is nowhere to go.
  const onWebsite = parseTypedChange("https://github.com/a/b", "maps.example.com", false);
  assert.equal(onWebsite.kind === "wrong" ? onWebsite.problem.message : onWebsite.kind, "That link is not to a pull request.");
  assert.equal(parseTypedChange("a/b", "maps.example.com", false).kind, "wrong");
  assert.equal(kinds("  "), "There is nothing in the box yet.");
  assert.equal(parseTypedChange("~/code", "maps.example.com", false).kind, "wrong");
  const compared = parseTypedChange("https://github.com/a/b/compare/main...x", "localhost:3753", true);
  assert.deepEqual(compared, { kind: "pullRequest", key: { kind: "comparison", reference: { owner: "a", repo: "b", base: "main", head: "x" } } });
  const commit = parseTypedChange("https://github.com/a/b/commit/81f6d0e", "localhost:3753", true);
  assert.deepEqual(commit, { kind: "pullRequest", key: { kind: "comparison", reference: { owner: "a", repo: "b", base: "", head: "81f6d0e" } } });
  assert.equal(parseTypedChange("https://github.com/a/b/compare/main...x", "maps.example.com", false).kind, "wrong", "the website reads pull requests only");
});

test("words in the box find in the picker's list, and everything else goes where it went", () => {
  for (const text of ["blobs", "fix login", "v1.2", "feature/x"]) assert.equal(isFindText(text, "localhost:3753"), true, text);
  // A branch is written like `owner/repo`, so that is looked for in the list before it is taken for a repository.
  assert.equal(isFindText("withastro/astro", "localhost:3753"), true);
  const elsewhere = ["", "  ", "~/code", "/code/app", "./app", "C:\\code", "\\\\wsl.localhost\\Ubuntu", "file:///code", "a/b#7", "a/b/pull/7", "https://github.com/a/b/pull/7", "https://github.com/a/b", "git@github.com:a/b.git", "a/b/compare/main...x"];
  for (const text of elsewhere) assert.equal(isFindText(text, "localhost:3753"), false, text);
});
