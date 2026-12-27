// The camera over the map. The map is laid out once, in pixels at zoom 1;
// everything a reader does afterwards moves this. Pure: map.ts holds one and
// flies it.

import { assert } from "./assert.ts";

export interface Camera {
  /** The point of the map in the window's top left corner. */
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The window over the map. `cover` is how much of its right side the open panel hides. */
export interface Viewport {
  readonly width: number;
  readonly height: number;
  readonly margin: number;
  readonly cover: number;
}

/** Deep enough to read the smallest file of a change of a million lines, with the repository around it. */
export const ZOOM_MAX = 2000;
/** Past the edges of the map, this much of the ground can be pulled into view once zoomed in. */
const OVERSCROLL_PX = 90;
/** Around an area that the camera fits: room for its neighbors to show where it is. */
const FIT_MARGIN_X = 96;
const FIT_MARGIN_Y = 84;
const HOME_ZOOM_SLACK = 0.001;
const ROOM_MIN = 80;

/** Where the map is laid out: the whole window, but for its margin. */
export function mapSize(viewport: Viewport): { readonly width: number; readonly height: number } {
  return {
    width: Math.max(ROOM_MIN, viewport.width - 2 * viewport.margin),
    height: Math.max(ROOM_MIN, viewport.height - 2 * viewport.margin),
  };
}

/**
 * The part of the window that nothing floats over. Only where the camera is
 * sent uses it, so opening or closing the panel moves nothing.
 */
export function clearPart(viewport: Viewport): Rect {
  const size = mapSize(viewport);
  return { x: viewport.margin, y: viewport.margin, width: Math.max(ROOM_MIN, size.width - viewport.cover), height: size.height };
}

export function homeCamera(viewport: Viewport): Camera {
  return { x: -viewport.margin, y: -viewport.margin, zoom: 1 };
}

export function isHomeZoom(camera: Camera): boolean {
  return camera.zoom <= 1 + HOME_ZOOM_SLACK;
}

/**
 * Brings an area into the clear part of the window, as large as fits. One
 * that is larger than that already starts at its top left corner.
 */
export function fitCamera(area: Rect, viewport: Viewport): Camera {
  const clear = clearPart(viewport);
  const zoom = Math.max(1, Math.min((clear.width - FIT_MARGIN_X) / area.width, (clear.height - FIT_MARGIN_Y) / area.height, ZOOM_MAX));
  const camera = centerOn({ x: area.x + area.width / 2, y: area.y + area.height / 2 }, zoom, viewport);
  return { zoom, x: Math.min(camera.x, area.x - clear.x / zoom), y: Math.min(camera.y, area.y - clear.y / zoom) };
}

function centerOn(point: { readonly x: number; readonly y: number }, zoom: number, viewport: Viewport): Camera {
  const clear = clearPart(viewport);
  return { zoom, x: point.x - (clear.x + clear.width / 2) / zoom, y: point.y - (clear.y + clear.height / 2) / zoom };
}

/** Moves a camera that shows ground past an edge of the map back to that edge, so that the clear part of the window has only map in it. */
export function withinMap(camera: Camera, viewport: Viewport): Camera {
  const { zoom } = camera;
  const size = mapSize(viewport);
  const clear = clearPart(viewport);
  const inside = (value: number, start: number, length: number, mapLength: number): number => Math.max(-start / zoom, Math.min(mapLength - (start + length) / zoom, value));
  return { zoom, x: inside(camera.x, clear.x, clear.width, size.width), y: inside(camera.y, clear.y, clear.height, size.height) };
}

/**
 * Keeps the map in the window. Its right edge can be pulled out from under
 * the panel, also before zooming in; and when the panel closes, a camera
 * that was pulled over stays where it is until it is moved.
 */
export function clampCamera(camera: Camera, viewport: Viewport, current: Camera): Camera {
  const zoom = Math.min(ZOOM_MAX, Math.max(1, camera.zoom));
  const size = mapSize(viewport);
  const overscroll = zoom > 1 + HOME_ZOOM_SLACK ? OVERSCROLL_PX : 0;
  const { margin } = viewport;
  const xMin = -(margin + overscroll) / zoom;
  let xMax = size.width - (margin + size.width - overscroll - viewport.cover) / zoom;
  if (zoom === current.zoom) xMax = Math.max(xMax, current.x);
  const yMin = -(margin + overscroll) / zoom;
  const yMax = size.height - (margin + size.height - overscroll) / zoom;
  return { zoom, x: Math.max(xMin, Math.min(xMax, camera.x)), y: Math.max(yMin, Math.min(yMax, camera.y)) };
}

/** Zooms by `factor` with the point of the map under (x, y) staying there. */
export function zoomAt(camera: Camera, factor: number, x: number, y: number): Camera {
  assert(factor > 0, "a zoom factor is positive");
  const zoom = Math.min(ZOOM_MAX, Math.max(1, camera.zoom * factor));
  return { zoom, x: camera.x + x / camera.zoom - x / zoom, y: camera.y + y / camera.zoom - y / zoom };
}

export const FLIGHT_MS = 320;

/** Where the camera is at `progress` (0..1) of a flight: fast at first, slow to land, zoom and pan as one move. */
export function flightCamera(from: Camera, to: Camera, progress: number, viewport: Viewport): Camera {
  assert(progress >= 0 && progress <= 1, "a flight goes from 0 to 1");
  if (progress === 1) return to;
  const eased = 1 - (1 - progress) ** 4;
  const zoomLog = Math.log(to.zoom / from.zoom);
  const zoom = from.zoom * Math.exp(zoomLog * eased);
  const center = (camera: Camera) => ({ x: camera.x + viewport.width / camera.zoom / 2, y: camera.y + viewport.height / camera.zoom / 2 });
  const start = center(from);
  const end = center(to);
  // Moving the center in step with the scale keeps the point that both views share still, so it reads as one move.
  const moved = Math.abs(zoomLog) < 0.01 ? eased : (1 / from.zoom - 1 / zoom) / (1 / from.zoom - 1 / to.zoom);
  return {
    zoom,
    x: start.x + (end.x - start.x) * moved - viewport.width / zoom / 2,
    y: start.y + (end.y - start.y) * moved - viewport.height / zoom / 2,
  };
}

/**
 * The camera as seen from an area: which point of it is in the middle, in
 * shares of its size, and how much closer than a fit. It means the same in a
 * window of another size, where the same area is somewhere else.
 */
export interface RelativeView {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export function relativeView(camera: Camera, area: Rect, fitted: Camera, viewport: Viewport): RelativeView {
  const clear = clearPart(viewport);
  return {
    x: (camera.x + (clear.x + clear.width / 2) / camera.zoom - area.x) / area.width,
    y: (camera.y + (clear.y + clear.height / 2) / camera.zoom - area.y) / area.height,
    zoom: camera.zoom / fitted.zoom,
  };
}

export function cameraOf(view: RelativeView, area: Rect, fitted: Camera, viewport: Viewport): Camera {
  const zoom = Math.min(ZOOM_MAX, Math.max(1, view.zoom * fitted.zoom));
  const camera = centerOn({ x: area.x + view.x * area.width, y: area.y + view.y * area.height }, zoom, viewport);
  return clampCamera(camera, viewport, camera);
}

export function isSameCamera(a: Camera, b: Camera): boolean {
  const near = 0.5 / a.zoom;
  return Math.abs(a.zoom / b.zoom - 1) < 0.001 && Math.abs(a.x - b.x) < near && Math.abs(a.y - b.y) < near;
}
