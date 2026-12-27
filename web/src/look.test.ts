// Methodology: check the promises that DESIGN.md makes about colors, in
// every theme and pair: what is written can be read, and the gloss of a new
// file never makes its name harder to read.

import { test } from "node:test";
import assert from "node:assert/strict";
import { contrastOf } from "./color.ts";
import { editFill } from "./fill.ts";
import { type Look, PAIR_KEYS, resolveLook, type Theme } from "./look.ts";

const LOOKS: ReadonlyArray<readonly [string, Look]> = (["dark", "light"] as const satisfies readonly Theme[]).flatMap((theme) =>
  PAIR_KEYS.map((pair) => [`${pair}, ${theme}`, resolveLook(theme, pair)] as const),
);
/** The least contrast for text of this size in WCAG 2.2 AA. */
const READABLE = 4.5;
/** Primer's green on white text is a little under it (GitHub's own buttons have it), so names get this at least. */
const READABLE_ON_GREEN = 4.4;

for (const [name, look] of LOOKS) {
  test(`${name}: text can be read on the page and in its colors`, () => {
    for (const color of [look.fg, look.fg2, look.fg3, look.addText, look.delText]) {
      assert.ok(contrastOf(color, look.ground) >= READABLE, `${color} on ${look.ground}: ${contrastOf(color, look.ground).toFixed(2)}`);
    }
  });

  test(`${name}: a name can be read all over a new file's gloss`, () => {
    for (const color of [look.add, look.glossTop, look.glossBottom]) {
      assert.ok(contrastOf(color, look.inkAdd) >= READABLE_ON_GREEN, `${look.inkAdd} on ${color}: ${contrastOf(color, look.inkAdd).toFixed(2)}`);
    }
  });

  test(`${name}: an edited file is strongest where all of it changed`, () => {
    const strengths = [0.05, 0.2, 0.5, 1].map((share) => contrastOf(editFill(look, 10, 0, share), look.faint));
    assert.deepEqual([...strengths].sort((a, b) => a - b), strengths, "more changed is further from faint");
    assert.equal(new Set(strengths).size, 4);
  });
}
