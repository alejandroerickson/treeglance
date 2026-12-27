// What a reader chose for every map, kept by the browser. A link carries a
// view of one change; these are about the reader, so they stay out of it.

import { isPairKey, isThemeChoice, type PairKey, type Theme, type ThemeChoice } from "./look.ts";

const THEME_ITEM = "wtreef.theme";
const PAIR_ITEM = "wtreef.colors";

export const DEFAULT_THEME: ThemeChoice = "dark";
export const DEFAULT_PAIR: PairKey = "green-red";

/** A browser can refuse storage, by throwing. The choice then lasts as long as the page. */
function read(item: string): string | null {
  try {
    return window.localStorage.getItem(item);
  } catch {
    return null;
  }
}

function write(item: string, value: string): void {
  try {
    window.localStorage.setItem(item, value);
  } catch {
    // See read.
  }
}

export function readThemeChoice(): ThemeChoice {
  const saved = read(THEME_ITEM);
  return isThemeChoice(saved) ? saved : DEFAULT_THEME;
}

export function saveThemeChoice(choice: ThemeChoice): void {
  write(THEME_ITEM, choice);
}

export function readPair(): PairKey {
  const saved = read(PAIR_ITEM);
  return isPairKey(saved) ? saved : DEFAULT_PAIR;
}

export function savePair(pair: PairKey): void {
  write(PAIR_ITEM, pair);
}

const LIGHT_QUERY = "(prefers-color-scheme: light)";

export function themeOf(choice: ThemeChoice): Theme {
  if (choice !== "auto") return choice;
  return window.matchMedia(LIGHT_QUERY).matches ? "light" : "dark";
}

/** Calls back when the computer changes its theme. */
export function watchComputerTheme(onChange: () => void): void {
  window.matchMedia(LIGHT_QUERY).addEventListener("change", onChange);
}
