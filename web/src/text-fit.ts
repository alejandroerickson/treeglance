// Makes names fit where they are drawn. Pure: `fits` measures.

/** Shorter stumps say nothing, so they are left out. */
const STUMP_LENGTH_MIN = 9;
const FOLDER_STUMP_LENGTH_MIN = 5;
export const ELLIPSIS = "…";

/** A file's name whole, or without the start its neighbors share, or without its ending, or cut; "" when none of these fits. */
export function fitFileName(name: string, sharedPrefix: string, fits: (text: string) => boolean): string {
  if (fits(name)) return name;
  let text = name;
  if (sharedPrefix !== "" && text.startsWith(sharedPrefix) && text.length > sharedPrefix.length + 4) text = ELLIPSIS + text.slice(sharedPrefix.length);
  if (fits(text)) return text;
  text = text.replace(/(.)\.[^.]+$/, "$1");
  if (fits(text)) return text;
  while (text.length > STUMP_LENGTH_MIN && !fits(text + ELLIPSIS)) text = text.slice(0, -1);
  return fits(text + ELLIPSIS) ? text + ELLIPSIS : "";
}

/** A folder's path, giving up its first folders before its last one. */
export function fitFolderPath(path: string, fits: (text: string) => boolean): string {
  if (fits(path)) return path;
  const names = path.split("/");
  while (names.length > 1) {
    names.shift();
    const shortened = `${ELLIPSIS}/${names.join("/")}`;
    if (fits(shortened)) return shortened;
  }
  let name = names[0] ?? "";
  while (name.length > 2 && !fits(name + ELLIPSIS)) name = name.slice(0, -1);
  return name.length >= FOLDER_STUMP_LENGTH_MIN ? name + ELLIPSIS : "";
}
