// The map a reader flies over: it holds the tree, the camera and what is
// chosen, and turns the pointer, the wheel, touch and the keys into moves of
// the camera. The tiles are laid out when the files, the way they are sized
// or the window change, and at no other time.

import { assert } from "./assert.ts";
import {
  type Camera,
  cameraOf,
  clampCamera,
  clearPart,
  fitCamera,
  FLIGHT_MS,
  flightCamera,
  homeCamera,
  isHomeZoom,
  isSameCamera,
  mapSize,
  type Rect,
  type RelativeView,
  relativeView,
  type Viewport,
  withinMap,
  zoomAt,
} from "./camera.ts";
import { element } from "./dom.ts";
import type { MapFile } from "./files.ts";
import { attachLongPress, isLongPressClick, longPressOpenedMenu } from "./long-press.ts";
import type { Look } from "./look.ts";
import { drawMap, type Scene, screenRect } from "./map-draw.ts";
import { areaAround, areaTrail, areasOf, buildMapTree, changeArea, changeBounds, eachFile, findArea, layOut, type MapNode, nodeKey, type SizeMode } from "./map-tree.ts";

/** Between the map and the edges of the window. */
export const MAP_MARGIN = 12;
export const ZOOM_STEP = 1.6;
/** A pointer this near a tile, but in the gap beside it, still means it. */
const HIT_SLOP_PX = 8;
/** Moved less than this, a press is a click. */
const DRAG_START_PX = 5;
/** Once an area fills this much of the clear part of the window, the reader is in it. */
const INSIDE_SHARE = 0.7;
/** Closer to the whole repository than this, the map opens on that. */
const CHANGE_ZOOM_MIN = 1.1;
const WHEEL_LINE_PX = 16;
const WHEEL_ZOOM_STEP_MAX = 0.1;

export interface MapPoint {
  readonly clientX: number;
  readonly clientY: number;
}

export interface MapCallbacks {
  /** How much of the right side of the map the open panel covers, in a window this wide. */
  readonly cover: (width: number) => number;
  /** What floats where a label could be, in the map's own pixels. */
  readonly avoid: () => readonly Rect[];
  /** The reader went in or out, or chose something else. */
  readonly onChange: () => void;
  /** The camera came to rest somewhere. */
  readonly onRest: () => void;
  readonly onHover: (node: MapNode | null, point: MapPoint) => void;
  /** A second click on the chosen file, or Enter. */
  readonly onOpenFile: (file: MapFile) => void;
  readonly onMenu: (node: MapNode, point: MapPoint, byTouch: boolean) => void;
}

export interface MapView {
  readonly stage: HTMLElement;
  readonly root: MapNode;
  /** The area the reader is in. */
  readonly focus: MapNode;
  readonly selected: MapNode | null;
  readonly hovered: MapNode | null;
  readonly isFlying: boolean;
  /** Where a tile is in the window, in the map's own pixels. */
  rectOf: (node: MapNode) => Rect;
  /** The tile of a file, or null when it is hidden. */
  tileOf: (file: MapFile) => MapNode | null;
  /** True where the map opens: over everything that changed. */
  readonly isAtChange: boolean;
  /** Goes in; the whole repository is `root`. */
  goTo: (area: MapNode) => void;
  goOut: () => void;
  /** To where everything that changed fills the window, or from there to the whole repository. */
  goHome: () => void;
  zoomBy: (factor: number) => void;
  /** Flies to a file and chooses it. */
  reveal: (file: MapFile) => void;
  /** Goes in, or opens the file, as Enter and a click do. */
  enter: (node: MapNode) => void;
  /** Marks a file's tile, as pointing at its row in the list does. */
  pointAt: (file: MapFile | null) => void;
  moveSelection: (dx: number, dy: number) => void;
  selectFirst: () => void;
  setMatches: (matches: Uint8Array | null) => void;
  setLook: (look: Look) => void;
  /** Lays the map out again, and leaves the reader in the same area. */
  setFiles: (size: SizeMode, isHidden: (file: MapFile) => boolean) => void;
  /** Where the camera is, seen from the area the reader is in; null when that is simply filling the window. */
  view: () => RelativeView | null;
  /** Puts the reader where a link says, without a flight; null for where the map opens. */
  start: (areaKey: string | null, filePath: string, view: RelativeView | null) => void;
  redraw: () => void;
}

interface MapState {
  readonly files: readonly MapFile[];
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  readonly callbacks: MapCallbacks;
  size: SizeMode;
  isHidden: (file: MapFile) => boolean;
  root: MapNode;
  tileByFile: Map<MapFile, MapNode>;
  focus: MapNode;
  selected: MapNode | null;
  hovered: MapNode | null;
  camera: Camera;
  matches: Uint8Array | null;
  look: Look;
  width: number;
  height: number;
  /** What changed is in this part of the map; null when nothing did. */
  change: Rect | null;
  /** The running flight's animation frame, or 0, */
  flight: number;
  /** and where it goes. */
  destination: Camera;
  drawRequested: boolean;
}

export function createMap(stage: HTMLElement, files: readonly MapFile[], size: SizeMode, look: Look, callbacks: MapCallbacks): MapView {
  const canvas = element("canvas", "map-canvas");
  canvas.setAttribute("aria-hidden", "true");
  stage.append(canvas);
  const context = canvas.getContext("2d", { alpha: false });
  assert(context !== null, "canvas 2d context is available");
  const root = buildMapTree(files, size, () => false);
  const state: MapState = {
    files,
    canvas,
    context,
    callbacks,
    size,
    isHidden: () => false,
    root,
    tileByFile: indexTiles(root),
    focus: root,
    selected: null,
    hovered: null,
    camera: { x: 0, y: 0, zoom: 1 },
    matches: null,
    look,
    width: 0,
    height: 0,
    change: null,
    flight: 0,
    destination: { x: 0, y: 0, zoom: 1 },
    drawRequested: false,
  };
  const view = createView(stage, state);
  resize(state, stage);
  new ResizeObserver(() => resize(state, stage)).observe(stage);
  watchPixelRatio(() => resize(state, stage));
  attachPointer(stage, state, view);
  attachWheel(stage, state);
  attachGestures(stage, state);
  return view;
}

function indexTiles(root: MapNode): Map<MapFile, MapNode> {
  const tiles = new Map<MapFile, MapNode>();
  eachFile(root, (node, file) => tiles.set(file, node));
  return tiles;
}

function createView(stage: HTMLElement, state: MapState): MapView {
  return {
    stage,
    get root() {
      return state.root;
    },
    get focus() {
      return state.focus;
    },
    get selected() {
      return state.selected;
    },
    get hovered() {
      return state.hovered;
    },
    get isFlying() {
      return state.flight !== 0;
    },
    get isAtChange() {
      return isAtChange(state);
    },
    rectOf: (node) => screenRect(state.camera, node),
    tileOf: (file) => state.tileByFile.get(file) ?? null,
    goTo: (area) => goTo(state, area, null),
    goOut: () => goOut(state),
    goHome: () => {
      if (isAtChange(state)) goTo(state, state.root, null);
      else goToChange(state);
    },
    zoomBy: (factor) => zoomBy(state, factor),
    reveal: (file) => {
      const tile = state.tileByFile.get(file);
      if (tile !== undefined) goTo(state, areaAround(state.root, tile), tile);
    },
    enter: (node) => enter(state, node),
    pointAt: (file) => setHovered(state, file === null ? null : (state.tileByFile.get(file) ?? null)),
    moveSelection: (dx, dy) => moveSelection(state, dx, dy),
    selectFirst: () => select(state, areasOf(state.focus)[0] ?? null),
    setMatches: (matches) => {
      state.matches = matches;
      requestDraw(state);
    },
    setLook: (look) => {
      state.look = look;
      requestDraw(state);
    },
    setFiles: (size, isHidden) => setFiles(state, size, isHidden),
    view: () => currentView(state),
    start: (areaKey, filePath, view) => start(state, areaKey, filePath, view),
    redraw: () => requestDraw(state),
  };
}

function viewportOf(state: MapState): Viewport {
  return { width: state.width, height: state.height, margin: MAP_MARGIN, cover: state.callbacks.cover(state.width) };
}

function fitted(state: MapState, area: MapNode): Camera {
  const viewport = viewportOf(state);
  return area === state.root ? homeCamera(viewport) : fitCamera(area, viewport);
}

/** Where the map opens: what changed fills the window, with the rest of the repository around it. */
function changeCamera(state: MapState): Camera {
  const viewport = viewportOf(state);
  if (state.change === null) return homeCamera(viewport);
  const camera = fitCamera(state.change, viewport);
  return camera.zoom < CHANGE_ZOOM_MIN ? homeCamera(viewport) : withinMap(camera, viewport);
}

/** The reader starts in the whole repository, or in the area that everything changed in when the map opens on that. */
function openingArea(state: MapState): MapNode {
  const area = isHomeZoom(changeCamera(state)) ? state.root : changeArea(state.root);
  areasOf(area);
  return area;
}

function isAtChange(state: MapState): boolean {
  return isSameCamera(state.flight === 0 ? state.camera : state.destination, changeCamera(state));
}

/* ---- drawing ---- */

function requestDraw(state: MapState): void {
  // A flight draws every frame anyway.
  if (state.drawRequested || state.flight !== 0) return;
  state.drawRequested = true;
  requestAnimationFrame(() => {
    state.drawRequested = false;
    if (state.flight === 0) draw(state);
  });
}

function draw(state: MapState): void {
  if (state.width === 0) return;
  const scene: Scene = {
    root: state.root,
    focus: state.focus,
    selected: state.selected,
    hovered: state.hovered,
    camera: state.camera,
    look: state.look,
    matches: state.matches,
    width: state.width,
    height: state.height,
    pixelRatio: window.devicePixelRatio || 1,
    isMoving: state.flight !== 0,
    avoid: state.callbacks.avoid(),
    hasLabels: true,
  };
  drawMap(state.context, scene);
}

/** A window of another size gets a map of another shape. The reader stays in the same place on it. */
function resize(state: MapState, stage: HTMLElement): void {
  const { width, height } = stage.getBoundingClientRect();
  if (width === 0 || height === 0) return;
  const pixelRatio = window.devicePixelRatio || 1;
  const backingWidth = Math.round(width * pixelRatio);
  const backingHeight = Math.round(height * pixelRatio);
  const isFirst = state.width === 0;
  if (!isFirst && width === state.width && height === state.height && state.canvas.width === backingWidth) return;
  const place = isFirst ? null : currentPlace(state);
  stopFlight(state);
  state.width = width;
  state.height = height;
  state.canvas.width = backingWidth;
  state.canvas.height = backingHeight;
  relayout(state, place);
}

/** Where the reader stays when the map is laid out again: over the change, or as seen from the area they are in. */
type Place = "change" | RelativeView | null;

function currentPlace(state: MapState): Place {
  return isAtChange(state) ? "change" : currentView(state);
}

function relayout(state: MapState, place: Place): void {
  if (state.width === 0) return;
  const size = mapSize(viewportOf(state));
  layOut(state.root, size.width, size.height);
  state.change = changeBounds(state.root);
  if (place === "change") {
    state.camera = changeCamera(state);
    state.focus = openingArea(state);
  } else {
    state.camera = place === null ? fitted(state, state.focus) : cameraOf(place, state.focus, fitted(state, state.focus), viewportOf(state));
  }
  // At once: a canvas that was just resized is empty.
  draw(state);
}

/**
 * devicePixelRatio has no change event, but a resolution media query that
 * matches only the current ratio does. Moving the window to another screen
 * fires it without any resize, so the listener re-targets the new ratio.
 */
function watchPixelRatio(onChange: () => void): void {
  const query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
  query.addEventListener(
    "change",
    () => {
      onChange();
      watchPixelRatio(onChange);
    },
    { once: true },
  );
}

/* ---- the camera ---- */

function currentView(state: MapState): RelativeView | null {
  if (state.width === 0) return null;
  const fit = fitted(state, state.focus);
  if (isSameCamera(state.camera, fit)) return null;
  return relativeView(state.camera, state.focus, fit, viewportOf(state));
}

function stopFlight(state: MapState): void {
  if (state.flight === 0) return;
  cancelAnimationFrame(state.flight);
  state.flight = 0;
}

function prefersStillness(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function flyTo(state: MapState, target: Camera, onLanded: () => void): void {
  stopFlight(state);
  state.destination = target;
  const land = (): void => {
    state.flight = 0;
    state.camera = target;
    onLanded();
    draw(state);
    state.callbacks.onRest();
  };
  if (prefersStillness() || document.hidden || state.width === 0) {
    land();
    return;
  }
  const from = state.camera;
  const startedAt = performance.now();
  const viewport = viewportOf(state);
  const step = (): void => {
    const progress = Math.min(1, (performance.now() - startedAt) / FLIGHT_MS);
    if (progress === 1) {
      land();
      return;
    }
    state.camera = flightCamera(from, target, progress, viewport);
    draw(state);
    state.flight = requestAnimationFrame(step);
  };
  state.flight = requestAnimationFrame(step);
}

/** Moves the camera by hand, with no flight. */
function moveCamera(state: MapState, camera: Camera): void {
  stopFlight(state);
  state.camera = clampCamera(camera, viewportOf(state), state.camera);
}

/**
 * The reader is in whichever area fills most of the window, so zooming and
 * moving by hand go in and out as clicking does. (x, y) is what they zoomed on.
 */
function followCamera(state: MapState, x: number, y: number): void {
  const { camera } = state;
  const clear = clearPart(viewportOf(state));
  const mapX = x / camera.zoom + camera.x;
  const mapY = y / camera.zoom + camera.y;
  let area = state.root;
  while (!isHomeZoom(camera)) {
    const inside = areasOf(area).find((part) => part.file === null && contains(part, mapX, mapY));
    if (inside === undefined) break;
    const share = Math.max((inside.width * camera.zoom) / clear.width, (inside.height * camera.zoom) / clear.height);
    if (share < INSIDE_SHARE) break;
    area = inside;
  }
  if (area === state.focus) return;
  state.focus = area;
  state.selected = null;
  state.callbacks.onChange();
}

function followCenter(state: MapState): void {
  const clear = clearPart(viewportOf(state));
  followCamera(state, clear.x + clear.width / 2, clear.y + clear.height / 2);
}

function zoomBy(state: MapState, factor: number): void {
  const viewport = viewportOf(state);
  const clear = clearPart(viewport);
  const target = clampCamera(zoomAt(state.camera, factor, clear.x + clear.width / 2, clear.y + clear.height / 2), viewport, state.camera);
  flyTo(state, target, () => followCenter(state));
}

/* ---- going in and out, and choosing ---- */

function goTo(state: MapState, area: MapNode, selected: MapNode | null): void {
  assert(area.file === null, "a reader is in an area, not in a file");
  state.focus = area;
  state.selected = selected;
  state.hovered = null;
  // Areas link to the one around them once that has been opened.
  areasOf(area);
  flyTo(state, fitted(state, area), () => {});
  state.callbacks.onChange();
}

function goToChange(state: MapState): void {
  state.focus = openingArea(state);
  state.selected = null;
  state.hovered = null;
  flyTo(state, changeCamera(state), () => {});
  state.callbacks.onChange();
}

function goOut(state: MapState): void {
  if (state.selected !== null && state.focus !== state.root) {
    select(state, null);
    return;
  }
  const outer = state.focus.area;
  // The area the reader came out of stays marked, to go back into or on from.
  goTo(state, outer ?? state.root, outer === null ? null : state.focus);
}

function enter(state: MapState, node: MapNode): void {
  if (node.file === null) {
    goTo(state, node, null);
  } else if (node === state.selected) {
    state.callbacks.onOpenFile(node.file);
  } else {
    goTo(state, node.area ?? state.root, node);
  }
}

function select(state: MapState, node: MapNode | null): void {
  state.selected = node;
  state.hovered = null;
  requestDraw(state);
  state.callbacks.onChange();
}

function setHovered(state: MapState, node: MapNode | null): void {
  if (node === state.hovered) return;
  state.hovered = node;
  requestDraw(state);
}

/** The nearest tile in a direction: straight ahead counts for more than near but off to the side. */
function neighborOf(from: MapNode, candidates: readonly MapNode[], dx: number, dy: number): MapNode | null {
  let best: MapNode | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  const centerX = from.x + from.width / 2;
  const centerY = from.y + from.height / 2;
  for (const node of candidates) {
    if (node === from) continue;
    const gap = dx > 0 ? node.x - from.x - from.width : dx < 0 ? from.x - node.x - node.width : dy > 0 ? node.y - from.y - from.height : from.y - node.y - node.height;
    const depth = dx !== 0 ? Math.min(node.width, from.width) : Math.min(node.height, from.height);
    if (gap < -depth * 0.25) continue;
    const overlap =
      dx !== 0
        ? Math.min(node.y + node.height, from.y + from.height) - Math.max(node.y, from.y)
        : Math.min(node.x + node.width, from.x + from.width) - Math.max(node.x, from.x);
    const aside = dx !== 0 ? node.y + node.height / 2 - centerY : node.x + node.width / 2 - centerX;
    const score = Math.max(0, gap) + (overlap > 0 ? 0 : 20 - overlap * 4) + Math.abs(aside) * 0.3;
    if (score < bestScore) {
      bestScore = score;
      best = node;
    }
  }
  return best;
}

/** The arrow keys go from tile to tile, and past the edge of an area into the next one. */
function moveSelection(state: MapState, dx: number, dy: number): void {
  const { focus, selected, root } = state;
  if (selected === null && focus === root) {
    const pointedAt = state.hovered !== null && state.hovered.area === root ? state.hovered : null;
    select(state, pointedAt ?? areasOf(root)[0] ?? null);
    return;
  }
  if (selected !== null) {
    const next = neighborOf(selected, areasOf(focus), dx, dy);
    if (next !== null) {
      select(state, next);
      return;
    }
  }
  const outer = focus.area;
  if (outer === null) return;
  const next = neighborOf(focus, areasOf(outer), dx, dy);
  if (next === null) return;
  if (next.file !== null) {
    goTo(state, outer, next);
    return;
  }
  goTo(state, next, selected === null ? null : nearestTo(selected, areasOf(next)));
}

function nearestTo(from: MapNode, candidates: readonly MapNode[]): MapNode | null {
  let nearest: MapNode | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const node of candidates) {
    const distance = Math.hypot(node.x + node.width / 2 - from.x - from.width / 2, node.y + node.height / 2 - from.y - from.height / 2);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = node;
    }
  }
  return nearest;
}

function setFiles(state: MapState, size: SizeMode, isHidden: (file: MapFile) => boolean): void {
  const focusKey = nodeKey(state.focus);
  const selectedFile = state.selected?.file ?? null;
  const place = isAtChange(state) ? "change" : null;
  stopFlight(state);
  state.size = size;
  state.isHidden = isHidden;
  state.root = buildMapTree(state.files, size, isHidden);
  state.tileByFile = indexTiles(state.root);
  state.focus = findArea(state.root, focusKey);
  areasOf(state.focus);
  state.selected = null;
  state.hovered = null;
  relayout(state, place);
  const selected = selectedFile === null ? undefined : state.tileByFile.get(selectedFile);
  state.selected = selected !== undefined && selected.area === state.focus ? selected : null;
  requestDraw(state);
  state.callbacks.onChange();
}

function start(state: MapState, areaKey: string | null, filePath: string, view: RelativeView | null): void {
  state.focus = findArea(state.root, areaKey ?? "");
  areasOf(state.focus);
  relayout(state, areaKey === null ? "change" : view);
  state.selected = filePath === "" ? null : (areasOf(state.focus).find((area) => area.file !== null && area.path === filePath) ?? null);
  requestDraw(state);
  state.callbacks.onChange();
}

/* ---- the pointer ---- */

function contains(node: MapNode, x: number, y: number): boolean {
  return x >= node.x && y >= node.y && x < node.x + node.width && y < node.y + node.height;
}

/**
 * What a click at (x, y) means: a tile or an area of the one the reader is
 * in, or else of the ones around it.
 */
function hitTest(state: MapState, x: number, y: number): MapNode | null {
  const mapX = x / state.camera.zoom + state.camera.x;
  const mapY = y / state.camera.zoom + state.camera.y;
  const trail = areaTrail(state.focus);
  for (let area: MapNode | null = state.focus; area !== null; area = area.area) {
    if (area !== state.root && !contains(area, mapX, mapY)) continue;
    let best: MapNode | null = null;
    let bestDistance = HIT_SLOP_PX / state.camera.zoom;
    for (const node of areasOf(area)) {
      if (trail.includes(node)) continue;
      const distance = Math.hypot(Math.max(node.x - mapX, 0, mapX - node.x - node.width), Math.max(node.y - mapY, 0, mapY - node.y - node.height));
      if (distance < bestDistance) {
        bestDistance = distance;
        best = node;
      }
      if (distance === 0) break;
    }
    if (best !== null) return best;
  }
  return null;
}

interface Drag {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly camera: Camera;
  moved: boolean;
}

function pointOn(stage: HTMLElement, event: { readonly clientX: number; readonly clientY: number }): { readonly x: number; readonly y: number } {
  const box = stage.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}

const NOWHERE: MapPoint = { clientX: 0, clientY: 0 };

function attachPointer(stage: HTMLElement, state: MapState, view: MapView): void {
  const { callbacks } = state;
  let drag: Drag | null = null;
  const setCursor = (cursor: string): void => {
    if (stage.style.cursor !== cursor) stage.style.cursor = cursor;
  };
  const hover = (node: MapNode | null, point: MapPoint): void => {
    setHovered(state, node);
    callbacks.onHover(node, point);
  };
  const endDrag = (): void => {
    drag = null;
    setCursor("default");
  };
  const press = attachLongPress(stage, (point) => {
    const node = hitTest(state, point.offsetX, point.offsetY);
    endDrag();
    if (node !== null) callbacks.onMenu(node, point, true);
  });
  stage.addEventListener("pointerdown", (event) => {
    // A second finger turns the drag into a pinch; see attachGestures.
    if (event.button !== 0 || !event.isPrimary) {
      endDrag();
      return;
    }
    drag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, camera: state.camera, moved: false };
    stage.setPointerCapture(event.pointerId);
  });
  stage.addEventListener("lostpointercapture", endDrag);
  stage.addEventListener("pointercancel", endDrag);
  stage.addEventListener("pointermove", (event) => {
    // The button can come up where the page is not told of it.
    if (drag !== null && (event.buttons & 1) === 0) endDrag();
    if (drag !== null) {
      if (event.pointerId !== drag.pointerId) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) < DRAG_START_PX) return;
      drag.moved = true;
      setCursor("grabbing");
      hover(null, NOWHERE);
      const { camera } = drag;
      moveCamera(state, { zoom: camera.zoom, x: camera.x - dx / camera.zoom, y: camera.y - dy / camera.zoom });
      requestDraw(state);
      return;
    }
    if (event.pointerType === "touch") return;
    const { x, y } = pointOn(stage, event);
    const node = hitTest(state, x, y);
    setCursor(node === null ? "default" : "pointer");
    hover(node, event);
  });
  stage.addEventListener("pointerup", (event) => {
    const ended = drag;
    endDrag();
    if (isLongPressClick(press) || ended === null || event.pointerId !== ended.pointerId) return;
    if (ended.moved) {
      followCenter(state);
      requestDraw(state);
      callbacks.onRest();
      return;
    }
    const { x, y } = pointOn(stage, event);
    const node = hitTest(state, x, y);
    if (node === null) return;
    hover(null, NOWHERE);
    view.enter(node);
  });
  stage.addEventListener("pointerleave", () => {
    if (drag === null) hover(null, NOWHERE);
  });
  stage.addEventListener("contextmenu", (event) => {
    const { x, y } = pointOn(stage, event);
    // The menu key has no pointer: it means what is chosen. Ctrl and a click is a right click on macOS.
    const isFromKeyboard = event.button !== 2 && !event.ctrlKey && !longPressIsPending(event);
    const node = isFromKeyboard ? state.selected : hitTest(state, x, y);
    if (node === null) return;
    event.preventDefault();
    if (longPressOpenedMenu(press)) return;
    endDrag();
    hover(null, NOWHERE);
    if (!isFromKeyboard) {
      callbacks.onMenu(node, event, false);
      return;
    }
    const box = stage.getBoundingClientRect();
    const rect = view.rectOf(node);
    callbacks.onMenu(node, { clientX: box.left + Math.max(rect.x, 0) + 12, clientY: box.top + Math.max(rect.y, 0) + 12 }, false);
  });
}

/** Browsers that turn a long press into a contextmenu event say it came from a finger. */
function longPressIsPending(event: MouseEvent): boolean {
  return event instanceof PointerEvent && event.pointerType === "touch";
}

/* ---- the wheel, and pinching ---- */

function attachWheel(stage: HTMLElement, state: MapState): void {
  let restTimer = 0;
  stage.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? WHEEL_LINE_PX : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? state.height : 1;
      const { x, y } = pointOn(stage, event);
      // A pinch on a trackpad arrives as a wheel with Ctrl held.
      if (event.ctrlKey || event.metaKey) {
        const speed = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 0.03 : event.ctrlKey ? 0.01 : 0.0015;
        const step = Math.max(-WHEEL_ZOOM_STEP_MAX, Math.min(WHEEL_ZOOM_STEP_MAX, -event.deltaY * speed));
        moveCamera(state, zoomAt(state.camera, Math.exp(step), x, y));
        followCamera(state, x, y);
      } else {
        const isSideways = event.shiftKey && event.deltaX === 0;
        const dx = (isSideways ? event.deltaY : event.deltaX) * unit;
        const dy = (isSideways ? 0 : event.deltaY) * unit;
        const { camera } = state;
        moveCamera(state, { zoom: camera.zoom, x: camera.x + dx / camera.zoom, y: camera.y + dy / camera.zoom });
        followCenter(state);
      }
      setHovered(state, null);
      state.callbacks.onHover(null, NOWHERE);
      requestDraw(state);
      window.clearTimeout(restTimer);
      restTimer = window.setTimeout(state.callbacks.onRest, 200);
    },
    { passive: false },
  );
}

/** Safari's own events for a pinch on a trackpad; other browsers send a wheel event. */
interface GestureEvent extends UIEvent {
  readonly scale: number;
  readonly clientX: number;
  readonly clientY: number;
}

/** Pinching with two fingers on a touch screen, and on a trackpad in Safari. */
function attachGestures(stage: HTMLElement, state: MapState): void {
  const fingers = new Map<number, { x: number; y: number }>();
  let lastDistance = 0;
  const pinch = (): { distance: number; x: number; y: number } | null => {
    const [first, second] = [...fingers.values()];
    if (first === undefined || second === undefined) return null;
    return { distance: Math.hypot(first.x - second.x, first.y - second.y), x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
  };
  const zoomOn = (factor: number, x: number, y: number): void => {
    moveCamera(state, zoomAt(state.camera, factor, x, y));
    followCamera(state, x, y);
    requestDraw(state);
  };
  stage.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch") return;
    fingers.set(event.pointerId, pointOn(stage, event));
    lastDistance = pinch()?.distance ?? 0;
  });
  stage.addEventListener("pointermove", (event) => {
    if (!fingers.has(event.pointerId)) return;
    fingers.set(event.pointerId, pointOn(stage, event));
    const now = pinch();
    if (now === null || lastDistance === 0 || now.distance === 0) return;
    zoomOn(now.distance / lastDistance, now.x, now.y);
    lastDistance = now.distance;
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
    stage.addEventListener(type, (event) => {
      if (!fingers.delete(event.pointerId)) return;
      lastDistance = pinch()?.distance ?? 0;
      if (fingers.size === 0) state.callbacks.onRest();
    });
  }
  let lastScale = 1;
  const onGesture = (type: string, handle: (event: GestureEvent) => void): void => {
    stage.addEventListener(type, (event) => {
      event.preventDefault();
      handle(event as GestureEvent);
    });
  };
  onGesture("gesturestart", () => {
    lastScale = 1;
  });
  onGesture("gesturechange", (event) => {
    if (fingers.size > 0 || !(event.scale > 0)) return;
    const { x, y } = pointOn(stage, event);
    zoomOn(event.scale / lastScale, x, y);
    lastScale = event.scale;
  });
  onGesture("gestureend", () => state.callbacks.onRest());
}
