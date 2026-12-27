// A few choices side by side, of which one is on.

import { button } from "./dom.ts";

export interface Choice<Value extends string> {
  readonly value: Value;
  /** What it shows: words, or an icon that `label` then names. */
  readonly face: string | (() => Node);
  /** For an icon, or to say more than the words do; "" for none. */
  readonly label: string;
}

/** Returns the control, and the function that marks a choice as on. */
export function createSegmented<Value extends string>(
  className: string,
  name: string,
  choices: ReadonlyArray<Choice<Value>>,
  onChoose: (value: Value) => void,
): { readonly root: HTMLElement; readonly show: (value: Value) => void } {
  const root = document.createElement("div");
  root.className = `segmented ${className}`.trim();
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", name);
  const buttons = choices.map((choice) => {
    const option = button("segmented-option", typeof choice.face === "string" ? choice.face : "", choice.label);
    if (typeof choice.face !== "string") option.append(choice.face());
    if (choice.label !== "") option.title = choice.label;
    option.addEventListener("click", () => onChoose(choice.value));
    return option;
  });
  root.append(...buttons);
  const show = (value: Value): void => {
    choices.forEach((choice, index) => buttons[index]?.setAttribute("aria-pressed", String(choice.value === value)));
  };
  return { root, show };
}
