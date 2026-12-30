import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { createLog, LOG_BYTES_MAX } from "./log.ts";

const AT = (): Date => new Date("2026-12-29T12:00:00Z");

test("the log keeps one line for each thing that went wrong, with when", () => {
  const file = join(mkdtempSync(join(tmpdir(), "treeglance-log-")), "app.log");
  const log = createLog(file, AT, () => {});
  log("GitHub could not be reached:\n  net::ERR_NETWORK_CHANGED");
  log("second");
  assert.equal(readFileSync(file, "utf8"), "2026-12-29T12:00:00.000Z GitHub could not be reached: net::ERR_NETWORK_CHANGED\n2026-12-29T12:00:00.000Z second\n");
});

test("a log that has grown is set aside, and one that cannot be written stops nothing", () => {
  const folder = mkdtempSync(join(tmpdir(), "treeglance-log-"));
  const file = join(folder, "app.log");
  writeFileSync(file, "x".repeat(LOG_BYTES_MAX + 1));
  createLog(file, AT, () => {})("after");
  assert.equal(readFileSync(file, "utf8"), "2026-12-29T12:00:00.000Z after\n");
  assert.equal(readFileSync(`${file}.1`, "utf8").length, LOG_BYTES_MAX + 1);
  const said: string[] = [];
  createLog(join(folder, "missing", "app.log"), AT, (line) => said.push(line))("still said");
  assert.deepEqual(said, ["still said"]);
});
