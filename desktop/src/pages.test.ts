import assert from "node:assert/strict";
import { test } from "node:test";

import { forwardedHeaders, isOwnPage, isWebPage, problemAnswer } from "./pages.ts";

test("a window shows Tree Glance's own pages only", () => {
  for (const address of ["treeglance://app/", "treeglance://app/cli/cli/pull/1?find=x", "treeglance://app/api/home"]) assert.ok(isOwnPage(address), address);
  for (const address of ["https://github.com/", "treeglance://other/", "treeglance://user@app/", "file:///etc/passwd", "http://localhost:3753/", "not an address", ""]) assert.ok(!isOwnPage(address), address);
});

test("only pages on the web go to the browser", () => {
  assert.ok(isWebPage("https://github.com/cli/cli/pull/1/files#diff-abc"));
  for (const address of ["http://github.com/", "file:///Applications/Calculator.app", "javascript:alert(1)", "vscode://file/etc/passwd", "treeglance://app/", "smb://server/share", ""]) assert.ok(!isWebPage(address), address);
});

test("the program is told what kind of body a request has, and not where it is from", () => {
  const headers = new Headers({ Accept: "application/json", "Content-Type": "application/json", Origin: "treeglance://app", Cookie: "a=b", "Sec-Fetch-Site": "same-origin" });
  assert.deepEqual(forwardedHeaders(headers), { accept: "application/json", "content-type": "application/json" });
  assert.deepEqual(forwardedHeaders(new Headers()), {});
});

test("the app's own answers read like the program's", async () => {
  const answer = problemAnswer(true, 502, "unreachable", "Tree Glance could not start its own program.", "Quit Tree Glance and open it again.");
  assert.equal(answer.status, 502);
  assert.deepEqual(await answer.json(), { error: "unreachable", message: "Tree Glance could not start its own program.", advice: "Quit Tree Glance and open it again." });
  const page = await problemAnswer(false, 404, "not_found", "<This> page", "").text();
  assert.ok(page.includes("&#60;This&#62; page") && !page.includes("<This>"));
});
