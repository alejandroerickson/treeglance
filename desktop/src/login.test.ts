import assert from "node:assert/strict";
import { test } from "node:test";

import { isDueForRenewal, loginFromPastedToken, loginFromTokens, parseLogin, RENEW_AHEAD_MS } from "./login.ts";

const NOW = 1_800_000_000_000;
const HOUR_MS = 60 * 60 * 1000;

test("a login from Tree Glance's sign-in is renewed before it runs out, and only then", () => {
  const login = loginFromTokens({ accessToken: "ghu_0123456789", refreshToken: "ghr_0123456789", expiresInSeconds: 8 * 60 * 60, refreshExpiresInSeconds: 15897600 }, "octocat", NOW);
  assert.deepEqual(login, { token: "ghu_0123456789", login: "octocat", kind: "browser", refreshToken: "ghr_0123456789", expiresAtMs: NOW + 8 * HOUR_MS });
  assert.ok(!isDueForRenewal(login, NOW));
  assert.ok(!isDueForRenewal(login, NOW + 8 * HOUR_MS - RENEW_AHEAD_MS - 1));
  assert.ok(isDueForRenewal(login, NOW + 8 * HOUR_MS - RENEW_AHEAD_MS));
  // After a night asleep, too.
  assert.ok(isDueForRenewal(login, NOW + 20 * HOUR_MS));
});

test("a pasted token, and a login that does not run out, are never renewed", () => {
  assert.ok(!isDueForRenewal(loginFromPastedToken("github_pat_0123456789", "octocat"), NOW + 1000 * HOUR_MS));
  const lasting = loginFromTokens({ accessToken: "ghu_0123456789", refreshToken: null, expiresInSeconds: null, refreshExpiresInSeconds: null }, "octocat", NOW);
  assert.equal(lasting.kind, "browser");
  assert.ok(!isDueForRenewal(lasting, NOW + 1000 * HOUR_MS));
});

test("what an earlier run kept is read back, or is no login at all", () => {
  const login = loginFromTokens({ accessToken: "ghu_0123456789", refreshToken: "ghr_0123456789", expiresInSeconds: 28800, refreshExpiresInSeconds: null }, "octocat", NOW);
  assert.deepEqual(parseLogin(JSON.parse(JSON.stringify(login))), login);
  const pasted = loginFromPastedToken("github_pat_0123456789", "octocat");
  assert.deepEqual(parseLogin(JSON.parse(JSON.stringify(pasted))), pasted);
  for (const kept of [null, "text", {}, { token: "two words", login: "octocat", kind: "token" }, { token: "ghu_0123456789", login: "octocat" }, { token: "ghu_0123456789", login: "octocat", kind: "browser", expiresAtMs: NOW }]) {
    assert.equal(parseLogin(kept), null, JSON.stringify(kept));
  }
  // Version 0.1.0's login reads only where Tree Glance was let in, so it counts as none.
  assert.equal(parseLogin({ ...login, kind: "app" }), null);
});
