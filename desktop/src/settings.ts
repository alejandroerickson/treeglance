// What the app remembers between runs about its windows: where the last one
// was, and the look the reader chose, so that a window opens in the right
// colors before its page has loaded.

import { screen } from "electron";
import { readFileSync, writeFileSync } from "node:fs";

export type ThemeChoice = "dark" | "light" | "auto";

export interface Bounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface Saved {
  readonly bounds: Bounds | null;
  readonly theme: ThemeChoice;
  /** The page's background, #rrggbb. */
  readonly ground: string;
}

/** The page's own defaults: see web/src/look.ts and preferences.ts. */
const DEFAULTS: Saved = { bounds: null, theme: "dark", ground: "#0e0f12" };
const WIDTH = 1280;
const HEIGHT = 860;
const WIDTH_MIN = 640;
const HEIGHT_MIN = 420;
/** How far a second window is from the first, so both can be seen. */
const STAGGER = 28;

export function isThemeChoice(value: unknown): value is ThemeChoice {
  return value === "dark" || value === "light" || value === "auto";
}

export function isGround(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

function isBounds(value: unknown): value is Bounds {
  if (typeof value !== "object" || value === null) return false;
  const { x, y, width, height } = value as Record<string, unknown>;
  return [x, y, width, height].every((part) => typeof part === "number" && Number.isFinite(part)) && (width as number) >= WIDTH_MIN && (height as number) >= HEIGHT_MIN;
}

export class Settings {
  readonly #path: string;
  #saved: Saved | null = null;

  constructor(path: string) {
    this.#path = path;
  }

  read(): Saved {
    if (this.#saved !== null) return this.#saved;
    let saved = DEFAULTS;
    try {
      const json = JSON.parse(readFileSync(this.#path, "utf8")) as Record<string, unknown>;
      saved = {
        bounds: isBounds(json["bounds"]) ? json["bounds"] : null,
        theme: isThemeChoice(json["theme"]) ? json["theme"] : DEFAULTS.theme,
        ground: isGround(json["ground"]) ? json["ground"] : DEFAULTS.ground,
      };
    } catch {
      // The first run, or a file that somebody edited: the defaults.
    }
    this.#saved = saved;
    return saved;
  }

  #write(saved: Saved): void {
    this.#saved = saved;
    try {
      writeFileSync(this.#path, JSON.stringify(saved));
    } catch (error) {
      console.error(error);
    }
  }

  saveBounds(bounds: Bounds): void {
    this.#write({ ...this.read(), bounds });
  }

  saveLook(theme: ThemeChoice, ground: string): void {
    const saved = this.read();
    if (saved.theme !== theme || saved.ground !== ground) this.#write({ ...saved, theme, ground });
  }

  /**
   * Where a new window goes: a little aside from `beside`, the window in
   * front, so that both can be seen; with none open, where the last one was,
   * if that is still on a screen.
   */
  placeNewWindow(beside: Bounds | null): { x?: number; y?: number; width: number; height: number } {
    const bounds = beside ?? this.read().bounds;
    if (bounds === null) return { width: WIDTH, height: HEIGHT };
    const area = screen.getDisplayMatching(bounds).workArea;
    const width = Math.min(bounds.width, area.width);
    const height = Math.min(bounds.height, area.height);
    const shift = beside === null ? 0 : STAGGER;
    const x = Math.min(Math.max(bounds.x + shift, area.x), area.x + area.width - width);
    const y = Math.min(Math.max(bounds.y + shift, area.y), area.y + area.height - height);
    return { x, y, width, height };
  }
}
