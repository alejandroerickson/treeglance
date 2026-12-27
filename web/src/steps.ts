// What a page is waiting for, one line per step. The lines stay the same
// elements while they change, so the ring in the current one turns evenly.

import { append, element } from "./dom.ts";
import type { LocalProgress } from "./decode-local.ts";
import type { LoadProgress } from "./decode.ts";
import { formatCount, plural } from "./format.ts";
import { icon } from "./icons.ts";

export type StepState = "done" | "now" | "later";

export interface Step {
  readonly label: string;
  /** How far it is, or what it found; "" for nothing. */
  readonly detail: string;
  readonly state: StepState;
  /** How much of it is done, in 0..1, or null when that is not known. */
  readonly fraction: number | null;
}

/** Steps in order, with the one at `current` under way. */
function stepsAt(current: number, steps: ReadonlyArray<Omit<Step, "state">>): Step[] {
  return steps.map((step, index) => ({ ...step, state: index < current ? "done" : index === current ? "now" : "later" }));
}

const step = (label: string, detail: string = "", fraction: number | null = null): Omit<Step, "state"> => ({ label, detail, fraction });
const DRAWING = step("Drawing the map");
const files = (count: number): string => (count > 0 ? plural(count, "file", "files") : "");

/** A folder has nothing to fetch, so it starts at comparing. */
export function folderSteps(): Step[] {
  return stepsAt(0, [step("Comparing with git"), DRAWING]);
}

export function localPullRequestSteps(progress: LocalProgress): Step[] {
  const { stage, objects, objectsTotal } = progress;
  if (stage === "asking") return stepsAt(0, [step("Asking GitHub"), step("Fetching with git"), DRAWING]);
  const found = step("Found on GitHub", files(progress.changedFiles));
  if (stage === "comparing") return stepsAt(2, [found, step("Fetched with git"), DRAWING]);
  const isCounted = objectsTotal > 0;
  const received = isCounted ? `${formatCount(objects)} of ${plural(objectsTotal, "object", "objects")}` : "";
  return stepsAt(1, [found, step("Fetching with git", received, isCounted ? objects / objectsTotal : null), DRAWING]);
}

/** The website reads a pull request with GitHub's API. */
export function webSteps(progress: LoadProgress): Step[] {
  const { stage, filesFetched, filesTotal, treeEntries } = progress;
  if (stage === "idle" || stage === "pullRequest") return stepsAt(0, [step("Asking GitHub"), step("Listing the changed files"), step("Reading the repository"), DRAWING]);
  const found = step("Found on GitHub", files(filesTotal));
  if (stage === "files") {
    const listed = filesTotal > 0 ? `${formatCount(filesFetched)} of ${formatCount(filesTotal)}` : "";
    return stepsAt(1, [found, step("Listing the changed files", listed, filesTotal > 0 ? filesFetched / filesTotal : null), step("Reading the repository"), DRAWING]);
  }
  return stepsAt(2, [found, step("Listed the changed files"), step("Reading the repository", files(treeEntries)), DRAWING]);
}

/** Returns the list, and the function that shows how far things are. */
export function createSteps(): { readonly root: HTMLElement; readonly show: (steps: readonly Step[]) => void } {
  const root = element("ol", "steps");
  let rows: StepRow[] = [];
  const show = (steps: readonly Step[]): void => {
    if (rows.length !== steps.length) {
      rows = steps.map(createStepRow);
      root.replaceChildren(...rows.map((row) => row.root));
    }
    steps.forEach((current, index) => {
      const row = rows[index];
      if (row !== undefined) updateStepRow(row, current);
    });
  };
  return { root, show };
}

interface StepRow {
  readonly root: HTMLElement;
  readonly sign: HTMLElement;
  readonly label: HTMLElement;
  readonly detail: HTMLElement;
  readonly bar: HTMLProgressElement;
  state: StepState | null;
}

function createStepRow(): StepRow {
  const row: StepRow = {
    root: element("li", "step"),
    sign: element("span", "step-sign"),
    label: element("span", "step-label"),
    detail: element("span", "step-detail"),
    bar: element("progress", "step-bar"),
    state: null,
  };
  append(row.root, row.sign, row.label, row.detail, row.bar);
  return row;
}

function updateStepRow(row: StepRow, current: Step): void {
  if (row.state !== current.state) {
    row.state = current.state;
    row.root.className = `step is-${current.state}`;
    row.sign.replaceChildren(current.state === "done" ? icon("check") : element("span", "step-ring"));
    if (current.state === "now") row.root.setAttribute("aria-current", "step");
    else row.root.removeAttribute("aria-current");
  }
  row.label.textContent = current.label;
  row.detail.textContent = current.detail;
  row.bar.hidden = current.fraction === null;
  if (current.fraction === null) return;
  row.bar.value = current.fraction;
  row.bar.setAttribute("aria-label", current.label);
}
