// What went wrong, or what the page asks: an icon, a strong first sentence
// that says what happened, and one more that says what to do.

import type { Problem } from "./decode-local.ts";
import { append, element } from "./dom.ts";
import { icon } from "./icons.ts";

/** Words between backquotes are something to type, so they are in mono. */
export function splitMono(text: string): ReadonlyArray<{ readonly text: string; readonly isMono: boolean }> {
  return text
    .split("`")
    .map((part, index) => ({ text: part, isMono: index % 2 === 1 }))
    .filter((part) => part.text !== "");
}

function withMono(text: string): Array<HTMLElement | string> {
  return splitMono(text).map((part) => (part.isMono ? element("span", "mono", part.text) : part.text));
}

export function createNotice(problem: Problem, sign: "alert" | "folder"): HTMLElement {
  const text = append(element("p", "notice-text"), element("b", "", problem.message));
  if (problem.advice !== "") text.append(" ", ...withMono(problem.advice));
  const box = element("div", "notice");
  box.append(icon(sign), text);
  return box;
}
