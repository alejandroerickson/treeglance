// The view of a change, written in the page's address, so that a link shows
// what its sender saw. Parsing is forgiving by design: unknown keys and
// invalid values are ignored, because links outlive data (a file type may be
// gone from the change) and people edit addresses by hand.

import type { RelativeView } from "./camera.ts";
import { CHANGED_KINDS, FileKind } from "./files.ts";
import { HIDDEN_MAX } from "./hidden.ts";
import { SizeMode } from "./map-tree.ts";

export const FileOrder = { mostChanged: "mostChanged", path: "path" } as const;
export type FileOrder = (typeof FileOrder)[keyof typeof FileOrder];

export interface ViewQuery {
  readonly size: SizeMode;
  readonly order: FileOrder;
  readonly find: string;
  readonly kinds: ReadonlySet<FileKind>;
  /** File extensions, as extensionOf gives them. */
  readonly types: ReadonlySet<string>;
  /** Names of what is hidden, as the link has them; see hidden.ts. */
  readonly hidden: ReadonlySet<string>;
  /** The area the reader is in, as nodeKey names it, "" for the whole repository; null for where the map opens. */
  readonly area: string | null;
  /** The path of the chosen file, "" for none. */
  readonly file: string;
  /** Where the camera is over the area, or null when it simply fills the window. */
  readonly view: RelativeView | null;
}

const PARAMETER = { size: "size", order: "sort", find: "find", kind: "kind", type: "type", hidden: "hidden", area: "in", file: "file", view: "at" } as const;

/** Written for the whole repository, whose own key is "". */
const WHOLE = "/";

/** Names from links made before the map had a camera. */
const OLD_AREA = "zoom";
const OLD_BYTES = "context";

export const FIND_LENGTH_MAX = 256;
const PATH_LENGTH_MAX = 4096;
const TYPES_MAX = 64;
const VIEW_PATTERN = /^(-?\d{1,3}(?:\.\d{1,5})?),(-?\d{1,3}(?:\.\d{1,5})?),(\d{1,4}(?:\.\d{1,4})?)$/;

/** `knownTypes` are the ones in this change; a filter for another could not be seen, nor taken off. */
export function parseViewQuery(search: string, knownTypes: ReadonlySet<string>, knownKinds: ReadonlySet<FileKind>): ViewQuery {
  const parameters = new URLSearchParams(search);
  const size = parameters.get(PARAMETER.size);
  const area = parameters.get(PARAMETER.area) ?? parameters.get(OLD_AREA);
  const view = parseView(parameters.get(PARAMETER.view));
  return {
    size: size === SizeMode.bytes || size === OLD_BYTES ? SizeMode.bytes : SizeMode.lines,
    order: parameters.get(PARAMETER.order) === FileOrder.path ? FileOrder.path : FileOrder.mostChanged,
    find: (parameters.get(PARAMETER.find) ?? "").slice(0, FIND_LENGTH_MAX),
    kinds: new Set(CHANGED_KINDS.filter((kind) => knownKinds.has(kind) && parameters.getAll(PARAMETER.kind).includes(kind))),
    types: new Set(parameters.getAll(PARAMETER.type).slice(0, TYPES_MAX).filter((type) => knownTypes.has(type))),
    hidden: new Set(parameters.getAll(PARAMETER.hidden).slice(0, HIDDEN_MAX).filter((name) => name !== "" && name.length <= PATH_LENGTH_MAX)),
    area: parseArea(area, view),
    file: parsePath(parameters.get(PARAMETER.file) ?? ""),
    view,
  };
}

function parseArea(text: string | null, view: RelativeView | null): string | null {
  const path = parsePath(text ?? "");
  // Where the camera is means something only in an area. Older links name none in the whole of what they show.
  return path !== "" || text === WHOLE || view !== null ? path : null;
}

/** "/docs/" and "docs" name the same folder. */
function parsePath(text: string): string {
  return text.length > PATH_LENGTH_MAX ? "" : text.replace(/^\/+|\/+$/g, "");
}

function parseView(text: string | null): RelativeView | null {
  const match = VIEW_PATTERN.exec(text ?? "");
  if (match === null) return null;
  const zoom = Number(match[3]);
  return zoom > 0 ? { x: Number(match[1]), y: Number(match[2]), zoom } : null;
}

/**
 * "" for the view a change opens with, otherwise "?..." with what differs
 * from it. `own` is what the page's address needs whatever the view is.
 */
export function serializeViewQuery(query: ViewQuery, own: URLSearchParams): string {
  const parameters = new URLSearchParams(own);
  if (query.size !== SizeMode.lines) parameters.set(PARAMETER.size, query.size);
  if (query.order !== FileOrder.mostChanged) parameters.set(PARAMETER.order, query.order);
  if (query.find !== "") parameters.set(PARAMETER.find, query.find);
  for (const kind of query.kinds) parameters.append(PARAMETER.kind, kind);
  for (const type of [...query.types].sort()) parameters.append(PARAMETER.type, type);
  if (query.area !== null) parameters.set(PARAMETER.area, query.area === "" ? WHOLE : query.area);
  if (query.file !== "") parameters.set(PARAMETER.file, query.file);
  if (query.view !== null) parameters.set(PARAMETER.view, serializeView(query.view));
  for (const name of [...query.hidden].slice(0, HIDDEN_MAX)) parameters.append(PARAMETER.hidden, name);
  // These are legal in a query string; leaving them unescaped keeps shared links readable.
  const text = parameters.toString().replace(/%2F/g, "/").replace(/%2C/g, ",").replace(/%7E/g, "~");
  return text === "" ? "" : `?${text}`;
}

function serializeView(view: RelativeView): string {
  const rounded = (value: number, digits: number): string => String(Number(value.toFixed(digits)));
  return `${rounded(view.x, 5)},${rounded(view.y, 5)},${rounded(view.zoom, 4)}`;
}
