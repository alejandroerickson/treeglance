// What GitHub's own pages change is asked about again without the person
// saying so. Somebody who chose repositories on GitHub comes back to a page
// that already shows them, and is not left to find a "Try again".
//
// It asks whenever the window comes back to the front, and, once GitHub's
// page was opened from here, every few seconds for a while.
//
// Every time costs GitHub a request, and GitHub asks programs not to poll. So
// this asks no more than it must: at most 36 times for one opening of
// GitHub's page, never twice within two seconds, and no longer often once
// asking has failed twice in a row, which is what a lost connection and
// GitHub saying "wait" both look like from here.

/** How often, once GitHub's page was opened. */
export const ASK_EVERY_MS = 5000;
/** For how long. Choosing repositories takes a minute or two. After it, coming back to the window still asks. */
export const ASK_OFTEN_FOR_MS = 3 * 60_000;
/** Windows can say several times in a row that they came to the front. */
export const ASK_APART_MS = 2000;
/** Failures in a row after which it stops asking often. */
export const FAILURES_MAX = 2;

/** The window's part in it, which a test stands in for. */
export interface AskAgainClock {
  /** Runs `run` whenever the window comes to the front. Gives what ends that. */
  readonly onFront: (run: () => void) => () => void;
  /** Runs `run` every `ms`. Gives what ends that. */
  readonly every: (ms: number, run: () => void) => () => void;
  readonly now: () => number;
}

const windowClock: AskAgainClock = {
  onFront: (run) => {
    window.addEventListener("focus", run);
    return () => window.removeEventListener("focus", run);
  },
  every: (ms, run) => {
    const timer = window.setInterval(run, ms);
    return () => window.clearInterval(timer);
  },
  now: () => Date.now(),
};

export interface AskAgain {
  /** Asks now. */
  readonly ask: () => void;
  /** GitHub's page was opened: asks every few seconds, for a while. */
  readonly often: () => void;
  readonly stop: () => void;
}

/**
 * `ask` gives what there is to go on with, or null while there is nothing
 * yet. It throws when it could not find out. `done` goes on with what it
 * gave, once, and is not called after `stop`.
 */
export function createAskAgain<T>(ask: () => Promise<T | null>, done: (value: T) => void, clock: AskAgainClock = windowClock): AskAgain {
  let isStopped = false;
  let isAsking = false;
  let askedAt = Number.NEGATIVE_INFINITY;
  let failures = 0;
  let oftenUntil = 0;
  let endOften: (() => void) | null = null;

  const stopOften = (): void => {
    endOften?.();
    endOften = null;
  };
  const askNow = (): void => {
    // One at a time: the answer that is on its way says the same, and so does one that just came.
    if (isStopped || isAsking || clock.now() - askedAt < ASK_APART_MS) return;
    isAsking = true;
    askedAt = clock.now();
    const take = (value: T | null): void => {
      isAsking = false;
      failures = 0;
      if (isStopped || value === null) return;
      stop();
      done(value);
    };
    const fail = (): void => {
      isAsking = false;
      failures += 1;
      // Asking on would not help, and GitHub may have said to wait.
      if (failures >= FAILURES_MAX) stopOften();
    };
    void ask().then(take, fail);
  };
  const endFront = clock.onFront(askNow);
  function stop(): void {
    isStopped = true;
    stopOften();
    endFront();
  }
  const often = (): void => {
    if (isStopped) return;
    failures = 0;
    oftenUntil = clock.now() + ASK_OFTEN_FOR_MS;
    if (endOften !== null) return;
    endOften = clock.every(ASK_EVERY_MS, () => {
      if (clock.now() >= oftenUntil) stopOften();
      else askNow();
    });
  };
  return { ask: askNow, often, stop };
}
