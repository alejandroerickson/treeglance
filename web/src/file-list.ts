// The files of the area the reader is in, in the panel. It follows the
// camera: going into a folder lists that folder. Every file is listed; only
// the rows in view are built (virtual-rows.ts).
//
// The list is one Tab stop. The arrow keys move along the rows, each marking
// its tile on the map; Enter flies to a file, and Enter again opens it.

import { append, button, element } from "./dom.ts";
import type { MapFile } from "./files.ts";
import { changedLines } from "./files.ts";
import { formatAdditions, formatDeletions } from "./format.ts";
import { icon } from "./icons.ts";
import type { Look } from "./look.ts";
import { FileOrder } from "./query.ts";
import { smallTile } from "./small-tile.ts";
import { createVirtualRows, ensureVirtualRow, resetVirtualRows, virtualRowOf } from "./virtual-rows.ts";

export const ROW_HEIGHT = 26;

export interface FileListActions {
  /** The pointer or the keys are on a file's row, or on none. */
  readonly onPoint: (file: MapFile | null) => void;
  readonly onChoose: (file: MapFile) => void;
  readonly onMenu: (file: MapFile, point: { readonly clientX: number; readonly clientY: number }) => void;
  /** Escape. */
  readonly onLeave: () => void;
  /** The button in the chosen file's row, or null when it cannot be opened. */
  readonly createOpener: (file: MapFile) => HTMLElement | null;
}

export interface FileList {
  readonly root: HTMLElement;
  /** `folder` is the path of the area; rows only say what lies below it. `note` stands in for rows when there are none. */
  readonly show: (files: readonly MapFile[], folder: string, look: Look, note: string) => void;
  readonly select: (file: MapFile | null) => void;
}

export function sortFiles(files: readonly MapFile[], order: FileOrder): MapFile[] {
  const byPath = (a: MapFile, b: MapFile): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return [...files].sort(order === FileOrder.path ? byPath : (a, b) => changedLines(b) - changedLines(a) || byPath(a, b));
}

/** The folder part of a row: what is below `folder`, or all of it in the whole change. */
export function folderBelow(path: string, folder: string): string {
  const own = path.slice(0, Math.max(0, path.lastIndexOf("/")));
  if (folder === "" || own === "") return own;
  return own === folder ? "" : own.startsWith(`${folder}/`) ? own.slice(folder.length + 1) : own;
}

export function createFileList(actions: FileListActions): FileList {
  const root = element("div", "file-list");
  const rowsBox = element("ul", "file-rows");
  rowsBox.setAttribute("aria-label", "Files");
  const noteBox = element("p", "file-note");
  append(root, rowsBox, noteBox);
  let files: readonly MapFile[] = [];
  let folder = "";
  let look: Look | null = null;
  let selected: MapFile | null = null;
  /** The row that Tab goes to. */
  let active = 0;

  const rows = createVirtualRows(rowsBox, ROW_HEIGHT, (index) => {
    const file = files[index];
    const row = element("li", "file-row");
    if (file === undefined || look === null) return row;
    row.setAttribute("aria-setsize", String(files.length));
    row.setAttribute("aria-posinset", String(index + 1));
    const main = button("file-main", "");
    main.tabIndex = index === active ? 0 : -1;
    main.title = file.path;
    const counts = element("span", "counts");
    if (file.additions > 0) counts.append(element("span", "add", formatAdditions(file.additions)));
    if (file.deletions > 0) counts.append(element("span", "del", formatDeletions(file.deletions)));
    const below = folderBelow(file.path, folder);
    // The end of a path says more than its start, so that is what stays in view; the marks keep its slashes in order.
    append(main, smallTile(look, file), element("span", "file-name", file.name), element("span", "file-folder", below === "" ? "" : `‎${below}‎`), counts);
    row.append(main);
    if (file === selected) markSelected(row, file, true);
    return row;
  });

  const markSelected = (row: HTMLElement, file: MapFile, isSelected: boolean): void => {
    row.classList.toggle("is-selected", isSelected);
    const main = row.querySelector(".file-main");
    if (isSelected) main?.setAttribute("aria-current", "true");
    else main?.removeAttribute("aria-current");
    row.querySelector(".file-open")?.remove();
    const opener = isSelected ? actions.createOpener(file) : null;
    if (opener !== null) row.append(opener);
  };

  const setActive = (index: number): void => {
    rows.rows.get(active)?.querySelector<HTMLElement>(".file-main")?.setAttribute("tabindex", "-1");
    active = index;
    rows.pinned = index;
    ensureVirtualRow(rows, index).querySelector<HTMLElement>(".file-main")?.setAttribute("tabindex", "0");
  };

  const reveal = (index: number): void => {
    const top = index * ROW_HEIGHT;
    if (top < rowsBox.scrollTop) rowsBox.scrollTop = top;
    else if (top + ROW_HEIGHT > rowsBox.scrollTop + rowsBox.clientHeight) rowsBox.scrollTop = top + ROW_HEIGHT - rowsBox.clientHeight;
  };

  const fileAt = (target: EventTarget | null): MapFile | null => (target instanceof Node ? (files[virtualRowOf(rows, target)] ?? null) : null);

  rowsBox.addEventListener("pointerover", (event) => {
    if (event.pointerType !== "touch") actions.onPoint(fileAt(event.target));
  });
  rowsBox.addEventListener("pointerleave", () => actions.onPoint(null));
  rowsBox.addEventListener("click", (event) => {
    const file = event.target instanceof Element && event.target.closest(".file-main") !== null ? fileAt(event.target) : null;
    if (file === null) return;
    setActive(files.indexOf(file));
    actions.onChoose(file);
  });
  rowsBox.addEventListener("contextmenu", (event) => {
    const file = fileAt(event.target);
    if (file === null) return;
    event.preventDefault();
    const box = event.target instanceof Element ? event.target.getBoundingClientRect() : null;
    // The menu key has no pointer; the row it is on does as well.
    actions.onMenu(file, event.button === 2 || box === null ? event : { clientX: box.left + 24, clientY: box.bottom });
  });
  rowsBox.addEventListener("focusin", (event) => {
    if (event.target instanceof Element && event.target.matches(".file-main:focus-visible")) actions.onPoint(fileAt(event.target));
  });
  rowsBox.addEventListener("focusout", () => actions.onPoint(null));
  rowsBox.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      actions.onLeave();
      return;
    }
    const target = rowKeyTarget(event.key, active, files.length, Math.max(1, Math.floor(rowsBox.clientHeight / ROW_HEIGHT) - 1));
    if (target < 0) return;
    event.preventDefault();
    event.stopPropagation();
    setActive(target);
    reveal(target);
    ensureVirtualRow(rows, target).querySelector<HTMLElement>(".file-main")?.focus({ preventScroll: true });
  });

  return {
    root,
    show: (nextFiles, nextFolder, nextLook, note) => {
      const hadFocus = rowsBox.contains(document.activeElement);
      files = nextFiles;
      folder = nextFolder;
      look = nextLook;
      noteBox.textContent = note;
      noteBox.hidden = files.length > 0;
      rowsBox.hidden = files.length === 0;
      rowsBox.scrollTop = 0;
      active = Math.max(0, selected === null ? 0 : files.indexOf(selected));
      resetVirtualRows(rows, files.length);
      if (files.length === 0) return;
      setActive(active);
      if (selected !== null && files[active] === selected) reveal(active);
      if (hadFocus) ensureVirtualRow(rows, active).querySelector<HTMLElement>(".file-main")?.focus({ preventScroll: true });
    },
    select: (file) => {
      if (file === selected) return;
      const previous = selected;
      selected = file;
      for (const [index, row] of rows.rows) {
        const current = files[index];
        if (current !== undefined && (current === previous || current === file)) markSelected(row, current, current === file);
      }
      const index = file === null ? -1 : files.indexOf(file);
      if (index < 0) return;
      setActive(index);
      reveal(index);
    },
  };
}

/** The row that `key` moves to from row `active`, or -1 for keys the list leaves alone. */
export function rowKeyTarget(key: string, active: number, count: number, page: number): number {
  if (count === 0) return -1;
  const last = count - 1;
  switch (key) {
    case "ArrowDown":
      return Math.min(last, active + 1);
    case "ArrowUp":
      return Math.max(0, active - 1);
    case "PageDown":
      return Math.min(last, active + page);
    case "PageUp":
      return Math.max(0, active - page);
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return -1;
  }
}

/** The button in a chosen row: a link for what is on GitHub, so that it can be opened in the background too. */
export function createOpenLink(href: string): HTMLElement {
  const anchor = element("a", "file-open");
  anchor.href = href;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  anchor.title = "Open this file's diff on GitHub";
  anchor.append(icon("open"), "Diff");
  return anchor;
}

export function createOpenButton(onOpen: () => void): HTMLElement {
  const opener = button("file-open", "");
  opener.title = "Open this file in your editor";
  opener.append(icon("open"), "Open");
  opener.addEventListener("click", onOpen);
  return opener;
}
