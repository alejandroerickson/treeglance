// Signing in to GitHub from the desktop app, which leans on no other program
// for it. GitHub gives a short code; one click copies it and opens github.com
// in the reader's own browser, where they are signed in already and paste it.
// It is the way GitHub tells desktop apps to sign in: the other one needs a
// secret that an app on somebody's computer cannot keep. A token is the other
// way in, for an organization that lets no program sign in by itself.
//
// It sits where the page says a login is missing, and never over the page.

import type { AppBridge, SignInEnd } from "./app-bridge.ts";
import { append, button, element } from "./dom.ts";

export function createSignIn(bridge: AppBridge): HTMLElement {
  const root = element("div", "sign-in");
  const problem = element("p", "sign-in-problem");
  problem.setAttribute("role", "alert");
  let canUseBrowser = true;

  const show = (...parts: HTMLElement[]): void => root.replaceChildren(...parts, problem);

  const fail = (message: string): void => {
    showStart();
    problem.textContent = message;
  };

  const end = (answer: SignInEnd): void => {
    // Signed in: the app shows every window again, this one too.
    if (answer.kind === "problem") fail(answer.message);
    else if (answer.kind === "cancelled") showStart();
  };

  const showStart = (): void => {
    problem.textContent = "";
    if (!canUseBrowser) {
      showToken();
      return;
    }
    const start = button("button is-primary", "Sign in with GitHub");
    const other = button("text-button", "Use a token instead");
    start.addEventListener("click", () => {
      start.disabled = true;
      start.textContent = "Asking GitHub";
      void bridge.startSignIn().then((answer) => {
        if (answer.kind === "problem") {
          fail(answer.message);
          return;
        }
        // The same click goes on to GitHub, with the code copied for its page.
        bridge.openSignInPage();
        showCode(answer.userCode);
      });
    });
    other.addEventListener("click", showToken);
    show(append(element("div", "sign-in-row"), start, other));
  };

  const showCode = (userCode: string): void => {
    problem.textContent = "";
    const code = element("b", "sign-in-code mono", userCode);
    const say = append(element("p", "sign-in-say"), "Paste this code on GitHub: ", code);
    const open = button("button", "Open GitHub again");
    const cancel = button("button", "Cancel");
    const waiting = element("span", "sign-in-waiting", "Waiting for GitHub");
    waiting.setAttribute("role", "status");
    open.addEventListener("click", () => bridge.openSignInPage());
    cancel.addEventListener("click", () => bridge.cancelSignIn());
    show(say, append(element("div", "sign-in-row"), open, cancel, waiting));
    open.focus();
    void bridge.finishSignIn().then(end);
  };

  const showToken = (): void => {
    problem.textContent = "";
    const form = element("form", "sign-in-row");
    form.noValidate = true;
    const input = element("input", "field-input mono");
    input.type = "password";
    input.name = "github-token";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.placeholder = "github_pat_…";
    input.setAttribute("aria-label", "GitHub token");
    const field = append(element("div", "field sign-in-field"), input);
    const submit = button("button is-primary", "Sign in");
    submit.type = "submit";
    form.append(field, submit);
    if (canUseBrowser) {
      const cancel = button("button", "Cancel");
      cancel.addEventListener("click", showStart);
      form.append(cancel);
    }
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (input.value.trim() === "") {
        input.focus();
        return;
      }
      submit.disabled = true;
      submit.textContent = "Asking GitHub";
      void bridge.useToken(input.value).then((answer) => {
        if (answer.kind !== "problem") return;
        submit.disabled = false;
        submit.textContent = "Sign in";
        problem.textContent = answer.message;
        input.select();
      });
    });
    const hint = element("p", "sign-in-say", "A token that can read the repositories you want to see.");
    show(hint, form);
    if (canUseBrowser) input.focus();
  };

  void bridge.login().then((login) => {
    canUseBrowser = login.canUseBrowser;
    showStart();
  });
  return root;
}
