"use client";
// Client-safe: no src/server imports. What a self-saving DATE box does that a text box does not.
//
// The five date boxes of the record pages (the saved order's Received, Request and Target date, the
// saved shipment's Ship date, the invoice draft's Invoice date) and the Quotes list's in-row
// Follow-up date save when they are left or on Enter (the owner's answers of 2026-11-29;
// docs/execution/2026-11-26-ux-review/WORDING.md). A date input differs from a text box in one way
// that matters here: it holds a whole date or reports NOTHING. A half-typed date (a month and a day
// with no year) and an impossible one (02/31) both read as `""`, and only `validity.badInput` tells
// them from a box emptied whole. Four rules follow, stated once here:
//
//  - A HALF-TYPED DATE IS NOT A CHANGE. At a commit the page's commit is told (`half`), so an
//    optional date goes back to the saved date with no message and a required one is refused in
//    its existing sentence, and the parts the box still draws are dropped (`clearHalfTyped`): a
//    box whose record already holds none is written nothing by React, so they would stay on screen
//    beside whatever the page then says is saved. A box emptied whole is a change, as before.
//  - A BLUR THAT IS NOT A LEAVE COMMITS NOTHING while the date is half-typed (`blurKeepsTheEdit`).
//    When the window loses focus the box is blurred and stays the document's active element.
//    Committing there refused the half-typed date and wrote the stored one into the box in the
//    middle of the edit, so the keys typed after the window came back landed on the wrong date.
//    The blur is passed over, and the focus that brings the cursor back is recognised
//    (`DateEdits`), so the box keeps the record it was entered with: a new one would take the
//    empty box for the date at focus, and a later refusal would then "put back" nothing.
//    A whole date, or a box emptied whole, commits on such a blur, as a text box does.
//  - A FOCUS EVENT ON A BOX THAT ALREADY HAS THE CURSOR IS NOT A NEW VISIT (`DateEdits.sameVisit`).
//    A visit runs from the focus that brings the cursor to the blur that is a leave. Measured in
//    the app, headless Chromium, the standalone build (2026-11-29; docs/execution/
//    2026-11-29-date-boxes/probe.md, "The first flow run"): when the value of a focused date box
//    was set under Playwright's `fill`, the browser fired a SECOND trusted `focusin` on the box,
//    its `relatedTarget` one of the input's own inner parts, BEFORE the `input` event. Taken for a
//    new visit, that focus recorded the new value as the date the box was given, so leaving the
//    box sent nothing: the box showed a date the record did not hold, with no mark and no
//    message. Typed keys fired no second focus in the same run, and a bare page with no React did
//    not reproduce one. A later probe of the Quotes row in three headless Chromium builds saw one
//    focus and no blur as the calendar opened and no focus at a keyboard pick (probe.md, the last
//    section); a pick by mouse, in a shown window or in another browser is not measured (the
//    owner picked a date with the mouse in Chrome, left the box and reloaded, and the date was
//    kept: probe.md, "The owner's two hand checks"). So such a focus registers nothing: no guard
//    session, no `entered`, no note of the box's date.
//  - A SAVED MARK IS NOT DRAWN OVER AN EMPTY BOX THAT HAS THE CURSOR (`dateSavedShows`). Typing
//    into an empty date box fires no change until the date is whole, so the page cannot tell an
//    empty box from a half-typed one while the cursor is in it, and "Saved" beside half a date
//    would be a claim it cannot check. Once the box is left it is empty or whole.
//
// `dateBoxes` is those rules over the edit guard (src/lib/use-edit-guard.ts, unchanged), the way
// src/lib/held-boxes.ts is the hold over it. A page outside the guard (the Quotes list) calls the
// pieces itself beside src/lib/focus-record.ts.
//
// What no test here can show: that a window switch blurs the box while it stays
// `document.activeElement`, and fires its focus again on the way back. The code assumes it, and no
// browser has been measured doing it. The owner's hand check in Chrome showed the result it leads
// to (a date left impossible, a window switch and back, the rest typed, one saved date), not the
// events (probe.md, "The owner's two hand checks").
//
// THREE THINGS THE BROWSER DECIDES, which nothing here can change:
//  - `validity.badInput` is all that tells a half-typed date from an emptied box, since both read
//    `""`. Chromium sets it (Playwright's headless shell; the desktop app's browser pane) and so
//    does Firefox 161 (probe.md, "Firefox 161"). In a browser that never sets it for a
//    half-typed date, such a date is an emptied box to this code: a required date is still refused
//    and put back, but a half-typed Target date or Follow-up date over a box that held a date when
//    it took the cursor is SAVED AS NONE (over a box that held none, nothing is sent), and the
//    blur rule above never runs, so a blur that keeps the cursor commits. That is how these boxes
//    behaved in this change's first round, before the half-typed rules were added; before the
//    change they saved on every keystroke.
//  - FIREFOX CLEARS A HALF-TYPED DATE WHEN THE INPUT'S `value` ATTRIBUTE CHANGES, and React changes
//    that attribute whenever the controlled value does. So in Firefox an edit that passes through
//    an impossible date (02 typed over 01/31) loses what was typed: the page writes the `""` the
//    box reports into its record, React syncs the attribute, the box clears to mm/dd/yyyy, and
//    the keys after it fill only the remaining parts. Leaving then puts the old date back; nothing
//    wrong is saved. Chromium keeps the parts. Recorded, not fixed (#1088; the owner, 2026-11-30;
//    the office uses Chrome). Writing `""` into the record cannot simply stop: it is what keeps
//    Chromium from writing the stored date back into the box mid-edit.
//  - Typing into an EMPTY date box fires no change until the date is whole. The page's record
//    therefore holds none while such a box is half-typed, which the edit guard and the Quotes row
//    both take for untouched: a payload or a list read that brings that box a date in the middle
//    of the edit lands over the parts being typed. It needs another session's edit of that field,
//    or the rollback read of a refused Enter, during the edit.
import { useState } from "react";
import { isEnterCommit } from "./enter-commit";
import type { EditGuard } from "./use-edit-guard";

/** What this reads of a date input, structurally, so a test can hand it a plain object. */
export type DateInput = { value: string; readonly validity: { readonly badInput: boolean } };

/** True while the box holds a half-typed or impossible date, which it reports as `""`. */
export function halfTyped(input: DateInput): boolean {
  return input.validity.badInput;
}

/** True for a blur that is not a leave and must not commit: the box is still the document's active
 *  element (the window lost focus) and the date in it is half-typed. */
export function blurKeepsTheEdit(input: DateInput, active: unknown): boolean {
  return active === input && halfTyped(input);
}

/** Drops the parts a half-typed box still draws, by writing it empty. A record that holds a date
 *  is then drawn over it by React; one that holds none leaves the box showing none. */
export function clearHalfTyped(input: DateInput): void {
  input.value = "";
}

/** Whether a date box reads Saved: what the page's record of its saves says (`saved`), but never
 *  over an empty box that has the cursor, which may be half-typed. */
export function dateSavedShows(saved: boolean, shown: string, hasCursor: boolean): boolean {
  return saved && !(hasCursor && shown === "");
}

/** `drafts` without the keys `live` does not list: a typed value drawn over a row must not outlive
 *  the row. The same object comes back when nothing goes, so a setter fed by it re-renders nothing. */
export function retainDrafts(drafts: Record<string, string>, live: Iterable<string>): Record<string, string> {
  const listed = new Set(live);
  const keys = Object.keys(drafts);
  if (keys.every((key) => listed.has(key))) return drafts;
  return Object.fromEntries(keys.filter((key) => listed.has(key)).map((key) => [key, drafts[key]]));
}

/** A page's record of which of its date boxes has the cursor: the box whose visit is running. One
 *  suffices: the document has one active element. A visit starts at the focus that brings the
 *  cursor to a box and ends at that box's blur that is a leave. Two focus events are therefore NOT
 *  a new visit, and register nothing: the cursor coming back after a blur that was passed over (the
 *  window was away), and a focus fired on a box that already has the cursor (the header says where
 *  that was measured).
 *
 *  The visit ends only at a blur of that box that is a leave, at a focus of another date box on
 *  the same `DateEdits`, when the page says the box is no longer drawn (`retain`), or when the page
 *  remounts (the closure is made once per component). Nothing else ends it: not another control
 *  taking focus, not a payload or a list read, not a gate closing. So a box that loses the cursor
 *  with NO blur event delivered keeps its visit: nothing commits or puts back what it held, and
 *  its next focus is taken for the same visit, so it registers nothing. What that costs depends on
 *  the page. On a guard page the box is then judged, for that one visit, against whatever session
 *  the guard holds: with an idle one a whole date is sent as a change, and an emptied or
 *  half-typed box reads as given, so nothing is sent, refused or put back. On the Quotes list the
 *  row's record has already been put on the date it lists, so nothing is misjudged.
 *
 *  Ways a blur could go missing, as examples and not a closed list, none of them shown by any
 *  browser: focus moving from a passed-over box to another control with neither a focus nor a
 *  blur on the date box; a focused input that is disabled, or whose panel is hidden, firing none;
 *  a focused box unmounted on a page that does not call `retain`; a focused Quotes row moved by a
 *  re-sort, if a blur fired during React's own commit is not delivered. No browser has been
 *  measured switching windows at all. No expiry is built. `retain` is the Quotes page's belt for
 *  one of these alone: a row the list no longer draws. */
export type DateEdits = {
  /** Ask at a blur of box `key`. True when the blur is passed over (`blurKeepsTheEdit`): the visit
   *  goes on. False for a leave, which ends that box's visit and no other's: if a browser reported
   *  a new box's focus BEFORE the old box's blur, this record would keep the new box. That is this
   *  record alone. On a guard page the old box's late blur would still end the guard's live
   *  session, which by then is the new box's, so the new box would be left with no session and its
   *  next focus would register nothing. No ordinary browser reports focus before blur. */
  passOver: (key: string, input: DateInput, active: unknown) => boolean;
  /** Ask at a focus of box `key`. True when the box already has the cursor: the cursor is coming
   *  back after a passed-over blur, or the focus was fired on a box that never lost it. The box
   *  keeps the record it was entered with. False for a new visit, which then begins. */
  sameVisit: (key: string) => boolean;
  /** Tell it which boxes the page still draws. A box that is gone no longer has the cursor: if it
   *  is drawn again, its focus is a new visit. Whether a removed box fires a blur was not measured;
   *  this is right either way, since a blur that did arrive finds the visit already ended. */
  retain: (live: Iterable<string>) => void;
};

export function makeDateEdits(): DateEdits {
  // The box whose visit is running. A passed-over blur leaves it as it is, which is all the
  // record of such a blur there needs to be.
  let inside: string | null = null;
  return {
    passOver: (key, input, active) => {
      if (blurKeepsTheEdit(input, active)) return true;
      if (inside === key) inside = null;
      return false;
    },
    sameVisit: (key) => {
      const same = inside === key;
      inside = key;
      return same;
    },
    retain: (live) => {
      if (inside !== null && ![...live].includes(inside)) inside = null;
    },
  };
}

export function useDateEdits(): DateEdits {
  // Once-only construction through useState's lazy initializer, as `useEditGuard` does.
  const [edits] = useState(makeDateEdits);
  return edits;
}

/** The half of a page's date wiring a FOCUS needs, which reaches no save: a render builds its
 *  `onFocus` handlers from this alone (`dateFocus`), as it builds a held box's from `heldFocus`. */
export type DateFocusWiring<K extends string> = {
  guard: Pick<EditGuard, "onFocusField">;
  /** The page's record of which date box has the cursor (`useDateEdits`). */
  edits: DateEdits;
  /** Told when the cursor enters a box for a new visit, with the date it then holds; not told for
   *  a focus on a box that already has the cursor. So it is the date from the START of the visit. */
  entered?: (key: K, value: string) => void;
};

/** A date box's `onFocus`, by its key: the guard's own registration, for a new visit alone. A
 *  focus on the box that already has the cursor keeps the session it was entered with. */
export function dateFocus<K extends string>(wiring: DateFocusWiring<K>) {
  return (key: K) => (e: React.FocusEvent<HTMLInputElement>): void => {
    if (wiring.edits.sameVisit(key)) return;
    wiring.guard.onFocusField(key)(e);
    wiring.entered?.(key, e.target.value);
  };
}

export type DateBoxWiring<K extends string> = {
  guard: Pick<EditGuard, "onBlurSave" | "onEnterCommit">;
  /** The page's record of which date box has the cursor, the one its `dateFocus` reads. */
  edits: DateEdits;
  /** The document's active element, read when a blur asks. */
  active: () => unknown;
  /** The page's commit of box `key`, called as the guard calls a commit: for a value the box was
   *  not given, with the last value it was given. `half` says the box holds a half-typed date,
   *  whose value reads `""`. It answers `false` when nothing was sent and it put the record back. */
  commit: (key: K, value: string, atFocus: string, half: boolean) => void | false;
  /** Told when a box is left; not told for a blur that is passed over. */
  left?: (key: K) => void;
};

/** A date box's blur and Enter over the edit guard; its focus is `dateFocus`. A page asks for it as
 *  each handler runs, never in the render, since it closes over the page's save: it holds no state
 *  of its own (that is the guard's and `edits`'). */
export function dateBoxes<K extends string>(wiring: DateBoxWiring<K>) {
  return {
    onBlur(e: React.FocusEvent<HTMLInputElement>, key: K): void {
      const input = e.target;
      if (wiring.edits.passOver(key, input, wiring.active())) return;
      const half = halfTyped(input);
      wiring.guard.onBlurSave(e, (value, atFocus) => wiring.commit(key, value, atFocus, half));
      if (half) clearHalfTyped(input);
      wiring.left?.(key);
    },
    onEnter(e: React.KeyboardEvent<HTMLInputElement>, key: K): void {
      if (!isEnterCommit(e)) return;
      const input = e.currentTarget;
      const half = halfTyped(input);
      wiring.guard.onEnterCommit(e, (value, atFocus) => wiring.commit(key, value, atFocus, half));
      if (half) clearHalfTyped(input);
    },
  };
}
