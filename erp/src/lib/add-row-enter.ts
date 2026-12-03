// Enter in an Add row adds (ruling 3 of the 2026-11-26 screen review; the owner's answers of
// 2026-11-30 are in docs/execution/2026-11-30-enter-adds/progress.md). Every box of an Add row, and
// of the small create forms of the same shape, hands its Enter here with the row's own Add and the
// expression that closes the row's button: Enter adds exactly when a click would, and never by
// calling the Add past the button's gate (permission, an empty required pick, the add's own hold,
// a record gate). `tests/add-row-enter-sweep.test.ts` holds each site to its button. Import-free
// but for the Enter rule, typed structurally so a test can hand it a plain object.
//
// A multi-line box takes no Enter here: Enter there is a new line (the owner's answer 4).
import { isEnterCommit, type EnterKeyEvent } from "./enter-commit";

/** The part of a key event this reads. `currentTarget` is the box; a date box reports a half-typed
 *  or impossible date as `validity.badInput` with an empty value. */
export type AddRowKeyEvent = EnterKeyEvent & {
  repeat?: boolean;
  currentTarget?: { type?: string; validity?: { badInput?: boolean } } | null;
};

/** Runs `add` for an Enter that a click on the row's button would match: not an IME composition's
 *  Enter, not a held key's repeat (which would add, then refuse the row it just emptied), not while
 *  `closed` (the button's own `disabled=` expression), and not over a half-typed date, which reads
 *  as no date at all (a date box's own rule: a half-typed date is not a change; `date-boxes.ts`).
 *  Any Enter it answers is claimed (`preventDefault`). Measured in headed Chromium (2026-11-30):
 *  while a native list's popup is open, Enter goes to the popup and picks, and the page sees no
 *  keydown, so a list's Enter adds only once the list is closed, as a typeahead's does. */
export function addRowEnter(e: AddRowKeyEvent, closed: boolean, add: () => unknown): void {
  if (!isEnterCommit(e)) return;
  if (e.repeat || closed) return;
  if (e.currentTarget?.type === "date" && e.currentTarget.validity?.badInput) return;
  void add();
}
