// Tree Glance as an app. It shows Tree Glance's page in a window of its own, starts
// Tree Glance's program as a part of itself (helper.ts), and holds the GitHub
// login (account.ts). Nothing has to be installed first, and nothing is left
// running once the last window is closed.
//
// The page has the address treeglance://app/… whatever port the program got, so
// that what a reader chose for every map is still there the next time.

import { app, BrowserWindow, clipboard, dialog, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, Menu, type MenuItemConstructorOptions, nativeTheme, net, protocol, shell } from "electron";
import { join } from "node:path";

import type { AppAccess, AppLogin, SignInEnd, SignInStart } from "../../web/src/app-bridge.ts";
import { Account } from "./account.ts";
import { type DeviceCode, fetchHasInstallation, fetchLogin, type Fetch, isToken, LoginProblem, renewTokens, requestDeviceCode, TokenRefused, waitForToken } from "./github-login.ts";
import { Helper } from "./helper.ts";
import { isDueForRenewal, type Login, loginFromPastedToken, loginFromTokens } from "./login.ts";
import { createLog } from "./log.ts";
import { forwardedHeaders, isOwnPage, isWebPage, PAGE_ORIGIN, PAGE_SCHEME, problemAnswer } from "./pages.ts";
import { isGround, isThemeChoice, Settings } from "./settings.ts";

/**
 * Tree Glance's registration as a GitHub App, set when the app is built: see
 * desktop/app.config.json. Without a client ID the build can only take a
 * token. The slug is the app's name in GitHub's addresses.
 */
declare const GITHUB_CLIENT_ID: string;
declare const GITHUB_APP_SLUG: string;
const HOMEPAGE = "https://github.com/alejandroerickson/treeglance";
const USER_AGENT = "treeglance";
/** Where the program serves the license and the notices (NOTICE.md). */
const LICENSES_PATH = "/licenses.txt";
const COPYRIGHT = "Copyright © 2026 Alejandro Erickson. Parts copyright © 2026 Mateusz Radomski.";
const CREDITS = "A change drawn as one map of its files. Tree Glance started from wtreef by Mateusz Radomski. Help > Licenses has the rest.";
/** What the program answers when GitHub does not take the login, or there is none. */
const HTTP_UNAUTHORIZED = 401;
const RECHECK_APART_MS = 60_000;

protocol.registerSchemesAsPrivileged([{ scheme: PAGE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

// Everything of Tree Glance's is in one folder of the person's own. The program
// keeps its list there, so the app's files go one level down.
if (!app.commandLine.hasSwitch("user-data-dir")) app.setPath("userData", join(app.getPath("appData"), "treeglance", "app"));

/** What went wrong, for afterwards: an app opened from the Dock has nowhere else to say it. Help > Show Log finds it. */
const LOG_FILE = join(app.getPath("userData"), "app.log");
const log = createLog(LOG_FILE);
const report = (error: unknown): void => log(error instanceof Error ? (error.stack ?? error.message) : String(error));

const resources = app.isPackaged ? process.resourcesPath : join(__dirname, "..", "vendor", `${process.platform}-${process.arch}`);
const helper = new Helper(
  { program: join(resources, "helper", process.platform === "win32" ? "treeglance.exe" : "treeglance"), git: join(resources, "git") },
  log,
);
const account = new Account(join(app.getPath("userData"), "github-login"));
const settings = new Settings(join(app.getPath("userData"), "window.json"));

/** Says in the log when GitHub cannot be reached or refuses, with the address and never what was sent. */
const githubFetch: Fetch = async (url, init) => {
  const where = new URL(url).pathname;
  try {
    const response = await net.fetch(url, { ...init, headers: { ...init.headers, "User-Agent": USER_AGENT }, credentials: "omit", cache: "no-store" });
    if (!response.ok) log(`GitHub answered ${response.status} at ${where}`);
    return response;
  } catch (error) {
    if (init.signal?.aborted !== true) log(`GitHub could not be reached at ${where}: ${error instanceof Error ? error.message : String(error)}`);
    throw error;
  }
};
const sleep = (milliseconds: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, milliseconds);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new Error("cancelled"));
      },
      { once: true },
    );
  });

/* ---- windows ---- */

function openWindow(path = "/"): BrowserWindow {
  const saved = settings.read();
  // Plain text has no ground of its own and is drawn black, so its window is light whatever the theme.
  const isText = path === LICENSES_PATH;
  const window = new BrowserWindow({
    ...settings.placeNewWindow((BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0])?.getNormalBounds() ?? null),
    minWidth: 640,
    minHeight: 420,
    show: false,
    backgroundColor: isText ? "#ffffff" : saved.ground,
    webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  window.once("ready-to-show", () => window.show());
  if (!isText) window.on("close", () => settings.saveBounds(window.getNormalBounds()));
  const contents = window.webContents;
  // The window only ever shows Tree Glance's own pages. A link to GitHub opens in the person's browser.
  contents.on("will-navigate", (event, address) => {
    if (isOwnPage(address)) return;
    event.preventDefault();
    openOutside(address);
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (isOwnPage(url)) openWindow(url.slice(PAGE_ORIGIN.length));
    else openOutside(url);
    return { action: "deny" };
  });
  void window.loadURL(PAGE_ORIGIN + path);
  return window;
}

function openOutside(address: string): void {
  // Never a file or another program's scheme: a repository's file names are a stranger's.
  if (isWebPage(address)) void shell.openExternal(address);
}

function focusedWindow(): BrowserWindow {
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? openWindow();
  if (window.isMinimized()) window.restore();
  window.focus();
  return window;
}

function reloadWindows(): void {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.reload();
}

/* ---- the page ---- */

function servePages(): void {
  protocol.handle(PAGE_SCHEME, async (request) => {
    const address = new URL(request.url);
    const isAPI = address.pathname.startsWith("/api/");
    if (!isOwnPage(request.url)) return problemAnswer(isAPI, 404, "not_found", "This page does not exist.", "");
    try {
      const origin = await helper.origin();
      if (isAPI) await keepLoginFresh();
      const hasBody = request.method !== "GET" && request.method !== "HEAD";
      const answer = await net.fetch(origin + address.pathname + address.search, {
        method: request.method,
        headers: forwardedHeaders(request.headers),
        body: hasBody ? await request.arrayBuffer() : null,
        signal: request.signal,
        bypassCustomProtocolHandlers: true,
        credentials: "omit",
        cache: "no-store",
      });
      if (isAPI && answer.status === HTTP_UNAUTHORIZED) recheckLogin();
      return answer;
    } catch (error) {
      if (request.signal.aborted) throw error;
      report(error);
      return problemAnswer(isAPI, 502, "unreachable", "Tree Glance could not start its own program.", "Quit Tree Glance and open it again.");
    }
  });
}

/* ---- GitHub ---- */

interface SignIn {
  readonly code: DeviceCode;
  readonly cancel: AbortController;
  readonly end: Promise<SignInEnd>;
}

let signIn: SignIn | null = null;
/** One renewal at a time: the token that renews a login can be used once. */
let renewing: Promise<void> | null = null;

/**
 * Whether the person let the app into any repositories, which on GitHub is a
 * step after signing in. "some" is kept while the login lasts; "none" is asked
 * again, but not more often than ACCESS_APART_MS, while the page waits for it.
 */
let access: AppAccess = "unknown";
let accessAskedAtMs = 0;
let askingAccess: Promise<AppAccess> | null = null;
const ACCESS_APART_MS = 3000;

function forgetAccess(): void {
  access = "unknown";
  accessAskedAtMs = 0;
}

function checkAccess(): Promise<AppAccess> {
  const stored = account.read();
  // A token that somebody pasted reads what it reads: there is nothing to choose on GitHub.
  if (stored === null || stored.kind !== "app") return Promise.resolve("unknown");
  if (access === "some" || Date.now() - accessAskedAtMs < ACCESS_APART_MS) return Promise.resolve(access);
  askingAccess ??= (async (): Promise<AppAccess> => {
    accessAskedAtMs = Date.now();
    await keepLoginFresh();
    const current = account.read();
    if (current === null) return "unknown";
    const has = await fetchHasInstallation(githubFetch, current.token, new AbortController().signal).catch(() => null);
    // Signed out, or in as another, in the meantime: the answer is about nobody.
    if (account.read()?.login !== current.login) return "unknown";
    access = has === null ? "unknown" : has ? "some" : "none";
    return access;
  })().finally(() => {
    askingAccess = null;
  });
  return askingAccess;
}

function loginState(): AppLogin {
  const stored = account.read();
  return {
    signedIn: stored !== null,
    login: stored?.login ?? "",
    canUseBrowser: GITHUB_CLIENT_ID !== "",
    installAddress: stored?.kind === "app" && GITHUB_APP_SLUG !== "" ? `https://github.com/apps/${GITHUB_APP_SLUG}/installations/new` : "",
  };
}

function describe(error: unknown, cancel: AbortSignal): SignInEnd & { kind: "cancelled" | "problem" } {
  if (cancel.aborted) return { kind: "cancelled" };
  if (error instanceof LoginProblem) {
    log(`Sign-in stopped: ${error.message}`);
    return { kind: "problem", message: error.message };
  }
  report(error);
  return { kind: "problem", message: "Tree Glance could not sign in. Try again." };
}

/** Keeps the login, gives it to the program, and shows every window again as that person sees it. */
async function signInAs(login: Login): Promise<SignInEnd> {
  forgetAccess();
  await account.save(login);
  helper.useToken(login.token);
  buildMenu();
  reloadWindows();
  return { kind: "signedIn" };
}

async function startSignIn(): Promise<SignInStart> {
  signIn?.cancel.abort();
  signIn = null;
  if (GITHUB_CLIENT_ID === "") return { kind: "problem", message: "This build of Tree Glance cannot sign in through the browser. Use a token instead." };
  const cancel = new AbortController();
  try {
    const code = await requestDeviceCode(githubFetch, sleep, GITHUB_CLIENT_ID, cancel.signal);
    const end = waitForToken(githubFetch, sleep, GITHUB_CLIENT_ID, code, cancel.signal)
      .then(async (tokens) => signInAs(loginFromTokens(tokens, await fetchLogin(githubFetch, tokens.accessToken, cancel.signal), Date.now())))
      .catch((error: unknown) => describe(error, cancel.signal));
    signIn = { code, cancel, end };
    return { kind: "code", userCode: code.userCode };
  } catch (error) {
    const end = describe(error, cancel.signal);
    return { kind: "problem", message: end.kind === "problem" ? end.message : "Cancelled." };
  }
}

async function useToken(token: unknown): Promise<SignInEnd> {
  const text = typeof token === "string" ? token.trim() : "";
  if (!isToken(text)) return { kind: "problem", message: "That is not a GitHub token." };
  signIn?.cancel.abort();
  signIn = null;
  const cancel = new AbortController();
  try {
    return await signInAs(loginFromPastedToken(text, await fetchLogin(githubFetch, text, cancel.signal)));
  } catch (error) {
    return describe(error, cancel.signal);
  }
}

async function signOut(): Promise<void> {
  signIn?.cancel.abort();
  signIn = null;
  forgetAccess();
  await account.clear();
  helper.useToken("");
  buildMenu();
  reloadWindows();
}

/**
 * Renews a login that is about to run out, before the page's next question
 * goes to the program. Nobody notices: the program keeps running and no
 * window is shown again. When GitHub no longer takes what renews it, the
 * person is signed out, and the page offers to sign in. Without a connection
 * the login is kept for the next try.
 */
function keepLoginFresh(force = false): Promise<void> {
  const stored = account.read();
  if (stored === null || stored.refreshToken === null || GITHUB_CLIENT_ID === "") return Promise.resolve();
  if (!force && !isDueForRenewal(stored, Date.now())) return Promise.resolve();
  renewing ??= renewTokens(githubFetch, GITHUB_CLIENT_ID, stored.refreshToken, new AbortController().signal)
    .then(async (tokens) => {
      // Signed out, or in as another, in the meantime: the new login is nobody's.
      if (account.read() !== stored) return;
      const renewed = loginFromTokens(tokens, stored.login, Date.now());
      await account.save(renewed);
      helper.useToken(renewed.token);
    })
    .catch(async (error: unknown) => {
      if (error instanceof TokenRefused && account.read() === stored) await signOut();
      else if (!(error instanceof LoginProblem)) report(error);
    })
    .finally(() => {
      renewing = null;
    });
  return renewing;
}

/**
 * The program was told by GitHub that the login is no good, though the app
 * holds one: it was taken back on GitHub, or ran out early. A login that can
 * be renewed is, and the windows are shown again; any other is checked, and
 * dropped when GitHub does not take it.
 */
let rechecking: Promise<void> | null = null;
let recheckedAtMs = 0;
function recheckLogin(): void {
  const stored = account.read();
  // Not again at once: a login that GitHub keeps refusing must not show the windows again and again.
  if (stored === null || rechecking !== null || Date.now() - recheckedAtMs < RECHECK_APART_MS) return;
  recheckedAtMs = Date.now();
  const check = async (): Promise<void> => {
    if (stored.refreshToken !== null) {
      await keepLoginFresh(true);
      if (account.read() !== null && account.read() !== stored) reloadWindows();
      return;
    }
    try {
      await fetchLogin(githubFetch, stored.token, new AbortController().signal);
    } catch (error) {
      if (error instanceof TokenRefused && account.read() === stored) await signOut();
    }
  };
  rechecking = check().finally(() => {
    rechecking = null;
  });
}

/** At the start: a login may have run out, or been taken back on GitHub, since the app last ran. Offline, it is kept. */
async function checkLogin(): Promise<void> {
  await keepLoginFresh();
  const stored = account.read();
  if (stored === null) return;
  try {
    const login = await fetchLogin(githubFetch, stored.token, new AbortController().signal);
    if (login !== stored.login && account.read() === stored) {
      await account.save({ ...stored, login });
      buildMenu();
    }
  } catch (error) {
    if (error instanceof TokenRefused && account.read() === stored) recheckLogin();
  }
}

/* ---- what the page may ask ---- */

/** Only Tree Glance's own page, in the window's own frame, is answered. */
function isFromPage(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame;
  return frame !== null && frame === event.sender.mainFrame && isOwnPage(frame.url);
}

function answerPage(): void {
  const handle = <T>(channel: string, answer: (...values: unknown[]) => T | Promise<T>): void => {
    ipcMain.handle(channel, (event, ...values: unknown[]) => {
      if (!isFromPage(event)) throw new Error("not Tree Glance's page");
      return answer(...values);
    });
  };
  const hear = (channel: string, act: (event: IpcMainEvent, ...values: unknown[]) => void): void => {
    ipcMain.on(channel, (event, ...values: unknown[]) => {
      if (isFromPage(event)) act(event, ...values);
    });
  };
  handle("login", loginState);
  handle("access", checkAccess);
  handle("sign-in:start", startSignIn);
  handle("sign-in:finish", async (): Promise<SignInEnd> => (signIn === null ? { kind: "cancelled" } : signIn.end));
  handle("sign-in:token", useToken);
  hear("sign-in:open-page", () => {
    if (signIn === null) return;
    clipboard.writeText(signIn.code.userCode);
    openOutside(signIn.code.verificationUri);
  });
  hear("sign-in:cancel", () => {
    signIn?.cancel.abort();
    signIn = null;
  });
  hear("look", (event, choice, ground) => {
    if (!isThemeChoice(choice) || !isGround(ground)) return;
    nativeTheme.themeSource = choice === "auto" ? "system" : choice;
    BrowserWindow.fromWebContents(event.sender)?.setBackgroundColor(ground);
    settings.saveLook(choice, ground);
  });
}

/* ---- the menu ---- */

async function chooseFolder(): Promise<void> {
  const window = focusedWindow();
  const chosen = await dialog.showOpenDialog(window, { title: "Choose a folder with a git repository", properties: ["openDirectory"] });
  const [folder] = chosen.filePaths;
  if (!chosen.canceled && folder !== undefined) window.webContents.send("open-folder", folder);
}

function buildMenu(): void {
  const { signedIn, login, installAddress } = loginState();
  const isMac = process.platform === "darwin";
  const githubItems: MenuItemConstructorOptions[] = signedIn
    ? [
        { label: `Signed In to GitHub as ${login}`, enabled: false },
        ...(installAddress === "" ? [] : [{ label: "Choose What Tree Glance May Read…", click: () => openOutside(installAddress) }]),
        { label: "Sign Out of GitHub", click: () => void signOut() },
      ]
    : [{ label: "Sign In to GitHub…", click: () => void focusedWindow().loadURL(`${PAGE_ORIGIN}/`) }];
  const appMenu: MenuItemConstructorOptions = {
    label: app.name,
    submenu: [
      { role: "about" },
      { type: "separator" },
      ...githubItems,
      { type: "separator" },
      { role: "services" },
      { type: "separator" },
      { role: "hide" },
      { role: "hideOthers" },
      { role: "unhide" },
      { type: "separator" },
      { role: "quit" },
    ],
  };
  const fileMenu: MenuItemConstructorOptions = {
    label: "File",
    submenu: [
      { label: "New Window", accelerator: "CmdOrCtrl+N", click: () => void openWindow() },
      { label: "Open Folder…", accelerator: "CmdOrCtrl+O", click: () => void chooseFolder() },
      { type: "separator" },
      ...(isMac ? [] : [...githubItems, { type: "separator" } as const]),
      isMac ? { role: "close" } : { role: "quit" },
    ],
  };
  const viewMenu: MenuItemConstructorOptions = {
    label: "View",
    submenu: [
      { label: "Back", accelerator: isMac ? "Cmd+[" : "Alt+Left", click: () => BrowserWindow.getFocusedWindow()?.webContents.navigationHistory.goBack() },
      { label: "Forward", accelerator: isMac ? "Cmd+]" : "Alt+Right", click: () => BrowserWindow.getFocusedWindow()?.webContents.navigationHistory.goForward() },
      { label: "Reload", accelerator: "CmdOrCtrl+R", click: () => BrowserWindow.getFocusedWindow()?.webContents.reload() },
      { type: "separator" },
      { role: "resetZoom" },
      { role: "zoomIn" },
      { role: "zoomOut" },
      { type: "separator" },
      { role: "togglefullscreen" },
      { role: "toggleDevTools" },
    ],
  };
  const helpMenu: MenuItemConstructorOptions = {
    role: "help",
    submenu: [
      { label: "Tree Glance on GitHub", click: () => openOutside(HOMEPAGE) },
      // The license, where Tree Glance came from and what the app carries: NOTICE.md, as the program serves it.
      { label: "Licenses", click: () => void openWindow(LICENSES_PATH) },
      { label: "Show Log", click: () => shell.showItemInFolder(LOG_FILE) },
    ],
  };
  Menu.setApplicationMenu(Menu.buildFromTemplate([...(isMac ? [appMenu] : []), fileMenu, { role: "editMenu" }, viewMenu, { role: "windowMenu" }, helpMenu]));
}

/* ---- starting and stopping ---- */

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => focusedWindow());
  app.on("window-all-closed", () => app.quit());
  app.on("will-quit", () => helper.stop());
  void app.whenReady().then(async () => {
    const saved = settings.read();
    nativeTheme.themeSource = saved.theme === "auto" ? "system" : saved.theme;
    app.setAboutPanelOptions({ applicationName: "Tree Glance", applicationVersion: app.getVersion(), copyright: COPYRIGHT, credits: CREDITS, website: HOMEPAGE });
    servePages();
    answerPage();
    await account.load();
    buildMenu();
    helper.useToken(account.read()?.token ?? "");
    await helper.origin().catch((error: unknown) => report(error));
    openWindow();
    void checkLogin();
  });
}
