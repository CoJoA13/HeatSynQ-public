// A part named on a screen or on paper: its number and its name, the number alone when the name is
// blank (#1147 item 3, owner ruling 2026-12-07). The rule is the part pickers' (`partOptions`), stated
// here once so no screen draws a separator with nothing after it. Client-safe, no imports.

/** Whether a part's name prints beside its number: a name of "" (a part's default) does not. */
export function hasPartName(name: string | null | undefined): name is string {
  return Boolean(name);
}

/** `WK-100 · Bolt`, or `WK-100` for a part with no name; the separator is the screen's own. */
export function partLabel(partNumber: string, name: string | null | undefined, separator = " · "): string {
  return hasPartName(name) ? `${partNumber}${separator}${name}` : partNumber;
}
