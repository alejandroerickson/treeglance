// A certificate of this Mac's own, to sign the app that is built and used here.
//
//   node desktop/scripts/signing.mjs           make it, once
//   node desktop/scripts/signing.mjs remove    take it away again
//
// Without one, a build is signed by nobody ("ad hoc"), and every build is
// another program to macOS. The Keychain lets in the program that stored a
// key, so after each build it asks again before the app may read its own
// GitHub login. Signed with the same certificate, every build is the same
// program to the Keychain, and "Always Allow" holds.
//
// The certificate vouches for nothing. No other Mac knows it and macOS does
// not trust it, so it is for a build that stays on this Mac, never for one
// that people download.
//
// It is kept in a keychain of its own, so that nothing is added to the login
// keychain but that keychain's password, and removing it is deleting one file.
// codesign only finds a certificate in a keychain that is on the account's
// list, and a locked keychain on that list makes other programs ask for its
// password. So it is on the list only while a build is being signed.

import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const CERTIFICATE = "Tree Glance local signing";
const KEYCHAIN = join(homedir(), "Library", "Keychains", "treeglance-signing.keychain-db");
/** The login keychain's name for the password of the keychain above. */
const PASSWORD_ITEM = "Tree Glance signing keychain";
/** macOS's own, not one that a package manager put first on the PATH: `security` reads what this one writes. */
const OPENSSL = "/usr/bin/openssl";

/** Says whether this Mac has the certificate. */
export function hasCertificate() {
  return process.platform === "darwin" && existsSync(KEYCHAIN);
}

/**
 * Reads the account's list of keychains from what `security list-keychains`
 * prints: one path to a line, in quotes. Gives null when a line is anything
 * else, so that a list that was not understood is never written back.
 */
export function keychainList(printed) {
  const paths = [];
  for (const line of printed.split("\n")) {
    if (line.trim() === "") continue;
    const quoted = /^\s*"(.+)"\s*$/.exec(line);
    if (quoted === null) return null;
    paths.push(quoted[1]);
  }
  return paths;
}

/**
 * Signs the app with this Mac's certificate, in place of the signature it
 * has. Throws when it cannot, and leaves the account's list of keychains as
 * it found it either way.
 */
export function signApp(app) {
  const hash = certificateHash();
  const before = keychainList(security(["list-keychains", "-d", "user"]));
  // Writing back a list that was read wrong would take the login keychain off it.
  if (before === null || before.length === 0 || before.some((path) => !existsSync(path))) {
    throw new Error("the account's list of keychains could not be read, so it was left alone");
  }
  const others = before.filter((path) => path !== KEYCHAIN);
  secretly(`unlock-keychain -p "${password()}" "${KEYCHAIN}"`);
  security(["list-keychains", "-d", "user", "-s", ...others, KEYCHAIN]);
  try {
    // The helpers keep what lets Chrome's engine make code as it runs. No time
    // is asked of Apple's server: nothing checks when this was signed.
    execFileSync("codesign", ["--force", "--deep", "--sign", hash, "--keychain", KEYCHAIN, "--timestamp=none", "--preserve-metadata=identifier,entitlements", app], { stdio: ["ignore", "ignore", "inherit"] });
  } finally {
    security(["list-keychains", "-d", "user", "-s", ...others]);
    security(["lock-keychain", KEYCHAIN]);
  }
  execFileSync("codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
}

function make() {
  if (process.platform !== "darwin") fail("the certificate is for a Mac.");
  if (existsSync(KEYCHAIN)) {
    console.log(`This Mac has the certificate already, in ${KEYCHAIN}.`);
    return;
  }
  // The key is on disk only between being made and being put in the keychain.
  const folder = mkdtempSync(join(tmpdir(), "treeglance-signing-"));
  chmodSync(folder, 0o700);
  const keychainPassword = randomBytes(24).toString("hex");
  const transfer = randomBytes(24).toString("hex");
  try {
    const settings = join(folder, "certificate.cnf");
    writeFileSync(
      settings,
      ["[req]", "distinguished_name = name", "x509_extensions = uses", "prompt = no", "[name]", `CN = ${CERTIFICATE}`, "[uses]", "basicConstraints = critical,CA:false", "keyUsage = critical,digitalSignature", "extendedKeyUsage = critical,codeSigning", ""].join("\n"),
    );
    const key = join(folder, "key.pem");
    const certificate = join(folder, "certificate.pem");
    const both = join(folder, "both.p12");
    const quiet = { stdio: ["ignore", "ignore", "pipe"] };
    execFileSync(OPENSSL, ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "3650", "-config", settings, "-keyout", key, "-out", certificate], quiet);
    execFileSync(OPENSSL, ["pkcs12", "-export", "-inkey", key, "-in", certificate, "-name", CERTIFICATE, "-out", both, "-passout", `file:${writeSecret(folder, "transfer", transfer)}`], quiet);

    secretly(`create-keychain -p "${keychainPassword}" "${KEYCHAIN}"`);
    try {
      // No time after which it locks itself: a build locks it when it is done.
      security(["set-keychain-settings", KEYCHAIN]);
      secretly(`unlock-keychain -p "${keychainPassword}" "${KEYCHAIN}"`);
      // -x: the key cannot be taken out of the keychain again.
      secretly(`import "${both}" -k "${KEYCHAIN}" -P "${transfer}" -x -T /usr/bin/codesign`);
      // Lets Apple's own tools use the key without a window asking each time.
      secretly(`set-key-partition-list -S apple-tool:,apple: -s -k "${keychainPassword}" "${KEYCHAIN}"`);
      security(["lock-keychain", KEYCHAIN]);
      secretly(`add-generic-password -U -a "${userInfo().username}" -s "${PASSWORD_ITEM}" -j "Opens the keychain that holds the certificate Tree Glance is signed with on this Mac." -w "${keychainPassword}"`);
    } catch (error) {
      spawnSync("security", ["delete-keychain", KEYCHAIN]);
      throw error;
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  console.log(`Made "${CERTIFICATE}", a certificate of this Mac's own, in ${KEYCHAIN}.`);
  console.log("`make app` signs the app with it from now on. The Keychain asks once more, the next time the app opens: choose Always Allow.");
}

function remove() {
  if (existsSync(KEYCHAIN)) security(["delete-keychain", KEYCHAIN]);
  spawnSync("security", ["delete-generic-password", "-s", PASSWORD_ITEM], { stdio: "ignore" });
  console.log("The certificate is gone. Builds are signed by nobody again.");
}

/** The certificate's SHA-1, which names it to codesign without a doubt about which one is meant. */
function certificateHash() {
  const printed = security(["find-certificate", "-c", CERTIFICATE, "-Z", KEYCHAIN]);
  const hash = /^SHA-1 hash: ([0-9A-F]{40})$/m.exec(printed);
  if (hash === null) throw new Error(`${KEYCHAIN} does not hold "${CERTIFICATE}"`);
  return hash[1];
}

function password() {
  return security(["find-generic-password", "-s", PASSWORD_ITEM, "-w"]).trim();
}

function security(parameters) {
  return execFileSync("security", parameters, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/**
 * Runs one `security` command that names a password. It goes in on the
 * command's input, because every account of the computer can read the words a
 * program was started with.
 */
function secretly(command) {
  const done = spawnSync("security", ["-i"], { input: `${command}\n`, encoding: "utf8" });
  if (done.status !== 0) throw new Error(`security ${command.split(" ")[0]} did not work: ${done.stderr.trim() || `status ${done.status}`}`);
}

function writeSecret(folder, name, value) {
  const file = join(folder, name);
  writeFileSync(file, value, { mode: 0o600 });
  return file;
}

function fail(message) {
  console.error(`signing.mjs: ${message}`);
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [what = "make"] = process.argv.slice(2);
  if (what === "make") make();
  else if (what === "remove") remove();
  else {
    console.error("usage: node desktop/scripts/signing.mjs [remove]");
    process.exit(2);
  }
}
