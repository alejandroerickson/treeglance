// One regex input, Include or Exclude. It debounces typing, has the pattern
// checked, and shows whether it can be used. It never owns filter state: it
// hands patterns to the controller and mirrors back whatever pattern the
// filters hold.

import { assert } from "./assert.ts";
import { setTooltip } from "./control-tooltip.ts";
import { append, element } from "./dom.ts";
import { parsePathPattern, type PathPattern, patternSource } from "./pattern.ts";

/** Long enough to skip intermediate keystrokes, short enough to feel live. */
const INPUT_DEBOUNCE_MS = 120;
const NO_TIMER = 0;
const BADGE_TOOLTIP = "This field takes a regular expression: .* matches any text, | means or, and ^ and $ mark the start and end of the path.";

export interface PatternFieldOptions {
  /** Distinguishes the two fields in element ids. */
  readonly name: "include" | "exclude";
  readonly label: string;
  readonly placeholder: string;
  /** What the field does, shown on hover and focus while its pattern is valid. */
  readonly tooltip: string;
  readonly tooltipNote: string;
  /** Finds out whether a parsed pattern is fit to run on this tree; see checkPattern. */
  readonly check: (pattern: PathPattern) => Promise<PathPattern>;
  readonly onCommit: (pattern: PathPattern) => void;
}

export interface PatternField {
  readonly root: HTMLElement;
  readonly input: HTMLInputElement;
  readonly error: HTMLElement;
  readonly tooltip: string;
  readonly tooltipNote: string;
  /** Waiting for typing to pause or for the check, so the input holds text the filters have not seen yet. */
  pending: boolean;
}

export function createPatternField(options: PatternFieldOptions): PatternField {
  const root = element("label", "pattern-field");
  const input = element("input", "pattern-input");
  input.type = "text";
  input.placeholder = options.placeholder;
  input.spellcheck = false;
  input.autocomplete = "off";
  input.setAttribute("autocapitalize", "off");
  input.setAttribute("autocorrect", "off");
  const errorId = `pattern-error-${options.name}`;
  input.setAttribute("aria-describedby", errorId);
  const badge = element("span", "pattern-badge", ".*");
  badge.setAttribute("aria-hidden", "true");
  setTooltip(badge, BADGE_TOOLTIP, "Example: \\.test\\.ts$ matches test files.");
  const error = element("span", "pattern-error");
  error.id = errorId;
  error.hidden = true;
  append(root, element("span", "pattern-label", options.label), input, badge, error);
  setTooltip(root, options.tooltip, options.tooltipNote);

  const field: PatternField = { root, input, error, tooltip: options.tooltip, tooltipNote: options.tooltipNote, pending: false };
  attachPatternFieldEvents(field, options);
  return field;
}

function attachPatternFieldEvents(field: PatternField, options: PatternFieldOptions): void {
  let timer = NO_TIMER;
  /** Counts edits and commits, so the check of a text that has been replaced since is dropped. */
  let revision = 0;
  const supersede = (): number => {
    window.clearTimeout(timer);
    timer = NO_TIMER;
    field.pending = true;
    revision++;
    return revision;
  };
  const commit = async (): Promise<void> => {
    const committed = supersede();
    const pattern = await options.check(parsePathPattern(field.input.value));
    if (committed !== revision) return;
    field.pending = false;
    options.onCommit(pattern);
  };
  field.input.addEventListener("input", () => {
    supersede();
    timer = window.setTimeout(() => void commit(), INPUT_DEBOUNCE_MS);
    assert(timer !== NO_TIMER, "browsers never hand out timer id 0");
  });
  // Leaving the field commits at once, so a click elsewhere never races the debounce.
  field.input.addEventListener("blur", () => {
    if (timer !== NO_TIMER) void commit();
  });
  field.input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") void commit();
    if (event.key === "Escape") field.input.blur();
  });
}

/** Mirrors `pattern` into the field: its text (unless newer text is pending) and whether it is ignored. */
export function syncPatternField(field: PatternField, pattern: PathPattern): void {
  const source = patternSource(pattern);
  if (!field.pending && field.input.value !== source) field.input.value = source;
  const invalid = pattern.kind === "invalid";
  field.root.classList.toggle("is-invalid", invalid);
  field.input.setAttribute("aria-invalid", invalid ? "true" : "false");
  if (invalid) {
    setTooltip(field.root, `${pattern.message}. This filter is ignored until it is fixed.`);
  } else {
    setTooltip(field.root, field.tooltip, field.tooltipNote);
  }
  field.error.hidden = !invalid;
  field.error.textContent = invalid ? `${pattern.message} · ignored` : "";
}
