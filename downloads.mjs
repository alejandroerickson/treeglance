// Packs what people download from GitHub's release page into bin/downloads:
// Tree Glance's program for each system, the script that installs it, the Mac
// app, and the checksums of all of them.
//
//   node downloads.mjs [app.dmg ...]
//
// The programs are the ones `make npm VERSION=x.y.z` staged in bin/npm, so a
// release and the npm packages hold the same files. Run it through
// `make downloads VERSION=x.y.z`, which stages them and builds the app first.
//
// No name has the version in it, so that
// github.com/<repository>/releases/latest/download/<name> is always the newest.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const STAGED = "bin/npm";
const OUTPUT = "bin/downloads";
/** npm's name for a system and a chip, and the name people look for. */
const TARGETS = [
  { staged: "darwin-arm64", name: "macos-arm64" },
  { staged: "darwin-x64", name: "macos-x64" },
  { staged: "linux-x64", name: "linux-x64" },
  { staged: "linux-arm64", name: "linux-arm64" },
  { staged: "win32-x64", name: "windows-x64" },
  { staged: "win32-arm64", name: "windows-arm64" },
];

const apps = process.argv.slice(2);
for (const app of apps) {
  if (!existsSync(app)) fail(`${app} is not there. Build the app first: see the Makefile.`);
}

rmSync(OUTPUT, { recursive: true, force: true });
mkdirSync(OUTPUT, { recursive: true });

for (const target of TARGETS) {
  const isWindows = target.name.startsWith("windows");
  const program = join(STAGED, target.staged, "bin", isWindows ? "treeglance.exe" : "treeglance");
  if (!existsSync(program)) fail(`${program} is not there. Run \`make npm VERSION=x.y.z\` first.`);
  // One folder inside each archive, so that unpacking leaves nothing loose.
  const folder = `treeglance-${target.name}`;
  mkdirSync(join(OUTPUT, folder));
  copyFileSync(program, join(OUTPUT, folder, basename(program)));
  copyFileSync("LICENSE", join(OUTPUT, folder, "LICENSE"));
  copyFileSync("NOTICE.md", join(OUTPUT, folder, "NOTICE.md"));
  // COPYFILE_DISABLE and --no-xattrs keep what only a Mac knows about a file out of the archive.
  const quietly = { cwd: OUTPUT, stdio: "inherit", env: { ...process.env, COPYFILE_DISABLE: "1" } };
  if (isWindows) execFileSync("zip", ["-r", "-q", "-X", `${folder}.zip`, folder], quietly);
  else execFileSync("tar", ["--no-xattrs", "-czf", `${folder}.tar.gz`, folder], quietly);
  rmSync(join(OUTPUT, folder), { recursive: true });
}

copyFileSync("install.sh", join(OUTPUT, "install.sh"));
for (const app of apps) copyFileSync(app, join(OUTPUT, basename(app)));

// As `shasum -a 256 -c` and `sha256sum -c` read them.
const names = readdirSync(OUTPUT).sort();
writeFileSync(join(OUTPUT, "checksums.txt"), names.map((name) => `${createHash("sha256").update(readFileSync(join(OUTPUT, name))).digest("hex")}  ${name}\n`).join(""));
for (const name of [...names, "checksums.txt"]) console.log(`packed ${join(OUTPUT, name)}`);

function fail(message) {
  console.error(`downloads.mjs: ${message}`);
  process.exit(1);
}
