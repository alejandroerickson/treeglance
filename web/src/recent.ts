// What was opened before, newest first, each with a small map of itself.

import { changeAddress, changeName } from "./address.ts";
import { forgetChange } from "./api-local.ts";
import type { RecentChange } from "./decode-local.ts";
import { append, button, element } from "./dom.ts";
import { filesOfTree } from "./files.ts";
import { formatAdditions, formatAgo, formatDeletions, plural } from "./format.ts";
import { icon } from "./icons.ts";
import type { Look } from "./look.ts";
import { shortSha } from "./picker-place.ts";
import { createThumbnail, drawThumbnail } from "./thumbnail.ts";

export const THUMBNAIL_WIDTH = 88;
export const THUMBNAIL_HEIGHT = 52;

/** How a folder gets here without its path being typed. */
/** `accountAddress` is where the reader's repositories on GitHub are listed, "" where the page has that way in already. */
export function showFolderHint(hint: HTMLElement, canChooseFolder: boolean, choose: () => void, accountAddress: string = ""): void {
  hint.replaceChildren("Or drop a folder anywhere on this page");
  if (canChooseFolder) {
    const chooseButton = button("text-button", "choose one");
    chooseButton.addEventListener("click", choose);
    hint.append(", or ", chooseButton);
  }
  hint.append(".");
  if (accountAddress === "") return;
  const account = element("a", "", "your repositories on GitHub");
  account.href = accountAddress;
  hint.append(" Or choose from ", account, ".");
}

/** The rows under `title`, which gets the focus when a row is taken off. `onOpen` hears which row the reader goes to. */
export function createRecentRows(recent: readonly RecentChange[], look: Look, title: HTMLElement, onOpen: (address: string) => void): HTMLElement {
  const rows = element("ul", "changes");
  rows.setAttribute("aria-labelledby", title.id);
  rows.append(...recent.map((change) => createRecentRow(change, look, title, onOpen)));
  return rows;
}

function createRecentRow(change: RecentChange, look: Look, title: HTMLElement, onOpen: (address: string) => void): HTMLElement {
  const { key } = change;
  const name = element("b", "change-name");
  if (key.kind === "folder") name.append(icon("folder"), element("span", "", change.place));
  else if (key.kind === "pullRequest") name.append(element("span", "", `${key.reference.owner}/${key.reference.repo} #${key.reference.number}`));
  // Two points of a repository are named in the title below; one commit only by its hash.
  else name.append(element("span", "", `${key.reference.owner}/${key.reference.repo}${key.reference.base === "" ? ` ${shortSha(key.reference.head)}` : ""}`));
  const counts = append(element("span", "change-counts"), append(element("span", ""), element("b", "", String(plural(change.changedFiles, "file", "files")))));
  if (change.additions > 0) counts.append(element("span", "add", formatAdditions(change.additions)));
  if (change.deletions > 0) counts.append(element("span", "del", formatDeletions(change.deletions)));
  const thumbnail = createThumbnail();
  const anchor = element("a", "change");
  anchor.href = changeAddress(key);
  anchor.addEventListener("click", () => onOpen(changeAddress(key)));
  append(
    anchor,
    thumbnail,
    append(element("span", "change-text"), name, element("span", "change-title", change.title)),
    append(element("span", "change-facts"), counts, element("span", "", `Opened ${formatAgo(change.openedAtMs, Date.now())}`)),
  );
  drawThumbnail(thumbnail, filesOfTree(change.preview), look, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT);
  const remove = button("button is-icon change-remove", "", `Take ${key.kind === "folder" ? change.place : changeName(key)} off this list`);
  remove.title = "Take it off this list";
  remove.append(icon("close"));
  const row = append(element("li", "change-row has-remove"), anchor, remove);
  remove.addEventListener("click", () => {
    void forgetChange(key).then((answer) => {
      if (answer.kind === "problem") return;
      const rows = row.parentElement;
      row.remove();
      if (rows?.childElementCount === 0) rows.parentElement?.replaceChildren();
      else title.focus();
    });
  });
  return row;
}
