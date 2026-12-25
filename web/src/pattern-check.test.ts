// Methodology: a stand-in worker replays what a real one can do (answer,
// never answer, fail to load, crash) against a mocked clock, and every case
// must settle and leave no worker running. The worker's own side runs on a
// clock the test moves, with a regex that does the moving.

import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { CHECK_BUDGET_MS, CHECK_TIMEOUT_MS, checkPattern, finishesInTime, type PatternWorker, servePatternChecks, WORKER_START_TIMEOUT_MS } from "./pattern-check.ts";
import { EMPTY_PATH_PATTERN, parsePathPattern, type PathPattern } from "./pattern.ts";

const PATHS: readonly string[] = ["src/app.ts", "docs/guide.md"];
const PATTERN = parsePathPattern("(a+)+$");

type Reply = "ready" | "usable" | "slow";

class FakeWorker implements PatternWorker {
  onmessage: PatternWorker["onmessage"] = null;
  onerror: PatternWorker["onerror"] = null;
  readonly requests: { readonly regex: RegExp; readonly paths: readonly string[] }[] = [];
  terminated = false;
  postMessage(request: { readonly regex: RegExp; readonly paths: readonly string[] }): void {
    this.requests.push(request);
  }
  terminate(): void {
    this.terminated = true;
  }
  reply(data: Reply): void {
    this.onmessage?.({ data } as MessageEvent<Reply>);
  }
  crash(): void {
    this.onerror?.({} as ErrorEvent);
  }
}

/** Checks PATTERN against a worker driven by `act`. */
async function checkWith(context: TestContext, act: (worker: FakeWorker) => void): Promise<PathPattern> {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const worker = new FakeWorker();
  const checked = checkPattern(PATTERN, PATHS, () => worker);
  act(worker);
  const result = await checked;
  assert.ok(worker.terminated, "no worker outlives its check");
  return result;
}

function assertUnusable(result: PathPattern, message: RegExp): void {
  assert.ok(result.kind === "invalid");
  assert.equal(result.source, "(a+)+$", "the field still shows what was typed");
  assert.match(result.message, message);
}

test("patterns that cannot be slow, or are not in use, need no worker", async () => {
  const startWorker = (): PatternWorker => assert.fail("a worker was started");
  for (const pattern of [EMPTY_PATH_PATTERN, parsePathPattern("("), parsePathPattern("src/")]) {
    assert.equal(await checkPattern(pattern, PATHS, startWorker), pattern);
  }
});

test("a pattern the worker gets through is used as it is", async (context) => {
  const result = await checkWith(context, (worker) => {
    assert.equal(worker.requests.length, 0, "nothing is sent before the worker listens");
    worker.reply("ready");
    assert.deepEqual(worker.requests, [{ regex: /(a+)+$/i, paths: PATHS }]);
    worker.reply("usable");
  });
  assert.equal(result, PATTERN);
});

test("a pattern that is slow, never ends, or breaks the engine is unusable", async (context) => {
  const slow = await checkWith(context, (worker) => {
    worker.reply("ready");
    worker.reply("slow");
  });
  assertUnusable(slow, /too long/);
  context.mock.timers.reset();
  const endless = await checkWith(context, (worker) => {
    context.mock.timers.tick(WORKER_START_TIMEOUT_MS - 1);
    worker.reply("ready");
    context.mock.timers.tick(CHECK_TIMEOUT_MS);
  });
  assertUnusable(endless, /too long/);
  context.mock.timers.reset();
  const crashing = await checkWith(context, (worker) => {
    worker.reply("ready");
    worker.crash();
  });
  assertUnusable(crashing, /too complex/i);
});

test("without a worker to ask, the pattern is used unchecked", async (context) => {
  assert.equal(await checkWith(context, (worker) => worker.crash()), PATTERN);
  context.mock.timers.reset();
  assert.equal(await checkWith(context, () => context.mock.timers.tick(WORKER_START_TIMEOUT_MS)), PATTERN);
  const refused = await checkPattern(PATTERN, PATHS, () => {
    throw new Error("blocked by policy");
  });
  assert.equal(refused, PATTERN);
});

test("the worker says it is ready, then judges each pattern by the clock", () => {
  const replies: Reply[] = [];
  const scope: Parameters<typeof servePatternChecks>[0] = { onmessage: null, postMessage: (reply) => replies.push(reply) };
  servePatternChecks(scope);
  scope.onmessage?.({ data: { regex: /src/i, paths: PATHS } } as Parameters<NonNullable<typeof scope.onmessage>>[0]);
  assert.deepEqual(replies, ["ready", "usable"]);

  let nowMs = 0;
  const tested: string[] = [];
  class SlowRegex extends RegExp {
    override test(path: string): boolean {
      tested.push(path);
      nowMs += CHECK_BUDGET_MS / 2 + 1;
      return super.test(path);
    }
  }
  assert.equal(finishesInTime(new SlowRegex("src"), PATHS.slice(0, 1), () => nowMs), true);
  assert.equal(finishesInTime(new SlowRegex("src"), ["a", "b", "c", "d"], () => nowMs), false);
  assert.deepEqual(tested, ["src/app.ts", "a", "b"], "it stops at the path that went over");
});
