// Methodology: every address a page can have is written and read back; what
// people type or paste is checked against what it should lead to.

import { test } from "node:test";
import assert from "node:assert/strict";
import { changeAddress, changeName, parsePage, parseTypedChange } from "./address.ts";
import type { ChangeKey } from "./decode-local.ts";

const PULL: ChangeKey = { kind: "pullRequest", reference: { owner: "a", repo: "b.c", number: 7 } };

test("a change's address leads back to it", () => {
  const folders: ChangeKey[] = [
    { kind: "folder", folder: "/code/my app&co", base: "" },
    { kind: "folder", folder: "C:\\code\\ü+x", base: "origin/release#1" },
  ];
  for (const key of [PULL, ...folders]) {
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
});

test("what a reader types", () => {
  const kinds = (text: string): string => {
    const typed = parseTypedChange(text, "localhost:3753", true);
    return typed.kind === "wrong" ? typed.problem.message : typed.kind;
  };
  for (const text of ["https://github.com/a/b/pull/7/files?w=1#x", " a/b#7 ", "a/b/pull/7", "localhost:3753/a/b/pull/7"]) assert.equal(kinds(text), "pullRequest", text);
  for (const text of ["~/code", "/code/app", "C:\\code", "\\\\wsl.localhost\\Ubuntu\\home", "code"]) assert.equal(kinds(text), "folder", text);
  assert.equal(kinds("https://github.com/a/b/issues/7"), "That link is to an issue.");
  assert.equal(kinds("https://example.com/a/b/pull/7"), "That link is not to a pull request.");
  assert.equal(kinds("  "), "There is nothing in the box yet.");
  assert.equal(parseTypedChange("~/code", "wtreef.com", false).kind, "wrong");
});
