// The way back from a map: where in the picker the reader last was, and the
// list they clicked in, so that the map can go to the rows above and below
// without the picker. It is kept for the tab, in sessionStorage; without
// storage the map goes back to the picker's first page and has no list.

import { HOME_PATH } from "./address.ts";

const PLACE_ITEM = "treeglance.picker";
const LIST_ITEM = "treeglance.list";
const FROM_ITEM = "treeglance.compare-from";
/** More than any list has; a guard against whatever else may be in storage. */
const LINKS_MAX = 1000;

/** The rows of the list that the reader clicked in, as the addresses they lead to. */
export interface ClickedList {
  /** The picker's address when it showed this list. */
  readonly address: string;
  readonly links: readonly string[];
  /** The row that was opened last, by a click or by stepping from a map. */
  readonly last: string;
  /** How far the picker was scrolled. */
  readonly scroll: number;
}

export interface ListStep {
  /** Counted from 0. */
  readonly index: number;
  readonly count: number;
  /** "" at an end of the list. */
  readonly previous: string;
  readonly next: string;
}

function read(item: string): string | null {
  try {
    return window.sessionStorage.getItem(item);
  } catch {
    return null;
  }
}

function write(item: string, text: string | null): void {
  try {
    if (text === null) window.sessionStorage.removeItem(item);
    else window.sessionStorage.setItem(item, text);
  } catch {
    // Without storage there is no way back to remember.
  }
}

/** An address of this server, and nothing that a link could run. */
function isOwnAddress(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//");
}

function isPickerAddress(value: unknown): value is string {
  return isOwnAddress(value) && (value === HOME_PATH || value.startsWith(`${HOME_PATH}?`));
}

/** The picker's address as the reader last had it. */
export function readPickerAddress(): string {
  const address = read(PLACE_ITEM);
  return isPickerAddress(address) ? address : HOME_PATH;
}

export function rememberPickerAddress(address: string): void {
  write(PLACE_ITEM, address);
}

export function readClickedList(): ClickedList | null {
  const text = read(LIST_ITEM);
  if (text === null) return null;
  try {
    return checkClickedList(JSON.parse(text));
  } catch {
    return null;
  }
}

/** What is in storage is only trusted as far as it is checked. Exported for its test. */
export function checkClickedList(json: unknown): ClickedList | null {
  if (typeof json !== "object" || json === null) return null;
  const { address, links, last, scroll } = json as Readonly<Record<string, unknown>>;
  if (!isPickerAddress(address) || !Array.isArray(links) || links.length > LINKS_MAX || !links.every(isOwnAddress)) return null;
  return { address, links, last: isOwnAddress(last) ? last : "", scroll: typeof scroll === "number" && Number.isFinite(scroll) ? Math.max(0, scroll) : 0 };
}

export function rememberClickedList(list: ClickedList): void {
  write(LIST_ITEM, JSON.stringify({ ...list, links: list.links.slice(0, LINKS_MAX) }));
}

/** Where `own` is among the rows of a list, or null when it is not one of them. */
export function stepIn(links: readonly string[], own: string): ListStep | null {
  const index = links.indexOf(own);
  if (index < 0) return null;
  return { index, count: links.length, previous: links[index - 1] ?? "", next: links[index + 1] ?? "" };
}

/** The map's place in the list its reader clicked in. It becomes the row that was opened last. */
export function readStep(own: string): ListStep | null {
  const list = readClickedList();
  const step = list === null ? null : stepIn(list.links, own);
  if (list !== null && step !== null && list.last !== own) rememberClickedList({ ...list, last: own });
  return step;
}

/** A map sends its reader to choose what to compare with, and Cancel brings them back to it. */
export function rememberCompareFrom(address: string): void {
  write(FROM_ITEM, address);
}

/** The map that sent the reader, once: "" when they did not come from one. */
export function takeCompareFrom(): string {
  const address = read(FROM_ITEM);
  write(FROM_ITEM, null);
  return isOwnAddress(address) ? address : "";
}
