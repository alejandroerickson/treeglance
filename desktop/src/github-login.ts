// Signing in to GitHub the way a program without a web server does: GitHub
// gives a short code, the person types it on github.com in their browser,
// and this asks GitHub until they have. Nothing here knows about Electron,
// so it runs under `node --test`.
//
// https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow

// Tree Glance is registered as a GitHub App, not an OAuth App: what it may do is
// set on the registration (reading code and pull requests, nothing else), and
// the person chooses which private repositories it sees. Such a login lasts
// eight hours and comes with a second token that renews it.
//
// https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens

const DEVICE_CODE_URL = "https://github.com/login/device/code";
const TOKEN_URL = "https://github.com/login/oauth/access_token";
const USER_URL = "https://api.github.com/user";
/** The accounts where the person let this app in. One is enough to know that there are any. */
const INSTALLATIONS_URL = "https://api.github.com/user/installations?per_page=1";
const GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";
const REFRESH_GRANT_TYPE = "refresh_token";
/** A login that says how long it lasts says it in seconds, of which a year is more than GitHub gives. */
const LIFE_SECONDS_MAX = 366 * 24 * 60 * 60;
/** What GitHub asks for when it says slow_down. */
const SLOW_DOWN_SECONDS = 5;
const INTERVAL_SECONDS_MIN = 1;
const INTERVAL_SECONDS_MAX = 60;
/** GitHub's codes last 15 minutes. Nobody waits longer, whatever an answer says. */
const EXPIRES_SECONDS_MAX = 30 * 60;

export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<Response>;
export type Sleep = (milliseconds: number, signal: AbortSignal) => Promise<void>;

export interface DeviceCode {
  readonly deviceCode: string;
  /** What the person types, like `WDJB-MJHT`. */
  readonly userCode: string;
  /** Where they type it. Always on github.com: see parseDeviceCode. */
  readonly verificationUri: string;
  readonly intervalSeconds: number;
  readonly expiresInSeconds: number;
}

/** What GitHub gives for a code that was typed, or for a renewal. */
export interface Tokens {
  readonly accessToken: string;
  /** null for a login that does not run out. */
  readonly refreshToken: string | null;
  readonly expiresInSeconds: number | null;
  readonly refreshExpiresInSeconds: number | null;
}

/** What went wrong, in words for the person. */
export class LoginProblem extends Error {}

/** GitHub does not take the token, now or ever again. */
export class TokenRefused extends LoginProblem {}

/** GitHub could not be reached at all, which a second try often mends. */
export class Unreachable extends LoginProblem {}

const UNREACHABLE = "Tree Glance could not reach GitHub. Check the connection, then try again.";
const NO_ANSWER = "GitHub gave an answer that Tree Glance cannot read. Try again in a moment.";
/** How long to wait before asking for a code a second time. */
const RETRY_PAUSE_MS = 800;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJSON(response: Response): Promise<Record<string, unknown>> {
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new LoginProblem(NO_ANSWER);
  }
  if (!isRecord(json)) throw new LoginProblem(NO_ANSWER);
  return json;
}

async function ask(fetch: Fetch, url: string, form: Record<string, string>, signal: AbortSignal): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Unreachable(UNREACHABLE);
  }
  return readJSON(response);
}

function clamp(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(Math.max(value, min), max) : fallback;
}

/**
 * The address is opened in the person's browser, so it must be GitHub's own
 * page, whatever the answer says.
 */
export function parseDeviceCode(json: Record<string, unknown>): DeviceCode {
  const { device_code: deviceCode, user_code: userCode, verification_uri: verificationUri } = json;
  if (typeof deviceCode !== "string" || deviceCode === "" || typeof userCode !== "string" || !/^[A-Z0-9-]{4,20}$/.test(userCode)) {
    if (json["error"] === "device_flow_disabled") throw new LoginProblem("This build of Tree Glance cannot sign in through the browser. Use a token instead.");
    throw new LoginProblem(NO_ANSWER);
  }
  if (typeof verificationUri !== "string" || !verificationUri.startsWith("https://github.com/")) throw new LoginProblem(NO_ANSWER);
  return {
    deviceCode,
    userCode,
    verificationUri,
    intervalSeconds: clamp(json["interval"], SLOW_DOWN_SECONDS, INTERVAL_SECONDS_MIN, INTERVAL_SECONDS_MAX),
    expiresInSeconds: clamp(json["expires_in"], EXPIRES_SECONDS_MAX, 1, EXPIRES_SECONDS_MAX),
  };
}

/**
 * The first request after the app starts is the one that most often fails on
 * its own, so GitHub is asked twice before the person is told.
 */
export async function requestDeviceCode(fetch: Fetch, sleep: Sleep, clientId: string, signal: AbortSignal): Promise<DeviceCode> {
  const request = async (): Promise<DeviceCode> => parseDeviceCode(await ask(fetch, DEVICE_CODE_URL, { client_id: clientId }, signal));
  try {
    return await request();
  } catch (error) {
    if (!(error instanceof Unreachable)) throw error;
    await sleep(RETRY_PAUSE_MS, signal);
    return request();
  }
}

/**
 * Asks GitHub for the token until the person has typed the code, said no, or
 * let it run out. Rejects with what `signal` was aborted with when it is.
 */
export async function waitForToken(fetch: Fetch, sleep: Sleep, clientId: string, code: DeviceCode, signal: AbortSignal): Promise<Tokens> {
  let intervalSeconds = code.intervalSeconds;
  let waitedSeconds = 0;
  while (waitedSeconds < code.expiresInSeconds) {
    await sleep(intervalSeconds * 1000, signal);
    waitedSeconds += intervalSeconds;
    let json: Record<string, unknown>;
    try {
      json = await ask(fetch, TOKEN_URL, { client_id: clientId, device_code: code.deviceCode, grant_type: GRANT_TYPE }, signal);
    } catch (error) {
      // The connection may drop while the person is on GitHub's page. The code is still good, so keep asking.
      if (error instanceof Unreachable) continue;
      throw error;
    }
    const tokens = parseTokens(json);
    if (tokens !== null) return tokens;
    switch (json["error"]) {
      case "authorization_pending":
        break;
      case "slow_down":
        intervalSeconds = clamp(json["interval"], intervalSeconds + SLOW_DOWN_SECONDS, INTERVAL_SECONDS_MIN, INTERVAL_SECONDS_MAX);
        break;
      case "expired_token":
        throw new LoginProblem("The code ran out. Sign in again for a new one.");
      case "access_denied":
        throw new LoginProblem("GitHub was told not to let Tree Glance in.");
      default:
        throw new LoginProblem(NO_ANSWER);
    }
  }
  throw new LoginProblem("The code ran out. Sign in again for a new one.");
}

/** null when the answer holds no login. One that runs out without a way to renew it is none either. */
export function parseTokens(json: Record<string, unknown>): Tokens | null {
  const { access_token: accessToken, refresh_token: refreshToken } = json;
  if (typeof accessToken !== "string" || !isToken(accessToken)) return null;
  const life = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.min(value, LIFE_SECONDS_MAX) : null);
  const expiresInSeconds = life(json["expires_in"]);
  if (refreshToken === undefined || refreshToken === "") return expiresInSeconds === null ? { accessToken, refreshToken: null, expiresInSeconds: null, refreshExpiresInSeconds: null } : null;
  if (typeof refreshToken !== "string" || !isToken(refreshToken) || expiresInSeconds === null) return null;
  return { accessToken, refreshToken, expiresInSeconds, refreshExpiresInSeconds: life(json["refresh_token_expires_in"]) };
}

/**
 * Trades the token that renews a login for a new login and a new such token;
 * the old one is used up. TokenRefused when GitHub no longer takes it: the
 * person signs in again.
 */
export async function renewTokens(fetch: Fetch, clientId: string, refreshToken: string, signal: AbortSignal): Promise<Tokens> {
  const json = await ask(fetch, TOKEN_URL, { client_id: clientId, grant_type: REFRESH_GRANT_TYPE, refresh_token: refreshToken }, signal);
  const tokens = parseTokens(json);
  if (tokens !== null) return tokens;
  if (json["error"] === "bad_refresh_token") throw new TokenRefused("Tree Glance's GitHub login ran out. Sign in again.");
  throw new LoginProblem(NO_ANSWER);
}

/** A token goes into a header and onto a line of its own, so it has no spaces or line breaks. */
export function isToken(text: string): boolean {
  return /^[\x21-\x7e]{8,512}$/.test(text);
}

/** Whose token it is. A LoginProblem when GitHub does not take it. */
export async function fetchLogin(fetch: Fetch, token: string, signal: AbortSignal): Promise<string> {
  if (!isToken(token)) throw new LoginProblem("That is not a GitHub token.");
  let response: Response;
  try {
    response = await fetch(USER_URL, {
      method: "GET",
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28" },
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new LoginProblem(NO_ANSWER);
  }
  if (response.status === 401) throw new TokenRefused("GitHub does not take that token. It may have run out.");
  if (!response.ok) throw new LoginProblem(NO_ANSWER);
  const login = (await readJSON(response))["login"];
  if (typeof login !== "string" || !/^[A-Za-z0-9-]{1,100}(\[bot\])?$/.test(login)) throw new LoginProblem(NO_ANSWER);
  return login;
}

/**
 * Whether the person has let the app into any repositories. On GitHub that is
 * a step of its own: signing in says who they are, and installing the app on
 * an account says what it may read there. null when GitHub does not say.
 */
export async function fetchHasInstallation(fetch: Fetch, token: string, signal: AbortSignal): Promise<boolean | null> {
  let response: Response;
  try {
    response = await fetch(INSTALLATIONS_URL, {
      method: "GET",
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28" },
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    return null;
  }
  if (!response.ok) return null;
  try {
    const count = (await readJSON(response))["total_count"];
    return typeof count === "number" && Number.isFinite(count) ? count > 0 : null;
  } catch {
    return null;
  }
}
