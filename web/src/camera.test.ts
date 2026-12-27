// Methodology: check the promises the map makes to a reader: a flight ends
// where it should, zooming keeps the point under the pointer, the map cannot
// be lost, and a view means the same in a window of another size.

import { test } from "node:test";
import assert from "node:assert/strict";
import { type Camera, cameraOf, clampCamera, clearPart, fitCamera, flightCamera, homeCamera, isSameCamera, mapSize, type Rect, relativeView, type Viewport, withinMap, zoomAt } from "./camera.ts";

const WINDOW: Viewport = { width: 1440, height: 900, margin: 12, cover: 332 };
const AREA: Rect = { x: 300, y: 200, width: 200, height: 100 };

const onScreen = (camera: Camera, x: number, y: number) => ({ x: (x - camera.x) * camera.zoom, y: (y - camera.y) * camera.zoom });
const near = (actual: number, expected: number, message: string): void => assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual}, not ${expected}`);

test("an area lands in the middle of what the panel leaves clear", () => {
  const camera = fitCamera(AREA, WINDOW);
  const clear = clearPart(WINDOW);
  const middle = onScreen(camera, 400, 250);
  near(middle.x, clear.x + clear.width / 2, "x");
  near(middle.y, clear.y + clear.height / 2, "y");
  assert.ok(AREA.width * camera.zoom <= clear.width && AREA.height * camera.zoom <= clear.height);
});

test("an area larger than the clear part starts at its corner, and is never made smaller than at home", () => {
  const size = mapSize(WINDOW);
  const camera = fitCamera({ x: 0, y: 0, width: size.width, height: 200 }, WINDOW);
  assert.equal(camera.zoom, 1);
  near(onScreen(camera, 0, 0).x, 12, "its left edge");
});

test("a camera that opens on a corner of the map shows map, not the ground beside it", () => {
  const size = mapSize(WINDOW);
  const clear = clearPart(WINDOW);
  const first = withinMap(fitCamera({ x: 0, y: 0, width: 100, height: 100 }, WINDOW), WINDOW);
  near(onScreen(first, 0, 0).x, 12, "the left edge");
  near(onScreen(first, 0, 0).y, 12, "the top edge");
  const last = withinMap(fitCamera({ x: size.width - 100, y: size.height - 100, width: 100, height: 100 }, WINDOW), WINDOW);
  near(onScreen(last, size.width, 0).x, clear.x + clear.width, "the right edge, beside the panel");
  near(onScreen(last, 0, size.height).y, clear.y + clear.height, "the bottom edge");
  const inside = fitCamera(AREA, WINDOW);
  assert.deepEqual(withinMap(inside, WINDOW), inside);
});

test("zooming keeps the point under the pointer", () => {
  const camera = { x: 30, y: 40, zoom: 2 };
  const point = { x: 30 + 500 / 2, y: 40 + 300 / 2 };
  const zoomed = zoomAt(camera, 1.7, 500, 300);
  near(onScreen(zoomed, point.x, point.y).x, 500, "x");
  near(onScreen(zoomed, point.x, point.y).y, 300, "y");
  assert.equal(zoomAt({ x: 0, y: 0, zoom: 1 }, 0.1, 0, 0).zoom, 1);
});

test("the map stays in the window, and comes out from under the panel", () => {
  const home = homeCamera(WINDOW);
  assert.deepEqual(clampCamera(home, WINDOW, home), home);
  assert.equal(clampCamera({ x: -900, y: 0, zoom: 1 }, WINDOW, home).x, -12, "not to the right");
  const pulled = clampCamera({ x: 5000, y: 0, zoom: 1 }, WINDOW, home);
  near(onScreen(pulled, mapSize(WINDOW).width, 0).x, 1440 - 12 - 332, "its right edge beside the panel");
  const closed = { ...WINDOW, cover: 0 };
  assert.deepEqual(clampCamera(pulled, closed, pulled), pulled, "closing the panel does not move it back");
  assert.equal(clampCamera(home, closed, home).x, -12);
});

test("a flight starts and ends in place, and keeps what both views share still", () => {
  const from = homeCamera(WINDOW);
  const to = fitCamera(AREA, WINDOW);
  assert.ok(isSameCamera(flightCamera(from, to, 0, WINDOW), from));
  assert.equal(flightCamera(from, to, 1, WINDOW), to);
  let zoom = from.zoom;
  for (let progress = 0.05; progress < 1; progress += 0.05) {
    const camera = flightCamera(from, to, progress, WINDOW);
    assert.ok(camera.zoom >= zoom && camera.zoom <= to.zoom, "only ever closer");
    zoom = camera.zoom;
  }
  // Pure panning has no such point; it must not divide by nothing.
  const panned = flightCamera(to, { ...to, x: to.x + 50 }, 0.5, WINDOW);
  assert.ok(Number.isFinite(panned.x) && panned.x > to.x && panned.x < to.x + 50);
});

test("a view of an area survives a window of another size", () => {
  const fitted = fitCamera(AREA, WINDOW);
  const camera = zoomAt(fitted, 2, 600, 400);
  const view = relativeView(camera, AREA, fitted, WINDOW);
  assert.ok(isSameCamera(cameraOf(view, AREA, fitted, WINDOW), camera));
  const other: Viewport = { width: 1000, height: 1100, margin: 12, cover: 0 };
  const moved = { x: 150, y: 420, width: 320, height: 90 };
  const there = cameraOf(view, moved, fitCamera(moved, other), other);
  const clear = clearPart(other);
  const middle = { x: there.x + (clear.x + clear.width / 2) / there.zoom, y: there.y + (clear.y + clear.height / 2) / there.zoom };
  near((middle.x - moved.x) / moved.width, view.x, "the same point across");
  near((middle.y - moved.y) / moved.height, view.y, "and down");
});
