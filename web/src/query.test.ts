// Methodology: round-trip every non-default value through the address, check
// that the first view writes nothing, and feed malformed input to confirm it
// degrades to defaults instead of throwing. Names are chosen to stress the
// encoding (commas, spaces, ampersands, non-ASCII).

import { test } from "node:test";
import assert from "node:assert/strict";
import { FileKind } from "./files.ts";
import { HIDDEN_MAX } from "./hidden.ts";
import { SizeMode } from "./map-tree.ts";
import { FileOrder, FIND_LENGTH_MAX, parseViewQuery, serializeViewQuery, type ViewQuery } from "./query.ts";

const TYPES = new Set([".ts", ".md", "no extension", ".a,b"]);
const KINDS = new Set<FileKind>([FileKind.new, FileKind.edited]);
const FIRST: ViewQuery = { size: SizeMode.lines, order: FileOrder.mostChanged, find: "", kinds: new Set(), types: new Set(), hidden: new Set(), area: null, file: "", view: null };

const parse = (search: string): ViewQuery => parseViewQuery(search, TYPES, KINDS);
const serialize = (query: ViewQuery): string => serializeViewQuery(query, new URLSearchParams());

test("the view a change opens with writes nothing", () => {
  assert.equal(serialize(FIRST), "");
  assert.deepEqual(parse(""), FIRST);
});

test("everything else survives a link", () => {
  const query: ViewQuery = {
    size: SizeMode.bytes,
    order: FileOrder.path,
    find: "a+b c&d=e ü",
    kinds: new Set([FileKind.new, FileKind.edited]),
    types: new Set([".a,b", ".md", "no extension"]),
    hidden: new Set(["src/a,b/", "ü/x y.ts", "src/*new"]),
    area: "src/api/*new",
    file: "src/api/über & out.ts",
    view: { x: 0.12345, y: -0.5, zoom: 2.25 },
  };
  assert.deepEqual(parse(serialize(query)), query);
});

test("what the page's address needs comes first and stays", () => {
  const own = new URLSearchParams([["path", "/code/my app"]]);
  assert.equal(serializeViewQuery({ ...FIRST, area: "src/api" }, own), "?path=/code/my+app&in=src/api");
  assert.equal(serializeViewQuery(FIRST, own), "?path=/code/my+app");
});

test("the whole repository is not where a change opens", () => {
  assert.equal(serialize({ ...FIRST, area: "" }), "?in=/");
  assert.deepEqual(parse("?in=/"), { ...FIRST, area: "" });
  const moved = { ...FIRST, area: "", view: { x: 0.5, y: 0.25, zoom: 3 } };
  assert.deepEqual(parse(serialize(moved)), moved);
  assert.equal(parse("?at=0.5,0.25,3").area, "", "links made while it was where a change opened");
});

test("links from before the map had a camera still lead to the place", () => {
  const query = parse("?size=context&zoom=/docs/api/&hidden=docs&hidden=a.ts&include=x&files=list&unchanged=0");
  assert.equal(query.size, SizeMode.bytes);
  assert.equal(query.area, "docs/api");
  assert.deepEqual([...query.hidden], ["docs", "a.ts"]);
  assert.equal(parse("?size=churn").size, SizeMode.lines);
});

test("what cannot be is ignored", () => {
  const query = parse(`?size=huge&sort=color&kind=deleted&kind=nope&type=.rs&at=1,2&find=${"x".repeat(5000)}&in=${"y".repeat(5000)}`);
  assert.deepEqual(query, { ...FIRST, find: "x".repeat(FIND_LENGTH_MAX) });
  for (const view of ["1,2,0", "1e9,0,1", "a,b,c", "1,2,3,4", "NaN,0,1", ",,"]) assert.equal(parse(`?at=${view}`).view, null, view);
});

test("a link names only so many hidden things", () => {
  const names = Array.from({ length: HIDDEN_MAX + 5 }, (_, index) => `file-${index}`);
  assert.equal(parse(`?${names.map((name) => `hidden=${name}`).join("&")}`).hidden.size, HIDDEN_MAX);
});
