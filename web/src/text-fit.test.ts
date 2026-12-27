// Methodology: measure text by its length, so that what fits is exact.

import { test } from "node:test";
import assert from "node:assert/strict";
import { fitFileName, fitFolderPath } from "./text-fit.ts";

const within = (length: number) => (text: string) => text.length <= length;

test("a file's name gives up its shared start, then its ending, then its end", () => {
  const name = "test_payment_rules.py";
  assert.equal(fitFileName(name, "test_", within(21)), name);
  assert.equal(fitFileName(name, "test_", within(17)), "…payment_rules.py");
  assert.equal(fitFileName(name, "test_", within(14)), "…payment_rules");
  assert.equal(fitFileName(name, "", within(18)), "test_payment_rules");
  assert.equal(fitFileName(name, "test_", within(12)), "…payment_ru…");
  assert.equal(fitFileName(name, "test_", within(6)), "", "a stump says nothing");
  assert.equal(fitFileName(".gitignore", "", within(10)), ".gitignore");
});

test("a folder's path gives up its first folders before its last", () => {
  assert.equal(fitFolderPath("src/app/api", within(11)), "src/app/api");
  assert.equal(fitFolderPath("src/app/api", within(9)), "…/app/api");
  assert.equal(fitFolderPath("src/app/api", within(6)), "…/api");
  assert.equal(fitFolderPath("components", within(8)), "compone…");
  assert.equal(fitFolderPath("components", within(4)), "");
});
