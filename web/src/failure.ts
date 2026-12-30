// What the website says when a pull request does not load. The local server
// words its own problems; these are for the ones GitHub or the network has.

import type { FetchFailure } from "./api.ts";
import { unreachable } from "./assert.ts";
import type { Problem } from "./decode-local.ts";
import type { ApiError } from "./decode.ts";
import { formatWait } from "./format.ts";

export interface Failure {
  readonly problem: Problem;
  /** Before then, trying again only makes the wait longer. */
  readonly retryAfterSeconds: number | null;
}

/** `name` is what failed to load: "owner/repo#123". */
export function describeFailure(failure: FetchFailure, name: string): Failure {
  if (failure.kind === "apiError") return describeApiError(failure.error, name);
  if (failure.kind === "unreachable") return describe("unreachable", "Tree Glance can't be reached.", "Check your connection, then try again.");
  return describe("invalid_response", "The server gave an answer that this page can't read.", `Try again in a moment. (HTTP ${failure.httpStatus})`);
}

function describe(code: string, message: string, advice: string, retryAfterSeconds: number | null = null): Failure {
  return { problem: { code, message, advice }, retryAfterSeconds };
}

function describeApiError(error: ApiError, name: string): Failure {
  const { code, retryAfterSeconds } = error;
  switch (code) {
    case "not_found":
      return describe(code, `There is no public pull request ${name}.`, "Check the link. A private one looks the same from here: run Tree Glance on your own computer to see it.");
    case "bad_request":
      return describe(code, "That is not a pull request.", "A pull request link ends in `/pull/` and a number.");
    case "too_many_requests":
      return describe(code, "You opened many pull requests in a short time.", "Requests are limited so that everyone gets some.", retryAfterSeconds);
    case "github_rate_limited": {
      const when = retryAfterSeconds === null ? "within the hour" : `in ${formatWait(retryAfterSeconds)}`;
      return describe(code, "GitHub asks this website to wait.", `It can ask again ${when}.`, retryAfterSeconds);
    }
    case "upstream_error":
      return describe(code, "GitHub did not answer as it should.", "That usually passes. Try again.");
    case "internal_error":
      return describe(code, "Tree Glance hit a bug.", `Its log has the details. (${error.message})`);
    default:
      return unreachable(code, "unknown API error code");
  }
}
