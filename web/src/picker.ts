// The picker: the page where a change is chosen, once Tree Glance knows a
// repository. A rail lists what was opened before and each repository with
// its lists; the column beside it has the box and one list. What a row is
// compared with is chosen row by row: "Compare with…" asks about that one
// item, and the lists then offer what it can be compared with.
//
// Where the reader is lives in the address (picker-place.ts), so the rail's
// items are links and Back works. What the lists say is in picker-rows.ts.

import { appBridge } from "./app-bridge.ts";
import { changeAddress, changeName } from "./address.ts";
import { type Answer, fetchAccount, fetchForYou, fetchHome, fetchLocalContents, fetchLocalWorktrees, fetchRepository, fetchRepositoryFolders, takeOff } from "./api-local.ts";
import type { ChangeKey, Home, Problem, RecentChange } from "./decode-local.ts";
import type { Tree } from "./decode.ts";
import type { Account, ForYou, Known, KnownRepository, LocalContents, LocalFolder, Repository, RepositoryFolder } from "./decode-repository.ts";
import { append, button, element } from "./dom.ts";
import { filesOfTree } from "./files.ts";
import { formatAdditions, formatAgo, formatCount, formatDeletions, plural } from "./format.ts";
import { icon, type IconName } from "./icons.ts";
import { applyLook, type Look, resolveLook, type ThemeChoice } from "./look.ts";
import { type AccessNotice, createAccessNotice, createNotice, NO_ACCESS, NO_LOGIN } from "./notice.ts";
import {
  ACCOUNT,
  folderListOf,
  FOLDER_LISTS,
  FOR_YOU,
  isPage,
  isPointList,
  listOf,
  type ListKind,
  LISTS,
  parsePickerPlace,
  pickedAddress,
  pickerAddress,
  type PickerPlace,
  type PullShow,
  type PullWho,
  RECENT,
  REPOSITORIES,
  type Subject,
  subjectName,
} from "./picker-place.ts";
import {
  accountOwners,
  type AccountRow,
  accountRows,
  branchRows,
  commitRows,
  completeSubject,
  countAsking,
  countPulls,
  folderRows,
  forYouRows,
  githubCompare,
  listedFrom,
  localCompare,
  matchesFind,
  type PickerRow,
  pullRows,
  repositoryId,
  stopNote,
  tagRows,
  targetRows,
  type TargetRow,
} from "./picker-rows.ts";
import { readPair, readThemeChoice, saveThemeChoice, tellApp, themeOf, watchComputerTheme } from "./preferences.ts";
import { createRecentRows, showFolderHint, THUMBNAIL_HEIGHT, THUMBNAIL_WIDTH } from "./recent.ts";
import { parseRepositoryInput, type RepositoryName } from "./route.ts";
import { createSegmented } from "./segmented.ts";
import { createSteps } from "./steps.ts";
import { createThumbnail, drawThumbnail } from "./thumbnail.ts";
import { type ClickedList, readClickedList, rememberClickedList, rememberPickerAddress, takeCompareFrom } from "./way-back.ts";

/** The parts of the opening page that the picker is built around. */
export interface PickerHost {
  readonly page: HTMLElement;
  readonly brand: HTMLElement;
  readonly column: HTMLElement;
  readonly heading: HTMLElement;
  readonly label: HTMLElement;
  readonly input: HTMLInputElement;
  readonly hint: HTMLElement;
  /** Where the list goes. */
  readonly list: HTMLElement;
  readonly look: Look;
  /** Shows the computer's window for choosing a folder. */
  readonly chooseFolder: () => void;
}

export interface Picker {
  /** What the reader typed in the box to find in the list, "" for nothing. */
  readonly find: (text: string) => void;
  /** Goes to the first row that the box's words find. "nothing" when the list has no such row, "no list" where the words have nothing to find in. */
  readonly openFirst: () => "opened" | "nothing" | "no list";
  /** Goes to a place in the picker, as a click in the rail does. `answer` is what GitHub said of the place's repository, when it was asked already. */
  readonly show: (place: PickerPlace, answer?: Answer<Repository>) => void;
  /** The page is shown again as it was left, and what was opened may be something else by now. */
  readonly refresh: () => void;
}

const LIST_NAMES: Readonly<Record<ListKind, string>> = { pulls: "Pull requests", branches: "Branches", commits: "Commits", tags: "Tags", folders: "Folders" };
const NOTHING_IN: Readonly<Record<ListKind, string>> = {
  pulls: "No pull requests.",
  branches: "No branches besides the default one.",
  commits: "No commits.",
  tags: "No tags.",
  folders: "No folders on this computer.",
};
const NO_PULLS: Readonly<Record<PullShow, string>> = { open: "No open pull requests.", merged: "No merged pull requests.", closed: "No closed pull requests.", all: "No pull requests." };
/** The page where a repository is chosen from the reader's own on GitHub, and the way to it in the rail. */
const ADD_NAME = "Add a repository";
const FOR_YOU_NAME = "For you";
const REPOSITORIES_NAME = "Repositories";
/** The box says in itself what it takes: something to go to, or words for the list below. */
const BOX_WORDS = "Paste a link or a folder's path, or type to find in this list";
/** The rail holds this many repositories, the ones used most recently. The others are one click away. */
const RAIL_REPOSITORIES_MAX = 7;
/** Marks the history entry that "Compare with…" made, so that Cancel can go back over it. */
const COMPARE_STATE = "treeglance-compare";

/** A failure that may not be there the next time: GitHub did not answer, or asks to wait. A name that is wrong stays wrong. */
export function mayPass(problem: Problem): boolean {
  return problem.code !== "not_found" && problem.code !== NO_ACCESS && problem.code !== "bad_request";
}

/** What the picker has asked about one repository: `undefined` before it asks, `null` while the answer is on its way. */
interface Loaded {
  onGitHub: Answer<Repository> | null | undefined;
  /** Not asked for until the repository has folders, or their list is opened. */
  folders: Answer<RepositoryFolder[]> | null | undefined;
  /** Done once the folders are there. */
  foldersAsked: Promise<void> | null;
}

/** The same for a folder that is on this computer only: what git says it holds, and its worktrees. */
interface LocalLoaded {
  contents: Answer<LocalContents> | null | undefined;
  worktrees: Answer<RepositoryFolder[]> | null | undefined;
}

/** A folder's own name: the last part of its path. */
function folderName(folder: string): string {
  const names = folder.split(/[/\\]/).filter((name) => name !== "");
  return names[names.length - 1] ?? folder;
}

/** The same change on the list of what was opened before, whose small map a row can show. */
function changeId(key: ChangeKey): string {
  if (key.kind === "folder") return `folder ${key.folder} ${key.head}`;
  const repository = repositoryId(key.reference);
  return key.kind === "pullRequest" ? `pull ${repository} ${key.reference.number}` : `compare ${repository} ${key.reference.base}...${key.reference.head}`;
}

/** "3 hours ago", or a date: formatAgo's words without the "on" that only reads well after a verb. */
function when(timeMs: number | null): string {
  return timeMs === null ? "" : formatAgo(timeMs, Date.now()).replace(/^on /, "");
}

/** A click that the browser should handle itself: into a new tab or window. */
function isOwnClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

export function createPicker(host: PickerHost, opened: Known): Picker {
  const { page, column, input } = host;
  let look = host.look;
  const content = host.list;
  const rail = element("nav", "rail");
  rail.setAttribute("aria-label", "Repositories");
  const railItems = element("div", "rail-items");
  const railFoot = element("div", "rail-foot");
  append(rail, host.brand, railItems, railFoot);
  page.classList.add("is-picker");
  page.prepend(rail);
  // The list's own heading is the page's, and the box says in itself what it takes.
  host.heading.hidden = true;
  host.label.classList.add("visually-hidden");
  host.label.textContent = BOX_WORDS;
  input.placeholder = BOX_WORDS;
  // What is typed here may be words to find, which are no link and no path.
  input.classList.remove("mono");

  /** The repositories in the rail, the one used most recently first: the ones Tree Glance knew when the page was shown, then the ones that GitHub answered for since. */
  const known: KnownRepository[] = [...opened.repositories];
  /** The folders that are on this computer only. */
  const localFolders: LocalFolder[] = [...opened.folders];
  const loads = new Map<string, Loaded>();
  const localLoads = new Map<string, LocalLoaded>();
  let place = parsePickerPlace(window.location.search);
  let home: Home | null = null;
  let previews = new Map<string, Tree>();
  let find = "";
  let areAllFoldersListed = false;
  /** Where the reader was when they left for a map, until the list they left is drawn again. */
  let left: ClickedList | null = readClickedList();
  /** The row that was opened last, in the list at `address`. */
  let openedRow: { readonly address: string; readonly last: string } | null = null;
  /** The map that sent the reader here to choose what to compare with, "" when none did. It is taken either way, so that it is used once. */
  const sentFrom = takeCompareFrom();
  const cameFrom = place.subject === null ? "" : sentFrom;
  /** The folder whose repository is being looked for. */
  let findingFor: string | null = null;

  /* ---- what is known ---- */

  const loadedOf = (name: RepositoryName): Loaded => {
    const id = repositoryId(name);
    let loaded = loads.get(id);
    if (loaded === undefined) {
      loaded = { onGitHub: undefined, folders: undefined, foldersAsked: null };
      loads.set(id, loaded);
    }
    return loaded;
  };

  const isKnown = (name: RepositoryName): boolean => known.some((one) => repositoryId(one) === repositoryId(name));

  /** A repository that GitHub answered for is in the rail from then on, first: it is the one used most recently. Tree Glance remembers it too. */
  const learn = (repository: RepositoryName): void => {
    if (isKnown(repository)) return;
    known.unshift({ owner: repository.owner, repo: repository.repo, folders: 0 });
  };

  const askGitHub = (name: RepositoryName, loaded: Loaded): void => {
    loaded.onGitHub = null;
    void fetchRepository(name).then((answer) => {
      loaded.onGitHub = answer;
      if (answer.kind === "done") learn(answer.value);
      draw();
    });
  };

  const askFolders = (name: RepositoryName, loaded: Loaded): Promise<void> => {
    loaded.folders = null;
    loaded.foldersAsked = fetchRepositoryFolders(name).then((answer) => {
      loaded.folders = answer;
      // Only their list shows them; everywhere else they are a number in the rail.
      if (place.list === "folders" && place.subject === null) draw();
      else drawRail();
    });
    return loaded.foldersAsked;
  };

  const localOf = (folder: string): LocalLoaded => {
    let loaded = localLoads.get(folder);
    if (loaded === undefined) {
      loaded = { contents: undefined, worktrees: undefined };
      localLoads.set(folder, loaded);
    }
    return loaded;
  };

  const askLocal = (folder: string, loaded: LocalLoaded): void => {
    loaded.contents = null;
    void fetchLocalContents(folder).then((answer) => {
      loaded.contents = answer;
      draw();
    });
  };

  const askWorktrees = (folder: string, loaded: LocalLoaded): void => {
    loaded.worktrees = null;
    void fetchLocalWorktrees(folder).then((answer) => {
      loaded.worktrees = answer;
      draw();
    });
  };

  /** The repositories that the reader's account has on GitHub: `undefined` before they are asked for, `null` while the answer is on its way. */
  let account: Answer<Account> | null | undefined;

  const askAccount = (): void => {
    account = null;
    void fetchAccount().then((answer) => {
      account = answer;
      if (isPage(place, "account")) draw();
    });
  };

  /** Whose login Tree Glance uses and what waits for it on GitHub: asked once, when the page is shown. */
  let forYou: Answer<ForYou> | null = null;

  const askForYou = (): void => {
    forYou = null;
    void fetchForYou().then((answer) => {
      forYou = answer;
      drawFoot();
      // The rail counts them, and the account's list says which repositories they are in.
      if (isPage(place, "for-you") || isPage(place, "account")) draw();
      else drawRail();
    });
  };

  const knownAs = (name: RepositoryName): KnownRepository => known.find((one) => repositoryId(one) === repositoryId(name)) ?? { owner: name.owner, repo: name.repo, folders: 0 };

  /** The repositories in the rail: the ones used most recently, and the one that is open when it is not among them. */
  const railRepositories = (): KnownRepository[] => {
    const shown = known.slice(0, RAIL_REPOSITORIES_MAX);
    const { repository } = place;
    const open = repository === null ? undefined : known.find((one) => repositoryId(one) === repositoryId(repository));
    if (open !== undefined && !shown.includes(open)) shown.push(open);
    return shown;
  };

  const askHome = (): void => {
    void fetchHome().then((answer) => {
      home = answer.kind === "done" ? answer.value : { canChooseFolder: false, recent: [] };
      // The newest comes first, and it is the one to show when a change was opened more than once.
      previews = new Map([...home.recent].reverse().map((change) => [changeId(change.key), change.preview]));
      showFolderHint(host.hint, home.canChooseFolder, host.chooseFolder);
      draw();
    });
  };

  /* ---- going somewhere ---- */

  /** `isNewEntry` is false for a step that Back should not stop at. */
  const goTo = (next: PickerPlace, isNewEntry: boolean, state: unknown = null): void => {
    const address = pickerAddress(next);
    if (isNewEntry) window.history.pushState(state, "", address);
    else window.history.replaceState(window.history.state, "", address);
    // Read back, so that the page is what a reload of this address would show.
    place = parsePickerPlace(new URL(address, window.location.origin).search);
    find = "";
    input.value = "";
    left = null;
    openedRow = null;
    draw();
    window.scrollTo(0, 0);
  };

  /** The same list shown another way, as a filter does it: what the reader typed to find in it stays, and Back does not stop here. */
  const showAs = (next: PickerPlace): void => {
    place = next;
    window.history.replaceState(window.history.state, "", pickerAddress(place));
    draw();
    content.querySelector<HTMLElement>('.list-head [aria-pressed="true"]')?.focus();
  };

  /** A link to another place in the picker, which is shown without reading the page again. */
  const placeLink = (anchor: HTMLAnchorElement, next: PickerPlace): void => {
    anchor.href = pickerAddress(next);
    anchor.addEventListener("click", (event) => {
      if (!isOwnClick(event)) return;
      event.preventDefault();
      // While choosing, the lists are steps of one question: Back leaves all of it.
      goTo(next, place.subject === null);
    });
  };

  const startComparing = (subject: Subject): void => {
    const { repository } = place;
    if (repository === null) return;
    goTo({ ...listOf(repository, isPointList(place.list) ? place.list : "branches"), subject }, true, COMPARE_STATE);
    // The button that asked is gone, so the question takes the focus, for a screen reader to start from.
    content.querySelector<HTMLElement>(".choose")?.focus({ preventScroll: true });
  };

  /** Back to where the reader was: the list, or the map that sent them. */
  const cancelComparing = (): void => {
    const { repository, subject } = place;
    if (window.history.state === COMPARE_STATE || (cameFrom !== "" && window.history.length > 1)) {
      window.history.back();
    } else if (cameFrom !== "") {
      window.location.assign(cameFrom);
    } else if (repository === null || subject === null) {
      goTo(RECENT, false);
    } else {
      const list: ListKind = subject.kind === "pull" ? "pulls" : subject.kind === "folder" ? "folders" : subject.kind === "commit" ? "commits" : subject.kind === "tag" ? "tags" : "branches";
      goTo(listOf(repository, list), false);
    }
  };

  window.addEventListener("popstate", () => {
    if (!page.isConnected) return;
    place = parsePickerPlace(window.location.search);
    find = "";
    input.value = "";
    left = null;
    openedRow = null;
    draw();
    // Whatever had the focus may be gone: the list's heading is where its reader starts again.
    if (document.activeElement === document.body) content.querySelector<HTMLElement>(".list-title")?.focus({ preventScroll: true });
  });

  /** Takes a repository, or a folder that is on this computer only, off the rail. What was opened of it stays in Recent, and using it again puts it back. */
  const remove = (what: KnownRepository | LocalFolder): void => {
    void takeOff("folder" in what ? { folder: what.folder } : { owner: what.owner, repo: what.repo }).then((answer) => {
      if (answer.kind === "problem") return;
      let wasOpen: boolean;
      if ("folder" in what) {
        localFolders.splice(localFolders.indexOf(what), 1);
        wasOpen = place.folder === what.folder;
      } else {
        known.splice(known.indexOf(what), 1);
        wasOpen = place.repository !== null && repositoryId(place.repository) === repositoryId(what);
      }
      if (wasOpen) goTo(RECENT, false);
      else draw();
      // The button that was pressed is gone with its row.
      if (!railItems.contains(document.activeElement) && !content.contains(document.activeElement)) railItems.querySelector<HTMLElement>("a")?.focus();
    });
  };

  /* ---- the rail ---- */

  const railItem = (className: string, iconName: IconName | null, name: string, detail: string, count: string, next: PickerPlace, isCurrent: boolean, isOff: boolean): HTMLElement => {
    // What cannot be chosen now is no link at all.
    const item = isOff ? element("span", `rail-item ${className}`.trim()) : element("a", `rail-item ${className}`.trim());
    if (item instanceof HTMLAnchorElement) placeLink(item, next);
    else item.setAttribute("aria-disabled", "true");
    if (isCurrent) item.setAttribute("aria-current", "page");
    const text = element("span", "rail-name", name);
    if (detail !== "") text.append(element("small", "", detail));
    if (iconName !== null) item.append(icon(iconName));
    item.append(text);
    if (count !== "") item.append(element("small", "rail-count", count));
    return item;
  };

  /** A row of the rail that can be taken off: the button shows while the row is pointed at. */
  const removable = (item: HTMLElement, name: string, what: KnownRepository | LocalFolder, isOff: boolean): HTMLElement => {
    const row = append(element("div", "rail-row"), item);
    if (isOff) return row;
    const off = button("rail-remove", "", `Take ${name} off this list`);
    off.title = "Take it off this list";
    off.append(icon("close"));
    off.addEventListener("click", () => remove(what));
    row.append(off);
    return row;
  };

  const railLists = (name: string, lists: readonly ListKind[], counts: Readonly<Record<ListKind, string>>, to: (list: ListKind) => PickerPlace, isChoosing: boolean): HTMLElement => {
    const group = element("div", "rail-lists");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", name);
    for (const list of lists) {
      const isOff = isChoosing && !isPointList(list);
      group.append(railItem("is-list", null, LIST_NAMES[list], "", counts[list], to(list), place.list === list, isOff));
    }
    return group;
  };

  const drawRail = (): void => {
    const { repository, subject } = place;
    const isChoosing = subject !== null;
    const focused = document.activeElement instanceof HTMLAnchorElement && railItems.contains(document.activeElement) ? document.activeElement.getAttribute("href") : null;
    const items: HTMLElement[] = [railItem("", "clock", "Recent", "", "", RECENT, isPage(place, "recent"), isChoosing)];
    // Without a login there is nobody whom anything could wait for, and a login that GitHub does not let search has no list.
    if (forYou === null || (forYou.kind === "done" ? forYou.value.searched : forYou.problem.code !== NO_LOGIN)) {
      const waiting = forYou?.kind === "done" ? forYou.value.reviewTotal + forYou.value.ownTotal : 0;
      items.push(railItem("", "account", FOR_YOU_NAME, "", waiting > 0 ? formatCount(waiting) : "", FOR_YOU, isPage(place, "for-you"), isChoosing));
    }
    items.push(element("div", "rail-title", REPOSITORIES_NAME));
    for (const one of railRepositories()) {
      const isSelected = repository !== null && repositoryId(one) === repositoryId(repository);
      const loaded = loads.get(repositoryId(one));
      const listed = loaded?.folders?.kind === "done" ? loaded.folders.value.length : null;
      const folders = listed ?? one.folders;
      const where = folders > 0 ? `${one.owner} · ${plural(folders, "folder", "folders")} here` : one.owner;
      const name = `${one.owner}/${one.repo}`;
      const item = railItem("is-repository", "repository", one.repo, where, "", listOf(one, "pulls"), false, isChoosing);
      item.title = name;
      items.push(removable(item, name, one, isChoosing));
      if (!isSelected) continue;
      const onGitHub = loaded?.onGitHub?.kind === "done" ? loaded.onGitHub.value : null;
      const counts: Readonly<Record<ListKind, string>> = {
        pulls: onGitHub === null ? "" : `${formatCount(onGitHub.totals.pullsOpen)} open`,
        branches: onGitHub === null ? "" : formatCount(onGitHub.branches.length),
        commits: "",
        tags: onGitHub === null ? "" : formatCount(onGitHub.tags.length),
        folders: formatCount(folders),
      };
      items.push(railLists(name, LISTS, counts, (list) => ({ ...listOf(one, list), subject }), isChoosing));
    }
    if (known.length > RAIL_REPOSITORIES_MAX) {
      const all = railItem("is-more", null, `All ${formatCount(known.length)} repositories`, "", "", REPOSITORIES, isPage(place, "repositories"), isChoosing);
      all.append(icon("chevron"));
      items.push(all);
    }
    // The way to one that is not here yet: the reader's own on GitHub, to choose from.
    items.push(railItem("is-add", "plus", ADD_NAME, "", "", ACCOUNT, isPage(place, "account"), isChoosing));
    if (localFolders.length > 0) {
      items.push(element("div", "rail-title", "On this computer"));
      for (const one of localFolders) {
        const name = folderName(one.folder);
        const item = railItem("is-repository", "folder", name, one.place, "", folderListOf(one.folder, "branches"), false, isChoosing);
        item.title = one.place;
        items.push(removable(item, name, one, isChoosing));
        if (place.folder !== one.folder) continue;
        const loaded = localLoads.get(one.folder);
        const contents = loaded?.contents?.kind === "done" ? loaded.contents.value : null;
        const counts: Readonly<Record<ListKind, string>> = {
          pulls: "",
          branches: contents === null ? "" : formatCount(contents.branches.length),
          commits: "",
          tags: contents === null ? "" : formatCount(contents.tags.length),
          folders: loaded?.worktrees?.kind === "done" ? formatCount(loaded.worktrees.value.length) : "",
        };
        items.push(railLists(name, FOLDER_LISTS, counts, (list) => folderListOf(one.folder, list), isChoosing));
      }
    }
    railItems.replaceChildren(...items);
    if (focused !== null) railItems.querySelector<HTMLElement>(`a[href="${CSS.escape(focused)}"]`)?.focus();
  };

  /* ---- the foot of the rail: whose login this is, and a menu for what is about the reader ---- */

  const who = button("rail-account", "");
  who.setAttribute("aria-haspopup", "true");
  who.setAttribute("aria-expanded", "false");
  const whoName = element("b", "", "GitHub");
  const whoFrom = element("small", "");
  append(who, element("span", "rail-who"));
  who.prepend(icon("account"));
  who.querySelector(".rail-who")?.append(whoName, whoFrom);
  who.append(icon("up"));
  const menu = element("div", "rail-menu");
  menu.hidden = true;
  menu.setAttribute("role", "group");
  menu.setAttribute("aria-label", "Settings");

  const setTheme = (choice: ThemeChoice): void => {
    saveThemeChoice(choice);
    look = resolveLook(themeOf(choice), readPair());
    applyLook(document.documentElement, look);
    tellApp(look);
    theme.show(choice);
    // The small maps are drawn in the theme's colors.
    draw();
  };
  const theme = createSegmented<ThemeChoice>(
    "",
    "Theme",
    [
      { value: "dark", face: "Dark", label: "" },
      { value: "light", face: "Light", label: "" },
      { value: "auto", face: "Auto", label: "Same as this computer" },
    ],
    setTheme,
  );
  theme.show(readThemeChoice());
  menu.append(append(element("div", "rail-menu-row"), element("span", "", "Theme"), theme.root));
  watchComputerTheme(() => {
    if (!page.isConnected || readThemeChoice() !== "auto") return;
    look = resolveLook(themeOf("auto"), readPair());
    draw();
  });

  const showMenu = (isShown: boolean): void => {
    menu.hidden = !isShown;
    who.setAttribute("aria-expanded", String(isShown));
  };
  who.addEventListener("click", () => showMenu(menu.hidden === true));
  document.addEventListener("pointerdown", (event) => {
    if (!menu.hidden && event.target instanceof Node && !railFoot.contains(event.target)) showMenu(false);
  });
  railFoot.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || menu.hidden) return;
    showMenu(false);
    who.focus();
  });
  append(railFoot, menu, who);

  const drawFoot = (): void => {
    if (forYou?.kind === "done") {
      const { login, source } = forYou.value;
      whoName.textContent = login;
      whoFrom.textContent = source === "app" ? "GitHub, signed in here" : `GitHub, from ${source}`;
      who.setAttribute("aria-label", `${login} on GitHub. Settings`);
      return;
    }
    const isSignedOut = forYou?.kind === "problem" && forYou.problem.code === NO_LOGIN;
    whoName.textContent = isSignedOut ? "Not signed in" : "GitHub";
    whoFrom.textContent = isSignedOut ? "to GitHub" : "";
    who.setAttribute("aria-label", isSignedOut ? "Not signed in to GitHub. Settings" : "Settings");
  };

  /* ---- rows ---- */

  /** The reader leaves for a map: the rows as they are now are the list that the map steps through. */
  const leaveFor = (address: string): void => {
    const links = [...content.querySelectorAll<HTMLAnchorElement>("a.change")].map((anchor) => anchor.getAttribute("href") ?? "").filter((link) => link !== "");
    rememberClickedList({ address: pickerAddress(place), links, last: address, scroll: window.scrollY });
  };

  const rowText = (iconName: IconName, name: string, detail: string): HTMLElement => {
    const first = append(element("b", "change-name"), element("span", "", name));
    first.prepend(icon(iconName));
    return append(element("span", "change-text"), first, element("span", "change-title", detail));
  };

  /** `canCompare` is false where there is nothing to choose a comparison from: a list that belongs to no repository on GitHub. */
  const createRow = (row: PickerRow, canCompare: boolean = true): HTMLElement => {
    const address = row.key === null ? "" : changeAddress(row.key);
    // Without something to compare it with, a click asks.
    const main = address === "" && canCompare ? button("change", "") : element("a", "change");
    if (main instanceof HTMLAnchorElement) {
      if (address !== "") main.href = address;
      main.addEventListener("click", () => leaveFor(address));
    } else {
      main.addEventListener("click", () => startComparing(row.subject));
    }
    const preview = row.key === null ? undefined : previews.get(changeId(row.key));
    const thumbnail = preview === undefined ? element("span", "thumbnail is-empty") : createThumbnail();
    if (thumbnail instanceof HTMLCanvasElement && preview !== undefined) drawThumbnail(thumbnail, filesOfTree(preview), look, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT);
    const facts = element("span", "change-facts");
    if (row.counts !== null) {
      const counts = append(element("span", "change-counts"), append(element("span", ""), element("b", "", plural(row.counts.changedFiles, "file", "files"))));
      if (row.counts.additions > 0) counts.append(element("span", "add", formatAdditions(row.counts.additions)));
      if (row.counts.deletions > 0) counts.append(element("span", "del", formatDeletions(row.counts.deletions)));
      facts.append(counts);
    }
    facts.append(element("span", "", when(row.whenMs)));
    append(main, thumbnail, rowText(row.icon, row.name, row.detail), facts);
    const item = append(element("li", canCompare ? "change-row has-compare" : "change-row"), main);
    if (address !== "" && canCompare) {
      const compare = button("button change-compare", "Compare with…", `Compare ${subjectName(row.subject)} with…`);
      compare.addEventListener("click", () => startComparing(row.subject));
      item.append(compare);
    }
    return item;
  };

  const createTargetRow = (row: TargetRow, address: string): HTMLElement => {
    const anchor = element("a", "change is-plain");
    anchor.href = address;
    append(anchor, rowText(row.icon, row.name, row.detail), append(element("span", "change-facts"), element("span", "", when(row.whenMs))));
    return append(element("li", "change-row"), anchor);
  };

  /** One of the account's repositories: a click goes to its pull requests, as a click on it in the rail does. */
  const createAccountRow = (row: AccountRow): HTMLElement => {
    const anchor = element("a", "change is-plain");
    placeLink(anchor, listOf(row.repository, "pulls"));
    const text = rowText("repository", row.name, row.detail);
    if (row.isKept) {
      const kept = element("small", "is-kept", "In your list");
      kept.prepend(icon("check"));
      text.querySelector(".change-name")?.append(kept);
    }
    const facts = element("span", "change-facts");
    if (row.pulls !== "") facts.append(element("span", "", row.pulls));
    facts.append(element("span", "", when(row.whenMs)));
    append(anchor, text, facts);
    return append(element("li", "change-row"), anchor);
  };

  /** One of the repositories in the rail, on the list of all of them: a click goes to its pull requests, and the button takes it off. */
  const createKnownRow = (one: KnownRepository): HTMLElement => {
    const name = `${one.owner}/${one.repo}`;
    const anchor = element("a", "change is-plain");
    placeLink(anchor, listOf(one, "pulls"));
    append(anchor, rowText("repository", name, one.folders > 0 ? `${plural(one.folders, "folder", "folders")} here` : ""));
    const off = button("button is-icon change-remove", "", `Take ${name} off this list`);
    off.title = "Take it off this list";
    off.append(icon("close"));
    off.addEventListener("click", () => remove(one));
    return append(element("li", "change-row has-remove"), anchor, off);
  };

  const createRows = (rows: readonly HTMLElement[], title: HTMLElement): HTMLElement => {
    const list = element("ul", "changes");
    list.setAttribute("aria-labelledby", title.id);
    list.append(...rows);
    return list;
  };

  /** Back from a map, the list is where it was left, and says which row was opened: for as long as the list is shown, however often it is drawn. */
  const showWhereLeft = (): void => {
    const rows = content.querySelectorAll<HTMLAnchorElement>("a.change");
    // Not before its rows are there: a list is asked for first.
    if (rows.length === 0) return;
    const here = pickerAddress(place);
    if (left !== null && left.address === here) {
      openedRow = { address: here, last: left.last };
      // The place is found once: after that the reader scrolls.
      window.scrollTo(0, left.scroll);
      left = null;
    }
    if (openedRow === null || openedRow.address !== here) return;
    for (const anchor of rows) {
      if (anchor.getAttribute("href") === openedRow.last) anchor.setAttribute("aria-current", "true");
    }
  };

  /* ---- the column ---- */

  const createTitle = (text: string): HTMLElement => {
    const title = element("h1", "list-title", text);
    title.id = "list-title";
    title.tabIndex = -1;
    return title;
  };

  const waiting = (label: string): HTMLElement => {
    const steps = createSteps();
    steps.show([{ label, detail: "", state: "now", fraction: null }]);
    return steps.root;
  };

  const note = (text: string): HTMLElement => element("p", "list-more", text);

  /** What a list says when the box's words find nothing in it. Words that are written as a repository's name are one to Show. */
  const nothingCalled = (): HTMLElement => {
    const named = parseRepositoryInput(find);
    const text = `Nothing here is called “${find}”.`;
    return note(named?.isBare === true ? `${text} Show looks for the repository ${named.owner}/${named.repo} on GitHub.` : text);
  };

  /** In the app, the way to sign in where a list would be. One for the page, so that a code it shows outlives a redraw. */
  let loginNotice: HTMLElement | null = null;

  /** `retry` is null where trying again would say the same. */
  const problemNotice = (problem: Problem, retry: (() => void) | null): HTMLElement[] => {
    if (problem.code === NO_LOGIN && appBridge !== null) {
      // A missing login is asked for here, once: the box above stops asking while this does. Signing in shows the page again, so there is nothing to try again.
      page.classList.add("is-asking-login");
      loginNotice ??= createNotice(problem, "alert");
      return [loginNotice];
    }
    const notice = createNotice(problem, "alert", false);
    notice.setAttribute("role", "alert");
    if (retry === null || !mayPass(problem)) return [notice];
    const again = button("button list-again", "Try again");
    again.addEventListener("click", retry);
    return [notice, again];
  };

  /**
   * In the app, the notice that GitHub lets Tree Glance read nothing of a repository. It is kept for
   * as long as that answer stands, so that drawing the page again does not start its waiting again.
   */
  let accessNotice: { readonly answer: Answer<Repository>; readonly notice: AccessNotice } | null = null;

  const dropAccessNotice = (): void => {
    accessNotice?.notice.stop();
    accessNotice = null;
  };

  /** What GitHub said instead of a repository's lists. */
  const repositoryProblem = (repository: RepositoryName, loaded: Loaded, answer: Extract<Answer<Repository>, { readonly kind: "problem" }>): HTMLElement[] => {
    if (answer.problem.code !== NO_ACCESS || appBridge === null) {
      return problemNotice(answer.problem, () => {
        askGitHub(repository, loaded);
        draw();
      });
    }
    // Letting Tree Glance in on GitHub is what ends this, so the list waits for it and shows itself: there is nothing to try again.
    if (accessNotice?.answer !== answer) {
      dropAccessNotice();
      const ask = async (): Promise<Answer<Repository> | null> => {
        const next = await fetchRepository(repository);
        if (next.kind === "done") return next;
        // Anything but "not yet" is not finding out, which ends the asking.
        if (next.problem.code !== NO_ACCESS) throw new Error(next.problem.code);
        return null;
      };
      const notice = createAccessNotice(answer.problem, appBridge, ask, (next) => {
        if (loaded.onGitHub !== answer) return;
        loaded.onGitHub = next;
        if (next.kind === "done") learn(next.value);
        draw();
      });
      notice.root.setAttribute("role", "alert");
      accessNotice = { answer, notice };
    }
    return [accessNotice.notice.root];
  };

  /** The reader's own repositories on GitHub, to add one from: all of them, or those of one owner. */
  const drawAccount = (): void => {
    const title = createTitle(ADD_NAME);
    const head = append(element("div", "list-head"), title);
    const parts: HTMLElement[] = [head];
    if (account === undefined) askAccount();
    if (account === null || account === undefined) {
      parts.push(waiting("Asking GitHub"));
    } else if (account.kind === "problem") {
      parts.push(
        ...problemNotice(account.problem, () => {
          askAccount();
          draw();
        }),
      );
    } else {
      const { login, total, repositories } = account.value;
      const owners = accountOwners(account.value);
      // An owner that is not in the list, as an address written by hand may name, is all of them.
      const owner = owners.find((one) => one.owner.toLowerCase() === place.owner.toLowerCase())?.owner ?? "";
      if (owners.length > 1) {
        const filter = createSegmented<string>(
          "is-wrapping",
          "Whose repositories",
          [{ value: "", face: `All ${formatCount(repositories.length)}`, label: "" }, ...owners.map((one) => ({ value: one.owner, face: `${one.owner} ${formatCount(one.count)}`, label: "" }))],
          (chosen) => showAs({ ...ACCOUNT, owner: chosen }),
        );
        filter.show(owner);
        head.append(filter.root);
      }
      const asking = forYou?.kind === "done" ? countAsking(forYou.value.review) : new Map<string, number>();
      const all = accountRows(account.value, owner, new Set(known.map(repositoryId)), asking);
      const rows = all.filter((row) => find === "" || matchesFind(row, find));
      if (rows.length > 0) parts.push(createRows(rows.map(createAccountRow), title));
      else parts.push(all.length === 0 ? note(`GitHub lists no repositories for ${login}.`) : nothingCalled());
      if (total > repositories.length && find === "") {
        parts.push(note(`These are the ${formatCount(repositories.length)} repositories that were pushed to most recently, of ${formatCount(total)}. Any other opens by its link.`));
      }
    }
    content.replaceChildren(...parts);
  };

  /** Every repository in the rail, for when it holds more than fit beside the page. */
  const drawRepositories = (): void => {
    const title = createTitle(REPOSITORIES_NAME);
    const parts: HTMLElement[] = [append(element("div", "list-head"), title)];
    const rows = known.filter((one) => find === "" || matchesFind({ name: `${one.owner}/${one.repo}`, detail: "" }, find));
    if (rows.length > 0) parts.push(createRows(rows.map(createKnownRow), title));
    else parts.push(known.length === 0 ? note("No repositories yet.") : nothingCalled());
    content.replaceChildren(...parts);
  };

  /** The open pull requests that wait for the reader's review, and the reader's own, wherever on GitHub they are. */
  const drawForYou = (): void => {
    const title = createTitle(FOR_YOU_NAME);
    const parts: HTMLElement[] = [append(element("div", "list-head"), title)];
    if (forYou === null) {
      parts.push(waiting("Asking GitHub"));
    } else if (forYou.kind === "problem") {
      parts.push(
        ...problemNotice(forYou.problem, () => {
          askForYou();
          draw();
        }),
      );
    } else if (!forYou.value.searched) {
      parts.push(note(`GitHub did not say which pull requests wait for ${forYou.value.login}.`));
    } else {
      const { review, own, reviewTotal, ownTotal } = forYou.value;
      const groups = [
        { name: "Asks for your review", rows: forYouRows(review), total: reviewTotal, of: "that ask for your review" },
        { name: "Yours, open", rows: forYouRows(own), total: ownTotal, of: "of your open pull requests" },
      ];
      let shown = 0;
      for (const [index, group] of groups.entries()) {
        const rows = group.rows.filter((row) => find === "" || matchesFind(row, find));
        if (rows.length === 0) continue;
        shown += rows.length;
        const name = element("h2", "list-group", group.name);
        name.id = `list-group-${index}`;
        parts.push(name, createRows(rows.map((row) => createRow(row, false)), name));
        if (group.total > group.rows.length && find === "") {
          parts.push(note(`These are the ${formatCount(group.rows.length)} most recently updated, of ${formatCount(group.total)} ${group.of}.`));
        }
      }
      if (shown === 0) parts.push(review.length + own.length === 0 ? note("Nothing waits for your review, and you have no open pull requests.") : nothingCalled());
    }
    content.replaceChildren(...parts);
    showWhereLeft();
  };

  const drawRecent = (): void => {
    const title = createTitle("Recent");
    const head = append(element("div", "list-head"), title);
    if (home === null || home.recent.length === 0) {
      content.replaceChildren(head);
      return;
    }
    const name = (change: RecentChange): string => (change.key.kind === "folder" ? change.place : changeName(change.key));
    const found = home.recent.filter((change) => find === "" || matchesFind({ name: name(change), detail: change.title }, find));
    content.replaceChildren(head, found.length === 0 ? nothingCalled() : createRecentRows(found, look, title, leaveFor));
    showWhereLeft();
  };

  const chooseNotice = (subject: Subject): HTMLElement => {
    const cancel = button("button", "Cancel");
    cancel.addEventListener("click", cancelComparing);
    const notice = append(element("div", "choose"), element("b", "", `Compare ${subjectName(subject)} with what?`), element("span", "", "Pick a branch, a tag or a commit."), cancel);
    notice.tabIndex = -1;
    return notice;
  };

  /** A folder that a map sent: its repository is the one whose folders it is among. */
  const findRepositoryOf = async (subject: Extract<Subject, { readonly kind: "folder" }>): Promise<void> => {
    content.replaceChildren(chooseNotice(subject), waiting("Finding the folder's repository"));
    // Drawing again while this looks does not start it again.
    if (findingFor === subject.folder) return;
    findingFor = subject.folder;
    const isStillAsked = (): boolean => place.repository === null && place.subject?.kind === "folder" && place.subject.folder === subject.folder;
    for (const one of known.filter((candidate) => candidate.folders > 0)) {
      const loaded = loadedOf(one);
      await (loaded.foldersAsked ?? askFolders(one, loaded));
      if (!isStillAsked()) break;
      if (loaded.folders?.kind === "done" && loaded.folders.value.some((folder) => folder.folder === subject.folder)) {
        findingFor = null;
        goTo({ ...listOf(one, "branches"), subject }, false);
        return;
      }
    }
    findingFor = null;
    if (!isStillAsked()) return;
    const unknown: Problem = { code: "not_found", message: "Tree Glance knows no repository on GitHub for this folder.", advice: "What a folder can be compared with is listed from GitHub." };
    content.replaceChildren(chooseNotice(subject), ...problemNotice(unknown, null));
  };

  const drawTargets = (repository: RepositoryName, onGitHub: Repository, asked: Subject, title: HTMLElement): HTMLElement[] => {
    if (!isPointList(place.list)) return [];
    const subject = completeSubject(asked, onGitHub);
    if (subject.kind === "pull" && subject.head === "") {
      const unknown: Problem = { code: "not_found", message: `#${subject.number} is not among the pull requests listed here.`, advice: "Open it, then choose Change on its map." };
      return problemNotice(unknown, null);
    }
    const list = place.list;
    const all = targetRows(onGitHub, list, subject);
    const rows = all.filter((row) => find === "" || matchesFind(row, find));
    const from = stopNote(listedFrom(onGitHub, list, "all"), list === "branches", find, rows.length);
    const parts: HTMLElement[] = [];
    if (rows.length > 0) parts.push(createRows(rows.map((row) => createTargetRow(row, pickedAddress(repository, subject, list, row.ref))), title));
    else if (all.length === 0) parts.push(note(NOTHING_IN[list]));
    else if (from === "") parts.push(nothingCalled());
    if (from !== "") parts.push(note(from));
    return parts;
  };

  /** A repository with no folder here yet says how one gets here, with the way to choose one. */
  const noFolders = (name: string): HTMLElement => {
    const empty = element("div", "list-empty");
    empty.append(icon("folder"), element("p", "", `No folder of ${name} is here yet. One whose origin is this repository shows here, with its worktrees, once you open it.`));
    const act = element("p", "list-empty-act");
    if (home?.canChooseFolder === true) {
      const choose = button("button", "Choose a folder");
      choose.addEventListener("click", host.chooseFolder);
      act.append(choose, "or drop one anywhere on this page");
    } else {
      act.append("Drop one anywhere on this page.");
    }
    empty.append(act);
    return empty;
  };

  /** A list of folders: the ones with something new, then the rest behind one line. `empty` is what it says when there are none. */
  const drawFolderRows = (answer: Answer<RepositoryFolder[]> | null | undefined, title: HTMLElement, retry: () => void, empty: () => HTMLElement, canCompare: boolean): HTMLElement[] => {
    if (answer === undefined || answer === null) return [waiting("Reading the folders")];
    if (answer.kind === "problem") return problemNotice(answer.problem, retry);
    const { fresh, rest } = folderRows(answer.value);
    const row = (one: PickerRow): HTMLElement => createRow(one, canCompare);
    if (find !== "") {
      const found = [...fresh, ...rest].filter((one) => matchesFind(one, find));
      return found.length === 0 ? [nothingCalled()] : [createRows(found.map(row), title)];
    }
    if (fresh.length + rest.length === 0) return [empty()];
    const parts: HTMLElement[] = [];
    const shown = areAllFoldersListed ? [...fresh, ...rest] : fresh;
    if (shown.length > 0) parts.push(createRows(shown.map(row), title));
    if (rest.length > 0) {
      const toggle = button("text-button", areAllFoldersListed ? "Hide them" : "List them");
      toggle.setAttribute("aria-expanded", String(areAllFoldersListed));
      toggle.addEventListener("click", () => {
        areAllFoldersListed = !areAllFoldersListed;
        draw();
        content.querySelector<HTMLElement>(".list-more .text-button")?.focus();
      });
      parts.push(append(element("p", "list-more"), `${plural(rest.length, "more has", "more have")} nothing new. `, toggle));
    }
    return parts;
  };

  const drawFolders = (repository: RepositoryName, loaded: Loaded, title: HTMLElement): HTMLElement[] => {
    // A repository that no folder on the list is a checkout of has none to read.
    if (loaded.folders === undefined && knownAs(repository).folders === 0) return find === "" ? [noFolders(`${repository.owner}/${repository.repo}`)] : [nothingCalled()];
    if (loaded.folders === undefined) void askFolders(repository, loaded);
    const retry = (): void => {
      void askFolders(repository, loaded);
      draw();
    };
    return drawFolderRows(loaded.folders, title, retry, () => noFolders(`${repository.owner}/${repository.repo}`), true);
  };

  /** One of a repository's lists on GitHub, or of a folder's own git: its rows, and where it stops when there is more than it holds. */
  const drawRows = (all: readonly PickerRow[], from: string, isPart: boolean, nothing: string, title: HTMLElement, canCompare: boolean): HTMLElement[] => {
    const rows = all.filter((row) => find === "" || matchesFind(row, find));
    const stops = stopNote(from, isPart, find, rows.length);
    const parts: HTMLElement[] = [];
    if (rows.length > 0) parts.push(createRows(rows.map((row) => createRow(row, canCompare)), title));
    else if (find === "") parts.push(note(nothing));
    else if (stops === "") parts.push(nothingCalled());
    if (stops !== "") parts.push(note(stops));
    return parts;
  };

  const drawList = (onGitHub: Repository, title: HTMLElement): HTMLElement[] => {
    const { list, show, who: whose } = place;
    const compare = githubCompare(onGitHub);
    if (list === "pulls") {
      // The merged ones are some of the merged and closed ones, and the reader's own are some of any.
      const isPart = show === "merged" || show === "closed" || whose !== "any";
      const nothing = whose === "mine" ? "None of these are yours." : whose === "review" ? "None of these ask for your review." : NO_PULLS[show];
      return drawRows(pullRows(onGitHub, show, whose), listedFrom(onGitHub, list, show), isPart, nothing, title, true);
    }
    const all = list === "branches" ? branchRows(onGitHub, compare) : list === "commits" ? commitRows(onGitHub, compare) : tagRows(onGitHub, compare);
    const parts = drawRows(all, listedFrom(onGitHub, list, show), list === "branches", NOTHING_IN[list], title, true);
    if (list === "branches" && onGitHub.branchesMerged > 0 && find === "") {
      const merged = onGitHub.branchesMerged;
      parts.push(note(`${plural(merged, "branch", "branches")} whose pull request was merged ${merged === 1 ? "is" : "are"} not listed.`));
    }
    return parts;
  };

  /** Above the pull requests: whose they are, then which state. Open comes first, and is what the list starts with. */
  const createPullTools = (repository: RepositoryName, onGitHub: Repository): HTMLElement => {
    const tools = element("div", "list-tools");
    const here = { ...listOf(repository, "pulls"), show: place.show, who: place.who };
    const counts = countPulls(onGitHub, place.show);
    const whoButton = (value: Exclude<PullWho, "any">, name: string, count: number): void => {
      // Nothing to narrow down to is no button, unless it is the one that is on.
      if (onGitHub.login === "" || (count === 0 && place.who !== value)) return;
      const toggle = button("button is-toggle", `${name} ${formatCount(count)}`);
      toggle.setAttribute("aria-pressed", String(place.who === value));
      toggle.addEventListener("click", () => showAs({ ...here, who: place.who === value ? "any" : value }));
      tools.append(toggle);
    };
    whoButton("mine", "Mine", counts.mine);
    whoButton("review", "Review requested", counts.review);
    const filter = createSegmented<PullShow>(
      "",
      "Which pull requests",
      [
        { value: "open", face: `Open ${formatCount(onGitHub.totals.pullsOpen)}`, label: "" },
        { value: "merged", face: "Merged", label: "" },
        { value: "closed", face: "Closed", label: "" },
        { value: "all", face: "All", label: "" },
      ],
      (show) => showAs({ ...here, show }),
    );
    filter.show(place.show);
    tools.append(filter.root);
    return tools;
  };

  const drawRepository = (repository: RepositoryName): void => {
    const { subject, list } = place;
    const loaded = loadedOf(repository);
    if (loaded.onGitHub === undefined) askGitHub(repository, loaded);
    // Their number is in the rail, so they are read as soon as there are any.
    if (loaded.folders === undefined && knownAs(repository).folders > 0) void askFolders(repository, loaded);
    const onGitHub = loaded.onGitHub?.kind === "done" ? loaded.onGitHub.value : null;
    // A repository that is not in the rail has no lists there: until GitHub answers for it, the page is about the repository.
    const isNamedOnly = !isKnown(repository) && onGitHub === null;
    const title = createTitle(isNamedOnly ? `${repository.owner}/${repository.repo}` : LIST_NAMES[list]);
    const head = append(element("div", "list-head"), title);
    if (list === "pulls" && subject === null && onGitHub !== null) head.append(createPullTools(repository, onGitHub));
    const parts: HTMLElement[] = subject === null ? [head] : [chooseNotice(subject), head];
    if (list === "folders" && subject === null && !isNamedOnly) {
      parts.push(...drawFolders(repository, loaded, title));
    } else if (loaded.onGitHub === null || loaded.onGitHub === undefined) {
      parts.push(waiting("Asking GitHub"));
    } else if (loaded.onGitHub.kind === "problem") {
      parts.push(...repositoryProblem(repository, loaded, loaded.onGitHub));
    } else if (subject !== null) {
      parts.push(...drawTargets(repository, loaded.onGitHub.value, subject, title));
    } else {
      parts.push(...drawList(loaded.onGitHub.value, title));
    }
    content.replaceChildren(...parts);
    showWhereLeft();
  };

  /** A folder that is on this computer only: what its own git holds, each compared as a repository's on GitHub is. */
  const drawLocal = (folder: string): void => {
    const { list } = place;
    const loaded = localOf(folder);
    if (loaded.contents === undefined) askLocal(folder, loaded);
    if (loaded.worktrees === undefined) askWorktrees(folder, loaded);
    const title = createTitle(LIST_NAMES[list]);
    const parts: HTMLElement[] = [append(element("div", "list-head"), title)];
    if (list === "folders") {
      const retry = (): void => {
        askWorktrees(folder, loaded);
        draw();
      };
      parts.push(...drawFolderRows(loaded.worktrees, title, retry, () => note(NOTHING_IN.folders), false));
    } else if (loaded.contents === null || loaded.contents === undefined) {
      parts.push(waiting("Reading the folder"));
    } else if (loaded.contents.kind === "problem") {
      parts.push(
        ...problemNotice(loaded.contents.problem, () => {
          askLocal(folder, loaded);
          draw();
        }),
      );
    } else {
      const contents = loaded.contents.value;
      const compare = localCompare(folder);
      const all = list === "commits" ? commitRows(contents, compare) : list === "tags" ? tagRows(contents, compare) : branchRows(contents, compare);
      parts.push(...drawRows(all, listedFrom(contents, list, "all"), false, NOTHING_IN[list], title, false));
    }
    content.replaceChildren(...parts);
    showWhereLeft();
  };

  const draw = (): void => {
    const { repository, subject, folder } = place;
    page.classList.remove("is-asking-login");
    drawRail();
    // The hint is about getting a folder here, which only the list of what was opened has use for.
    page.classList.toggle("is-listing", !isPage(place, "recent"));
    const local = localFolders.find((one) => one.folder === folder);
    const named =
      repository !== null
        ? `${repository.owner}/${repository.repo}`
        : folder !== ""
          ? folderName(folder)
          : isPage(place, "account")
            ? ADD_NAME
            : isPage(place, "for-you")
              ? FOR_YOU_NAME
              : isPage(place, "repositories")
                ? REPOSITORIES_NAME
                : "";
    document.title = named === "" ? "Tree Glance" : `${named} · Tree Glance`;
    // The map's way back is to a list, not into the middle of a question.
    if (subject === null) rememberPickerAddress(pickerAddress(place));
    if (repository !== null) drawRepository(repository);
    else if (subject?.kind === "folder") void findRepositoryOf(subject);
    else if (folder !== "" && local !== undefined) drawLocal(folder);
    else if (isPage(place, "account")) drawAccount();
    else if (isPage(place, "for-you")) drawForYou();
    else if (isPage(place, "repositories")) drawRepositories();
    else drawRecent();
    // What is no longer on the page waits for nothing.
    if (accessNotice !== null && !accessNotice.notice.root.isConnected) dropAccessNotice();
  };

  column.classList.add("picker-column");
  askHome();
  askForYou();
  drawFoot();
  draw();

  return {
    find: (text) => {
      if (text === find) return;
      find = text;
      draw();
    },
    openFirst: () => {
      if (place.repository === null && place.subject !== null) return "no list";
      const first = content.querySelector<HTMLElement>(".changes .change");
      first?.click();
      return first === null ? "nothing" : "opened";
    },
    show: (next, answer) => {
      if (next.repository !== null && answer !== undefined) {
        loadedOf(next.repository).onGitHub = answer;
        if (answer.kind === "done") learn(answer.value);
      }
      goTo(next, true);
    },
    refresh: () => {
      left = readClickedList();
      askHome();
    },
  };
}
