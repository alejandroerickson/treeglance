import assert from "node:assert/strict";
import { test } from "node:test";

import { type DeviceCode, type Fetch, fetchHasInstallation, fetchLogin, isToken, LoginProblem, parseDeviceCode, parseTokens, renewTokens, requestDeviceCode, TokenRefused, Unreachable, waitForToken } from "./github-login.ts";

const CODE: DeviceCode = { deviceCode: "device", userCode: "WDJB-MJHT", verificationUri: "https://github.com/login/device", intervalSeconds: 5, expiresInSeconds: 900 };

/** Answers in turn, and remembers what was asked. */
function answering(...answers: Array<{ status?: number; json: unknown }>): { fetch: Fetch; asked: Array<{ url: string; body: string | undefined }> } {
  const asked: Array<{ url: string; body: string | undefined }> = [];
  const fetch: Fetch = (url, init) => {
    asked.push({ url, body: init.body });
    const answer = answers.shift();
    assert.ok(answer !== undefined, "asked more often than expected");
    return Promise.resolve(new Response(JSON.stringify(answer.json), { status: answer.status ?? 200 }));
  };
  return { fetch, asked };
}

const live = (): AbortSignal => new AbortController().signal;
const noSleep = (): Promise<void> => Promise.resolve();

/** Cannot reach GitHub as often as `failures` says, then answers with `json`. */
function unreachable(failures: number, json: unknown): { fetch: Fetch; asked: () => number } {
  let asked = 0;
  const fetch: Fetch = () => {
    asked += 1;
    return asked <= failures ? Promise.reject(new TypeError("net::ERR_NETWORK_CHANGED")) : Promise.resolve(new Response(JSON.stringify(json)));
  };
  return { fetch, asked: () => asked };
}

test("a device code is asked for with the client alone: what Tree Glance may do is set on GitHub", async () => {
  const { fetch, asked } = answering({ json: { device_code: "device", user_code: "WDJB-MJHT", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 5 } });
  assert.deepEqual(await requestDeviceCode(fetch, noSleep, "client", live()), CODE);
  assert.equal(asked[0]?.url, "https://github.com/login/device/code");
  assert.equal(asked[0]?.body, "client_id=client");
});

test("the page that is opened in the browser is GitHub's own", () => {
  const answer = { device_code: "device", user_code: "WDJB-MJHT", expires_in: 900, interval: 5 };
  for (const verification_uri of ["https://github.com.evil.example/login", "http://github.com/login/device", "file:///etc/passwd", "javascript:alert(1)", 7]) {
    assert.throws(() => parseDeviceCode({ ...answer, verification_uri }), LoginProblem);
  }
  assert.throws(() => parseDeviceCode({ ...answer, verification_uri: "https://github.com/login/device", user_code: "<b>x</b>" }), LoginProblem);
  assert.throws(() => parseDeviceCode({ error: "device_flow_disabled" }), /token instead/);
});

test("waiting goes on while the person types, and slows down when GitHub says so", async () => {
  const granted = { access_token: "ghu_0123456789", expires_in: 28800, refresh_token: "ghr_0123456789", refresh_token_expires_in: 15897600, token_type: "bearer", scope: "" };
  const { fetch, asked } = answering({ json: { error: "authorization_pending" } }, { json: { error: "slow_down", interval: 10 } }, { json: granted });
  const slept: number[] = [];
  const tokens = await waitForToken(fetch, (milliseconds) => (slept.push(milliseconds), Promise.resolve()), "client", CODE, live());
  assert.deepEqual(tokens, { accessToken: "ghu_0123456789", refreshToken: "ghr_0123456789", expiresInSeconds: 28800, refreshExpiresInSeconds: 15897600 });
  assert.deepEqual(slept, [5000, 5000, 10000]);
  assert.equal(asked[0]?.url, "https://github.com/login/oauth/access_token");
  assert.match(asked[0]?.body ?? "", /^client_id=client&device_code=device&grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code$/);
});

// Methodology: the first sign-in on a real computer failed once with "GitHub
// did not answer" and worked on the second click. Nothing recorded why. A
// request that cannot reach GitHub is the kind that mends itself, so these
// check that one such failure is not shown to the person, and two are.
test("GitHub is asked for a code twice before the person is told that it cannot be reached", async () => {
  const answer = { device_code: "device", user_code: "WDJB-MJHT", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 5 };
  const once = unreachable(1, answer);
  assert.deepEqual(await requestDeviceCode(once.fetch, noSleep, "client", live()), CODE);
  assert.equal(once.asked(), 2);
  const twice = unreachable(2, answer);
  await assert.rejects(requestDeviceCode(twice.fetch, noSleep, "client", live()), (error) => error instanceof Unreachable && /could not reach GitHub/.test(error.message));
  assert.equal(twice.asked(), 2);
  // An answer that GitHub did give is not asked for again.
  const refused = answering({ json: { error: "device_flow_disabled" } });
  await assert.rejects(requestDeviceCode(refused.fetch, noSleep, "client", live()), /cannot sign in through the browser/);
  assert.equal(refused.asked.length, 1);
});

test("a connection that drops while the person is on GitHub's page does not end the sign-in", async () => {
  const granted = { access_token: "ghu_0123456789", expires_in: 28800, refresh_token: "ghr_0123456789", refresh_token_expires_in: 15897600 };
  const dropped = unreachable(2, granted);
  const tokens = await waitForToken(dropped.fetch, noSleep, "client", CODE, live());
  assert.equal(tokens.accessToken, "ghu_0123456789");
  assert.equal(dropped.asked(), 3);
});

test("waiting ends when the person says no, the code runs out, or the answer makes no sense", async () => {
  await assert.rejects(waitForToken(answering({ json: { error: "access_denied" } }).fetch, noSleep, "client", CODE, live()), /not to let Tree Glance in/);
  await assert.rejects(waitForToken(answering({ json: { error: "expired_token" } }).fetch, noSleep, "client", CODE, live()), /ran out/);
  await assert.rejects(waitForToken(answering({ json: { error: "something_new" } }).fetch, noSleep, "client", CODE, live()), LoginProblem);
  await assert.rejects(waitForToken(answering({ json: { access_token: "has a space" } }).fetch, noSleep, "client", CODE, live()), LoginProblem);
  // Nobody is asked forever: the code's own life is the limit.
  const short = { ...CODE, intervalSeconds: 5, expiresInSeconds: 10 };
  await assert.rejects(waitForToken(answering({ json: { error: "authorization_pending" } }, { json: { error: "authorization_pending" } }).fetch, noSleep, "client", short, live()), /ran out/);
});

test("cancelling stops the wait", async () => {
  const cancel = new AbortController();
  const sleep = (_milliseconds: number, signal: AbortSignal): Promise<void> => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("cancelled"))));
  const waiting = waitForToken(answering().fetch, sleep, "client", CODE, cancel.signal);
  cancel.abort();
  await assert.rejects(waiting, /cancelled/);
});

test("a token is checked with GitHub before it is kept", async () => {
  assert.equal(await fetchLogin(answering({ json: { login: "octocat" } }).fetch, "gho_0123456789", live()), "octocat");
  await assert.rejects(fetchLogin(answering({ status: 401, json: { message: "Bad credentials" } }).fetch, "gho_0123456789", live()), TokenRefused);
  // A busy GitHub says nothing about the token.
  const busy = fetchLogin(answering({ status: 503, json: {} }).fetch, "gho_0123456789", live());
  await assert.rejects(busy, (error) => error instanceof LoginProblem && !(error instanceof TokenRefused));
  await assert.rejects(fetchLogin(answering({ json: { login: "<script>" } }).fetch, "gho_0123456789", live()), LoginProblem);
  // What is not a token is never sent.
  await assert.rejects(fetchLogin(answering().fetch, "two words", live()), /not a GitHub token/);
});

test("a token has no spaces or line breaks", () => {
  assert.ok(isToken("github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz"));
  for (const text of ["", "short", "two words", "line\nbreak", "tab\there12", "é".repeat(10)]) assert.ok(!isToken(text), text);
});

test("a login either lasts, or runs out and can be renewed", () => {
  assert.deepEqual(parseTokens({ access_token: "ghu_0123456789" }), { accessToken: "ghu_0123456789", refreshToken: null, expiresInSeconds: null, refreshExpiresInSeconds: null });
  assert.deepEqual(parseTokens({ access_token: "ghu_0123456789", expires_in: 28800, refresh_token: "ghr_0123456789" }), { accessToken: "ghu_0123456789", refreshToken: "ghr_0123456789", expiresInSeconds: 28800, refreshExpiresInSeconds: null });
  // One that runs out with nothing to renew it would sign the person out in the middle of the day.
  assert.equal(parseTokens({ access_token: "ghu_0123456789", expires_in: 28800 }), null);
  assert.equal(parseTokens({ access_token: "ghu_0123456789", refresh_token: "ghr_0123456789" }), null);
  assert.equal(parseTokens({ access_token: "ghu_0123456789", expires_in: 28800, refresh_token: "two words" }), null);
  assert.equal(parseTokens({ error: "authorization_pending" }), null);
});

test("a login is renewed with the token that came with it, which is then used up", async () => {
  const { fetch, asked } = answering({ json: { access_token: "ghu_new0123456", expires_in: 28800, refresh_token: "ghr_new0123456", refresh_token_expires_in: 15897600 } });
  assert.deepEqual(await renewTokens(fetch, "client", "ghr_0123456789", live()), { accessToken: "ghu_new0123456", refreshToken: "ghr_new0123456", expiresInSeconds: 28800, refreshExpiresInSeconds: 15897600 });
  assert.equal(asked[0]?.url, "https://github.com/login/oauth/access_token");
  assert.equal(asked[0]?.body, "client_id=client&grant_type=refresh_token&refresh_token=ghr_0123456789");
  // GitHub no longer takes it: the person signs in again. Anything else says nothing about the login.
  await assert.rejects(renewTokens(answering({ json: { error: "bad_refresh_token" } }).fetch, "client", "ghr_0123456789", live()), TokenRefused);
  const busy = renewTokens(answering({ status: 503, json: {} }).fetch, "client", "ghr_0123456789", live());
  await assert.rejects(busy, (error) => error instanceof LoginProblem && !(error instanceof TokenRefused));
});

// Methodology: on GitHub, signing in and choosing repositories are two pages,
// and the second was first met as a failure. The app asks GitHub whether the
// second has been done, so that it can lead there itself. An answer it cannot
// read must count as "not known", never as "not done": it would send somebody
// who has done it to GitHub again.
test("whether the person let the app into any repositories is asked of GitHub, and an unclear answer is no answer", async () => {
  const none = answering({ json: { total_count: 0, installations: [] } });
  assert.equal(await fetchHasInstallation(none.fetch, "ghu_0123456789", live()), false);
  assert.equal(none.asked[0]?.url, "https://api.github.com/user/installations?per_page=1");
  assert.equal(await fetchHasInstallation(answering({ json: { total_count: 2, installations: [{}] } }).fetch, "ghu_0123456789", live()), true);
  assert.equal(await fetchHasInstallation(answering({ status: 403, json: { message: "Forbidden" } }).fetch, "ghu_0123456789", live()), null);
  assert.equal(await fetchHasInstallation(answering({ json: { installations: [] } }).fetch, "ghu_0123456789", live()), null);
  assert.equal(await fetchHasInstallation(unreachable(1, {}).fetch, "ghu_0123456789", live()), null);
});
