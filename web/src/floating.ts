// What floats over the map besides the panel: the controls at the bottom
// center, the keys above them, where the reader is, the tooltip, and the
// panel's icon. None of them ever moves the map.

import { append, button, element, endFirst } from "./dom.ts";
import { icon, type IconName } from "./icons.ts";

/* ---- moving around ---- */

export interface ControlActions {
  readonly onZoomOut: () => void;
  readonly onZoomIn: () => void;
  readonly onHome: () => void;
}

export interface Controls {
  readonly root: HTMLElement;
  readonly keys: HTMLElement;
  readonly areKeysOpen: () => boolean;
  readonly showKeys: (isOpen: boolean) => void;
  /** Whether the map is where it opens: from there, the way home is out to the whole repository. */
  readonly showHome: (isAtChange: boolean) => void;
}

/** What each key does, in words that the page uses elsewhere too. */
function keyRows(isApple: boolean, hasPicker: boolean): ReadonlyArray<readonly [keys: ReadonlyArray<string | { readonly key: string }>, what: string]> {
  const key = (name: string) => ({ key: name });
  // The website has no picker and no lists: its way back is to the page where a link is pasted.
  const wayBack: ReturnType<typeof keyRows> = hasPicker
    ? [
        [[key("O")], "Back to the picker"],
        [[key("J"), key("K")], "The next one in the list, or the one above"],
      ]
    : [[[key("O")], "Open another change"]];
  return [
    [["Click, or ", key("Enter")], "Go into a folder, or select a file"],
    [["Again on the file"], "Open it"],
    [[key("Esc")], "Go out"],
    [[key("←"), key("↑"), key("↓"), key("→")], "Next folder or file that way"],
    [["Pinch, or ", key(isApple ? "⌘" : "Ctrl"), " scroll"], "Zoom"],
    [["Drag, or scroll"], "Move the map"],
    [[key("0")], "See the whole change, or from there the whole repository"],
    [[key("/")], "Find changed files"],
    [[key("H")], "Hide what the pointer is on"],
    [[key("P")], "Hide or show the panel"],
    ...wayBack,
  ];
}

function iconButton(name: IconName, label: string, title: string, onClick: () => void): HTMLButtonElement {
  const created = button("button is-icon", "", label);
  created.title = title;
  created.append(icon(name));
  created.addEventListener("click", onClick);
  return created;
}

export function createControls(actions: ControlActions, isApple: boolean, hasPicker: boolean): Controls {
  const keys = element("div", "keys glass");
  keys.id = "keys";
  keys.setAttribute("role", "note");
  keys.setAttribute("aria-label", "Keys");
  keys.hidden = true;
  for (const [parts, what] of keyRows(isApple, hasPicker)) {
    const combination = element("span", "keys-combination");
    combination.append(...parts.map((part) => (typeof part === "string" ? part : element("kbd", "", part.key))));
    append(keys, combination, element("span", "", what));
  }
  const toggle = button("button", "");
  toggle.append(icon("keys"), "Keys");
  toggle.setAttribute("aria-controls", keys.id);
  const showKeys = (isOpen: boolean): void => {
    keys.hidden = !isOpen;
    toggle.setAttribute("aria-expanded", String(isOpen));
  };
  showKeys(false);
  toggle.addEventListener("click", () => showKeys(keys.hidden === true));
  window.addEventListener("pointerdown", (event) => {
    if (keys.hidden || !(event.target instanceof Node) || keys.contains(event.target) || toggle.contains(event.target)) return;
    showKeys(false);
  });
  const home = iconButton("change", "", "", actions.onHome);
  const showHome = (isAtChange: boolean): void => {
    const label = isAtChange ? "See the whole repository" : "See the whole change";
    if (home.getAttribute("aria-label") === label) return;
    home.setAttribute("aria-label", label);
    home.title = `${label} (0)`;
    home.replaceChildren(icon(isAtChange ? "fit" : "change"));
  };
  showHome(true);
  const root = element("div", "controls glass");
  root.setAttribute("role", "toolbar");
  root.setAttribute("aria-label", "Move around the map");
  append(
    root,
    iconButton("minus", "Zoom out", "Zoom out (−)", actions.onZoomOut),
    iconButton("plus", "Zoom in", "Zoom in (+)", actions.onZoomIn),
    home,
    element("span", "controls-line"),
    toggle,
  );
  return { root, keys, areKeysOpen: () => !keys.hidden, showKeys, showHome };
}

/* ---- where the reader is ---- */

export interface Crumb {
  readonly name: string;
  readonly go: () => void;
}

export interface Pill {
  readonly root: HTMLElement;
  /** From the whole repository to the area the reader is in. Shown only inside one. */
  readonly show: (crumbs: readonly Crumb[]) => void;
}

export function createPill(onOut: () => void): Pill {
  const root = element("nav", "pill glass");
  root.setAttribute("aria-label", "Where you are");
  root.hidden = true;
  return {
    root,
    show: (crumbs) => {
      root.hidden = crumbs.length < 2;
      if (root.hidden) {
        root.replaceChildren();
        return;
      }
      const hadFocus = root.contains(document.activeElement);
      const out = button("pill-button is-out", "", "Go out one level");
      out.title = "Go out (Esc)";
      out.append(icon("out"));
      out.addEventListener("click", onOut);
      const children: Node[] = [out];
      crumbs.forEach((crumb, index) => {
        if (index > 0) children.push(icon("chevron"));
        const isLast = index === crumbs.length - 1;
        const step = button(isLast ? "pill-button is-here" : "pill-button", isLast ? endFirst(crumb.name) : crumb.name);
        step.title = crumb.name;
        if (isLast) step.setAttribute("aria-current", "location");
        step.addEventListener("click", crumb.go);
        children.push(step);
      });
      root.replaceChildren(...children);
      if (hadFocus) out.focus();
    },
  };
}

/* ---- the panel's icon ---- */

/** Farther than this from the pointer the icon is faint, and within the other it is solid. */
const FAINT_DISTANCE_PX = 240;
const SOLID_DISTANCE_PX = 80;
const FAINT_OPACITY = 0.5;

export function iconOpacity(distance: number): number {
  const nearness = Math.max(0, Math.min(1, (FAINT_DISTANCE_PX - distance) / (FAINT_DISTANCE_PX - SOLID_DISTANCE_PX)));
  return FAINT_OPACITY + (1 - FAINT_OPACITY) * nearness;
}

export interface PanelToggle {
  readonly root: HTMLButtonElement;
  /** `notes` say what the closed panel is doing to the map: a dot stands for them. */
  readonly show: (isClosed: boolean, notes: readonly string[]) => void;
}

/** One icon in one place, for hiding the panel and for showing it. */
export function createPanelToggle(panelId: string, onToggle: () => void): PanelToggle {
  const root = button("panel-toggle", "");
  root.setAttribute("aria-controls", panelId);
  root.setAttribute("aria-keyshortcuts", "P");
  root.append(icon("panel"));
  root.addEventListener("click", onToggle);
  const isTouch = window.matchMedia("(hover: none)");
  let isClosed = false;
  let pointer: { readonly x: number; readonly y: number } | null = null;
  const updateOpacity = (): void => {
    if (!isClosed || isTouch.matches) {
      root.style.opacity = "";
      return;
    }
    const box = root.getBoundingClientRect();
    const distance = pointer === null ? Number.POSITIVE_INFINITY : Math.hypot(pointer.x - box.left - box.width / 2, pointer.y - box.top - box.height / 2);
    root.style.opacity = iconOpacity(distance).toFixed(2);
  };
  window.addEventListener(
    "pointermove",
    (event) => {
      pointer = { x: event.clientX, y: event.clientY };
      if (isClosed) updateOpacity();
    },
    { passive: true },
  );
  document.documentElement.addEventListener("pointerleave", () => {
    pointer = null;
    updateOpacity();
  });
  return {
    root,
    show: (nextIsClosed, notes) => {
      isClosed = nextIsClosed;
      root.classList.toggle("glass", isClosed);
      root.classList.toggle("has-note", isClosed && notes.length > 0);
      root.setAttribute("aria-expanded", String(!isClosed));
      const label = [`${isClosed ? "Show" : "Hide"} the panel (P)`, ...(isClosed ? notes : [])].join(". ");
      root.title = label;
      root.setAttribute("aria-label", label);
      updateOpacity();
    },
  };
}
