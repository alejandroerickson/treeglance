import assert from "node:assert/strict";
import { test } from "node:test";

import { keychainList } from "./signing.mjs";

test("the account's list of keychains is read one quoted path to a line", () => {
  assert.deepEqual(keychainList('    "/Users/somebody/Library/Keychains/login.keychain-db"\n    "/Users/somebody/Library/Keychains/My Other.keychain-db"\n'), [
    "/Users/somebody/Library/Keychains/login.keychain-db",
    "/Users/somebody/Library/Keychains/My Other.keychain-db",
  ]);
});

test("an empty list is empty, so that a build leaves it alone", () => {
  assert.deepEqual(keychainList(""), []);
  assert.deepEqual(keychainList("\n"), []);
});

test("a line that is not a quoted path makes the whole list unread", () => {
  assert.equal(keychainList('    "/Users/somebody/Library/Keychains/login.keychain-db"\nsecurity: something went wrong\n'), null);
  assert.equal(keychainList("/Users/somebody/Library/Keychains/login.keychain-db\n"), null);
});
