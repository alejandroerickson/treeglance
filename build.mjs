// Builds Tree Glance into bin/, the same way on every system and without make:
//
//   node build.mjs                    everything
//   node build.mjs web                the page only, into web/dist
//   node build.mjs server [file]      the program only, with web/dist inside it
//
// GOOS and GOARCH build for another system, as they do for Go.
// TREEGLANCE_VERSION names the release a build is for, as 0.1.0. Without it
// the program says it is a development build.

import { execFileSync } from "node:child_process";
import { cpSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const version = process.env.TREEGLANCE_VERSION ?? "";
if (version !== "" && !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error(`build.mjs: TREEGLANCE_VERSION must be semver like 0.1.0, got "${version}"`);
  process.exit(2);
}
/** The GitHub client speaks HTTP/1.1, so leave out net/http's HTTP/2 (~550 KB). */
const GO_FLAGS = ["-trimpath", "-tags=nethttpomithttp2", `-ldflags=-s -w${version === "" ? "" : ` -X main.version=${version}`}`];
const DIST = "web/dist";
/** Minifying drops comments, so the notice that goes with every copy of the page is put back on top. */
const NOTICE = "/*! Tree Glance. MIT License. Copyright (c) 2026 Mateusz Radomski, Copyright (c) 2026 Alejandro Erickson. The whole license and the notices: /licenses.txt */";

const [part = "all", output] = process.argv.slice(2);
if (!["all", "web", "server"].includes(part)) {
  console.error("usage: node build.mjs [web | server [file]]");
  process.exit(2);
}
if (part !== "server") await buildWeb();
if (part !== "web") buildServer();

async function buildWeb() {
  let esbuild;
  try {
    esbuild = await import("esbuild");
  } catch {
    console.error("build.mjs: esbuild is missing. Run `npm ci` first.");
    process.exit(1);
  }
  // Whatever `make dev` left behind, such as a sourcemap, would be embedded too.
  for (const name of readdirSync(DIST)) {
    if (name !== ".gitkeep") rmSync(join(DIST, name), { recursive: true });
  }
  await esbuild.build({ entryPoints: ["web/src/main.ts"], bundle: true, minify: true, target: "es2022", outfile: `${DIST}/app.js`, banner: { js: NOTICE }, logLevel: "info" });
  cpSync("web/static", DIST, { recursive: true });
}

function buildServer() {
  const isWindows = (process.env.GOOS ?? process.platform).startsWith("win");
  const file = output ?? join("bin", isWindows ? "treeglance.exe" : "treeglance");
  execFileSync("go", ["build", ...GO_FLAGS, "-o", file, "./cmd/treeglance"], { stdio: "inherit" });
  console.log(`built ${file}`);
}
