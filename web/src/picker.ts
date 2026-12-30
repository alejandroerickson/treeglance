// The picker: the page where a change is chosen, once Tree Glance knows a
// repository. A rail lists what was opened before and each repository with
// its lists; the column beside it has the box and one list. What a row is
// compared with is chosen row by row: "Compare with…" asks about that one
// item, and the lists then offer what it can be compared with.
//
// Where the reader is lives in the address (picker-place.ts), so the rail's
// items are links and Back works. What the lists say is in picker-rows.ts.

import { type AppBridge, appBridge } from "./app-bridge.ts";
import { changeAddress } from "./address.ts";
import { type Answer, fetchAccount, fetchHome, fetchRepository, fetchRepositoryFolders } from "./api-local.ts";
import { type AskAgain, createAskAgain } from "./ask-again.ts";
import type { ChangeKey, Home, Problem } from "./decode-local.ts";
import type { Tree } from "./decode.ts";
import type { Account, KnownRepository, Repository, RepositoryFolder } from "./decode-repository.ts";
import { append, button, element } from "./dom.ts";
import { filesOfTree } from "./files.ts";
import { formatAdditions, formatAgo, formatCount, formatDeletions, plural } from "./format.ts";
import { icon, type IconName } from "./icons.ts";
import type { Look } from "./look.ts";
import { type AccessNotice, createAccessNotice, createNotice, NO_ACCESS, NO_LOGIN, offerAccess } from "./notice.ts";
import {
  ACCOUNT,
  isPointList,
  listOf,
  type ListKind,
  LISTS,
  parsePickerPlace,
  pickedAddress,
  pickerAddress,
  type PickerPlace,
  type PullShow,
  RECENT,
  type Subject,
  subjectName,
} from "./picker-place.ts";
import { type AccountRow, accountRows, branchRows, commitRows, completeSubject, countOpenPulls, folderRows, matchesFind, type PickerRow, pullRows, tagRows, targetRows, type TargetRow } from "./picker-rows.ts";
import { createRecentRows, showFolderHint, THUMBNAIL_HEIGHT, THUMBNAIL_WIDTH } from "./recent.ts";
import type { RepositoryName } from "./route.ts";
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
  /** Goes to a place in the picker, as a click in the rail does. */
  readonly show: (place: PickerPlace) => void;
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
/** The page where a repository is chosen from the reader's own on GitHub, and the way to it in the rail. */
const ADD_NAME = "Add a repository";
const WORDS_FOR_RECENT = "Paste a link from GitHub, or a folder's path";
const WORDS_FOR_LIST = "Paste a link from GitHub, or find in this list";
/** Marks the history entry that "Compare with…" made, so that Cancel can go back over it. */
const COMPARE_STATE = "treeglance-compare";

/** What the picker has asked about one repository: `undefined` before it asks, `null` while the answer is on its way. */
interface Loaded {
  onGitHub: Answer<Repository> | null | undefined;
  /** Not asked for until the repository has folders, or their list is opened. */
  folders: Answer<RepositoryFolder[]> | null | undefined;
  /** Done once the folders are there. */
  foldersAsked: Promise<void> | null;
}

function repositoryId(name: RepositoryName): string {
  return `${name.owner}/${name.repo}`.toLowerCase();
}

/** The same change on the list of what was opened before, whose small map a row can show. */
function changeId(key: ChangeKey): string {
  if (key.kind === "folder") return `folder ${key.folder}`;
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

export function createPicker(host: PickerHost, opened: readonly KnownRepository[]): Picker {
  const { page, column, input, look } = host;
  const content = host.list;
  const rail = element("nav", "rail");
  rail.setAttribute("aria-label", "Repositories");
  const railItems = element("div", "rail-items");
  append(rail, host.brand, railItems);
  page.classList.add("is-picker");
  page.prepend(rail);
  // The list's own heading is the page's, and the box says in itself what it takes.
  host.heading.hidden = true;
  host.label.classList.add("visually-hidden");
  // What is typed here may be words to find, which are no link and no path.
  input.classList.remove("mono");

  /** The repositories in the rail: the ones Tree Glance knew when the page was shown, then the ones that GitHub answered for since. */
  const known: KnownRepository[] = [...opened];
  const loads = new Map<string, Loaded>();
  let place = parsePickerPlace(window.location.search);
  let home: Home | null = null;
  let previews = new Map<string, Tree>();
  let find = "";
  let areAllFoldersListed = false;
  /** Where the reader was when they left for a map, until the list they left is drawn again. */
  let left: ClickedList | null = readClickedList();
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

  const askGitHub = (name: RepositoryName, loaded: Loaded): void => {
    loaded.onGitHub = null;
    void fetchRepository(name).then((answer) => {
      loaded.onGitHub = answer;
      if (answer.kind === "done") learn(answer.value);
      draw();
    });
  };

  /** A repository that GitHub answered for stays in the rail, wherever the reader goes next. Tree Glance remembers it too. */
  const learn = (repository: RepositoryName): void => {
    if (known.some((one) => repositoryId(one) === repositoryId(repository))) return;
    known.push({ owner: repository.owner, repo: repository.repo, folders: 0 });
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

  /** The repositories that the reader's account has on GitHub: `undefined` before they are asked for, `null` while the answer is on its way. */
  let account: Answer<Account> | null | undefined;

  const askAccount = (): void => {
    account = null;
    void fetchAccount().then((answer) => {
      account = answer;
      if (place.account) draw();
    });
  };

  const knownAs = (name: RepositoryName): KnownRepository => known.find((one) => repositoryId(one) === repositoryId(name)) ?? { owner: name.owner, repo: name.repo, folders: 0 };

  /** The repositories in the rail: the ones Tree Glance knows, and the one in the address when that is another. */
  const shownRepositories = (): KnownRepository[] => {
    const { repository } = place;
    if (repository === null || known.some((one) => repositoryId(one) === repositoryId(repository))) return [...known];
    return [...known, knownAs(repository)];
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
    draw();
    window.scrollTo(0, 0);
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
    draw();
    // Whatever had the focus may be gone: the list's heading is where its reader starts again.
    if (document.activeElement === document.body) content.querySelector<HTMLElement>(".list-title")?.focus({ preventScroll: true });
  });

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

  const drawRail = (): void => {
    const { repository, subject } = place;
    const isChoosing = subject !== null;
    const focused = document.activeElement instanceof HTMLAnchorElement && railItems.contains(document.activeElement) ? document.activeElement.getAttribute("href") : null;
    const items: HTMLElement[] = [railItem("", "clock", "Recent", "", "", RECENT, repository === null && !isChoosing && !place.account, isChoosing), element("div", "rail-title", "Repositories")];
    for (const one of shownRepositories()) {
      const isSelected = repository !== null && repositoryId(one) === repositoryId(repository);
      const loaded = loads.get(repositoryId(one));
      const listed = loaded?.folders?.kind === "done" ? loaded.folders.value.length : null;
      const folders = listed ?? one.folders;
      const where = folders > 0 ? `GitHub · ${plural(folders, "folder", "folders")} here` : "GitHub";
      const name = `${one.owner}/${one.repo}`;
      items.push(railItem("is-repository", "repository", name, where, "", listOf(one, "pulls"), false, isChoosing));
      if (!isSelected) continue;
      const onGitHub = loaded?.onGitHub?.kind === "done" ? loaded.onGitHub.value : null;
      const counts: Readonly<Record<ListKind, string>> = {
        pulls: onGitHub === null ? "" : `${formatCount(countOpenPulls(onGitHub))} open`,
        branches: onGitHub === null ? "" : formatCount(onGitHub.branches.length),
        commits: "",
        tags: onGitHub === null ? "" : formatCount(onGitHub.tags.length),
        folders: listed === null ? "" : formatCount(listed),
      };
      const lists = element("div", "rail-lists");
      lists.setAttribute("role", "group");
      lists.setAttribute("aria-label", name);
      for (const list of LISTS) {
        if (list === "folders" && folders === 0 && place.list !== "folders") continue;
        const isOff = isChoosing && !isPointList(list);
        lists.append(railItem("is-list", null, LIST_NAMES[list], "", counts[list], { ...listOf(one, list), subject }, place.list === list, isOff));
      }
      items.push(lists);
    }
    // The way to one that is not here yet: the reader's own on GitHub, to choose from.
    items.push(railItem("is-add", "plus", ADD_NAME, "", "", ACCOUNT, place.account, isChoosing));
    railItems.replaceChildren(...items);
    if (focused !== null) railItems.querySelector<HTMLElement>(`a[href="${CSS.escape(focused)}"]`)?.focus();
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

  const createRow = (row: PickerRow): HTMLElement => {
    const address = row.key === null ? "" : changeAddress(row.key);
    // Without something to compare it with, a click asks.
    const main = address === "" ? button("change", "") : element("a", "change");
    if (main instanceof HTMLAnchorElement) {
      main.href = address;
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
    const item = append(element("li", "change-row has-compare"), main);
    if (address !== "") {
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
    append(anchor, rowText("repository", row.name, row.detail), append(element("span", "change-facts"), element("span", "", when(row.whenMs))));
    return append(element("li", "change-row"), anchor);
  };

  const createRows = (rows: readonly HTMLElement[], title: HTMLElement): HTMLElement => {
    const list = element("ul", "changes");
    list.setAttribute("aria-labelledby", title.id);
    list.append(...rows);
    return list;
  };

  /** Back from a map, the list is where it was left, and says which row was opened. */
  const showWhereLeft = (): void => {
    const rows = content.querySelectorAll<HTMLAnchorElement>("a.change");
    // Not before its rows are there: a list is asked for first.
    if (left === null || left.address !== pickerAddress(place) || rows.length === 0) return;
    const { last, scroll } = left;
    left = null;
    for (const anchor of rows) {
      if (anchor.getAttribute("href") === last) anchor.setAttribute("aria-current", "true");
    }
    window.scrollTo(0, scroll);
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

  /** In the app, the way to sign in where a list would be. One for the page, so that a code it shows outlives a redraw. */
  let loginNotice: HTMLElement | null = null;

  const problemNotice = (problem: Problem, retry: (() => void) | null): HTMLElement[] => {
    if (problem.code === NO_LOGIN && appBridge !== null) {
      // A missing login is asked for here, once: the box above stops asking while this does. Signing in shows the page again, so there is nothing to try again.
      page.classList.add("is-asking-login");
      loginNotice ??= createNotice(problem, "alert");
      return [loginNotice];
    }
    const notice = createNotice(problem, "alert", false);
    notice.setAttribute("role", "alert");
    if (retry === null) return [notice];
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
    // Choosing repositories on GitHub is what ends this, so the list waits for it and shows itself: there is nothing to try again.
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
        draw();
      });
      notice.root.setAttribute("role", "alert");
      accessNotice = { answer, notice };
    }
    return [accessNotice.notice.root];
  };

  /**
   * In the app, the line under the account's repositories that leads to GitHub's page, where Tree Glance is let into more of
   * them. GitHub tells the app nothing when that is done, so while the list is shown it is asked for again (see ask-again.ts).
   * Both are kept for as long as the list is the same, so that drawing the page again does not start the waiting again.
   */
  let accountWatch: { readonly answer: Answer<Account>; readonly again: AskAgain; readonly line: HTMLElement } | null = null;

  const dropAccountWatch = (): void => {
    accountWatch?.again.stop();
    accountWatch = null;
  };

  const watchAccount = (shown: Extract<Answer<Account>, { readonly kind: "done" }>, bridge: AppBridge): HTMLElement => {
    if (accountWatch?.answer === shown) return accountWatch.line;
    dropAccountWatch();
    const names = (list: Account): string => list.repositories.map(repositoryId).sort().join(" ");
    const ask = async (): Promise<Answer<Account> | null> => {
      if (!place.account) return null;
      const next = await fetchAccount();
      if (next.kind === "problem") throw new Error(next.problem.code);
      // The order follows what was pushed last, which is no reason to draw the list again.
      return names(next.value) !== names(shown.value) ? next : null;
    };
    const again = createAskAgain(ask, (next) => {
      if (account !== shown) return;
      account = next;
      if (place.account) draw();
    });
    const line = element("div", "list-more list-access");
    line.hidden = true;
    void bridge.login().then(async ({ installAddress }) => {
      // A login from a token reads what the token reads, and GitHub has no page of Tree Glance's for it.
      if (installAddress === "") return;
      line.append(element("span", "", "A private repository is listed once Tree Glance may read it."));
      await offerAccess(line, bridge, again.often);
      line.hidden = false;
    });
    accountWatch = { answer: shown, again, line };
    return line;
  };

  const drawAccount = (): void => {
    const title = createTitle(ADD_NAME);
    const parts: HTMLElement[] = [append(element("div", "list-head"), title)];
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
      const all = accountRows(account.value);
      const rows = all.filter((row) => find === "" || matchesFind(row, find));
      if (rows.length > 0) parts.push(createRows(rows.map(createAccountRow), title));
      else parts.push(element("p", "list-more", all.length === 0 ? `GitHub lists no repositories for ${login}.` : `Nothing here is called “${find}”.`));
      if (total > repositories.length && find === "") {
        parts.push(element("p", "list-more", `These are the ${formatCount(repositories.length)} that were pushed to last, of ${formatCount(total)}. Any other opens by its link.`));
      }
      if (appBridge !== null) parts.push(watchAccount(account, appBridge));
    }
    content.replaceChildren(...parts);
  };

  const drawRecent = (): void => {
    const title = createTitle("Recent");
    const head = append(element("div", "list-head"), title);
    if (home === null || home.recent.length === 0) {
      content.replaceChildren(head);
      return;
    }
    content.replaceChildren(head, createRecentRows(home.recent, look, title, leaveFor));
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
    if (rows.length === 0) return [element("p", "list-more", all.length === 0 ? NOTHING_IN[list] : `Nothing here is called “${find}”.`)];
    return [createRows(rows.map((row) => createTargetRow(row, pickedAddress(repository, subject, list, row.ref))), title)];
  };

  const drawFolders = (repository: RepositoryName, loaded: Loaded, title: HTMLElement): HTMLElement[] => {
    if (loaded.folders === undefined) void askFolders(repository, loaded);
    const answer = loaded.folders;
    if (answer === undefined || answer === null) return [waiting("Reading the folders")];
    if (answer.kind === "problem") {
      return problemNotice(answer.problem, () => {
        void askFolders(repository, loaded);
        draw();
      });
    }
    const { fresh, rest } = folderRows(answer.value);
    if (find !== "") {
      const found = [...fresh, ...rest].filter((row) => matchesFind(row, find));
      return found.length === 0 ? [element("p", "list-more", `Nothing here is called “${find}”.`)] : [createRows(found.map(createRow), title)];
    }
    if (fresh.length + rest.length === 0) return [element("p", "list-more", NOTHING_IN.folders)];
    const parts: HTMLElement[] = [];
    const shown = areAllFoldersListed ? [...fresh, ...rest] : fresh;
    if (shown.length > 0) parts.push(createRows(shown.map(createRow), title));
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

  const drawList = (onGitHub: Repository, title: HTMLElement): HTMLElement[] => {
    const { list } = place;
    const all = list === "pulls" ? pullRows(onGitHub, place.show) : list === "branches" ? branchRows(onGitHub) : list === "commits" ? commitRows(onGitHub) : tagRows(onGitHub);
    const rows = all.filter((row) => find === "" || matchesFind(row, find));
    const parts: HTMLElement[] = [];
    if (rows.length > 0) parts.push(createRows(rows.map(createRow), title));
    else parts.push(element("p", "list-more", find === "" ? NOTHING_IN[list] : `Nothing here is called “${find}”.`));
    if (list === "branches" && onGitHub.branchesMerged > 0 && find === "") {
      const merged = onGitHub.branchesMerged;
      parts.push(element("p", "list-more", `${plural(merged, "branch", "branches")} whose pull request was merged ${merged === 1 ? "is" : "are"} not listed.`));
    }
    return parts;
  };

  const createPullFilter = (repository: RepositoryName, onGitHub: Repository | null): HTMLElement => {
    const open = onGitHub === null ? "Open" : `Open ${formatCount(countOpenPulls(onGitHub))}`;
    const filter = createSegmented<PullShow>(
      "",
      "Which pull requests",
      [
        { value: "all", face: "All", label: "" },
        { value: "open", face: open, label: "" },
        { value: "merged", face: "Merged", label: "" },
        { value: "closed", face: "Closed", label: "" },
      ],
      (show) => {
        // The same list, so what the reader typed to find in it stays.
        place = { ...listOf(repository, "pulls"), show };
        window.history.replaceState(window.history.state, "", pickerAddress(place));
        draw();
        content.querySelector<HTMLElement>('.list-head [aria-pressed="true"]')?.focus();
      },
    );
    filter.show(place.show);
    return filter.root;
  };

  const drawRepository = (repository: RepositoryName): void => {
    const { subject, list } = place;
    const loaded = loadedOf(repository);
    if (loaded.onGitHub === undefined) askGitHub(repository, loaded);
    // Their number is in the rail, so they are read as soon as there are any.
    if (loaded.folders === undefined && knownAs(repository).folders > 0) void askFolders(repository, loaded);
    const onGitHub = loaded.onGitHub?.kind === "done" ? loaded.onGitHub.value : null;
    const title = createTitle(LIST_NAMES[list]);
    const head = append(element("div", "list-head"), title);
    if (list === "pulls" && subject === null) head.append(createPullFilter(repository, onGitHub));
    const parts: HTMLElement[] = subject === null ? [head] : [chooseNotice(subject), head];
    if (list === "folders" && subject === null) {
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

  const draw = (): void => {
    const { repository, subject } = place;
    page.classList.remove("is-asking-login");
    drawRail();
    const isListing = repository !== null || subject !== null || place.account;
    // The hint is about folders, which a list of a repository's own has no use for.
    page.classList.toggle("is-listing", isListing);
    const words = isListing ? WORDS_FOR_LIST : WORDS_FOR_RECENT;
    input.placeholder = words;
    host.label.textContent = words;
    const named = repository !== null ? `${repository.owner}/${repository.repo}` : place.account ? ADD_NAME : "";
    document.title = named === "" ? "Tree Glance" : `${named} · Tree Glance`;
    // The map's way back is to a list, not into the middle of a question.
    if (subject === null) rememberPickerAddress(pickerAddress(place));
    if (repository !== null) drawRepository(repository);
    else if (subject?.kind === "folder") void findRepositoryOf(subject);
    else if (place.account) drawAccount();
    else drawRecent();
    // What is no longer on the page waits for nothing.
    if (accessNotice !== null && !accessNotice.notice.root.isConnected) dropAccessNotice();
    if (accountWatch !== null && (!place.account || accountWatch.answer !== account)) dropAccountWatch();
  };

  column.classList.add("picker-column");
  askHome();
  draw();

  return {
    find: (text) => {
      if (text === find) return;
      find = text;
      if (place.repository !== null || place.account) draw();
    },
    openFirst: () => {
      if (place.repository === null && !place.account) return "no list";
      const first = content.querySelector<HTMLElement>(".changes .change");
      first?.click();
      return first === null ? "nothing" : "opened";
    },
    show: (next) => goTo(next, true),
    refresh: () => {
      left = readClickedList();
      askHome();
    },
  };
}
