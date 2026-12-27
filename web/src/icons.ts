// The icons, one family: 16px, a 1.5px stroke with round ends, in the color
// of the text beside them. Presentation attributes, not style attributes, so
// the CSP allows them.

import { assert } from "./assert.ts";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

type Shape = readonly [tag: "path" | "circle" | "rect", attributes: Readonly<Record<string, string>>];

const path = (d: string): Shape => ["path", { d }];
const circle = (cx: string, cy: string, r: string): Shape => ["circle", { cx, cy, r }];
const rect = (x: string, y: string, width: string, height: string): Shape => ["rect", { x, y, width, height, rx: "1.5" }];

const SHAPES = {
  search: [circle("7", "7", "4.25"), path("m10.2 10.2 3.3 3.3")],
  panel: [rect("2", "3", "12", "10"), path("M10 3v10")],
  out: [path("M12.5 12.5 4 4M4 4v5.5M4 4h5.5")],
  chevron: [path("m6 3.5 4.5 4.5L6 12.5")],
  plus: [path("M8 3.5v9M3.5 8h9")],
  minus: [path("M3.5 8h9")],
  open: [path("M9 3h4v4M13 3 7.5 8.5M11.5 9.5v2.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1h2.5")],
  fit: [path("M2.5 6V3.5a1 1 0 0 1 1-1H6M10 2.5h2.5a1 1 0 0 1 1 1V6M13.5 10v2.5a1 1 0 0 1-1 1H10M6 13.5H3.5a1 1 0 0 1-1-1V10")],
  change: [path("M2.5 6V3.5a1 1 0 0 1 1-1H6M10 2.5h2.5a1 1 0 0 1 1 1V6M13.5 10v2.5a1 1 0 0 1-1 1H10M6 13.5H3.5a1 1 0 0 1-1-1V10"), path("M6.25 6.25h3.5v3.5h-3.5Z")],
  keys: [rect("1.5", "4", "13", "8"), path("M4.5 7h.01M7 7h.01M9.5 7h.01M12 7h.01M5 9.5h6")],
  link: [path("M6.6 9.4 9.4 6.6M7.2 4.6l.9-.9a2.6 2.6 0 0 1 3.7 3.7l-.9.9M8.8 11.4l-.9.9a2.6 2.6 0 0 1-3.7-3.7l.9-.9")],
  close: [path("m4 4 8 8M12 4l-8 8")],
  check: [path("m3 8.5 3.2 3.2L13 4.8")],
  sun: [
    circle("8", "8", "2.75"),
    path("M8 1.75v1.5M8 12.75v1.5M1.75 8h1.5M12.75 8h1.5M3.6 3.6l1.05 1.05M11.35 11.35l1.05 1.05M3.6 12.4l1.05-1.05M11.35 4.65l1.05-1.05"),
  ],
  moon: [path("M13 9.6A5.4 5.4 0 0 1 6.4 3 5.5 5.5 0 1 0 13 9.6Z")],
  auto: [circle("8", "8", "5.5"), ["path", { d: "M8 2.5a5.5 5.5 0 0 1 0 11Z", fill: "currentColor" }]],
  alert: [path("M8 2.5 14 13H2L8 2.5Z"), path("M8 6.5v3M8 11.2h.01")],
  folder: [path("M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-7.5Z")],
} as const satisfies Readonly<Record<string, readonly Shape[]>>;

export type IconName = keyof typeof SHAPES;

function svgElement(tag: string, attributes: Readonly<Record<string, string>>): SVGElement {
  const created = document.createElementNS(SVG_NAMESPACE, tag);
  for (const [name, value] of Object.entries(attributes)) created.setAttribute(name, value);
  return created;
}

const templates = new Map<IconName, SVGElement>();

export function icon(name: IconName): SVGElement {
  let template = templates.get(name);
  if (template === undefined) {
    template = svgElement("svg", {
      class: "icon",
      viewBox: "0 0 16 16",
      width: "16",
      height: "16",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.5",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      // Decorative: the control around the icon carries the name.
      "aria-hidden": "true",
      focusable: "false",
    });
    template.append(...SHAPES[name].map(([tag, attributes]) => svgElement(tag, attributes)));
    templates.set(name, template);
  }
  const copy = template.cloneNode(true);
  assert(copy instanceof SVGElement, "a clone of an svg is an svg");
  return copy;
}

/** wtreef's mark: a map of three tiles, in the reader's colors (style.css fills them). */
export function mark(size: number): SVGElement {
  const svg = svgElement("svg", { class: "mark", viewBox: "0 0 20 20", width: String(size), height: String(size), "aria-hidden": "true", focusable: "false" });
  svg.append(
    svgElement("rect", { class: "mark-add", x: "1", y: "1", width: "10", height: "18", rx: "2" }),
    svgElement("rect", { class: "mark-same", x: "12", y: "1", width: "7", height: "8", rx: "2" }),
    svgElement("rect", { class: "mark-del", x: "12", y: "10", width: "7", height: "9", rx: "2" }),
  );
  return svg;
}
