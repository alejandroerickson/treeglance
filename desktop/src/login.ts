// What the app keeps of a GitHub login, and when it is time to renew it. No
// Electron in here.

import { isToken, type Tokens } from "./github-login.ts";

export interface Login {
  readonly token: string;
  /** The account's name on GitHub. */
  readonly login: string;
  /**
   * "app" for a login from Tree Glance's own sign-in, which reads what the person
   * let Tree Glance read on GitHub; "token" for one that somebody pasted.
   */
  readonly kind: "app" | "token";
  /** What renews the login, null for one that does not run out. */
  readonly refreshToken: string | null;
  /** When the login runs out, in milliseconds since 1970; null when it does not. */
  readonly expiresAtMs: number | null;
}

/** A login is renewed this long before it runs out, so that nothing that was started with it fails halfway. */
export const RENEW_AHEAD_MS = 10 * 60 * 1000;

export function loginFromTokens(tokens: Tokens, login: string, nowMs: number): Login {
  return {
    token: tokens.accessToken,
    login,
    kind: "app",
    refreshToken: tokens.refreshToken,
    expiresAtMs: tokens.expiresInSeconds === null ? null : nowMs + tokens.expiresInSeconds * 1000,
  };
}

export function loginFromPastedToken(token: string, login: string): Login {
  return { token, login, kind: "token", refreshToken: null, expiresAtMs: null };
}

/** True when the login has a way to be renewed and will run out soon, or has. */
export function isDueForRenewal(login: Login, nowMs: number): boolean {
  return login.refreshToken !== null && login.expiresAtMs !== null && nowMs >= login.expiresAtMs - RENEW_AHEAD_MS;
}

/** What a file from an earlier run holds; null when it is not a login. */
export function parseLogin(json: unknown): Login | null {
  if (typeof json !== "object" || json === null) return null;
  const { token, login, kind, refreshToken, expiresAtMs } = json as Record<string, unknown>;
  if (typeof token !== "string" || !isToken(token) || typeof login !== "string") return null;
  if (kind !== "app" && kind !== "token") return null;
  const renews = typeof refreshToken === "string" && isToken(refreshToken) ? refreshToken : null;
  const expires = typeof expiresAtMs === "number" && Number.isFinite(expiresAtMs) ? expiresAtMs : null;
  // One that runs out with nothing to renew it is as good as none.
  if (expires !== null && renews === null) return null;
  return { token, login, kind, refreshToken: expires === null ? null : renews, expiresAtMs: expires };
}
