// A small map of a change, for the list on the opening page. It is drawn by
// the same code as the large one, without labels.

import { assert } from "./assert.ts";
import { element } from "./dom.ts";
import type { MapFile } from "./files.ts";
import type { Look } from "./look.ts";
import { drawMap } from "./map-draw.ts";
import { buildMapTree, layOut, SizeMode } from "./map-tree.ts";

export function drawThumbnail(canvas: HTMLCanvasElement, files: readonly MapFile[], look: Look, width: number, height: number): void {
  const pixelRatio = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);
  const context = canvas.getContext("2d", { alpha: false });
  assert(context !== null, "canvas 2d context is available");
  const root = buildMapTree(files, SizeMode.lines, () => false);
  layOut(root, width, height);
  drawMap(context, {
    root,
    focus: root,
    selected: null,
    hovered: null,
    camera: { x: 0, y: 0, zoom: 1 },
    look,
    matches: null,
    width,
    height,
    pixelRatio,
    isMoving: false,
    avoid: [],
    hasLabels: false,
  });
}

export function createThumbnail(): HTMLCanvasElement {
  const canvas = element("canvas", "thumbnail");
  canvas.setAttribute("aria-hidden", "true");
  return canvas;
}
