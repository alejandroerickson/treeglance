// Puts git into desktop/vendor/<system>-<chip>/git, to go inside the app. It
// is the build that GitHub Desktop ships (github.com/desktop/dugite-native):
// git and what it needs, in one folder that can be moved anywhere.
//
//   node desktop/scripts/fetch-git.mjs [system] [chip]     default: this computer's
//
// The checksums are written here, so that a changed download is refused.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const GIT_RELEASE = "v2.56.1-1";
const RELEASE_URL = `https://github.com/desktop/dugite-native/releases/download/${GIT_RELEASE}`;

/** Keyed by Node's names for the system and the chip. */
const ARCHIVES = {
  "darwin-arm64": { file: "dugite-native-v2.56.1-43cd244-macOS-arm64.tar.gz", sha256: "50d3cc0c2370304a137f52083912607b458fd05b2e1fed323379a8d264b5582a" },
  "darwin-x64": { file: "dugite-native-v2.56.1-43cd244-macOS-x64.tar.gz", sha256: "4522e2bdcc52c8f205f5fe561d337a24fa0a16d190ac47eb85fcc09a5fdb9da4" },
};

/**
 * Git Credential Manager comes in the same folder and is two thirds of it: a
 * .NET program with its own windows. Tree Glance gives git its token itself, so it
 * is left out. These match its files and nothing of git's.
 */
const CREDENTIAL_MANAGER = [/\.dll$/, /^lib.*\.dylib$/, /^git-credential-manager/, /^createdump$/, /^uninstall\.sh$/, /^NOTICE$/, /^[a-z]{2}(-[A-Za-z]+)?$/];

const VENDOR = join(dirname(fileURLToPath(import.meta.url)), "..", "vendor");

/** Gives the folder that holds git for the system and chip, fetching it when it is not there yet. */
export async function fetchGit(system = process.platform, chip = process.arch) {
  const key = `${system}-${chip}`;
  const archive = ARCHIVES[key];
  if (archive === undefined) throw new Error(`no git is pinned for ${key}: add it to ARCHIVES in desktop/scripts/fetch-git.mjs`);
  const folder = join(VENDOR, key, "git");
  const stamp = join(folder, ".release");
  if (existsSync(stamp) && readFileSync(stamp, "utf8") === archive.sha256) return folder;

  console.log(`fetching git ${GIT_RELEASE} for ${key}`);
  const response = await fetch(`${RELEASE_URL}/${archive.file}`);
  if (!response.ok) throw new Error(`${archive.file}: HTTP status ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== archive.sha256) throw new Error(`${archive.file} is not the file that was pinned: its sha256 is ${sha256}`);

  // Unpacked beside its place and moved there whole, so a build never sees half of it.
  const unpacking = `${folder}.unpacking`;
  rmSync(unpacking, { recursive: true, force: true });
  mkdirSync(unpacking, { recursive: true });
  const tarball = join(unpacking, "git.tar.gz");
  writeFileSync(tarball, bytes);
  execFileSync("tar", ["-xzf", tarball, "-C", unpacking], { stdio: "inherit" });
  rmSync(tarball);
  const core = join(unpacking, "libexec", "git-core");
  for (const name of readdirSync(core)) {
    if (CREDENTIAL_MANAGER.some((pattern) => pattern.test(name))) rmSync(join(core, name), { recursive: true });
  }
  writeFileSync(join(unpacking, ".release"), archive.sha256);
  rmSync(folder, { recursive: true, force: true });
  renameSync(unpacking, folder);
  return folder;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [system, chip] = process.argv.slice(2);
  console.log(await fetchGit(system, chip));
}
