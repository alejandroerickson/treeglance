// Methodology: conversions are checked by round trip and against known
// reference values (white, black, WCAG's 21:1); mixes at their ends and in
// the middle.

import { test } from "node:test";
import assert from "node:assert/strict";
import { contrastOf, contrastRatio, inkOn, mixHex, parseHexColor, rgbToHex, rgbToOklab, oklabToRgb } from "./color.ts";

const WHITE = parseHexColor("#ffffff");
const BLACK = parseHexColor("#000000");

test("parses and formats hex colors", () => {
  assert.deepEqual(parseHexColor(" #1FaB80 "), { red: 31, green: 171, blue: 128 });
  assert.equal(rgbToHex(parseHexColor("#0b0b0c")), "#0b0b0c");
  assert.throws(() => parseHexColor("red"), /#rrggbb/);
  assert.throws(() => parseHexColor("#fff"), /#rrggbb/);
});

test("OKLab round-trips sRGB", () => {
  for (const hex of ["#000000", "#ffffff", "#1fab80", "#c8363f", "#7c7c84", "#c5ac98"]) {
    assert.equal(rgbToHex(oklabToRgb(rgbToOklab(parseHexColor(hex)))), hex);
  }
  const white = rgbToOklab(WHITE);
  assert.ok(Math.abs(white.lightness - 1) < 1e-6);
  assert.ok(Math.abs(white.a) < 1e-6 && Math.abs(white.b) < 1e-6);
});

test("computes WCAG contrast and picks the ink that reads better", () => {
  assert.ok(Math.abs(contrastRatio(WHITE, BLACK) - 21) < 1e-9);
  assert.equal(contrastRatio(WHITE, WHITE), 1);
  assert.equal(contrastOf("#ffffff", "#000000"), contrastRatio(WHITE, BLACK));
  assert.equal(inkOn("#8cab45"), "#0b0c0f");
  assert.equal(inkOn("#238636"), "#ffffff");
});

test("mixes from one color to the other", () => {
  assert.equal(mixHex("#238636", "#da3633", 0), "#238636");
  assert.equal(mixHex("#238636", "#da3633", 1), "#da3633");
  const middle = rgbToOklab(parseHexColor(mixHex("#000000", "#ffffff", 0.5)));
  assert.ok(Math.abs(middle.lightness - 0.5) < 0.01, "halfway looks halfway");
  assert.throws(() => mixHex("#000000", "#ffffff", 1.5), /within/);
});
