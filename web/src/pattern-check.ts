// Runs a pattern over every path in a worker before the page uses it. A
// regular expression can take exponential time ("(a+)+$"), and nothing can
// stop one running in the page, so a link could hang the tab. A worker can
// be stopped, and the page's own run of the same pattern over the same paths
// then takes about as long as it took there.

import { type PathPattern, repeatsOrGroups } from "./pattern.ts";

/** The most one pattern may take over all paths: the page spends it again on every filter change. */
export const CHECK_BUDGET_MS = 500;
/** The worker only looks at the clock between paths, and a single path can be what never ends. */
export const CHECK_TIMEOUT_MS = 1500;
/** Loading the worker is not the pattern's fault, so it has its own, longer limit. */
export const WORKER_START_TIMEOUT_MS = 5000;
const TOO_SLOW = "Takes too long to match";

const WorkerReply = { ready: "ready", usable: "usable", slow: "slow" } as const;
type WorkerReply = (typeof WorkerReply)[keyof typeof WorkerReply];

interface CheckRequest {
  readonly regex: RegExp;
  readonly paths: readonly string[];
}

/** The part of Worker used here, so tests can stand in for one. */
export interface PatternWorker {
  onmessage: ((event: MessageEvent<WorkerReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(request: CheckRequest): void;
  terminate(): void;
}

/** The part of a worker's global scope used here. */
export interface PatternWorkerScope {
  onmessage: ((event: MessageEvent<CheckRequest>) => void) | null;
  postMessage(reply: WorkerReply): void;
}

/** The worker's side: announces itself, then answers each request. */
export function servePatternChecks(scope: PatternWorkerScope): void {
  scope.onmessage = (event) => {
    const { regex, paths } = event.data;
    scope.postMessage(finishesInTime(regex, paths, () => performance.now()) ? WorkerReply.usable : WorkerReply.slow);
  };
  scope.postMessage(WorkerReply.ready);
}

export function finishesInTime(regex: RegExp, paths: readonly string[], now: () => number): boolean {
  const deadline = now() + CHECK_BUDGET_MS;
  for (const path of paths) {
    regex.test(path);
    if (now() > deadline) return false;
  }
  return true;
}

/**
 * The page's side. Resolves to `pattern` itself when it is fit to use, and
 * otherwise to an invalid one that says why. Without a worker to ask, the
 * pattern is used unchecked: losing the filters would be the greater harm.
 */
export function checkPattern(pattern: PathPattern, paths: readonly string[], startWorker: () => PatternWorker): Promise<PathPattern> {
  if (pattern.kind !== "valid" || !repeatsOrGroups(pattern)) return Promise.resolve(pattern);
  const { source, regex } = pattern;
  return new Promise((resolve) => {
    let worker: PatternWorker;
    try {
      worker = startWorker();
    } catch {
      resolve(pattern);
      return;
    }
    const finish = (result: PathPattern): void => {
      clearTimeout(timer);
      worker.terminate();
      resolve(result);
    };
    const reject = (message: string): void => finish({ kind: "invalid", source, message });
    let timer = setTimeout(() => finish(pattern), WORKER_START_TIMEOUT_MS);
    worker.onerror = () => finish(pattern);
    worker.onmessage = (event) => {
      if (event.data === WorkerReply.ready) {
        clearTimeout(timer);
        timer = setTimeout(() => reject(TOO_SLOW), CHECK_TIMEOUT_MS);
        // From here on an error is the engine giving up on the pattern.
        worker.onerror = () => reject("Too complex to match");
        worker.postMessage({ regex, paths });
      } else if (event.data === WorkerReply.usable) {
        finish(pattern);
      } else {
        reject(TOO_SLOW);
      }
    };
  });
}
