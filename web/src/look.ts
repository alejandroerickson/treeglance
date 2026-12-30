// How the page and the map look: one theme and one pair of data colors, as
// DESIGN.md describes them. The CSS variables and the canvas both come from
// here, so there is one place that says what a color is.

import { assert } from "./assert.ts";
import { contrastOf, inkOn, mixHex } from "./color.ts";

export type Theme = "dark" | "light";
/** "auto" follows the computer. */
export const THEME_CHOICES = ["dark", "light", "auto"] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];

export const PAIR_KEYS = ["green-red", "blue-amber", "lime-violet"] as const;
export type PairKey = (typeof PAIR_KEYS)[number];

interface ThemeTokens {
  readonly ground: string;
  readonly glass: string;
  readonly frost: string;
  readonly edge: string;
  readonly shine: string;
  readonly shadow: string;
  readonly fg: string;
  readonly fg2: string;
  readonly fg3: string;
  readonly line: string;
  readonly hover: string;
  readonly press: string;
  /** The part of an opened tile that was left alone, and a moved file with no edits. */
  readonly same: string;
  /** A file with no change at all. */
  readonly still: string;
  /** Behind an area's label. */
  readonly plate: string;
  /** What an edited file's color fades toward, and its hue when as much was added as deleted. */
  readonly faint: string;
  readonly even: string;
  /** The mark's own blue and amber, from the outside in. They are the brand, not data, and the same whatever pair is chosen. */
  readonly markDisc: string;
  readonly markRing: string;
  readonly markDot: string;
}

const THEMES: Readonly<Record<Theme, ThemeTokens>> = {
  dark: {
    ground: "#0e0f12",
    glass: "rgba(24,25,30,.78)",
    frost: "blur(24px) saturate(.55) brightness(.6)",
    edge: "rgba(255,255,255,.10)",
    shine: "rgba(255,255,255,.07)",
    shadow: "0 18px 48px -14px rgba(0,0,0,.72), 0 2px 8px rgba(0,0,0,.36)",
    fg: "#ececef",
    fg2: "#aeb1bb",
    fg3: "#9a9da8",
    line: "rgba(255,255,255,.11)",
    hover: "rgba(255,255,255,.07)",
    press: "rgba(255,255,255,.13)",
    same: "#3e414c",
    still: "#23252c",
    plate: "rgba(14,15,18,.88)",
    faint: "#1b1d23",
    even: "#9c9b9e",
    markDisc: "#6f9bff",
    markRing: "#3a5cc0",
    markDot: "#ffb534",
  },
  light: {
    ground: "#eceef2",
    glass: "rgba(250,250,252,.78)",
    frost: "blur(24px) saturate(.45) brightness(1.08)",
    edge: "rgba(16,18,24,.11)",
    shine: "rgba(255,255,255,.75)",
    shadow: "0 18px 44px -16px rgba(30,34,48,.38), 0 2px 6px rgba(30,34,48,.10)",
    fg: "#14161b",
    fg2: "#4a4e59",
    fg3: "#555964",
    line: "rgba(16,18,24,.13)",
    hover: "rgba(16,18,24,.06)",
    press: "rgba(16,18,24,.11)",
    same: "#b7bbc5",
    still: "#d9dce2",
    plate: "rgba(247,248,250,.84)",
    faint: "#ffffff",
    even: "#85848a",
    markDisc: "#2450d8",
    markRing: "#8fadf7",
    markDot: "#f29a0c",
  },
};

interface PairColors {
  readonly add: string;
  readonly del: string;
  /** Numbers written in the data colors, "" to mix them toward the text color. */
  readonly addText: string;
  readonly delText: string;
}

export interface Pair {
  readonly name: string;
  readonly dark: PairColors;
  readonly light: PairColors;
}

const mixed = (add: string, del: string): PairColors => ({ add, del, addText: "", delText: "" });

export const PAIRS: Readonly<Record<PairKey, Pair>> = {
  // GitHub's own: Primer's success and danger, emphasis for fills and text colors for numbers. The light ones for
  // numbers are darker than Primer's #1a7f37 and #d1242f, which are for white; here tiles show through behind them.
  "green-red": {
    name: "Green and red",
    dark: { add: "#238636", del: "#da3633", addText: "#3fb950", delText: "#f85149" },
    light: { add: "#1f883d", del: "#cf222e", addText: "#166b2e", delText: "#b91c27" },
  },
  "blue-amber": { name: "Blue and amber, easier with color blindness", dark: mixed("#4f86cc", "#d08a4a"), light: mixed("#3a72ba", "#c2752b") },
  "lime-violet": { name: "Lime and violet", dark: mixed("#8cab45", "#8a7fd6"), light: mixed("#6f9330", "#7565c9") },
};

/** How far a text twin goes toward the text color, so that small text can be read on glass. */
const TEXT_TWIN_MIX: Readonly<Record<Theme, number>> = { dark: 0.34, light: 0.3 };

/** Every color the page and the canvas use, for one theme and one pair. */
export interface Look extends ThemeTokens {
  readonly theme: Theme;
  readonly pair: PairKey;
  readonly add: string;
  readonly del: string;
  readonly addText: string;
  readonly delText: string;
  /** The top and bottom of a new file's gloss, and the light along its top edge. */
  readonly glossTop: string;
  readonly glossBottom: string;
  readonly glossEdge: string;
  readonly inkSame: string;
  readonly inkAdd: string;
  readonly inkDel: string;
}

export function resolveLook(theme: Theme, pair: PairKey): Look {
  const tokens = THEMES[theme];
  const { add, del, addText, delText } = PAIRS[pair][theme];
  const inkAdd = inkOn(add);
  // The gloss only darkens under white names and only lightens under dark ones, so they stay readable on it.
  const namesAreWhite = inkAdd === "#ffffff";
  const look: Look = {
    ...tokens,
    theme,
    pair,
    add,
    del,
    addText: addText === "" ? mixHex(add, tokens.fg, TEXT_TWIN_MIX[theme]) : addText,
    delText: delText === "" ? mixHex(del, tokens.fg, TEXT_TWIN_MIX[theme]) : delText,
    glossTop: namesAreWhite ? add : mixHex(add, "#ffffff", 0.17),
    glossBottom: namesAreWhite ? mixHex(add, "#000000", 0.2) : add,
    glossEdge: mixHex(add, "#ffffff", 0.26),
    inkSame: inkOn(tokens.same),
    inkAdd,
    inkDel: inkOn(del),
  };
  assert(contrastOf(look.glossTop, inkAdd) >= contrastOf(add, inkAdd) - 0.01, "the gloss keeps names readable");
  return look;
}

/** The tokens that style.css reads, by the name of their variable. */
const CSS_TOKENS = {
  "--ground": "ground",
  "--glass": "glass",
  "--frost": "frost",
  "--edge": "edge",
  "--shine": "shine",
  "--shadow": "shadow",
  "--fg": "fg",
  "--fg2": "fg2",
  "--fg3": "fg3",
  "--line": "line",
  "--hover": "hover",
  "--press": "press",
  "--same": "same",
  "--still": "still",
  "--add": "add",
  "--del": "del",
  "--add-text": "addText",
  "--del-text": "delText",
  "--gloss-top": "glossTop",
  "--gloss-bottom": "glossBottom",
  "--gloss-edge": "glossEdge",
  "--mark-disc": "markDisc",
  "--mark-ring": "markRing",
  "--mark-dot": "markDot",
} as const satisfies Readonly<Record<string, keyof Look>>;

/** CSSOM, not a style attribute: the CSP forbids inline styles but allows this. */
export function applyLook(target: HTMLElement, look: Look): void {
  for (const [variable, token] of Object.entries(CSS_TOKENS)) target.style.setProperty(variable, look[token]);
  target.style.colorScheme = look.theme;
  target.dataset["theme"] = look.theme;
}

export function isThemeChoice(text: string | null): text is ThemeChoice {
  return (THEME_CHOICES as readonly (string | null)[]).includes(text);
}

export function isPairKey(text: string | null): text is PairKey {
  return (PAIR_KEYS as readonly (string | null)[]).includes(text);
}
