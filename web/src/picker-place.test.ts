// Methodology: every place in the picker is written into an address and read
// back, addresses that people may edit by hand are read forgivingly, and what
// a pick leads to is checked for each kind of thing that can be compared.

import { test } from "node:test";
import assert from "node:assert/strict";
import { ACCOUNT, folderListOf, FOR_YOU, isPage, listOf, parsePickerPlace, pickedAddress, pickerAddress, type PickerPlace, RECENT, REPOSITORIES, subjectName, subjectOfHead } from "./picker-place.ts";

const REPOSITORY = { owner: "l2beat", repo: "l2beat" };
const SHA = "81f6d0e53bf3b57632075b9e37590b3b37e50be3";
const read = (address: string): PickerPlace => parsePickerPlace(new URL(address, "http://localhost:3753").search);

test("a place's address leads back to it", () => {
  const places: ReadonlyArray<readonly [PickerPlace, string]> = [
    [RECENT, "/"],
    [ACCOUNT, "/?on=github"],
    [{ ...ACCOUNT, owner: "l2beat" }, "/?on=github&owner=l2beat"],
    [FOR_YOU, "/?page=for-you"],
    [REPOSITORIES, "/?page=repositories"],
    [listOf(REPOSITORY, "pulls"), "/?repository=l2beat/l2beat&list=pulls"],
    [{ ...listOf(REPOSITORY, "pulls"), show: "all" }, "/?repository=l2beat/l2beat&list=pulls&show=all"],
    [{ ...listOf(REPOSITORY, "pulls"), show: "merged", who: "mine" }, "/?repository=l2beat/l2beat&list=pulls&show=merged&who=mine"],
    [{ ...listOf(REPOSITORY, "pulls"), who: "review" }, "/?repository=l2beat/l2beat&list=pulls&who=review"],
    [listOf(REPOSITORY, "folders"), "/?repository=l2beat/l2beat&list=folders"],
    [{ ...listOf(REPOSITORY, "branches"), subject: { kind: "branch", name: "blobs-page" } }, "/?repository=l2beat/l2beat&list=branches&for=branch:blobs-page"],
    [{ ...listOf(REPOSITORY, "tags"), subject: { kind: "pull", number: 123, head: "fix/a&b" } }, "/?repository=l2beat/l2beat&list=tags&for=pull:123&head=fix/a%26b"],
    [{ ...listOf(REPOSITORY, "commits"), subject: { kind: "commit", sha: SHA } }, `/?repository=l2beat/l2beat&list=commits&for=commit:${SHA}`],
    [{ ...listOf(REPOSITORY, "branches"), subject: { kind: "tag", name: "v1.2.0" } }, "/?repository=l2beat/l2beat&list=branches&for=tag:v1.2.0"],
    [{ ...listOf(REPOSITORY, "branches"), subject: { kind: "folder", folder: "C:\\code\\my app" } }, "/?repository=l2beat/l2beat&list=branches&for=folder:C:%5Ccode%5Cmy+app"],
    [{ ...RECENT, list: "branches", subject: { kind: "folder", folder: "/code/l2beat" } }, "/?for=folder:/code/l2beat"],
    [folderListOf("/code/notes", "branches"), "/?folder=/code/notes&list=branches"],
    [folderListOf("/code/my notes", "tags"), "/?folder=/code/my+notes&list=tags"],
  ];
  for (const [place, address] of places) {
    assert.equal(pickerAddress(place), address);
    assert.deepEqual(read(address), place, address);
  }
});

test("an address that makes no sense is read as far as it does", () => {
  assert.deepEqual(read("/?repository=l2beat"), RECENT);
  assert.deepEqual(read("/?repository=-bad/l2beat&list=tags"), RECENT);
  assert.deepEqual(read("/?list=tags"), RECENT);
  assert.deepEqual(read("/?for=branch:x"), RECENT, "only a folder can be asked about without its repository");
  assert.deepEqual(read("/?on=gitlab"), RECENT);
  assert.deepEqual(read("/?page=settings"), RECENT);
  assert.deepEqual(read("/?page=account"), RECENT, "the account's list has its own address");
  assert.deepEqual(read("/?on=github&list=tags"), ACCOUNT);
  assert.deepEqual(read("/?on=github&owner=-bad"), ACCOUNT);
  assert.deepEqual(read("/?on=github&repository=l2beat/l2beat"), listOf(REPOSITORY, "pulls"), "a repository that is named is where the reader is");
  assert.equal(isPage(read("/?on=github&for=folder:/code/l2beat"), "account"), false, "a question about a folder is asked first");
  assert.deepEqual(read("/?repository=l2beat/l2beat&list=issues&show=draft&who=nobody"), listOf(REPOSITORY, "pulls"));
  assert.equal(read("/?repository=l2beat/l2beat&list=branches&show=all&who=mine").show, "open", "only pull requests have states");
  assert.equal(read("/?repository=l2beat/l2beat&list=branches&show=all&who=mine").who, "any");
  assert.equal(read("/?repository=l2beat/l2beat&list=pulls&for=branch:x").list, "branches", "nothing is compared with a pull request");
  assert.equal(read("/?repository=l2beat/l2beat&list=folders&for=tag:x").list, "branches");
  for (const subject of ["pull:0", "pull:abc", "issue:1", "branch:", "branch", ""]) assert.equal(read(`/?repository=l2beat/l2beat&for=${subject}`).subject, null, subject);
  assert.deepEqual(read("/?repository=l2beat/l2beat&for=pull:7").subject, { kind: "pull", number: 7, head: "" });
  assert.deepEqual(read("/?folder=/code/notes&list=pulls"), folderListOf("/code/notes", "branches"), "a folder on this computer has no pull requests");
  assert.deepEqual(read("/?folder=/code/notes&repository=l2beat/l2beat"), listOf(REPOSITORY, "pulls"), "a repository that is named comes first");
});

test("what is asked about has a short name", () => {
  assert.equal(subjectName({ kind: "pull", number: 123, head: "x" }), "#123");
  assert.equal(subjectName({ kind: "commit", sha: SHA }), "81f6d0e");
  assert.equal(subjectName({ kind: "branch", name: "feature/x" }), "feature/x");
  assert.equal(subjectName({ kind: "folder", folder: "/code/l2beat/" }), "l2beat");
  assert.equal(subjectName({ kind: "folder", folder: "C:\\code\\l2beat" }), "l2beat");
  assert.deepEqual(subjectOfHead(SHA), { kind: "commit", sha: SHA });
  assert.deepEqual(subjectOfHead("blobs-page"), { kind: "branch", name: "blobs-page" });
});

test("a pick leads to the map of the two", () => {
  assert.equal(pickedAddress(REPOSITORY, { kind: "branch", name: "blobs-page" }, "tags", "v1.2.0"), "/l2beat/l2beat/compare/v1.2.0...blobs-page");
  assert.equal(pickedAddress(REPOSITORY, { kind: "pull", number: 7, head: "fix/x" }, "branches", "release"), "/l2beat/l2beat/compare/release...fix/x");
  assert.equal(pickedAddress(REPOSITORY, { kind: "commit", sha: SHA }, "commits", "0".repeat(40)), `/l2beat/l2beat/compare/${"0".repeat(40)}...${SHA}`);
  assert.equal(pickedAddress(REPOSITORY, { kind: "tag", name: "v2" }, "branches", "main"), "/l2beat/l2beat/compare/main...v2");
  assert.equal(pickedAddress(REPOSITORY, { kind: "pull", number: 7, head: "" }, "branches", "main"), "", "its branch is not known");
});

test("a folder is compared with what its own git has", () => {
  const folder = { kind: "folder", folder: "/code/l2beat" } as const;
  assert.equal(pickedAddress(REPOSITORY, folder, "branches", "release/2026"), "/folder?path=/code/l2beat&base=origin/release/2026");
  assert.equal(pickedAddress(REPOSITORY, folder, "tags", "v1.2.0"), "/folder?path=/code/l2beat&base=v1.2.0");
  assert.equal(pickedAddress(REPOSITORY, folder, "commits", SHA), `/folder?path=/code/l2beat&base=${SHA}`);
});
