// What GitHub's own pages change is asked about again without the person
// saying so. Somebody who chose repositories on GitHub comes back to a page
// that already shows them, and is not left to find a "Try again".
//
// It asks whenever the window comes back to the front, and, once GitHub's
// page was opened from here, every few seconds for a while.

/** How often, once GitHub's page was opened. */
export const ASK_EVERY_MS = 4000;
/**
 * For how long. Choosing repositories takes a minute or two, and every time
 * costs GitHub a request. After it, coming back to the window still asks.
 */
export const ASK_OFTEN_FOR_MS = 5 * 60_000;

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
 * yet. `done` goes on with it, once, and is not called after `stop`.
 */
export function createAskAgain<T>(ask: () => Promise<T | null>, done: (value: T) => void, clock: AskAgainClock = windowClock): AskAgain {
  let isStopped = false;
  let isAsking = false;
  let oftenUntil = 0;
  let endOften: (() => void) | null = null;

  const stopOften = (): void => {
    endOften?.();
    endOften = null;
  };
  const askNow = (): void => {
    // One at a time: the answer that is on its way says the same.
    if (isStopped || isAsking) return;
    isAsking = true;
    const take = (value: T | null): void => {
      isAsking = false;
      if (isStopped || value === null) return;
      stop();
      done(value);
    };
    // An answer that did not come is no answer yet.
    void ask().then(take, () => take(null));
  };
  const endFront = clock.onFront(askNow);
  function stop(): void {
    isStopped = true;
    stopOften();
    endFront();
  }
  const often = (): void => {
    if (isStopped) return;
    oftenUntil = clock.now() + ASK_OFTEN_FOR_MS;
    if (endOften !== null) return;
    endOften = clock.every(ASK_EVERY_MS, () => {
      if (clock.now() >= oftenUntil) stopOften();
      else askNow();
    });
  };
  return { ask: askNow, often, stop };
}
