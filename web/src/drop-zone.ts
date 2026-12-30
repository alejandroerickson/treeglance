// A folder can be dropped anywhere on any page. A browser passes on its name
// and what is in it, but not where it is, so the server looks for it; that
// is the opening page's work, and other pages hand the folder over to it.
// The desktop app is told where it is, and also takes one from its menu.

import type { DroppedFolder } from "./api-local.ts";
import { appBridge } from "./app-bridge.ts";
import { append, element } from "./dom.ts";

/** dragover fires about every 50 ms while something is over the page, and nothing says that it left the window. */
const DRAG_GONE_MS = 250;
const FILE_MESSAGE_MS = 2200;
/** Enough names to tell folders apart. */
const ENTRIES_MAX = 200;
const HANDOVER_ITEM = "treeglance.dropped";

export function attachDropZone(host: HTMLElement, onDrop: (dropped: DroppedFolder) => void): void {
  const title = element("b", "drop-title");
  const detail = element("span", "drop-detail");
  const cover = append(element("div", "drop-cover"), append(element("div", "drop-text"), title, detail));
  cover.hidden = true;
  host.append(cover);
  let timer = 0;
  const show = (titleText: string, detailText: string, forMs: number): void => {
    title.textContent = titleText;
    detail.textContent = detailText;
    cover.hidden = false;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => (cover.hidden = true), forMs);
  };
  window.addEventListener("dragover", (event) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer !== null) event.dataTransfer.dropEffect = "copy";
    show("Drop the folder to see what changed in it", "Tree Glance only reads it. Nothing leaves this computer.", DRAG_GONE_MS);
  });
  window.addEventListener("drop", (event) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    // Only readable during the event itself.
    const entry = event.dataTransfer?.items[0]?.webkitGetAsEntry() ?? null;
    if (entry === null || !entry.isDirectory) {
      show("That is a file", "Drop the folder it is in.", FILE_MESSAGE_MS);
      return;
    }
    cover.hidden = true;
    const file = event.dataTransfer?.files[0];
    const path = appBridge !== null && file !== undefined ? appBridge.pathOf(file) : "";
    if (path !== "") {
      onDrop({ name: entry.name, entries: [], path });
      return;
    }
    void readEntries(entry as FileSystemDirectoryEntry).then((entries) => onDrop({ name: entry.name, entries }));
  });
  appBridge?.onOpenFolder((folder) => onDrop({ name: folder, entries: [], path: folder }));
}

function carriesFiles(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes("Files") === true;
}

/** The names in the folder; none when the browser does not say. */
async function readEntries(folder: FileSystemDirectoryEntry): Promise<string[]> {
  const reader = folder.createReader();
  const names: string[] = [];
  while (names.length < ENTRIES_MAX) {
    const batch = await new Promise<readonly FileSystemEntry[]>((resolve) => reader.readEntries(resolve, () => resolve([])));
    if (batch.length === 0) break;
    names.push(...batch.map((entry) => entry.name));
  }
  return names.slice(0, ENTRIES_MAX);
}

/** Leaves a dropped folder for the opening page to pick up. */
export function handOverDrop(dropped: DroppedFolder): void {
  try {
    window.sessionStorage.setItem(HANDOVER_ITEM, JSON.stringify(dropped));
  } catch {
    // Without storage, the opening page has the folder dropped on it again.
  }
}

export function takeHandedOverDrop(): DroppedFolder | null {
  try {
    const text = window.sessionStorage.getItem(HANDOVER_ITEM);
    window.sessionStorage.removeItem(HANDOVER_ITEM);
    return text === null ? null : (JSON.parse(text) as DroppedFolder);
  } catch {
    return null;
  }
}
