// Builds wtreef into bin/, the same way on every system and without make:
//
//   node build.mjs                    everything
//   node build.mjs web                the page only, into web/dist
//   node build.mjs server [file]      the program only, with web/dist inside it
//
// GOOS and GOARCH build for another system, as they do for Go.

import { execFileSync } from "node:child_process";
import { cpSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

/** The GitHub client speaks HTTP/1.1, so leave out net/http's HTTP/2 (~550 KB). */
const GO_FLAGS = ["-trimpath", "-tags=nethttpomithttp2", "-ldflags=-s -w"];
const DIST = "web/dist";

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
  await esbuild.build({ entryPoints: ["web/src/main.ts"], bundle: true, minify: true, target: "es2022", outfile: `${DIST}/app.js`, logLevel: "info" });
  cpSync("web/static", DIST, { recursive: true });
}

function buildServer() {
  const isWindows = (process.env.GOOS ?? process.platform).startsWith("win");
  const file = output ?? join("bin", isWindows ? "wtreef.exe" : "wtreef");
  execFileSync("go", ["build", ...GO_FLAGS, "-o", file, "./cmd/wtreef"], { stdio: "inherit" });
  console.log(`built ${file}`);
}
