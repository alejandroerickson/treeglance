// The page with the map: it holds what the reader chose, and connects the
// map, the panel over it and the page's address. The map (map.ts) knows only
// where the camera is; everything it is told comes from here.

import { changeAddress, HOME_PATH, ownParameters } from "./address.ts";
import { openInEditor } from "./api-local.ts";
import type { Rect } from "./camera.ts";
import { closeContextMenu, type ContextMenuItem, createContextMenu, openContextMenu } from "./context-menu.ts";
import type { ChangeKey } from "./decode-local.ts";
import type { TreemapData } from "./decode.ts";
import { fileDiffUrl, fileUrl, pullRequestDiffsUrl } from "./diff.ts";
import { append, button, element } from "./dom.ts";
import { attachDropZone, handOverDrop } from "./drop-zone.ts";
import { createFileList, createOpenButton, createOpenLink, type FileList, sortFiles } from "./file-list.ts";
import { extensionOf, FileKind, filesOfTree, isChanged, LeafKind, type MapFile } from "./files.ts";
import { type Filters, isFiltering, matchFiles, NO_FILTERS } from "./filters.ts";
import { type Controls, createControls, createPanelToggle, createPill, type PanelToggle, type Pill } from "./floating.ts";
import { formatCount, plural } from "./format.ts";
import { HIDDEN_MAX, hiddenName, isHiddenBy, knownHiddenNames } from "./hidden.ts";
import { applyLook, type Look, type PairKey, resolveLook, type ThemeChoice } from "./look.ts";
import { countMatches } from "./map-draw.ts";
import { areaTrail, eachFile, type MapNode, nodeKey, SizeMode } from "./map-tree.ts";
import { createMap, type MapPoint, type MapView, ZOOM_STEP } from "./map.ts";
import type { Mode } from "./opening.ts";
import { createPanel, type Panel, type WayBack } from "./panel.ts";
import { currentPlatform, isApplePlatform } from "./platform.ts";
import { readPair, readThemeChoice, savePair, saveThemeChoice, tellApp, themeOf, watchComputerTheme } from "./preferences.ts";
import { type FileOrder, parseViewQuery, serializeViewQuery } from "./query.ts";
import type { RepositoryName } from "./route.ts";
import { describeChange } from "./summary.ts";
import { createToast, hideToast, runToastAction, showToast, type Toast, ToastTone } from "./toast.ts";
import { createTooltip, describeFile, describeFolder, nodeTitle, type Tooltip } from "./tooltip.ts";
import { readPickerAddress, readStep, rememberCompareFrom } from "./way-back.ts";

/** The panel's width and the gaps on both sides of it. */
const PANEL_COVER_PX = 332;
/** In a narrower window the panel would leave too little of the map, so it starts closed. */
const NARROW_WIDTH_PX = 900;
/** Browsers allow about 100 changes of the address in half a minute. */
const ADDRESS_DELAY_MS = 350;
const LABELS_KEEP_CLEAR_PX = 4;

interface View {
  readonly key: ChangeKey;
  readonly mode: Mode;
  /** Where the change is on GitHub; null for a folder, whose files open in the reader's editor. */
  readonly onGitHub: OnGitHub | null;
  readonly way: WayBack;
  readonly files: readonly MapFile[];
  readonly map: MapView;
  readonly panel: Panel;
  readonly list: FileList;
  readonly pill: Pill;
  readonly controls: Controls;
  readonly toggle: PanelToggle;
  readonly tooltip: Tooltip;
  readonly toast: Toast;
  readonly menu: ReturnType<typeof createContextMenu>;
  readonly announcer: HTMLElement;
  readonly empty: HTMLElement;
  filters: Filters;
  /** What the chip under the pointer would do, while nothing else is looked for. */
  preview: Partial<Filters> | null;
  matches: Uint8Array | null;
  size: SizeMode;
  order: FileOrder;
  hidden: ReadonlySet<string>;
  theme: ThemeChoice;
  pair: PairKey;
  look: Look;
  isPanelClosed: boolean;
  /** Where the where-you-are pill is, which area labels keep clear of. */
  pillBox: Rect | null;
  /** What the list shows, so that it is only built again for something else. */
  listKey: string;
  /** Only changes made with the keys or by touch show the tooltip; a mouse shows it by pointing. */
  lastInput: "mouse" | "touch" | "keys";
  addressTimer: number;
}

interface OnGitHub {
  readonly repository: RepositoryName;
  /** The commit that the files are shown as of. */
  readonly headSha: string;
  /** The page that lists the change's diffs, each at an anchor of its own. */
  readonly diffsUrl: string;
}

function onGitHubOf(data: TreemapData): OnGitHub | null {
  if (data.kind === "pullRequest") return { repository: data.pullRequest, headSha: data.pullRequest.headSha, diffsUrl: pullRequestDiffsUrl(data.pullRequest) };
  return data.kind === "comparison" ? { repository: data.comparison, headSha: data.comparison.headSha, diffsUrl: data.comparison.url } : null;
}

/** The website has no picker: its way back is to the page where a link is pasted, and it has no lists. */
function wayBackOf(key: ChangeKey, mode: Mode): WayBack {
  if (mode !== "local") return { address: HOME_PATH, title: "Open another change (O)", step: null };
  return { address: readPickerAddress(), title: "Back to the picker (O)", step: readStep(changeAddress(key)) };
}

export function mountView(root: HTMLElement, data: TreemapData, key: ChangeKey, mode: Mode): void {
  const files = filesOfTree(data.tree);
  const changed = files.filter(isChanged);
  const query = parseViewQuery(window.location.search, new Set(changed.map(extensionOf)), new Set(changed.map((file) => file.kind)));
  const facts = describeChange(data, { hasPicker: mode === "local", isOneCommit: key.kind === "comparison" && key.reference.base === "" });
  const way = wayBackOf(key, mode);
  document.title = `${facts.pageTitle} · Tree Glance`;

  const theme = readThemeChoice();
  const pair = readPair();
  const look = resolveLook(themeOf(theme), pair);
  applyLook(document.documentElement, look);

  // The parts call back only once there is a view: nothing happens before the reader does something.
  let view: View | null = null;
  const withView = (use: (view: View) => void): void => {
    if (view !== null) use(view);
  };

  const page = element("div", "map-page");
  const stage = element("div", "stage");
  stage.tabIndex = 0;
  stage.setAttribute("role", "application");
  stage.setAttribute("aria-label", "Map of the repository with the changed files in it. Arrow keys move between folders and files, Enter goes in, Escape goes out.");
  page.append(stage);
  root.replaceChildren(page);
  // Before the parts are built: the map needs the size of the window it fills.
  const map = createMap(stage, files, query.size, look, {
    cover: (width) => coverOf(width, view?.isPanelClosed === true),
    avoid: () => (view?.pillBox == null ? [] : [view.pillBox]),
    onChange: () => withView(showPlace),
    onRest: () => withView(rest),
    onHover: (node, point) => withView((current) => showHover(current, node, point)),
    onOpenFile: (file) => withView((current) => openFile(current, file)),
    onMenu: (node, point, byTouch) => withView((current) => openMenu(current, node, point, byTouch)),
  });
  const list = createFileList({
    onPoint: (file) => map.pointAt(file),
    onChoose: (file) => withView((current) => chooseFile(current, file)),
    onMenu: (file, point) => withView((current) => openFileMenu(current, file, point)),
    onLeave: () => stage.focus(),
    createOpener: (file) => (view === null ? null : createOpener(view, file)),
  });
  const panel = createPanel(facts, way, changed, list, {
    // Cancel there comes back to this map as it is now.
    onChangeCompared: () => rememberCompareFrom(window.location.pathname + window.location.search),
    onFind: (find) => withView((current) => setFilters(current, { ...current.filters, find })),
    onLeaveFind: () => stage.focus(),
    onToggleKind: (kind) => withView((current) => setFilters(current, { ...current.filters, kinds: toggled(current.filters.kinds, kind) })),
    onToggleType: (type) => withView((current) => setFilters(current, { ...current.filters, types: toggled(current.filters.types, type) })),
    onPreview: (preview) => withView((current) => showPreview(current, preview)),
    onClearFilters: () => withView(clearFilters),
    onShowHidden: () => withView((current) => setHidden(current, new Set())),
    onSize: (size) => withView((current) => setSize(current, size)),
    onOrder: (order) => withView((current) => setOrder(current, order)),
    onPair: (next) => withView((current) => setLook(current, current.theme, next)),
    onTheme: (next) => withView((current) => setLook(current, next, current.pair)),
  });
  const pill = createPill(() => map.goOut());
  const controls = createControls(
    { onZoomOut: () => map.zoomBy(1 / ZOOM_STEP), onZoomIn: () => map.zoomBy(ZOOM_STEP), onHome: () => map.goHome() },
    isApplePlatform(currentPlatform()),
    mode === "local",
  );
  const toggle = createPanelToggle(panel.root.id, () => withView((current) => setPanelClosed(current, !current.isPanelClosed)));
  const tooltip = createTooltip();
  const toast = createToast();
  const menu = createContextMenu();
  const announcer = element("p", "visually-hidden");
  announcer.setAttribute("role", "status");
  const empty = element("div", "map-empty");
  append(page, empty, pill.root, controls.root, toggle.root, panel.root, controls.keys, tooltip.root, toast.root, announcer, menu.root);

  const created: View = {
    key,
    mode,
    onGitHub: onGitHubOf(data),
    way,
    files,
    map,
    panel,
    list,
    pill,
    controls,
    toggle,
    tooltip,
    toast,
    menu,
    announcer,
    empty,
    filters: { find: query.find, kinds: query.kinds, types: query.types },
    preview: null,
    matches: null,
    size: query.size,
    order: query.order,
    hidden: knownHiddenNames(query.hidden, files),
    theme,
    pair,
    look,
    isPanelClosed: window.innerWidth < NARROW_WIDTH_PX,
    pillBox: null,
    listKey: "",
    lastInput: "mouse",
    addressTimer: 0,
  };
  view = created;
  if (created.hidden.size > 0) map.setFiles(query.size, (file) => isHiddenBy(created.hidden, file));
  created.matches = matchFiles(files, created.filters);
  map.setMatches(created.matches);
  map.start(query.area, query.file, query.view);
  showEmpty(created, data);
  setPanelClosed(created, created.isPanelClosed);
  showPanel(created);
  attachKeys(created);
  watchComputerTheme(() => setLook(created, created.theme, created.pair));
  window.addEventListener("resize", () => measurePill(created));
  if (mode === "local") {
    attachDropZone(page, (dropped) => {
      handOverDrop(dropped);
      window.location.assign("/");
    });
  }
  stage.focus({ preventScroll: true });
}

/** In a narrow window the panel covers nearly all of the map, so the camera does not make room for it. */
function coverOf(width: number, isPanelClosed: boolean): number {
  return isPanelClosed || width < NARROW_WIDTH_PX ? 0 : PANEL_COVER_PX;
}

function toggled<Item>(items: ReadonlySet<Item>, item: Item): ReadonlySet<Item> {
  const next = new Set(items);
  if (!next.delete(item)) next.add(item);
  return next;
}

/* ---- the address ---- */

function saveAddress(view: View): void {
  window.clearTimeout(view.addressTimer);
  view.addressTimer = window.setTimeout(() => {
    const { map, filters } = view;
    const query = serializeViewQuery(
      {
        ...filters,
        find: filters.find.trim(),
        size: view.size,
        order: view.order,
        hidden: view.hidden,
        area: map.isAtChange ? null : nodeKey(map.focus),
        file: map.selected?.file?.path ?? "",
        view: map.isAtChange ? null : map.view(),
      },
      ownParameters(view.key),
    );
    window.history.replaceState(window.history.state, "", window.location.pathname + query);
  }, ADDRESS_DELAY_MS);
}

/* ---- where the reader is ---- */

/** The reader went somewhere, or chose something. */
function showPlace(view: View): void {
  const { map } = view;
  view.tooltip.hide();
  view.controls.showHome(map.isAtChange);
  showFocus(view);
  const trail = areaTrail(map.focus);
  view.pill.show(trail.map((area, index) => ({ name: crumbName(area, trail[index - 1] ?? null), go: () => map.goTo(area) })));
  measurePill(view);
  // First, so that a list of other files opens on the chosen one.
  view.list.select(map.selected?.file ?? null);
  showList(view);
  announce(view);
  saveAddress(view);
}

function crumbName(area: MapNode, outer: MapNode | null): string {
  if (outer === null) return "Whole repository";
  if (area.group !== null) return area.name;
  return outer.path !== "" && area.path.startsWith(`${outer.path}/`) ? area.path.slice(outer.path.length + 1) : area.path;
}

function measurePill(view: View): void {
  const { root } = view.pill;
  const box = root.hidden ? null : root.getBoundingClientRect();
  view.pillBox =
    box === null
      ? null
      : {
          x: box.left - LABELS_KEEP_CLEAR_PX,
          y: box.top - LABELS_KEEP_CLEAR_PX,
          width: box.width + 2 * LABELS_KEEP_CLEAR_PX,
          height: box.height + 2 * LABELS_KEEP_CLEAR_PX,
        };
  view.map.redraw();
}

/** The camera came to rest. */
function rest(view: View): void {
  view.controls.showHome(view.map.isAtChange);
  saveAddress(view);
  describeSelected(view);
}

/** Without a mouse nothing points at the chosen file, so its tooltip comes by itself. */
function describeSelected(view: View): void {
  const { selected } = view.map;
  if (view.lastInput === "mouse" || selected === null || selected.file === null || view.map.isFlying) return;
  const tile = view.map.rectOf(selected);
  // Not for a tile under the panel, whose row says the same.
  if (view.panel.root.contains(document.activeElement) || tile.x + tile.width > panelLeft(view)) return;
  showTooltip(view, selected, { x: tile.x + 20, y: tile.y + tile.height / 2 });
}

/** Where the panel begins, past which nothing is seen of the map. */
function panelLeft(view: View): number {
  return view.isPanelClosed ? Number.POSITIVE_INFINITY : view.panel.root.getBoundingClientRect().left;
}

/** What a screen reader hears when the reader goes in, out or along. */
function announce(view: View): void {
  const { selected, focus } = view.map;
  const node = selected ?? focus;
  const what = node.file === null ? describeFolder(node) : describeFile(node.file);
  const lines = `${plural(node.additions, "line", "lines")} added, ${formatCount(node.deletions)} deleted`;
  const text = `${selected === null ? "In " : ""}${nodeTitle(node)}: ${what}, ${lines}`;
  if (view.announcer.textContent !== text) view.announcer.textContent = text;
}

/* ---- pointing at a tile ---- */

function showHover(view: View, node: MapNode | null, point: MapPoint): void {
  if (node === null || node === view.map.focus || view.menu.isOpen) {
    view.tooltip.hide();
    return;
  }
  showTooltip(view, node, { x: point.clientX, y: point.clientY });
}

function showTooltip(view: View, node: MapNode, pointer: { readonly x: number; readonly y: number }): void {
  // In a narrow window there is no room beside the panel.
  const widthMax = window.innerWidth < NARROW_WIDTH_PX ? window.innerWidth : panelLeft(view);
  view.tooltip.show(node, view.map.rectOf(node), pointer, view.look, view.size === SizeMode.bytes, nextClick(view, node), widthMax);
}

/** What another click does; "" when it does nothing. */
function nextClick(view: View, node: MapNode): string {
  const { file } = node;
  if (file === null) return "Click to go in";
  if (node !== view.map.selected) return "Click to select";
  if (!canOpen(view, file)) return "";
  const act = { mouse: "Another click", touch: "Another tap", keys: "Enter" }[view.lastInput];
  return `${act} opens ${view.key.kind === "folder" ? "it in your editor" : isChanged(file) ? "its diff on GitHub" : "it on GitHub"}`;
}

/* ---- opening a file ---- */

function canOpen(view: View, file: MapFile): boolean {
  return file.leaf === LeafKind.file && (view.onGitHub !== null || file.kind !== FileKind.deleted);
}

function openFile(view: View, file: MapFile): void {
  if (view.onGitHub !== null) {
    if (file.leaf !== LeafKind.file) return;
    const { repository, headSha, diffsUrl } = view.onGitHub;
    window.open(isChanged(file) ? fileDiffUrl(diffsUrl, file.path) : fileUrl(repository, headSha, file.path), "_blank", "noopener");
    return;
  }
  if (view.key.kind !== "folder") return;
  if (file.kind === FileKind.deleted) {
    showToast(view.toast, { text: "Deleted, so there is nothing to open:", path: file.path, tone: ToastTone.info, action: null });
    return;
  }
  if (file.leaf !== LeafKind.file) return;
  void openInEditor(view.key.folder, file.path).then((answer) => {
    if (answer.kind === "done") return;
    const { message, advice } = answer.problem;
    showToast(view.toast, { text: `${message} ${advice.replaceAll("`", "")}`.trim(), path: "", tone: ToastTone.error, action: null });
  });
}

function createOpener(view: View, file: MapFile): HTMLElement | null {
  if (!canOpen(view, file)) return null;
  return view.onGitHub !== null ? createOpenLink(fileDiffUrl(view.onGitHub.diffsUrl, file.path)) : createOpenButton(() => openFile(view, file));
}

/** A row does what its tile does: the first time it goes there, and then it opens. */
function chooseFile(view: View, file: MapFile): void {
  if (view.map.selected?.file === file) openFile(view, file);
  else view.map.reveal(file);
}

/* ---- the menu of a tile or a row ---- */

function openMenu(view: View, node: MapNode, point: MapPoint, byTouch: boolean): void {
  const items: ContextMenuItem[] = [];
  const { file } = node;
  if (file === null) items.push({ label: "Go in", shortcut: "Enter", run: () => view.map.goTo(node) });
  else if (canOpen(view, file)) items.push({ label: view.key.kind === "folder" ? "Open in your editor" : isChanged(file) ? "Open its diff on GitHub" : "Open on GitHub", shortcut: "", run: () => openFile(view, file) });
  items.push({ label: "Hide", shortcut: "H", run: () => hide(view, node) });
  if (node.path !== "") items.push({ label: "Copy path", shortcut: "", run: () => copyPath(view, node.path) });
  view.tooltip.hide();
  openContextMenu(view.menu, nodeTitle(node), items, { clientX: point.clientX, clientY: point.clientY, byTouch });
}

function openFileMenu(view: View, file: MapFile, point: MapPoint): void {
  const node = view.map.tileOf(file);
  if (node !== null) openMenu(view, node, point, false);
}

function copyPath(view: View, path: string): void {
  // Missing on a page that another computer opens without https.
  const clipboard: Clipboard | undefined = navigator.clipboard;
  const refused = (): void => showToast(view.toast, { text: "The browser did not allow copying:", path, tone: ToastTone.error, action: null });
  if (clipboard === undefined) {
    refused();
    return;
  }
  clipboard.writeText(path).then(() => showToast(view.toast, { text: "Copied", path, tone: ToastTone.info, action: null }), refused);
}

/* ---- hiding ---- */

function hide(view: View, node: MapNode): void {
  const name = hiddenName(node);
  if (name === "") return;
  if (view.hidden.size >= HIDDEN_MAX) {
    showToast(view.toast, { text: `Only ${HIDDEN_MAX} things can be hidden at a time.`, path: "", tone: ToastTone.error, action: null });
    return;
  }
  const before = view.hidden;
  setHidden(view, new Set([...before, name]));
  showToast(view.toast, { text: "Hidden:", path: nodeTitle(node), tone: ToastTone.info, action: { label: "Undo", run: () => setHidden(view, before) } });
}

function setHidden(view: View, hidden: ReadonlySet<string>): void {
  view.hidden = hidden;
  if (hidden.size === 0) hideToast(view.toast);
  layOutAgain(view);
}

/** The files, or what sizes them, are others now: the one time the map is laid out again. */
function layOutAgain(view: View): void {
  view.map.setFiles(view.size, (file) => isHiddenBy(view.hidden, file));
  view.empty.hidden = view.map.root.children.length > 0;
  showPanel(view);
}

function countHidden(view: View): number {
  if (view.hidden.size === 0) return 0;
  return view.files.reduce((sum, file) => sum + (isHiddenBy(view.hidden, file) ? file.files : 0), 0);
}

/* ---- finding ---- */

function setFilters(view: View, filters: Filters): void {
  view.filters = filters;
  view.preview = null;
  applyFilters(view);
  saveAddress(view);
}

function clearFilters(view: View): void {
  setFilters(view, NO_FILTERS);
  view.panel.focusFind();
}

/** Pointing at a chip only says what it would do when nothing else is on. */
function showPreview(view: View, preview: Partial<Filters> | null): void {
  const next = isFiltering(view.filters) ? null : preview;
  if (next === view.preview) return;
  view.preview = next;
  applyFilters(view);
}

function applyFilters(view: View): void {
  view.matches = matchFiles(view.files, view.preview === null ? view.filters : { ...NO_FILTERS, ...view.preview });
  view.map.setMatches(view.matches);
  view.listKey = "";
  showPanel(view);
}

/* ---- how it looks ---- */

function setSize(view: View, size: SizeMode): void {
  if (size === view.size) return;
  view.size = size;
  layOutAgain(view);
  saveAddress(view);
}

function setOrder(view: View, order: FileOrder): void {
  view.order = order;
  showPanel(view);
  saveAddress(view);
}

function setLook(view: View, theme: ThemeChoice, pair: PairKey): void {
  if (theme !== view.theme) saveThemeChoice(theme);
  if (pair !== view.pair) savePair(pair);
  view.theme = theme;
  view.pair = pair;
  view.look = resolveLook(themeOf(theme), pair);
  applyLook(document.documentElement, view.look);
  tellApp(view.look);
  view.map.setLook(view.look);
  view.listKey = "";
  showPanel(view);
}

/* ---- the panel ---- */

function showPanel(view: View): void {
  const { filters, matches } = view;
  const hiddenCount = countHidden(view);
  view.panel.show({
    filters,
    size: view.size,
    order: view.order,
    pair: view.pair,
    theme: view.theme,
    look: view.look,
    matchCount: matches === null ? 0 : matches.reduce((sum, match) => sum + match, 0),
    hiddenCount,
  });
  showToggle(view, hiddenCount);
  showList(view);
}

function showToggle(view: View, hiddenCount: number): void {
  const notes: string[] = [];
  if (isFiltering(view.filters)) notes.push("A search or filter is on");
  if (hiddenCount > 0) notes.push(`${plural(hiddenCount, "file is", "files are")} hidden`);
  view.toggle.show(view.isPanelClosed, notes);
}

/** The map does not hear about it: whatever floats over it never moves it. */
function setPanelClosed(view: View, isClosed: boolean): void {
  const { root } = view.panel;
  const hadFocus = root.contains(document.activeElement);
  view.isPanelClosed = isClosed;
  root.classList.toggle("is-closed", isClosed);
  // It covers less or more of the map now, so the change would fill another part of the window.
  view.controls.showHome(view.map.isAtChange);
  root.inert = isClosed;
  if (isClosed && hadFocus) view.toggle.root.focus();
  showToggle(view, countHidden(view));
}

/** The list follows the camera: it holds the files of the area the reader is in. */
function showList(view: View): void {
  const { map, matches } = view;
  const area = map.focus;
  const key = [nodeKey(area), view.order, view.size, [...view.hidden].join("\n")].join("\t");
  if (key === view.listKey) return;
  view.listKey = key;
  const all: MapFile[] = [];
  eachFile(area, (_, file) => {
    if (isChanged(file)) all.push(file);
  });
  const files = matches === null ? all : all.filter((file) => matches[file.index] === 1);
  const isHome = area === map.root;
  view.list.show(sortFiles(files, view.order), area.path, view.look, emptyListNote(isHome, matches !== null));
  const total = plural(all.length, "changed file", "changed files");
  const found = matches === null ? total : `${formatCount(countMatches(area, matches))} of ${total} match`;
  view.panel.showArea(isHome ? "" : area.group !== null ? area.name : lastNames(area.path), isHome ? found : `${nodeTitle(area)}: ${found}`, files.length);
}

function lastNames(path: string): string {
  return path.split("/").slice(-2).join("/");
}

/** Under the filters it says already that no file matches; here only that there may be some elsewhere. */
function emptyListNote(isHome: boolean, isSearching: boolean): string {
  if (!isSearching) return "Nothing changed here.";
  return isHome ? "" : "Nothing in this folder matches. Go out to look in the whole repository.";
}

/** A map with nothing on it says why. */
function showEmpty(view: View, data: TreemapData): void {
  const isAllHidden = view.files.some(isChanged);
  const message = element("p", "map-empty-text");
  if (isAllHidden) {
    const again = button("button", "Show everything");
    again.addEventListener("click", () => setHidden(view, new Set()));
    append(view.empty, append(message, element("b", "", "Every changed file is hidden.")), again);
  } else if (data.kind === "branch") {
    append(view.empty, append(message, element("b", "", "Nothing changed yet."), ` This folder is the same as ${data.branch.baseRef}: no commits of its own, and no edits.`));
  } else if (data.kind === "comparison") {
    append(view.empty, append(message, element("b", "", "No file differs between the two.")));
  } else {
    append(view.empty, append(message, element("b", "", "This pull request changes no files.")));
  }
  view.empty.hidden = view.map.root.children.length > 0;
}

/* ---- the keys ---- */

const ARROWS: Readonly<Record<string, readonly [dx: number, dy: number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/**
 * The map has the focus from the start, so that its keys work. That only
 * shows once the reader uses the keys, and not when a chosen file has its
 * own ring to say where they are.
 */
function showFocus(view: View): void {
  view.map.stage.classList.toggle("shows-focus", view.lastInput === "keys" && view.map.selected === null);
}

function setLastInput(view: View, input: View["lastInput"]): void {
  if (input === view.lastInput) return;
  view.lastInput = input;
  showFocus(view);
}

function attachKeys(view: View): void {
  const { map } = view;
  window.addEventListener("pointerdown", (event) => setLastInput(view, event.pointerType === "touch" ? "touch" : "mouse"), { capture: true });
  window.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerType !== "touch") setLastInput(view, "mouse");
    },
    { capture: true, passive: true },
  );
  window.addEventListener("keydown", () => setLastInput(view, "keys"), { capture: true });
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.altKey) return;
    const isTyping = event.target instanceof HTMLInputElement;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && !event.shiftKey && !isTyping) {
      if (runToastAction(view.toast)) event.preventDefault();
      return;
    }
    if (event.ctrlKey || event.metaKey || isTyping) return;
    const isOnMap = event.target === map.stage || event.target === document.body;
    if (handleKey(view, event.key, isOnMap)) event.preventDefault();
  });
}

/** True when the key did something. Arrows and Enter belong to the button or row that has the focus, if one has. */
function handleKey(view: View, key: string, isOnMap: boolean): boolean {
  const { map } = view;
  const arrow = ARROWS[key];
  if (arrow !== undefined) {
    if (!isOnMap) return false;
    map.moveSelection(arrow[0], arrow[1]);
    describeSelected(view);
    return true;
  }
  switch (key.length === 1 ? key.toLowerCase() : key) {
    case "Enter":
      if (!isOnMap) return false;
      if (map.selected !== null) map.enter(map.selected);
      else map.selectFirst();
      return true;
    case "Escape":
      if (view.controls.areKeysOpen()) view.controls.showKeys(false);
      else map.goOut();
      return true;
    case "+":
    case "=":
      map.zoomBy(ZOOM_STEP);
      return true;
    case "-":
    case "_":
      map.zoomBy(1 / ZOOM_STEP);
      return true;
    case "0":
      map.goHome();
      return true;
    case "/":
      if (view.isPanelClosed) setPanelClosed(view, false);
      view.panel.focusFind();
      return true;
    case "p":
      setPanelClosed(view, !view.isPanelClosed);
      return true;
    case "o":
      window.location.assign(view.way.address);
      return true;
    case "j":
    case "k": {
      const address = key.toLowerCase() === "j" ? view.way.step?.next : view.way.step?.previous;
      if (address === undefined || address === "") return false;
      window.location.assign(address);
      return true;
    }
    case "h": {
      const node = map.hovered ?? map.selected;
      if (node === null) return false;
      closeContextMenu(view.menu);
      view.tooltip.hide();
      hide(view, node);
      return true;
    }
    default:
      return false;
  }
}
