// The addresses the app's window shows and the ones it sends to the browser,
// and what crosses from the page to Tree Glance's program. No Electron in here.

export const PAGE_SCHEME = "treeglance";
export const PAGE_ORIGIN = `${PAGE_SCHEME}://app`;

function parse(address: string): URL | null {
  try {
    return new URL(address);
  } catch {
    return null;
  }
}

/** One of Tree Glance's own pages, which is all a window ever shows. */
export function isOwnPage(address: string): boolean {
  const parsed = parse(address);
  return parsed !== null && parsed.protocol === `${PAGE_SCHEME}:` && parsed.host === "app" && parsed.username === "" && parsed.password === "";
}

/** A page on the web, for the person's browser. Anything else is not opened at all. */
export function isWebPage(address: string): boolean {
  const parsed = parse(address);
  return parsed !== null && parsed.protocol === "https:" && parsed.hostname !== "";
}

/**
 * What the program is told of a request. It takes a request without an
 * origin for a program's, which this is: no other website's page can be in
 * the window, so there is nobody to keep out by origin.
 */
const FORWARDED_HEADERS = ["accept", "content-type"];

export function forwardedHeaders(headers: Headers): Record<string, string> {
  const forwarded: Record<string, string> = {};
  for (const name of FORWARDED_HEADERS) {
    const value = headers.get(name);
    if (value !== null) forwarded[name] = value;
  }
  return forwarded;
}

function escapeHTML(text: string): string {
  return text.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);
}

/** What the app answers by itself: to the page's questions as the program would (docs/wire-format.md), and otherwise as a page. */
export function problemAnswer(isAPI: boolean, status: number, code: string, message: string, advice: string): Response {
  if (isAPI) {
    return new Response(JSON.stringify({ error: code, message, advice }), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }
  const page = `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="dark light"><title>Tree Glance</title><p><b>${escapeHTML(message)}</b> ${escapeHTML(advice)}</p>`;
  return new Response(page, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
