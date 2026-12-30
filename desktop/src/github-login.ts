// Signing in to GitHub the way a program without a web server does: GitHub
// gives a short code, the person types it on github.com in their browser,
// and this asks GitHub until they have. Nothing here knows about Electron,
// so it runs under `node --test`.
//
// https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow

/** Private repositories can only be read with all of `repo`: GitHub has no narrower scope for an OAuth app. */
export const SCOPE = "repo";

const DEVICE_CODE_URL = "https://github.com/login/device/code";
const TOKEN_URL = "https://github.com/login/oauth/access_token";
const USER_URL = "https://api.github.com/user";
const GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";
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

/** What went wrong, in words for the person. */
export class LoginProblem extends Error {}

/** GitHub does not take the token, now or ever again. */
export class TokenRefused extends LoginProblem {}

const NO_ANSWER = "GitHub did not answer. Check the connection, then try again.";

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
    throw new LoginProblem(NO_ANSWER);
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
    if (json["error"] === "device_flow_disabled") throw new LoginProblem("This build of wtreef cannot sign in through the browser. Use a token instead.");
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

export async function requestDeviceCode(fetch: Fetch, clientId: string, signal: AbortSignal): Promise<DeviceCode> {
  return parseDeviceCode(await ask(fetch, DEVICE_CODE_URL, { client_id: clientId, scope: SCOPE }, signal));
}

/**
 * Asks GitHub for the token until the person has typed the code, said no, or
 * let it run out. Rejects with what `signal` was aborted with when it is.
 */
export async function waitForToken(fetch: Fetch, sleep: Sleep, clientId: string, code: DeviceCode, signal: AbortSignal): Promise<string> {
  let intervalSeconds = code.intervalSeconds;
  let waitedSeconds = 0;
  while (waitedSeconds < code.expiresInSeconds) {
    await sleep(intervalSeconds * 1000, signal);
    waitedSeconds += intervalSeconds;
    const json = await ask(fetch, TOKEN_URL, { client_id: clientId, device_code: code.deviceCode, grant_type: GRANT_TYPE }, signal);
    const token = json["access_token"];
    if (typeof token === "string" && isToken(token)) return token;
    switch (json["error"]) {
      case "authorization_pending":
        break;
      case "slow_down":
        intervalSeconds = clamp(json["interval"], intervalSeconds + SLOW_DOWN_SECONDS, INTERVAL_SECONDS_MIN, INTERVAL_SECONDS_MAX);
        break;
      case "expired_token":
        throw new LoginProblem("The code ran out. Sign in again for a new one.");
      case "access_denied":
        throw new LoginProblem("GitHub was told not to let wtreef in.");
      default:
        throw new LoginProblem(NO_ANSWER);
    }
  }
  throw new LoginProblem("The code ran out. Sign in again for a new one.");
}

/** A token goes into a header and an environment variable, so it has no spaces or line breaks. */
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
