// Client-safe and pure: the hold's decisions (owner ruling 17 of the 2026-11-26 screen review, the
// owner's answers 9 to 13 of 2026-11-27; docs/execution/2026-11-27-r17-refusal-sentences/plan.md,
// "PR 7: the hold"). A self-saving text box whose text is too long sends nothing and KEEPS the
// text, marked Not saved, with a Restore control beside it, as the saved order's Lines keep a
// refused quantity (src/lib/line-field-saves.ts).
//
// THE SHAPE. The page's record always holds the stored value. A refused text lives in an overlay
// keyed by box, and the box shows the overlay's text when it has one, else the record's. So a
// payload that replaces the record cannot take the text, the stored value stays on the page for
// Restore, and the page's other readers of the record (a subtitle, an At a glance card) show the
// stored value.
//
// THE OVERLAY HOLDS THE TEXT AND NOTHING ELSE. Only too-long text is ever held, so the sentence
// under a held box is a function of the box and its place as they are NOW: `heldSentence` words it
// where it is drawn. A stored sentence would go stale on the boxes whose sentence leads with a
// row's place (`Address 2: Street must be at most 200 characters.`): reorder or remove a row while
// its box is held and the place has moved.
//
// ONLY too-long text is held. The check is `textRefusal` on the box's `TextBox`, measured as the
// box's schema measures it. Text that fits goes to the page's own commit, and every other refusal
// (a blank required box, a shape, a duplicate, a 409, no answer) is that commit's, as before. A
// page check that must answer ahead of the hold says so (`pageRefuses`), and its text goes to the
// page's commit whatever its length.
//
// AN ENTRY EXISTS ONLY WHILE ITS MARK IS MOUNTED. What registers a held text as unsaved work is the
// mark drawn beside its box (`HeldMark`, src/components/HeldMark.tsx): the leave prompt, the tab
// badge and the print gates read that registration, never this overlay. So a page must never keep
// an entry for a box it no longer draws, or it holds a text nothing counts and nothing can restore.
// Wherever a box can leave the screen while the page stays (another row or another user picked, a
// row deleted or hidden by Show inactive, a list switched), the page drops that box's entries in
// the same step: `pruned` by the keys that survive, or `prunedUnder` / `prunedWhere` by the rows
// that are gone. `anyHeldUnder` is the question to ask BEFORE such a step (the owner's answer 13:
// picking another row or user asks first while one of its boxes is marked Not saved).
//
// An entry leaves the overlay only by a transition here: a release (the text now fits, or reads as
// the stored value), Restore, or a prune. It is never derived at render from "the text differs
// from the stored value": an entry left in place would arm again the next time a payload changed
// the stored value beneath it.
//
// Every function returns the overlay it was handed when nothing changes, so a caller can compare
// identities and write no state for a tab-through. The live overlay, the guard-free applier and
// the wiring over the edit guard are src/lib/held-boxes.ts; the mark, Restore and the sentence are
// src/components/HeldMark.tsx.
import { textRefusal, tooLongSentence, type TextBox } from "./text-entry";

/** The overlay: each held box's text, by the box's key. Never written in place. */
export type HeldTexts = ReadonlyMap<string, string>;

export const NONE_HELD: HeldTexts = new Map();

// ---- keys ----
// A box's key is the page's own. A box of a row carries its row in the key, so a page can drop or
// ask about every box of a row, or of a list, by a prefix.

/** A key from its parts: `heldKey("addresses", row.id, "street")` is `addresses:<id>:street`. */
export const heldKey = (...parts: string[]): string => parts.join(":");
/** The prefix of every key that starts with these parts: `heldPrefix("addresses", row.id)` is
 *  `addresses:<id>:`, which is not a prefix of another row whose id merely starts the same. */
export const heldPrefix = (...parts: string[]): string => `${parts.join(":")}:`;

// ---- questions ----

export const isHeld = (held: HeldTexts, key: string): boolean => held.has(key);
/** Whether any box is held. */
export const anyHeld = (held: HeldTexts): boolean => held.size > 0;
/** Whether any box whose key starts with `prefix` is held: what a page asks before it stops
 *  drawing a row's, a user's or a list's boxes. */
export function anyHeldUnder(held: HeldTexts, prefix: string): boolean {
  for (const key of held.keys()) if (key.startsWith(prefix)) return true;
  return false;
}
/** What box `key` shows: its held text over the record's `stored` value. */
export const shownText = (held: HeldTexts, key: string, stored: string): string => held.get(key) ?? stored;
/** The sentence under box `key` while it is held, worded now from its box and, for a box of a row,
 *  the row's place as the screen shows it now (`Address 2`); null for a box that is not held. */
export function heldSentence(held: HeldTexts, key: string, box: TextBox, place?: string): string | null {
  return held.has(key) ? tooLongSentence(box, place) : null;
}
/** A box's Saved mark, never beside its Not saved: `saved` is what the page's own record of landed
 *  saves answers for the text the box shows, and a held box reads Not saved whatever that is (its
 *  text typed to the value saved earlier in the visit is still not sent). */
export const savedUnlessHeld = (held: HeldTexts, key: string, saved: boolean): boolean => saved && !held.has(key);

// ---- transitions ----

/** `text` held in box `key`, a first hold or a later one. */
export function holding(held: HeldTexts, key: string, text: string): HeldTexts {
  return held.get(key) === text ? held : new Map(held).set(key, text);
}

/** A keystroke into box `key`: a held box's text. A box that is not held is not this overlay's to
 *  write, and the same overlay comes back. */
export function typedInto(held: HeldTexts, key: string, text: string): HeldTexts {
  return held.has(key) ? holding(held, key, text) : held;
}

/** Box `key` no longer held: Restore, or a release. Its entry goes and no other does. */
export function released(held: HeldTexts, key: string): HeldTexts {
  if (!held.has(key)) return held;
  const next = new Map(held);
  next.delete(key);
  return next;
}

/** The overlay less every entry `keep` does not answer true for. A prune, never a reset: when
 *  every entry is kept the same overlay comes back. */
export function prunedWhere(held: HeldTexts, keep: (key: string) => boolean): HeldTexts {
  const kept = [...held].filter(([key]) => keep(key));
  return kept.length === held.size ? held : new Map(kept);
}
/** The overlay less every entry whose key is not in `surviving`: the keys of the boxes the page
 *  still draws, after a payload replaced its rows. */
export function pruned(held: HeldTexts, surviving: Iterable<string>): HeldTexts {
  const keep = new Set(surviving);
  return prunedWhere(held, (key) => keep.has(key));
}
/** The overlay less every entry whose key starts with `prefix`: a row that is gone, a record that
 *  is no longer the one drawn. */
export function prunedUnder(held: HeldTexts, prefix: string): HeldTexts {
  return prunedWhere(held, (key) => !key.startsWith(prefix));
}

// ---- the decision ----

/** What a page hands the decision for one commit (a blur, or Enter) of one box. */
export type HoldQuestion = {
  /** Whether the box is held now. */
  held: boolean;
  /** The text in the box, as the page would hand it to its own commit. */
  text: string;
  /** The record's stored value for the box. */
  stored: string;
  /** The sentence's subject and the limit, as the box's schema holds them. */
  box: TextBox;
  /** The text as the page measures and sends it, where that is more than the box's own trim: the
   *  customer's Invoice folder is normalised before it is compared, measured and sent. Left out,
   *  a text is measured trimmed where `box.trim`, as typed otherwise. */
  normalize?: (text: string) => string;
  /** The page's own check refuses this text and answers AHEAD of the hold (PR 6's blank and shape
   *  checks: a contact's Email that is not an address). The text then goes to the page's commit,
   *  which says its own sentence and puts the box back as it always did, whatever its length. */
  pageRefuses?: boolean;
};

/**
 * What a commit does.
 *
 * - `hold`: the text is too long. Nothing is sent and the text is held. `putBack` says the page's
 *   record may hold the typed text and must be written back to the stored value: true exactly
 *   when the box was NOT already held. It is decided by `held`, never by a commit's at-focus
 *   argument: a held box types into the overlay, so its record never left the stored value.
 * - `release`: a held box whose text now reads as the stored value. The entry goes; nothing is sent.
 * - `release-and-save`: a held box whose text now fits, or which the page's own check answers for.
 *   The entry goes and the page's commit takes the text.
 * - `save`: a box that is not held, whose text fits or which the page's own check answers for: the
 *   page's commit, as before the hold.
 *
 * A stored value that is itself too long (older data) is still the stored value: typed back to it,
 * a held box is released.
 */
export type HoldDecision =
  | { kind: "hold"; putBack: boolean }
  | { kind: "release" }
  | { kind: "release-and-save" }
  | { kind: "save" };

const measureOf = (q: Pick<HoldQuestion, "box" | "normalize">) =>
  q.normalize ?? ((text: string) => (q.box.trim ? text.trim() : text));

/** Whether a HELD box's text reads as the stored value, compared as the page measures. A page asks
 *  this beside a commit path that passes over a text the box was given (the edit guard's no-op
 *  test, a focus record's "unchanged"): `holdDecision` is never reached for such a text, and the
 *  release has to be decided where the page is. False for a box that is not held. */
export function typedBack(q: Pick<HoldQuestion, "held" | "text" | "stored" | "box" | "normalize">): boolean {
  const measure = measureOf(q);
  return q.held && measure(q.text) === measure(q.stored);
}

/** The decision for one commit. Pure: it reads no store and no guard, so a page of any shape (an
 *  edit-guard box, a focus-record row, an inline box, a draft map) asks the same question. */
export function holdDecision(q: HoldQuestion): HoldDecision {
  if (typedBack(q)) return { kind: "release" };
  const toPage: HoldDecision = q.held ? { kind: "release-and-save" } : { kind: "save" };
  if (q.pageRefuses) return toPage;
  return textRefusal(measureOf(q)(q.text), q.box) !== null ? { kind: "hold", putBack: !q.held } : toPage;
}
