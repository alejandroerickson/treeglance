// Methodology: compare against node:crypto's independent SHA-256, for every
// changed file in the real fixture's links and for raw inputs at the
// lengths where SHA-256 padding changes shape (55, 56 and 64 bytes need one
// more block than the byte before them), in ASCII and in multi-byte UTF-8.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { decodePullRequestData } from "./decode.ts";
import { diffUrl, fileUrl, pullRequestUrl } from "./diff.ts";
import { filesOfTree, isChanged } from "./files.ts";
import { sha256Hex } from "./sha256.ts";
import { loadFixtureJson, REAL_FIXTURE } from "./test-support.ts";

const expectedHash = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

test("links each changed file to its anchor in the files tab", () => {
  const data = decodePullRequestData(loadFixtureJson(REAL_FIXTURE));
  const changed = filesOfTree(data.tree).filter(isChanged);
  assert.equal(changed.length, data.pullRequest.changedFiles);
  assert.equal(pullRequestUrl(data.pullRequest), data.pullRequest.url);
  for (const file of changed) assert.equal(diffUrl(data.pullRequest, file.path), `${data.pullRequest.url}/files#diff-${expectedHash(file.path)}`);
});

test("links an untouched file to itself, as of the pull request", () => {
  assert.equal(fileUrl({ owner: "a", repo: "b.c", number: 1 }, "0f".repeat(20), "docs/what's new?/50% & #1.md"), `https://github.com/a/b.c/blob/${"0f".repeat(20)}/docs/what's%20new%3F/50%25%20%26%20%231.md`);
});

test("hashes across block boundaries and multi-byte characters", () => {
  for (let length = 0; length <= 130; length++) {
    const ascii = "a".repeat(length);
    assert.equal(sha256Hex(ascii), expectedHash(ascii), `${length} ASCII bytes`);
  }
  for (const text of ["docs/żółw.md", "src/日本語/ファイル.ts", "emoji/🦀.rs", "é".repeat(40)]) {
    assert.equal(sha256Hex(text), expectedHash(text), text);
  }
  assert.equal(sha256Hex(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
});
