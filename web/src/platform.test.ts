// Methodology: feed the platform names browsers report through client hints
// and through navigator.platform, and check which are Apple's.

import { test } from "node:test";
import assert from "node:assert/strict";
import { isApplePlatform } from "./platform.ts";

test("Apple platforms are known by either source", () => {
  for (const platform of ["macOS", "MacIntel", "MacPPC", "iPhone", "iPad", "iPod touch", "iOS"]) {
    assert.ok(isApplePlatform(platform), platform);
  }
});

test("everything else is not Apple's, including an unknown or empty platform", () => {
  for (const platform of ["Windows", "Win32", "Linux", "Linux x86_64", "Android", "Chrome OS", "", "Unknown"]) {
    assert.equal(isApplePlatform(platform), false, platform);
  }
});
