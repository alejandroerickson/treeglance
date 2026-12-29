// Methodology: the list that a map steps through is whatever the tab's
// storage holds, so what is read from it is checked for each way it can be
// wrong, and the place in the list for both ends and for a map that is not
// in it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { checkClickedList, stepIn } from "./way-back.ts";

const LINKS = ["/l2beat/l2beat/pull/3", "/l2beat/l2beat/compare/main...x", "/folder?path=/code/app"];

test("a map knows the rows above and below it in the list", () => {
  assert.deepEqual(stepIn(LINKS, LINKS[0]!), { index: 0, count: 3, previous: "", next: LINKS[1] });
  assert.deepEqual(stepIn(LINKS, LINKS[1]!), { index: 1, count: 3, previous: LINKS[0], next: LINKS[2] });
  assert.deepEqual(stepIn(LINKS, LINKS[2]!), { index: 2, count: 3, previous: LINKS[1], next: "" });
  assert.equal(stepIn(LINKS, "/l2beat/l2beat/pull/4"), null);
  assert.equal(stepIn([], LINKS[0]!), null);
});

test("what storage holds is only used when it is a list of this server's addresses", () => {
  const list = { address: "/?repository=l2beat/l2beat&list=pulls", links: LINKS, last: LINKS[1], scroll: 240 };
  assert.deepEqual(checkClickedList(list), list);
  assert.deepEqual(checkClickedList({ ...list, last: 7, scroll: "far" }), { ...list, last: "", scroll: 0 });
  assert.equal(checkClickedList({ ...list, address: "/folder?path=/code" }), null, "not the picker");
  assert.equal(checkClickedList({ ...list, links: ["javascript:alert(1)"] }), null);
  assert.equal(checkClickedList({ ...list, links: ["//example.com/a/b/pull/1"] }), null);
  assert.equal(checkClickedList({ ...list, links: "none" }), null);
  assert.equal(checkClickedList(null), null);
});
