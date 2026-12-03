// The cursor after an add (ruling 3 of the 2026-11-26 screen review, its second half; the owner's
// answers of 2026-11-30 in docs/execution/2026-11-30-add-row-cursor/progress.md): a landed add puts
// the cursor in the new row's first box. Each table marks each row's element (a `<tr>`, a card) with
// `data-row-first={row key}`; a page that knows the new row's key (an add's answer carries its id, a
// grid's `addRow` returns its client id) asks `focusAddedRow(key)`, which waits for the row to be drawn
// and visible (`focusWhenShown`) and focuses the first box in it that takes typing or a pick
// (`FIRST_BOX`). Where the add answers no id, `newRowKey` finds the one key the list did not hold
// before. Client-safe.
import { focusWhenShown } from "./focus-when-shown";

/** The attribute that marks a row's element. */
export const ROW_FIRST = "data-row-first";

/** A box of a row: an enabled input that is not hidden, a list or a multi-line box. A row's buttons
 *  (Remove, Apply) are not boxes. */
export const FIRST_BOX = 'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])';

/** The selector for the element of the row keyed `key`, its quotes and backslashes escaped. */
export function rowFirstSelector(key: string): string {
  return `[${ROW_FIRST}="${key.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"]`;
}

/** The one key `after` holds that `before` did not; null when there is not exactly one, so a list
 *  another write changed at the same time moves the cursor nowhere rather than to the wrong row. */
export function newRowKey(before: readonly string[], after: readonly string[]): string | null {
  const had = new Set(before);
  const added = after.filter((key) => !had.has(key));
  return added.length === 1 ? added[0] : null;
}

/** The first box of the row element `row`, or null where it has none or the row is not drawn. */
export function firstBoxOf(row: { querySelector(selector: string): unknown } | null): HTMLElement | null {
  return (row?.querySelector(FIRST_BOX) as HTMLElement | null | undefined) ?? null;
}

/** Puts the cursor in the first box of the row keyed `key` once it is drawn and shown; a row that
 *  never appears, or has no box, moves nothing. Returns the cancel. */
export function focusAddedRow(key: string | null | undefined): () => void {
  if (!key) return () => {};
  return focusWhenShown(() => firstBoxOf(document.querySelector(rowFirstSelector(key))));
}

/** As `focusAddedRow`, for an add whose answer carries no id: `key` is asked again each frame until
 *  it names a row (a page's live list, read through a ref, catches up with the reload a render
 *  later), so the cursor follows the list the page draws, never a guess. */
export function focusAddedRowOnceKnown(key: () => string | null): () => void {
  return focusWhenShown(() => {
    const known = key();
    return known ? firstBoxOf(document.querySelector(rowFirstSelector(known))) : null;
  });
}

/** Puts the cursor in the first box of a `RecordTabs` panel (its element is `panel-<tab key>`) once
 *  that panel shows: where an add opens the new record's tab (the owner's answer 1, on Users, Roles,
 *  Process step codes and Surcharges). Returns the cancel. */
export function focusPanelFirstBox(tabKey: string): () => void {
  return focusWhenShown(() => firstBoxOf(document.getElementById(`panel-${tabKey}`)));
}
