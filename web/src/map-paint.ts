// Paints one tile: its color, the gloss of a new file, the bands of a
// deleted one, the outline of a moved one, and the parts of the one that a
// reader points at. fill.ts says which color; the kind is always shown by
// more than color.

import { assert } from "./assert.ts";
import { inkOn } from "./color.ts";
import { fileFill, tileParts } from "./fill.ts";
import { FileKind, type MapFile } from "./files.ts";
import type { Look } from "./look.ts";

/** Smaller tiles are flat: a gloss on them would only be noise. */
const GLOSS_SIDE_MIN = 7;
const GLOSS_EDGE_SIDE_MIN = 16;
const HATCH_SIDE_MIN = 5;
const HATCH_SPACING_PX = 6;
const HATCH_WIDTH_PX = 1.3;
export const HATCH_OPACITY = 0.42;
const OUTLINE_SIDE_MIN = 12;
const OUTLINE_INSET_PX = 2.5;
const OUTLINE_DASH_PX = 3;
const OUTLINE_OPACITY = 0.7;
const GLOSS_PICTURE_PX = 160;
/** Neighboring parts overlap by this much, so no seam shows between them. */
const PART_OVERLAP_PX = 0.5;

/** What is drawn once per look and context, then used for every tile. */
interface Brushes {
  readonly look: Look;
  readonly gloss: HTMLCanvasElement;
  readonly hatch: CanvasPattern;
}

const brushesByContext = new WeakMap<CanvasRenderingContext2D, Brushes>();

function brushesFor(context: CanvasRenderingContext2D, look: Look): Brushes {
  const known = brushesByContext.get(context);
  if (known !== undefined && known.look === look) return known;
  const hatch = context.createPattern(hatchPicture(look), "repeat");
  assert(hatch !== null, "a canvas makes a pattern");
  const brushes = { look, gloss: glossPicture(look), hatch };
  brushesByContext.set(context, brushes);
  return brushes;
}

function picture(side: number, paint: (context: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = side;
  canvas.height = side;
  const context = canvas.getContext("2d");
  assert(context !== null, "canvas 2d context is available");
  paint(context);
  return canvas;
}

/** One picture, scaled into every new tile: far cheaper than a gradient for each. */
function glossPicture(look: Look): HTMLCanvasElement {
  return picture(GLOSS_PICTURE_PX, (context) => {
    const gradient = context.createLinearGradient(0, 0, 0, GLOSS_PICTURE_PX);
    gradient.addColorStop(0, look.glossTop);
    gradient.addColorStop(1, look.glossBottom);
    context.fillStyle = gradient;
    context.fillRect(0, 0, GLOSS_PICTURE_PX, GLOSS_PICTURE_PX);
  });
}

function hatchPicture(look: Look): HTMLCanvasElement {
  const side = HATCH_SPACING_PX;
  return picture(side, (context) => {
    context.strokeStyle = look.ground;
    context.lineWidth = HATCH_WIDTH_PX;
    context.beginPath();
    // One diagonal, and the corners of the ones beside it, so that the lines join up when it repeats.
    for (const offset of [-side, 0, side]) {
      context.moveTo(offset - 1, side + 1);
      context.lineTo(offset + side + 1, -1);
    }
    context.stroke();
  });
}

export function paintTile(context: CanvasRenderingContext2D, look: Look, file: MapFile, x: number, y: number, width: number, height: number): void {
  const fill = fileFill(look, file);
  context.fillStyle = fill;
  context.fillRect(x, y, width, height);
  const shorter = Math.min(width, height);
  if (file.kind === FileKind.new && shorter >= GLOSS_SIDE_MIN) {
    context.drawImage(brushesFor(context, look).gloss, x, y, width, height);
    if (shorter >= GLOSS_EDGE_SIDE_MIN) {
      context.fillStyle = look.glossEdge;
      context.fillRect(x, y, width, 1);
    }
  }
  if (file.kind === FileKind.deleted && shorter >= HATCH_SIDE_MIN) paintHatch(context, look, x, y, width, height);
  if (file.kind === FileKind.moved && shorter >= OUTLINE_SIDE_MIN) paintOutline(context, inkOn(fill), x, y, width, height);
}

function paintHatch(context: CanvasRenderingContext2D, look: Look, x: number, y: number, width: number, height: number): void {
  const { hatch } = brushesFor(context, look);
  // The bands move with the tile instead of staying put behind it.
  hatch.setTransform(new DOMMatrix().translate(x, y));
  const { globalAlpha } = context;
  context.globalAlpha = globalAlpha * HATCH_OPACITY;
  context.fillStyle = hatch;
  context.fillRect(x, y, width, height);
  context.globalAlpha = globalAlpha;
}

function paintOutline(context: CanvasRenderingContext2D, ink: string, x: number, y: number, width: number, height: number): void {
  context.save();
  context.strokeStyle = ink;
  context.globalAlpha *= OUTLINE_OPACITY;
  context.lineWidth = 1;
  context.setLineDash([OUTLINE_DASH_PX, OUTLINE_DASH_PX]);
  context.strokeRect(x + OUTLINE_INSET_PX, y + OUTLINE_INSET_PX, width - 2 * OUTLINE_INSET_PX, height - 2 * OUTLINE_INSET_PX);
  context.restore();
}

/** The tile of the file that a reader points at, or chose: left alone, added, deleted. */
export function paintOpenTile(context: CanvasRenderingContext2D, look: Look, file: MapFile, x: number, y: number, width: number, height: number): void {
  let top = y;
  for (const part of tileParts(look, file, height)) {
    if (part.height > 0) {
      context.fillStyle = part.color;
      context.fillRect(x, top, width, Math.min(part.height + PART_OVERLAP_PX, y + height - top));
    }
    top += part.height;
  }
}
