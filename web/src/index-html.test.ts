import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Methodology: the server tells browsers to keep every asset for a year, which
// is only right while its address changes with its content. The tab icon was
// named without the build's version, so a new mark was served and never shown.
// This reads the real page and holds every asset it names to the rule.
test("the page names every asset with the build's version, so that a new one is fetched", () => {
  const html = readFileSync(new URL("../static/index.html", import.meta.url), "utf8");
  const assets = [...html.matchAll(/(?:href|src)="(\/assets\/[^"]*)"/g)].map((match) => match[1] ?? "");
  assert.deepEqual(
    assets.map((address) => address.split("?")[0]),
    ["/assets/favicon.svg", "/assets/style.css", "/assets/app.js"],
  );
  for (const address of assets) assert.match(address, /\?v=\{\{VERSION\}\}$/, address);
});
