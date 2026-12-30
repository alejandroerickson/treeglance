// A short record of what went wrong, kept beside the app's settings. An app
// that was opened from the Dock has nowhere else to say it, and "it failed
// once and then worked" can only be explained afterwards from here.
//
// Lines never hold a token or a code: callers give it what happened, not what
// was sent.

import { appendFileSync, renameSync, statSync } from "node:fs";

/** Past this the file is set aside as `<file>.1`, and that one replaced. */
export const LOG_BYTES_MAX = 256 * 1024;

export function createLog(file: string, now: () => Date = () => new Date(), echo: (line: string) => void = (line) => console.error(line)): (line: string) => void {
  return (line) => {
    echo(line);
    try {
      try {
        if (statSync(file).size > LOG_BYTES_MAX) renameSync(file, `${file}.1`);
      } catch {
        // There is no file yet.
      }
      appendFileSync(file, `${now().toISOString()} ${line.replace(/\s+/g, " ").trim()}\n`, { mode: 0o600 });
    } catch {
      // A log that cannot be written must not stop the app.
    }
  };
}
