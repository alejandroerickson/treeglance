// Methodology: small made-up trees for how folders and groups are formed;
// then a few thousand random files, checking what must hold for any change:
// every file has a tile, tiles are as large as their weights, they do not
// overlap, and the areas of a place cover each of its files exactly once.

import { test } from "node:test";
import assert from "node:assert/strict";
import { FileKind, LeafKind, type MapFile } from "./files.ts";
import { areaAround, areasOf, areaTrail, buildMapTree, changeArea, changeBounds, eachFile, findArea, isWithin, layOut, type MapNode, nodeKey, sharedPrefixOf, SizeMode, weightOf } from "./map-tree.ts";
import { makeFile, numbered } from "./test-support.ts";

const none = () => false;

function build(files: readonly MapFile[], size: SizeMode = SizeMode.lines): MapNode {
  return buildMapTree(numbered(files), size, none);
}

/** Names with what is in them: "src(a.ts b.ts)". */
function outline(node: MapNode): string {
  return node.file === null ? `${node.name}(${node.children.map(outline).join(" ")})` : node.name;
}

test("a folder with one folder in it becomes one with it", () => {
  const root = build([makeFile("a/b/c/x.ts", { additions: 9 }), makeFile("a/b/c/y.ts", { additions: 5 }), makeFile("z.ts", { additions: 1 })]);
  assert.equal(outline(root), "(a/b/c(x.ts y.ts) z.ts)");
  assert.equal(root.children[0]?.path, "a/b/c");
});

test("files of one kind sit together where there is more than one kind", () => {
  const root = build([
    makeFile("src/a.ts", { kind: FileKind.new, additions: 40 }),
    makeFile("src/b.ts", { additions: 30 }),
    makeFile("src/c.ts", { kind: FileKind.new, additions: 20 }),
    makeFile("src/d.ts", { additions: 5 }),
    makeFile("src/e.ts", { kind: FileKind.deleted, additions: 0, deletions: 4 }),
    makeFile("lib/f.ts", { additions: 3 }),
    makeFile("lib/g.ts", { additions: 2 }),
  ]);
  assert.equal(outline(root), "(src(src/new files(a.ts c.ts) src/edited files(b.ts d.ts) e.ts) lib(f.ts g.ts))");
});

test("files beside folders are a group too, and at the top they are called that", () => {
  const root = build([makeFile("a.md", { additions: 2 }), makeFile("b.md", { additions: 1 }), makeFile("src/x.ts", { additions: 9 })]);
  assert.equal(outline(root), "(src(x.ts) top level/edited files(a.md b.md))");
  assert.deepEqual(root.children.map(nodeKey), ["src", "*edited"]);
});

test("what a tile weighs", () => {
  assert.equal(weightOf(makeFile("a", { additions: 0 }), SizeMode.lines), 1, "a change without lines still has a tile");
  const untouched = (bytes: number, files = 1): number => weightOf(makeFile("a", { kind: FileKind.untouched, additions: 0, bytes, files }), SizeMode.lines);
  assert.equal(untouched(3600), 10);
  assert.equal(untouched(0), 1, "an empty file has a tile too");
  assert.equal(untouched(1e9), 40, "a huge one does not take over");
  assert.equal(untouched(7200, 2), 20, "a tile for two files is as large as two tiles");
  assert.equal(weightOf(makeFile("a", { kind: FileKind.untouched, additions: 0, bytes: 0, files: 3 }), SizeMode.bytes), 180);
  assert.equal(weightOf(makeFile("a", { kind: FileKind.untouched, additions: 0, bytes: 700 }), SizeMode.bytes), 700);
  assert.equal(weightOf(makeFile("a", { kind: FileKind.moved, additions: 0, lines: 1000 }), SizeMode.lines), 200);
  assert.equal(weightOf(makeFile("a", { kind: FileKind.moved, additions: 0, lines: 3 }), SizeMode.lines), 8);
  assert.equal(weightOf(makeFile("a", { kind: FileKind.deleted, additions: 0, deletions: 100, bytes: 0 }), SizeMode.bytes), 3600);
});

test("hidden files are gone, and folders with nothing left are too", () => {
  const files = numbered([makeFile("a/x.ts"), makeFile("a/y.ts"), makeFile("b/z.ts")]);
  assert.equal(outline(buildMapTree(files, SizeMode.lines, (file) => file.path.startsWith("b/"))), "(a(x.ts y.ts))");
  assert.equal(buildMapTree(files, SizeMode.lines, () => true).children.length, 0);
});

test("an untouched folder or the rest of one keep their place in the tree", () => {
  const rest = makeFile("src", { leaf: LeafKind.rest, name: "", kind: FileKind.untouched, additions: 0, bytes: 500, files: 7 });
  const folder = makeFile("src/gen", { leaf: LeafKind.folder, kind: FileKind.untouched, additions: 0, bytes: 900, files: 30 });
  const root = build([makeFile("src/a.ts", { bytes: 100 }), rest, folder], SizeMode.bytes);
  assert.equal(outline(root), "(src(a.ts src/untouched files(gen )))");
  assert.deepEqual([root.files, root.changedFiles], [38, 1]);
});

const untouchedFiles = (folder: string, count: number): MapFile[] => Array.from({ length: count }, (_, index) => makeFile(`${folder}/u${index}.ts`, { kind: FileKind.untouched, additions: 0, bytes: 3600 }));
const shareChanged = (files: readonly MapFile[], size: SizeMode = SizeMode.lines): number => {
  const root = build(files, size);
  return root.changeWeight / root.weight;
};

test("the change stays easy to see in a repository of any size, and a small one looks small", () => {
  const changed = (count: number): MapFile[] => Array.from({ length: count }, (_, index) => makeFile(`src/c${index}.ts`));
  const small = shareChanged([...changed(1), ...untouchedFiles("lib", 5000)]);
  const large = shareChanged([...changed(200), ...untouchedFiles("lib", 5000)]);
  assert.ok(small > 0.1 && small < 0.12, `${small}`);
  assert.ok(large > 0.6 && large < 0.65, `${large}`);
  assert.ok(Math.abs(shareChanged([...changed(1), ...untouchedFiles("lib", 50_000)]) - small) < 1e-9, "however large");
  assert.ok(Math.abs(shareChanged([...changed(90), ...untouchedFiles("lib", 10)]) - 0.9) < 1e-9, "a few untouched files are no larger than the changed ones");
  assert.equal(shareChanged([makeFile("a", { bytes: 100 }), makeFile("b", { kind: FileKind.untouched, additions: 0, bytes: 900 })], SizeMode.bytes), 0.1, "by file size it is what it is");
});

test("without a change there is no map", () => {
  assert.equal(build(untouchedFiles("lib", 3)).children.length, 0);
  assert.equal(build(untouchedFiles("lib", 3), SizeMode.bytes).children.length, 0);
});

test("what changed comes first and together, whatever is around it", () => {
  const root = build([...untouchedFiles("a", 300), ...untouchedFiles("b", 300), makeFile("b/x.ts", { additions: 5 }), makeFile("c/x.ts", { additions: 90 }), makeFile("top.ts", { additions: 20 }), ...untouchedFiles("d/e", 2)]);
  assert.deepEqual(root.children.map((child) => child.name), ["c", "top.ts", "b", "a", "d/e"]);
  layOut(root, 1200, 800);
  const bounds = changeBounds(root);
  assert.ok(bounds !== null && bounds.x < 5 && bounds.y < 5);
  const [largest] = root.children;
  assert.ok(largest !== undefined && largest.x === 0 && largest.y === 0);
  eachFile(root, (tile, file) => {
    const isInside = tile.x >= bounds.x - 1e-6 && tile.y >= bounds.y - 1e-6 && tile.x + tile.width <= bounds.x + bounds.width + 1e-6 && tile.y + tile.height <= bounds.y + bounds.height + 1e-6;
    if (file.kind !== FileKind.untouched) assert.ok(isInside, file.path);
  });
  assert.equal(changeBounds(build([])), null);
});

test("the area that everything changed in, as far in as there is one", () => {
  const around = [...untouchedFiles("lib", 200), ...untouchedFiles("src/ui", 200)];
  assert.equal(changeArea(build([...around, makeFile("src/api/a.ts"), makeFile("src/api/b.ts")])).path, "src/api");
  const root = build([...around, makeFile("src/api/a.ts"), makeFile("docs/b.md")]);
  assert.equal(changeArea(root), root);
});

test("around a change an untouched folder is one area, and inside one it opens like any other", () => {
  const root = build([makeFile("src/a.ts"), ...untouchedFiles("lib/x", 400), ...untouchedFiles("lib/y", 400)]);
  const lib = areasOf(root).find((area) => area.path === "lib");
  assert.ok(lib !== undefined);
  assert.deepEqual(areasOf(lib).map((area) => area.path), ["lib/x", "lib/y"]);
});

/** The same files on every run, a third of them untouched. */
function randomFiles(count: number): MapFile[] {
  let seed = 7;
  const random = (): number => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const names = ["src", "api", "ui", "test", "docs", "core", "util"];
  const kinds = [FileKind.new, FileKind.edited, FileKind.deleted, FileKind.moved, FileKind.untouched, FileKind.untouched];
  return numbered(
    Array.from({ length: count }, (_, index) => {
      const folders = Array.from({ length: Math.floor(random() * 5) }, () => names[Math.floor(random() * names.length)] ?? "src");
      const kind = kinds[Math.floor(random() * kinds.length)] ?? FileKind.edited;
      return makeFile([...folders, `file_${index}.ts`].join("/"), { kind, additions: kind === FileKind.untouched ? 0 : Math.floor(Math.exp(random() * 8)), lines: 1000, bytes: Math.floor(Math.exp(random() * 12)) });
    }),
  );
}

function allFiles(node: MapNode): MapFile[] {
  const files: MapFile[] = [];
  eachFile(node, (_, file) => files.push(file));
  return files;
}

test("any change: every file has a tile of its size, and no two overlap", () => {
  const files = randomFiles(3000);
  const root = buildMapTree(files, SizeMode.lines, none);
  layOut(root, 1200, 800);
  assert.equal(new Set(allFiles(root)).size, files.length);
  const tiles: MapNode[] = [];
  eachFile(root, (node) => tiles.push(node));
  const covered = tiles.reduce((sum, tile) => sum + tile.width * tile.height, 0);
  assert.ok(covered > 1200 * 800 * 0.8 && covered <= 1200 * 800 * 1.0001, `${covered}`);
  const visit = (node: MapNode): void => {
    for (const child of node.children) {
      assert.ok(child.x >= node.x - 1e-6 && child.y >= node.y - 1e-6, "inside its folder");
      assert.ok(child.x + child.width <= node.x + node.width + 1e-6 && child.y + child.height <= node.y + node.height + 1e-6, "inside its folder");
    }
    for (const [index, first] of node.children.entries()) {
      for (const second of node.children.slice(index + 1)) {
        const apart = first.x + first.width <= second.x + 1e-6 || second.x + second.width <= first.x + 1e-6 || first.y + first.height <= second.y + 1e-6 || second.y + second.height <= first.y + 1e-6;
        assert.ok(apart, `${first.path} and ${second.path} overlap`);
      }
      if (index > 0) {
        const before = node.children[index - 1];
        if (before !== undefined && first.weight > 0) {
          const ratio = (first.width * first.height) / first.weight / ((before.width * before.height) / before.weight);
          assert.ok(Math.abs(ratio - 1) < 1e-6, "as large as its weight");
        }
      }
      visit(first);
    }
  };
  visit(root);
});

test("any change: the areas of a place hold each of its files once, and lead to every file", () => {
  const files = randomFiles(1200);
  const root = buildMapTree(files, SizeMode.lines, none);
  const visit = (place: MapNode): void => {
    const areas = areasOf(place);
    assert.deepEqual(areas.flatMap(allFiles).map((file) => file.index).sort((a, b) => a - b), allFiles(place).map((file) => file.index).sort((a, b) => a - b));
    for (const area of areas) {
      assert.equal(area.area, place);
      if (area.file === null) visit(area);
    }
  };
  visit(root);
  eachFile(root, (tile) => {
    const around = areaAround(root, tile);
    assert.ok(areasOf(around).includes(tile) && isWithin(tile, around));
    assert.equal(findArea(root, nodeKey(around)), around, nodeKey(around));
    assert.equal(areaTrail(around)[0], root);
  });
});

test("a name that is not there leads as near to it as there is", () => {
  const root = build([makeFile("a/b/x.ts"), makeFile("a/b/y.ts"), makeFile("a/c/z.ts"), makeFile("d/w.ts")]);
  assert.equal(findArea(root, "nowhere"), root);
  assert.ok(["a", "a/b"].includes(findArea(root, "a/b/gone/for/good").path));
});

test("a start that most names share can be left out", () => {
  const area = (names: string[]): string => sharedPrefixOf(build(names.map((name) => makeFile(`t/${name}`))).children[0] as MapNode);
  assert.equal(area(["test_a.py", "test_b.py", "test_c.py", "util.py"]), "test_");
  assert.equal(area(["test_a.py", "b.py", "c.py", "util.py"]), "");
});
