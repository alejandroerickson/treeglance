// The panel over the map: what the change is, finding and filtering its
// files, the files themselves, and how the map looks. It draws what it is
// told and reports what the reader does; view.ts decides.

import { append, button, element } from "./dom.ts";
import { countExtensions, CHANGED_KINDS, FileKind, KIND_LABELS, type MapFile } from "./files.ts";
import type { FileList } from "./file-list.ts";
import { type Filters, isFiltering } from "./filters.ts";
import { formatAdditions, formatCount, formatDeletions, plural } from "./format.ts";
import { icon } from "./icons.ts";
import { type Look, PAIR_KEYS, type PairKey, PAIRS, type ThemeChoice } from "./look.ts";
import { SizeMode } from "./map-tree.ts";
import { FileOrder, FIND_LENGTH_MAX } from "./query.ts";
import { createSegmented } from "./segmented.ts";
import { kindTile } from "./small-tile.ts";

/** A sentence with the names in it that are told apart from the words. */
export type Words = ReadonlyArray<string | { readonly strong: string }>;

/** What is said about a change at the top. */
export interface ChangeFacts {
  /** "owner/repo #123" links to GitHub; a folder's name does not link anywhere. */
  readonly source: { readonly strong: string; readonly rest: string; readonly href: string };
  readonly title: string;
  readonly changedFiles: number;
  readonly additions: number;
  readonly deletions: number;
  /** What it is compared with. */
  readonly compared: Words;
  /** The picker, asking what to compare this with instead; "" where there is no picker. */
  readonly changeAddress: string;
  /** What a reader has to know to trust that they see all of it. */
  readonly notes: readonly string[];
}

/** The way back from the map, at the top of the panel. */
export interface WayBack {
  readonly address: string;
  /** Says where Back goes, and its key. */
  readonly title: string;
  /** The map's place in the list that the reader clicked in, when they came from one. `previous` and `next` are "" at the ends. */
  readonly step: { readonly index: number; readonly count: number; readonly previous: string; readonly next: string } | null;
}

export interface PanelActions {
  /** The reader goes to choose what to compare this with. */
  readonly onChangeCompared: () => void;
  readonly onFind: (text: string) => void;
  readonly onLeaveFind: () => void;
  readonly onToggleKind: (kind: FileKind) => void;
  readonly onToggleType: (type: string) => void;
  /** Pointing at a chip shows what it would do. */
  readonly onPreview: (filters: Partial<Filters> | null) => void;
  readonly onClearFilters: () => void;
  readonly onShowHidden: () => void;
  readonly onSize: (size: SizeMode) => void;
  readonly onOrder: (order: FileOrder) => void;
  readonly onPair: (pair: PairKey) => void;
  readonly onTheme: (theme: ThemeChoice) => void;
}

export interface PanelState {
  readonly filters: Filters;
  readonly size: SizeMode;
  readonly order: FileOrder;
  readonly pair: PairKey;
  readonly theme: ThemeChoice;
  readonly look: Look;
  /** How many changed files match, when something is looked for. */
  readonly matchCount: number;
  readonly hiddenCount: number;
}

export interface Panel {
  readonly root: HTMLElement;
  readonly show: (state: PanelState) => void;
  /** Over the list: the area the reader is in, "" for the whole repository. */
  readonly showArea: (name: string, title: string, count: number) => void;
  readonly focusFind: () => void;
}

/** This many types are shown, and one more when that is all of them. */
const TYPES_SHOWN = 5;

const KIND_HINTS: Readonly<Record<FileKind, string>> = {
  new: "New files are glossy",
  edited: "Greener: more lines added. Redder: more deleted. Gray: as much added as deleted. Stronger: more of the file changed.",
  deleted: "Deleted files are striped",
  moved: "Moved files have a dashed outline",
  untouched: "",
};

/** The first two lines name the reader's own colors. */
function kindHint(kind: FileKind, pair: PairKey): string {
  if (kind !== FileKind.edited) return KIND_HINTS[kind];
  const [added, deleted] = pair.split("-");
  if (added === "green") return KIND_HINTS.edited;
  return `More ${added}: more lines added. More ${deleted}: more deleted. Gray: as much added as deleted. Stronger: more of the file changed.`;
}

export function createPanel(facts: ChangeFacts, way: WayBack, changed: readonly MapFile[], list: FileList, actions: PanelActions): Panel {
  const root = element("aside", "panel glass");
  root.id = "panel";
  root.setAttribute("aria-label", "The change and its files");
  const hiddenLine = element("p", "panel-line");
  root.append(createHeader(facts, way, hiddenLine, actions.onChangeCompared));

  /* ---- finding ---- */
  const find = element("input", "field-input");
  find.type = "text";
  find.placeholder = "Find changed files";
  find.setAttribute("aria-label", "Find changed files");
  find.setAttribute("aria-keyshortcuts", "/");
  find.autocomplete = "off";
  find.spellcheck = false;
  find.maxLength = FIND_LENGTH_MAX;
  find.addEventListener("input", () => actions.onFind(find.value));
  find.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (find.value === "") actions.onLeaveFind();
    else actions.onFind("");
  });
  const field = element("label", "field");
  field.append(icon("search"), find, element("kbd", "", "/"));
  const kinds = createChips("Kind of change");
  const types = createChips("File type");
  const found = element("p", "panel-line");
  found.setAttribute("role", "status");
  root.append(append(element("div", "panel-filters"), field, kinds, types, found));

  const chips = new Map<string, HTMLButtonElement>();
  const addChip = (box: HTMLElement, key: string, label: string, count: number, only: Partial<Filters>, onToggle: () => void): HTMLButtonElement => {
    const chip = append(button("chip", label), element("span", "chip-count", formatCount(count))) as HTMLButtonElement;
    chip.addEventListener("click", onToggle);
    chip.addEventListener("pointerenter", (event) => {
      if (event.pointerType !== "touch") actions.onPreview(only);
    });
    chip.addEventListener("pointerleave", () => actions.onPreview(null));
    chips.set(key, chip);
    box.append(chip);
    return chip;
  };
  const kindChips: Array<readonly [FileKind, HTMLButtonElement]> = [];
  for (const kind of CHANGED_KINDS) {
    const count = changed.filter((file) => file.kind === kind).length;
    if (count > 0) kindChips.push([kind, addChip(kinds, `kind ${kind}`, KIND_LABELS[kind], count, { kinds: new Set([kind]) }, () => actions.onToggleKind(kind))]);
  }
  kinds.hidden = kindChips.length === 0;
  const extensions = countExtensions(changed);
  for (const { extension, count } of extensions) {
    addChip(types, `type ${extension}`, extension, count, { types: new Set([extension]) }, () => actions.onToggleType(extension));
  }
  // One type is no choice.
  types.hidden = extensions.length < 2;
  let areAllTypesShown = false;
  const moreTypes = button("chip is-plain", "");
  moreTypes.addEventListener("click", () => {
    areAllTypesShown = !areAllTypesShown;
    showTypes(shown?.filters.types ?? new Set());
  });
  types.append(moreTypes);
  const showTypes = (chosen: ReadonlySet<string>): void => {
    const cut = extensions.length <= TYPES_SHOWN + 1 ? extensions.length : TYPES_SHOWN;
    let left = 0;
    extensions.forEach(({ extension }, index) => {
      const isShown = areAllTypesShown || index < cut || chosen.has(extension);
      if (!isShown) left += 1;
      const chip = chips.get(`type ${extension}`);
      if (chip !== undefined) chip.hidden = !isShown;
    });
    moreTypes.hidden = extensions.length === cut;
    moreTypes.textContent = areAllTypesShown ? "Fewer" : `${formatCount(left)} more`;
    moreTypes.setAttribute("aria-expanded", String(areAllTypesShown));
  };

  /* ---- the files ---- */
  const areaName = element("b", "");
  const areaCount = element("span", "panel-area-count");
  const areaTitle = append(element("h2", "panel-area"), areaName, areaCount);
  const order = createSegmented<FileOrder>(
    "",
    "Order of the list",
    [
      { value: FileOrder.mostChanged, face: "Most changed", label: "" },
      { value: FileOrder.path, face: "By path", label: "" },
    ],
    actions.onOrder,
  );
  root.append(append(element("section", "panel-files"), append(element("div", "panel-files-bar"), areaTitle, order.root), list.root));

  /* ---- how it looks ---- */
  const size = createSegmented<SizeMode>(
    "",
    "Size tiles by",
    [
      { value: SizeMode.lines, face: "Lines changed", label: "" },
      { value: SizeMode.bytes, face: "File size", label: "" },
    ],
    actions.onSize,
  );
  const swatches = element("div", "swatches");
  swatches.setAttribute("role", "group");
  swatches.setAttribute("aria-label", "Colors");
  const theme = createSegmented<ThemeChoice>(
    "has-icons",
    "Theme",
    [
      { value: "dark", face: () => icon("moon"), label: "Dark" },
      { value: "light", face: () => icon("sun"), label: "Light" },
      { value: "auto", face: () => icon("auto"), label: "Same as this computer" },
    ],
    actions.onTheme,
  );
  const swatchButtons = PAIR_KEYS.map((pair) => {
    const swatch = button("swatch", "", PAIRS[pair].name);
    swatch.title = PAIRS[pair].name;
    append(swatch, element("span", ""), element("span", ""));
    swatch.addEventListener("click", () => actions.onPair(pair));
    swatches.append(swatch);
    return [pair, swatch] as const;
  });
  const sizeRow = append(element("div", "panel-foot-row"), element("span", "", "Size tiles by"), size.root);
  root.append(append(element("footer", "panel-foot"), sizeRow, append(element("div", "panel-foot-row"), swatches, theme.root)));

  let shown: PanelState | null = null;
  return {
    root,
    show: (state) => {
      const { filters, look } = state;
      if (find.value !== filters.find) find.value = filters.find;
      for (const [kind, chip] of kindChips) {
        chip.setAttribute("aria-pressed", String(filters.kinds.has(kind)));
        chip.title = kindHint(kind, state.pair);
        if (shown?.look === look) continue;
        chip.querySelector(".tile, .tile-strip")?.remove();
        chip.prepend(kindTile(look, kind));
      }
      for (const { extension } of extensions) chips.get(`type ${extension}`)?.setAttribute("aria-pressed", String(filters.types.has(extension)));
      const clear = button("text-button", "Clear");
      clear.addEventListener("click", actions.onClearFilters);
      found.hidden = !isFiltering(filters);
      const sentence = state.matchCount === 0 ? "No changed file matches" : `${formatCount(state.matchCount)} of ${plural(changed.length, "changed file matches", "changed files match")}`;
      if (!found.hidden) found.replaceChildren(element("span", "", sentence), clear);
      else found.replaceChildren();
      hiddenLine.hidden = state.hiddenCount === 0;
      if (!hiddenLine.hidden) {
        const again = button("text-button", state.hiddenCount === 1 ? "Show it" : "Show them");
        again.addEventListener("click", actions.onShowHidden);
        hiddenLine.replaceChildren(element("span", "", `${plural(state.hiddenCount, "file is", "files are")} hidden`), again);
      }
      order.show(state.order);
      size.show(state.size);
      theme.show(state.theme);
      for (const [pair, swatch] of swatchButtons) {
        swatch.setAttribute("aria-pressed", String(pair === state.pair));
        const colors = PAIRS[pair][look.theme];
        // CSSOM, not a style attribute: the CSP forbids inline styles but allows this.
        const [added, deleted] = swatch.querySelectorAll("span");
        added?.style.setProperty("background-color", colors.add);
        deleted?.style.setProperty("background-color", colors.del);
      }
      shown = state;
      showTypes(filters.types);
    },
    showArea: (name, title, count) => {
      areaName.textContent = name === "" ? "Changed files" : name;
      areaCount.textContent = name === "" ? "" : formatCount(count);
      areaTitle.title = title;
    },
    focusFind: () => {
      find.focus();
      find.select();
    },
  };
}

function createChips(name: string): HTMLElement {
  const box = element("div", "chips");
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", name);
  return box;
}

/** One step along the list: a link, or at the list's end a button that does nothing. */
function createStepLink(iconName: "up" | "down", address: string, label: string, key: string): HTMLElement {
  const step = address === "" ? button("button is-icon", "", label) : element("a", "button is-icon");
  if (step instanceof HTMLAnchorElement) {
    step.href = address;
    step.setAttribute("aria-label", label);
  } else {
    step.disabled = true;
  }
  step.title = `${label} (${key})`;
  step.setAttribute("aria-keyshortcuts", key);
  step.append(icon(iconName));
  return step;
}

function createWayBack(way: WayBack): HTMLElement {
  const back = element("a", "way-back");
  back.href = way.address;
  back.title = way.title;
  back.setAttribute("aria-keyshortcuts", "O");
  back.append(icon("back"), element("span", "", "Back"));
  const row = append(element("nav", "way"), back);
  row.setAttribute("aria-label", "Other changes");
  const { step } = way;
  if (step === null) return row;
  row.append(
    append(
      element("div", "way-step"),
      createStepLink("up", step.previous, "The one above in the list", "K"),
      element("span", "", `${formatCount(step.index + 1)} of ${formatCount(step.count)}`),
      createStepLink("down", step.next, "The next one in the list", "J"),
    ),
  );
  return row;
}

function createHeader(facts: ChangeFacts, way: WayBack, hiddenLine: HTMLElement, onChangeCompared: () => void): HTMLElement {
  const { strong, rest, href } = facts.source;
  const source = href === "" ? element("span", "panel-source") : element("a", "panel-source");
  if (source instanceof HTMLAnchorElement) {
    source.href = href;
    source.target = "_blank";
    source.rel = "noopener noreferrer";
  }
  // A folder's name comes before where it is, a pull request's number after its repository.
  if (href === "") append(source, element("b", "", strong), ` ${rest}`);
  else if (strong === "") source.append(rest);
  else append(source, `${rest} `, element("b", "", strong));
  source.title = href === "" ? rest : "Open it on GitHub";
  const totals = append(element("p", "panel-line"), append(element("span", ""), element("b", "", formatCount(facts.changedFiles)), facts.changedFiles === 1 ? " changed file" : " changed files"));
  if (facts.additions > 0) totals.append(element("span", "add", formatAdditions(facts.additions)));
  if (facts.deletions > 0) totals.append(element("span", "del", formatDeletions(facts.deletions)));
  const compared = element("p", "panel-line panel-compared");
  compared.append(...facts.compared.map((part) => (typeof part === "string" ? part : element("b", "", part.strong))));
  if (facts.changeAddress !== "") {
    const change = element("a", "text-button", "Change");
    change.href = facts.changeAddress;
    change.title = "Compare it with something else";
    change.addEventListener("click", onChangeCompared);
    compared.append(" ", change);
  }
  hiddenLine.hidden = true;
  const title = element("h1", "panel-title", facts.title);
  // It is cut after two lines.
  title.title = facts.title;
  return append(
    element("header", "panel-head"),
    createWayBack(way),
    append(element("p", "panel-top"), source),
    title,
    totals,
    compared,
    ...facts.notes.map((note) => element("p", "panel-line", note)),
    hiddenLine,
  );
}
