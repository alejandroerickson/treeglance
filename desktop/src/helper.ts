// Tree Glance's own program, which reads repositories and compares them. The app
// starts it as a part of itself: on a port that only this computer reaches,
// with the git that came in the app. The app writes the GitHub login it holds
// to the program's input, one token a line, whenever it changes; the program
// stops when that input closes, which also happens when the app dies. See
// -app in cmd/treeglance.

import { type ChildProcess, spawn } from "node:child_process";
import { delimiter, join } from "node:path";

/** Where people's own programs are on a Mac and on Linux; a program started from the Dock is not told. */
const USUAL_PROGRAM_FOLDERS = ["/opt/homebrew/bin", "/usr/local/bin"];
const START_TIMEOUT_MS = 20_000;
/** The program says where its page is on a line of its own. */
const ADDRESS = /^\s*http:\/\/localhost:(\d{1,5})\/\s*$/m;
const OUTPUT_BYTES_MAX = 16 << 10;

export interface HelperFiles {
  /** Tree Glance's program. */
  readonly program: string;
  /** The folder with bin/git in it. */
  readonly git: string;
}

/**
 * What the program is started with. git's own variables point it at the
 * folder it came in, as GitHub Desktop does: it was built to live anywhere.
 */
export function helperEnvironment(base: NodeJS.ProcessEnv, files: HelperFiles, system: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = { ...base };
  // Only the login the app holds counts, and it is not handed over here: git and
  // whatever git starts would inherit it.
  delete environment["GH_TOKEN"];
  delete environment["GITHUB_TOKEN"];
  const own = system === "win32" ? [join(files.git, "cmd")] : [join(files.git, "bin")];
  const usual = system === "win32" ? [] : USUAL_PROGRAM_FOLDERS;
  const given = (base["PATH"] ?? "").split(delimiter).filter((folder) => folder !== "");
  environment["PATH"] = [...own, ...given, ...usual.filter((folder) => !given.includes(folder))].join(delimiter);
  if (system !== "win32") {
    environment["GIT_EXEC_PATH"] = join(files.git, "libexec", "git-core");
    environment["GIT_CONFIG_SYSTEM"] = join(files.git, "etc", "gitconfig");
    environment["GIT_TEMPLATE_DIR"] = join(files.git, "share", "git-core", "templates");
  }
  return environment;
}

/** The port in what the program printed, null while it has not said. */
export function parsePort(output: string): number | null {
  const port = Number(ADDRESS.exec(output)?.[1]);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
}

export class Helper {
  readonly #files: HelperFiles;
  readonly #log: (line: string) => void;
  #token = "";
  #child: ChildProcess | null = null;
  #origin: Promise<string> | null = null;

  constructor(files: HelperFiles, log: (line: string) => void) {
    this.#files = files;
    this.#log = log;
  }

  /** Where the program answers, starting it when it is not running. */
  origin(): Promise<string> {
    this.#origin ??= this.#start();
    return this.#origin;
  }

  /** Tells the program the GitHub login to use from now on, "" for none. It keeps running. */
  useToken(token: string): void {
    this.#token = token;
    this.#child?.stdin?.write(`${token}\n`);
  }

  stop(): void {
    const child = this.#child;
    this.#child = null;
    this.#origin = null;
    if (child === null) return;
    // Closing its input is what it waits for; the signal is for a program that hangs.
    child.stdin?.end();
    child.kill();
  }

  #start(): Promise<string> {
    const child = spawn(this.#files.program, ["home", "-app"], {
      env: helperEnvironment(process.env, this.#files),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.#child = child;
    // The program waits for this line before it answers anything.
    child.stdin?.on("error", () => {});
    child.stdin?.write(`${this.#token}\n`);
    return new Promise<string>((resolve, reject) => {
      let output = "";
      const fail = (reason: string): void => {
        if (this.#child === child) {
          this.#child = null;
          this.#origin = null;
        }
        child.kill();
        reject(new Error(reason));
      };
      const timer = setTimeout(() => fail("Tree Glance's program did not start."), START_TIMEOUT_MS);
      child.stdout?.setEncoding("utf8").on("data", (text: string) => {
        if (output.length > OUTPUT_BYTES_MAX) return;
        output += text;
        const port = parsePort(output);
        if (port === null) return;
        clearTimeout(timer);
        resolve(`http://127.0.0.1:${port}`);
      });
      child.stderr?.setEncoding("utf8").on("data", (text: string) => this.#log(text.trimEnd()));
      child.once("error", (error) => {
        clearTimeout(timer);
        fail(`Tree Glance's program could not be started: ${error.message}`);
      });
      // Gone by itself: the next question starts it again.
      child.once("exit", (code, signal) => {
        clearTimeout(timer);
        this.#log(`Tree Glance's program stopped (${signal ?? code})`);
        fail("Tree Glance's program stopped.");
      });
    });
  }
}
