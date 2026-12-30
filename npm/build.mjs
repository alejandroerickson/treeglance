// Stages the npm packages in bin/npm: one per platform holding its binary,
// and Tree Glance itself, which lists all of them as optional dependencies so npm
// installs only the one whose os and cpu match (esbuild's layout). Tree Glance also
// carries checksums.json, each binary's SHA-256, so its launcher can download
// a platform package npm skipped and trust it. Run it through
// `make npm VERSION=x.y.z`, which builds the frontend first so the binaries
// embed it.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const TARGETS = [
  { os: "linux", cpu: "x64", goos: "linux", goarch: "amd64" },
  { os: "linux", cpu: "arm64", goos: "linux", goarch: "arm64" },
  { os: "darwin", cpu: "x64", goos: "darwin", goarch: "amd64" },
  { os: "darwin", cpu: "arm64", goos: "darwin", goarch: "arm64" },
  { os: "win32", cpu: "x64", goos: "windows", goarch: "amd64" },
  { os: "win32", cpu: "arm64", goos: "windows", goarch: "arm64" },
];
const SCOPE = "@treeglance";
const OUTPUT = "bin/npm";
const LICENSE = "MIT";
const DESCRIPTION = "See a whole change at a glance: every file of a pull request or a branch on one map of the repository.";
/** Where the code is. npmjs.com also reads the README's pictures from there. */
const REPOSITORY = "https://github.com/alejandroerickson/treeglance";
const WHERE = { repository: { type: "git", url: `git+${REPOSITORY}.git` }, homepage: `${REPOSITORY}#readme`, bugs: { url: `${REPOSITORY}/issues` } };

const version = process.argv[2] ?? "";
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error(`npm/build.mjs: VERSION must be semver like 0.1.0, got "${version}"`);
  process.exit(2);
}

rmSync(OUTPUT, { recursive: true, force: true });

const checksums = {};
for (const target of TARGETS) {
  const name = `${SCOPE}/${target.os}-${target.cpu}`;
  const directory = join(OUTPUT, `${target.os}-${target.cpu}`);
  const binary = join(directory, "bin", target.os === "win32" ? "treeglance.exe" : "treeglance");
  mkdirSync(join(directory, "bin"), { recursive: true });
  execFileSync("go", ["build", "-trimpath", "-tags=nethttpomithttp2", `-ldflags=-s -w -X main.version=${version}`, "-o", binary, "./cmd/treeglance"], {
    stdio: "inherit",
    env: { ...process.env, GOOS: target.goos, GOARCH: target.goarch, CGO_ENABLED: "0" },
  });
  checksums[`${target.os}-${target.cpu}`] = createHash("sha256").update(readFileSync(binary)).digest("hex");
  copyFileSync("LICENSE", join(directory, "LICENSE"));
  copyFileSync("NOTICE.md", join(directory, "NOTICE.md"));
  writeJson(join(directory, "package.json"), {
    name,
    version,
    description: `The ${target.os} ${target.cpu} binary of Tree Glance.`,
    license: LICENSE,
    ...WHERE,
    os: [target.os],
    cpu: [target.cpu],
    preferUnplugged: true,
  });
  console.log(`staged ${name}`);
}

const main = join(OUTPUT, "treeglance");
mkdirSync(join(main, "bin"), { recursive: true });
copyFileSync("npm/treeglance/bin/treeglance.cjs", join(main, "bin", "treeglance.cjs"));
writeJson(join(main, "checksums.json"), checksums);
copyFileSync("README.md", join(main, "README.md"));
copyFileSync("LICENSE", join(main, "LICENSE"));
copyFileSync("NOTICE.md", join(main, "NOTICE.md"));
writeJson(join(main, "package.json"), {
  name: "treeglance",
  version,
  description: DESCRIPTION,
  license: LICENSE,
  ...WHERE,
  bin: { treeglance: "bin/treeglance.cjs" },
  engines: { node: ">=18" },
  optionalDependencies: Object.fromEntries(TARGETS.map((target) => [`${SCOPE}/${target.os}-${target.cpu}`, version])),
});
console.log("staged Tree Glance");

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}
