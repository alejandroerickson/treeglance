// Builds the desktop app into desktop/out. Everything it needs at run time
// goes inside it: the page, Tree Glance's program, git, and Chrome's engine.
//
//   node desktop/scripts/build.mjs            the app's folder, to try it (out/mac-arm64/Tree Glance.app)
//   node desktop/scripts/build.mjs package    what people download: a .dmg and a .zip
//   node desktop/scripts/build.mjs parts      only the parts, for `npx electron .` in desktop/
//
// GOARCH builds for the other chip (amd64 for an Intel Mac).
// TREEGLANCE_VERSION names the release a build is for, as 0.1.0: the app and
// the program inside it then both say so.

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { fetchGit } from "./fetch-git.mjs";
import { CERTIFICATE, hasCertificate, signApp } from "./signing.mjs";

const DESKTOP = join(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = join(DESKTOP, "..");
const CHIPS = { arm64: "arm64", amd64: "x64", x64: "x64" };

const [what = "folder"] = process.argv.slice(2);
if (!["folder", "package", "parts"].includes(what)) {
  console.error("usage: node desktop/scripts/build.mjs [package | parts]");
  process.exit(2);
}
const system = process.platform;
const chip = CHIPS[process.env.GOARCH ?? process.arch];
if (system !== "darwin" || chip === undefined) {
  console.error("build.mjs: the app is only built on a Mac so far, for arm64 or amd64.");
  process.exit(1);
}
const run = (program, parameters, options = {}) => execFileSync(program, parameters, { stdio: "inherit", ...options });

// The page first: the program carries it inside.
run("node", ["build.mjs", "web"], { cwd: ROOT });
const parts = join(DESKTOP, "vendor", `${system}-${chip}`);
// The whole folder goes into the app, so what an earlier build left in it must not.
rmSync(join(parts, "helper"), { recursive: true, force: true });
mkdirSync(join(parts, "helper"), { recursive: true });
run("node", ["build.mjs", "server", join(parts, "helper", "treeglance")], { cwd: ROOT, env: { ...process.env, GOOS: "darwin", GOARCH: chip === "x64" ? "amd64" : "arm64", CGO_ENABLED: "0" } });
await fetchGit(system, chip);

const esbuild = await import("esbuild");
const { githubClientId, githubAppSlug } = JSON.parse(readFileSync(join(DESKTOP, "app.config.json"), "utf8"));
if (typeof githubClientId !== "string" || !/^[A-Za-z0-9._-]{0,64}$/.test(githubClientId)) {
  console.error("build.mjs: githubClientId in desktop/app.config.json is not a client ID.");
  process.exit(1);
}
// It goes into an address on github.com.
if (typeof githubAppSlug !== "string" || !/^[a-z0-9-]{0,40}$/.test(githubAppSlug)) {
  console.error("build.mjs: githubAppSlug in desktop/app.config.json is not a GitHub App's name as its address has it.");
  process.exit(1);
}
if (githubClientId === "") console.warn("build.mjs: no githubClientId in desktop/app.config.json, so this build signs in with a token only.");
await esbuild.build({
  entryPoints: [join(DESKTOP, "src", "main.ts"), join(DESKTOP, "src", "preload.ts")],
  outdir: join(DESKTOP, "dist"),
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  define: { GITHUB_CLIENT_ID: JSON.stringify(githubClientId), GITHUB_APP_SLUG: JSON.stringify(githubAppSlug) },
  logLevel: "info",
});
if (what === "parts") process.exit(0);

// TREEGLANCE_APP_OUT names another folder than out/: building replaces the app in it, which must not be one that is open.
const out = process.env.TREEGLANCE_APP_OUT ? resolve(process.env.TREEGLANCE_APP_OUT) : join(DESKTOP, "out");
const version = process.env.TREEGLANCE_VERSION ? [`--config.extraMetadata.version=${process.env.TREEGLANCE_VERSION}`] : [];
run(join(DESKTOP, "node_modules", ".bin", "electron-builder"), ["--mac", what === "package" ? "dmg" : "dir", what === "package" ? "zip" : "", `--${chip}`, "--publish", "never", `--config.directories.output=${out}`, ...version].filter(Boolean), { cwd: DESKTOP });

// The app that stays on this Mac is signed with the Mac's own certificate, if
// it has one, so that the Keychain takes each build for the same program: see
// signing.mjs. What people download is not: no other Mac knows that certificate.
if (what === "folder" && hasCertificate()) {
  signApp(join(out, chip === "arm64" ? "mac-arm64" : "mac", "Tree Glance.app"));
  console.log(`signed with "${CERTIFICATE}"`);
}
