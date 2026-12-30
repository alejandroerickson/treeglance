// Methodology: the window and its timers are stood in for, so that a test
// says when the window comes to the front and how much time has passed, and
// counts how often GitHub would have been asked.

import { test } from "node:test";
import assert from "node:assert/strict";
import { ASK_APART_MS, ASK_EVERY_MS, ASK_OFTEN_FOR_MS, type AskAgainClock, createAskAgain, FAILURES_MAX } from "./ask-again.ts";

interface Stand {
  readonly clock: AskAgainClock;
  /** The window comes to the front. */
  readonly front: () => void;
  /** Time passes, and the timers that are due run. */
  readonly pass: (ms: number) => void;
  readonly listening: () => number;
}

function stand(): Stand {
  let now = 0;
  const fronts = new Set<() => void>();
  const timers = new Set<{ readonly ms: number; readonly run: () => void; due: number }>();
  return {
    clock: {
      onFront: (run) => {
        fronts.add(run);
        return () => fronts.delete(run);
      },
      every: (ms, run) => {
        const timer = { ms, run, due: now + ms };
        timers.add(timer);
        return () => timers.delete(timer);
      },
      now: () => now,
    },
    front: () => {
      for (const run of [...fronts]) run();
    },
    pass: (ms) => {
      const end = now + ms;
      for (;;) {
        const next = [...timers].filter((timer) => timer.due <= end).sort((a, b) => a.due - b.due)[0];
        if (next === undefined) break;
        now = next.due;
        next.due += next.ms;
        next.run();
      }
      now = end;
    },
    listening: () => fronts.size + timers.size,
  };
}

/** Lets the answers that were given arrive. */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** What GitHub says, which a test changes, and how often it was asked. */
function github<T>(): { answer: T | null; asked: number; readonly ask: () => Promise<T | null> } {
  const state = {
    answer: null as T | null,
    asked: 0,
    ask: (): Promise<T | null> => {
      state.asked += 1;
      return Promise.resolve(state.answer);
    },
  };
  return state;
}

test("coming back to the window asks, and goes on once there is something", async () => {
  const window = stand();
  const hub = github<string>();
  const went: string[] = [];
  createAskAgain(hub.ask, (value) => went.push(value), window.clock);
  assert.equal(hub.asked, 0, "nothing is asked before the window comes back");

  window.front();
  await settle();
  assert.deepEqual([hub.asked, went], [1, []]);

  hub.answer = "the list";
  window.pass(ASK_APART_MS);
  window.front();
  await settle();
  assert.deepEqual([hub.asked, went], [2, ["the list"]]);

  window.front();
  window.pass(ASK_OFTEN_FOR_MS);
  await settle();
  assert.deepEqual([hub.asked, went], [2, ["the list"]], "it goes on once, and asks no more");
  assert.equal(window.listening(), 0, "nothing is left listening");
});

test("once GitHub's page was opened it asks every few seconds, for a while", async () => {
  const window = stand();
  const hub = github<string>();
  const again = createAskAgain(hub.ask, () => {}, window.clock);

  window.pass(ASK_EVERY_MS * 3);
  await settle();
  assert.equal(hub.asked, 0, "not before the page was opened");

  again.often();
  for (let tick = 0; tick < 3; tick++) {
    window.pass(ASK_EVERY_MS);
    await settle();
  }
  assert.equal(hub.asked, 3);

  for (let passed = ASK_EVERY_MS * 3; passed < ASK_OFTEN_FOR_MS * 2; passed += ASK_EVERY_MS) {
    window.pass(ASK_EVERY_MS);
    await settle();
  }
  const asked = hub.asked;
  assert.ok(asked < ASK_OFTEN_FOR_MS / ASK_EVERY_MS + 1, `it stops after a while: ${asked}`);
  assert.ok(asked <= 36, `one opening of GitHub's page costs it at most 36 requests: ${asked}`);
  window.pass(ASK_OFTEN_FOR_MS);
  await settle();
  assert.equal(hub.asked, asked);

  window.front();
  await settle();
  assert.equal(hub.asked, asked + 1, "coming back to the window still asks");
});

test("opening GitHub's page again asks for a while longer", async () => {
  const window = stand();
  const hub = github<string>();
  const again = createAskAgain(hub.ask, () => {}, window.clock);
  again.often();
  window.pass(ASK_OFTEN_FOR_MS - ASK_EVERY_MS);
  await settle();
  again.often();
  const before = hub.asked;
  for (let tick = 0; tick < 3; tick++) {
    window.pass(ASK_EVERY_MS);
    await settle();
  }
  assert.equal(hub.asked, before + 3);
});

test("it asks once at a time", async () => {
  const window = stand();
  let asked = 0;
  let answer: (value: string | null) => void = () => {};
  const ask = (): Promise<string | null> => {
    asked += 1;
    return new Promise((resolve) => {
      answer = resolve;
    });
  };
  const again = createAskAgain(ask, () => {}, window.clock);
  again.ask();
  window.front();
  again.ask();
  assert.equal(asked, 1, "the answer that is on its way says the same");
  answer(null);
  await settle();
  // A window that says three times in a row that it came to the front is answered once.
  window.front();
  window.front();
  assert.equal(asked, 1, "and so does one that just came");
  window.pass(ASK_APART_MS);
  window.front();
  window.front();
  assert.equal(asked, 2);
});

test("an answer that arrives after it was stopped is not gone on with", async () => {
  const window = stand();
  let answer: (value: string | null) => void = () => {};
  const went: string[] = [];
  const again = createAskAgain(
    () =>
      new Promise<string | null>((resolve) => {
        answer = resolve;
      }),
    (value) => went.push(value),
    window.clock,
  );
  again.ask();
  again.stop();
  answer("the list");
  await settle();
  assert.deepEqual(went, []);
  assert.equal(window.listening(), 0);
});

test("an answer that did not come is no answer yet", async () => {
  const window = stand();
  let asked = 0;
  const went: string[] = [];
  const ask = (): Promise<string | null> => {
    asked += 1;
    return asked === 1 ? Promise.reject(new Error("offline")) : Promise.resolve("the list");
  };
  createAskAgain(ask, (value) => went.push(value), window.clock);
  window.front();
  await settle();
  assert.deepEqual(went, []);
  window.pass(ASK_APART_MS);
  window.front();
  await settle();
  assert.deepEqual(went, ["the list"]);
});

test("it stops asking often once asking has failed twice in a row", async () => {
  const window = stand();
  let asked = 0;
  let isFailing = true;
  const went: string[] = [];
  const ask = (): Promise<string | null> => {
    asked += 1;
    return isFailing ? Promise.reject(new Error("GitHub says to wait")) : Promise.resolve(null);
  };
  const again = createAskAgain(ask, (value) => went.push(value), window.clock);
  again.often();
  for (let tick = 0; tick < 10; tick++) {
    window.pass(ASK_EVERY_MS);
    await settle();
  }
  assert.equal(asked, FAILURES_MAX, "GitHub is not asked on while it cannot answer");

  // Coming back to the window still asks, once each time.
  window.front();
  await settle();
  assert.equal(asked, FAILURES_MAX + 1);

  // Opening GitHub's page again starts over, and one failure among answers does not end it.
  isFailing = false;
  again.often();
  window.pass(ASK_EVERY_MS);
  await settle();
  isFailing = true;
  window.pass(ASK_EVERY_MS);
  await settle();
  isFailing = false;
  for (let tick = 0; tick < 3; tick++) {
    window.pass(ASK_EVERY_MS);
    await settle();
  }
  assert.equal(asked, FAILURES_MAX + 1 + 5);
  assert.deepEqual(went, []);
});
