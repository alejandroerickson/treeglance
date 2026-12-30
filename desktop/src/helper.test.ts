import assert from "node:assert/strict";
import { test } from "node:test";

import { helperEnvironment, parsePort } from "./helper.ts";

const FILES = { program: "/app/helper/wtreef", git: "/app/git" };

test("the program gets the app's own git and the app's own login", () => {
  const environment = helperEnvironment({ PATH: "/usr/bin:/bin", GH_TOKEN: "from-a-terminal", GITHUB_TOKEN: "also", HOME: "/Users/someone" }, FILES, "from-the-app", "darwin");
  assert.equal(environment["PATH"], "/app/git/bin:/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin");
  assert.equal(environment["GIT_EXEC_PATH"], "/app/git/libexec/git-core");
  assert.equal(environment["GIT_CONFIG_SYSTEM"], "/app/git/etc/gitconfig");
  assert.equal(environment["GIT_TEMPLATE_DIR"], "/app/git/share/git-core/templates");
  assert.equal(environment["GH_TOKEN"], "from-the-app");
  assert.equal(environment["GITHUB_TOKEN"], undefined);
  assert.equal(environment["HOME"], "/Users/someone");
});

test("signed out, no login from wherever the app was started gets through", () => {
  const environment = helperEnvironment({ PATH: "/usr/local/bin", GH_TOKEN: "from-a-terminal", GITHUB_TOKEN: "also" }, FILES, "", "darwin");
  assert.equal(environment["GH_TOKEN"], undefined);
  assert.equal(environment["GITHUB_TOKEN"], undefined);
  // A folder that is there already is not added again.
  assert.equal(environment["PATH"], "/app/git/bin:/usr/local/bin:/opt/homebrew/bin");
  assert.equal(helperEnvironment({}, FILES, "", "darwin")["PATH"], "/app/git/bin:/opt/homebrew/bin:/usr/local/bin");
});

test("the port is read from the line where the program says its address", () => {
  assert.equal(parsePort("wtreef: choose a pull request or a folder\n  http://localhost:51234/\n"), 51234);
  assert.equal(parsePort("wtreef: choose a pull request or a folder\n  http://loc"), null);
  assert.equal(parsePort("  http://localhost:99999/\n"), null);
  assert.equal(parsePort("  http://example.com:80/\n"), null);
});
