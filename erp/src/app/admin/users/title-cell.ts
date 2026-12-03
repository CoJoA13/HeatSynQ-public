/**
 * What a user's Title box shows once the users list is read again (owner ruling R7). The cell keeps
 * its identity across reloads so an Enter's reload never takes the cursor out of the box, so it is
 * asked here instead: the reloaded title replaces the box's text unless the box is being edited and
 * holds text typed since its record (`recorded`: its text at focus, or the text its newest save
 * sent), which is the box's own until it is left, and never while a save of the box is out.
 */
export function adoptTitle(
  current: string, loaded: string, editing: boolean, recorded: string | null, saving: boolean,
): string {
  // A reload read while a save of the box is out may be older than that save, so the box keeps its
  // text: the save's own reload follows it (Codex on #812).
  if (saving) return current;
  if (editing && recorded !== null && current !== recorded) return current;
  return loaded;
}

/**
 * What lies UNDER a held Title box once the users list is read again (ruling 17, PR 7c), and under
 * a held Display name box, which is the same cell (the owner's answer 4 of 2026-11-29). While
 * the box holds a text that is too long (src/lib/held-texts.ts) its element shows that text, which
 * is the hold's and never the cell's own: `adoptTitle` above is not asked, since it would take the
 * element's text for typing and keep it as the cell's. Under the held text the cell keeps the
 * stored title, so the reloaded title is taken, but for a save of the box that is still out: the
 * cell's text is then the text that save sent, and the save's own reload follows it.
 */
export function adoptUnderHold(under: string, loaded: string, saving: boolean): string {
  return saving ? under : loaded;
}
