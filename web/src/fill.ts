// What a tile is filled with. An edited file is one color: its hue is the
// balance of lines added and deleted, and its strength how much of the file
// changed. Its size already says how many lines that is. The tile a reader
// points at opens into its parts instead. Pure; map-paint.ts draws it.

import { assert } from "./assert.ts";
import { inkOn, mixHex } from "./color.ts";
import { changedLines, FileKind, type MapFile } from "./files.ts";
import type { Look } from "./look.ts";

/** How strong an edited file's color is, by how much of it changed: a little, some, most, and all of it. */
const STRENGTHS = [0.62, 0.74, 0.87, 1] as const;
const SHARE_STEPS = [0.15, 0.4, 0.9] as const;

/** How far the hue goes from gray to a data color, by how one-sided the edit is. */
const HUES: ReadonlyArray<readonly [balanceBelow: number, hue: number]> = [
  [0.12, 0],
  [0.4, 0.6],
  [0.7, 0.85],
];

/** The changed lines of all the lines there ever were in it, in 0..1. */
export function changedShare(file: Pick<MapFile, "kind" | "additions" | "deletions" | "lines">): number {
  if (file.kind === FileKind.new || file.kind === FileKind.deleted) return 1;
  const changed = file.additions + file.deletions;
  if (changed === 0) return 0;
  return Math.min(1, changed / Math.max(file.lines + file.deletions, changed));
}

function strengthOf(share: number): number {
  const step = SHARE_STEPS.filter((least) => share >= least).length;
  const strength = STRENGTHS[step];
  assert(strength !== undefined, "there is one strength more than there are steps");
  return strength;
}

/** The color of an edit, from faint to full. */
export function editFill(look: Look, additions: number, deletions: number, share: number): string {
  const changed = additions + deletions;
  if (changed === 0) return look.same;
  const balance = (additions - deletions) / changed;
  const oneSided = Math.abs(balance);
  const hue = HUES.find(([balanceBelow]) => oneSided < balanceBelow)?.[1] ?? 1;
  return mixHex(look.faint, mixHex(look.even, balance >= 0 ? look.add : look.del, hue), strengthOf(share));
}

export function fileFill(look: Look, file: MapFile): string {
  if (file.kind === FileKind.untouched) return look.still;
  if (file.kind === FileKind.new) return look.add;
  if (file.kind === FileKind.deleted) return look.del;
  return editFill(look, file.additions, file.deletions, changedShare(file));
}

/** What a file's name is written in on its tile. */
export function fileInk(look: Look, file: MapFile): string {
  return file.kind === FileKind.untouched ? look.fg2 : inkOn(fileFill(look, file));
}

/** Edited and moved files have parts to show; the others are the same all through. */
export function hasParts(file: MapFile): boolean {
  return (file.kind === FileKind.edited || file.kind === FileKind.moved) && changedLines(file) > 0;
}

/** Thinner than this, a part of an opened tile would not be seen. */
const PART_HEIGHT_MIN = 2;

export interface TilePart {
  readonly color: string;
  readonly ink: string;
  readonly height: number;
}

/** An opened tile from top to bottom: what was left alone, the lines added, the lines deleted, each as tall as its share. */
export function tileParts(look: Look, file: MapFile, height: number): readonly TilePart[] {
  assert(hasParts(file), "only edited files open");
  const share = changedShare(file);
  const changed = changedLines(file);
  const least = Math.min(PART_HEIGHT_MIN, height / 4);
  const partHeight = (lines: number): number => (lines === 0 ? 0 : Math.max(least, (height * share * lines) / changed));
  const added = partHeight(file.additions);
  const deleted = partHeight(file.deletions);
  const fit = Math.min(1, height / (added + deleted));
  return [
    { color: look.same, ink: look.inkSame, height: height - (added + deleted) * fit },
    { color: look.add, ink: look.inkAdd, height: added * fit },
    { color: look.del, ink: look.inkDel, height: deleted * fit },
  ];
}
