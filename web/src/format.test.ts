// Methodology: boundary values for each unit and rounding rule.

import { test } from "node:test";
import assert from "node:assert/strict";
import { formatAgo, formatBytes, formatChurn, formatCount, formatWait, plural } from "./format.ts";

test("formats counts with grouping", () => {
  assert.equal(formatCount(0), "0");
  assert.equal(formatCount(10859), "10,859");
});

test("formats bytes at unit boundaries", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(1023), "1023 B");
  assert.equal(formatBytes(1024), "1.0 KB");
  assert.equal(formatBytes(1820), "1.8 KB");
  assert.equal(formatBytes(10 * 1024), "10 KB");
  assert.equal(formatBytes(454023), "443 KB");
  assert.equal(formatBytes(2190495), "2.1 MB");
  // Just under a unit, where the rounded value is what crosses over.
  assert.equal(formatBytes(1024 * 1024 - 1), "1.0 MB");
  assert.equal(formatBytes(1023.4 * 1024), "1023 KB");
  assert.equal(formatBytes(10 * 1024 - 1), "10 KB");
  assert.equal(formatBytes(9.9 * 1024), "9.9 KB");
  assert.equal(formatBytes(5000 * 1024 ** 4), "5000 TB");
});

test("formats churn with a real minus sign", () => {
  assert.equal(formatChurn(10859, 109), "+10,859 −109");
});

test("pluralizes", () => {
  assert.equal(plural(1, "file", "files"), "1 file");
  assert.equal(plural(2, "file", "files"), "2 files");
});

test("formats retry waits, keeping numbers with their units", () => {
  const space = "\u00a0";
  assert.equal(formatWait(0), `0${space}s`);
  assert.equal(formatWait(58.2), `59${space}s`);
  assert.equal(formatWait(59.2), `1${space}min`);
  assert.equal(formatWait(61), `2${space}min`);
  assert.equal(formatWait(3600), `1${space}h`);
  assert.equal(formatWait(3900), `1${space}h 5${space}min`);
});

test("says how long ago something was", () => {
  const now = Date.parse("2026-12-26T12:00:00Z");
  const ago = (seconds: number): string => formatAgo(now - seconds * 1000, now);
  assert.equal(ago(20), "just now");
  assert.equal(ago(-50), "just now", "a clock that is a little off");
  assert.equal(ago(61), "1 minute ago");
  assert.equal(ago(3 * 3600), "3 hours ago");
  assert.equal(ago(30 * 3600), "yesterday");
  assert.equal(ago(12 * 86400), "12 days ago");
  assert.equal(ago(60 * 86400), "on Oct 27, 2026");
});
