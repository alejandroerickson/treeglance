import assert from "node:assert/strict";
import { test } from "node:test";

import { type DeviceCode, type Fetch, fetchLogin, isToken, LoginProblem, parseDeviceCode, requestDeviceCode, TokenRefused, waitForToken } from "./github-login.ts";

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

test("a device code is asked for with the client and the scope", async () => {
  const { fetch, asked } = answering({ json: { device_code: "device", user_code: "WDJB-MJHT", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 5 } });
  assert.deepEqual(await requestDeviceCode(fetch, "client", live()), CODE);
  assert.equal(asked[0]?.url, "https://github.com/login/device/code");
  assert.equal(asked[0]?.body, "client_id=client&scope=repo");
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
  const { fetch, asked } = answering({ json: { error: "authorization_pending" } }, { json: { error: "slow_down", interval: 10 } }, { json: { access_token: "gho_0123456789" } });
  const slept: number[] = [];
  const token = await waitForToken(fetch, (milliseconds) => (slept.push(milliseconds), Promise.resolve()), "client", CODE, live());
  assert.equal(token, "gho_0123456789");
  assert.deepEqual(slept, [5000, 5000, 10000]);
  assert.equal(asked[0]?.url, "https://github.com/login/oauth/access_token");
  assert.match(asked[0]?.body ?? "", /^client_id=client&device_code=device&grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code$/);
});

test("waiting ends when the person says no, the code runs out, or the answer makes no sense", async () => {
  const noSleep = (): Promise<void> => Promise.resolve();
  await assert.rejects(waitForToken(answering({ json: { error: "access_denied" } }).fetch, noSleep, "client", CODE, live()), /not to let wtreef in/);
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
