// Client-safe and pure, with no imports: the one rule for a typed whole number in the master-data
// integer boxes (owner ruling 19 of the 2026-10-22 review, G5-4). The decimal entry design
// (docs/superpowers/specs/2026-10-14-decimal-entry-design.md §2.1) left whole-number boxes out of
// `decimal-entry.ts` on purpose; this leaf is the whole-number rule for the boxes ruling 19 named,
// beside it: a part's Load quantity and Request days override, a customer's Request days override, and
// Terms' Net days and Discount days, on their screens and in spreadsheet paste. Each read `Number()`
// before, which takes `1e2` as 100 and `0x10` as 16 and let a figure outside the server's bounds
// come back as the zod path (`loadQty: Too small…`), not the box's name.
//
// A whole number is digits, with spaces around them allowed and nothing else: no sign, no point,
// no exponent, no comma. A box is its label and its bounds, and it has ONE sentence, which names
// the box and its bounds and is the answer to every refusal: a spelling that is not digits and a
// figure out of bounds alike (the order screens' `must be a whole number of at least N` form). The
// order, shipment and quote screens' whole-number boxes keep their own reading of a figure, which
// their tests pin; moving that reading here is a later change. The server's
// `z.number().int().min().max()` bounds stay the enforcement.
//
// Ruling 17 (2026-11-26 review; sentences approved 2026-11-27) widened who reads the SENTENCE: a
// page that keeps its own reading of a whole number may still take its sentence from
// `wholeNumberSentence`, handed the row's place (the quote's quoted quantity reads `Number()` and
// says `Line 1: quoted quantity must be a whole number from 1 to 2,147,483,647.`). `readWholeNumber`
// stays the digits-only reading for the boxes that use it. Bounds are written by `boundText`.
// `sentWholeNumberRefusal` is the judge for such a page (ruling 17, PR 6: Settings' number boxes and
// a surcharge's Position): it is handed the number the page would SEND, never a second reading of
// the text.

export type WholeNumberBox = { label: string; min: number; max?: number };

export type WholeNumberReading = { ok: true; value: number } | { ok: false };

/** Digits, and nothing else, after the spaces around them are dropped. Anchored and linear. */
const DIGITS = /^\d+$/;

/** The whole number `text` spells within `box`, or `{ ok: false }` for anything else: a spelling
 *  that is not digits, a run of digits too long for a safe integer, a figure below `min` or, where
 *  the box has one, above `max`. A blank is `{ ok: false }` too; `wholeNumberRefusal` is what
 *  treats a blank as the caller's question. */
export function readWholeNumber(text: string, box: WholeNumberBox): WholeNumberReading {
  const trimmed = text.trim();
  if (!DIGITS.test(trimmed)) return { ok: false };
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value)) return { ok: false };
  if (value < box.min) return { ok: false };
  if (box.max !== undefined && value > box.max) return { ok: false };
  return { ok: true, value };
}

/** A bound as a sentence writes it: bare under 10,000, as the owner's own `from 0 to 3650`, and
 *  with commas from 10,000 up (`2,147,483,647`), the format stated to the owner with the 2026-11-27
 *  approval of ruling 17's sentences (docs/execution/2026-11-26-ux-review/WORDING.md). */
export function boundText(n: number): string {
  return n < 10_000 ? String(n) : n.toLocaleString("en-US");
}

/** The box's one sentence: its label, then its floor, or both bounds when it has a ceiling (the
 *  ceiling's form is the owner's, 2026-10-24: "… must be a whole number from 0 to 3650."). A row's
 *  box is handed its `place`, which leads with a colon (`Line 1: quoted quantity must be …`). */
export function wholeNumberSentence(box: WholeNumberBox, place?: string): string {
  const sentence = box.max === undefined
    ? `${box.label} must be a whole number of at least ${boundText(box.min)}.`
    : `${box.label} must be a whole number from ${boundText(box.min)} to ${boundText(box.max)}.`;
  return place ? `${place}: ${sentence}` : sentence;
}

/** The sentence for text that does not fit `box`, or null when it fits or is blank. A blank box is
 *  the caller's question: Load quantity's and the overrides' blank clears the figure, and the Add row's
 *  blank drops the key. */
export function wholeNumberRefusal(text: string, box: WholeNumberBox): string | null {
  if (text.trim() === "") return null;
  return readWholeNumber(text, box).ok ? null : wholeNumberSentence(box);
}

/**
 * The box's sentence when a page that keeps its own reading of the typed text must not send, else
 * null. What is judged is `sent`, the number the page would send (Settings and a surcharge's
 * Position read `Number()`, so `1e2` is 100 here because it is 100 there). `typed` is asked one
 * thing only, whether it is blank, since `Number("")` is 0 and would pass a box whose floor is 0.
 * One sentence answers every refusal: blank, not a number, a fraction, below the floor, above the
 * ceiling. A box with no ceiling still ends at the largest safe integer, as a `z.number().int()`
 * schema does.
 */
export function sentWholeNumberRefusal(box: WholeNumberBox, typed: string, sent: unknown, place?: string): string | null {
  const sentence = wholeNumberSentence(box, place);
  if (typed.trim() === "") return sentence;
  // Not a number (NaN), an infinity, or a fraction.
  if (typeof sent !== "number" || !Number.isInteger(sent)) return sentence;
  if (sent < box.min) return sentence;
  if (sent > (box.max ?? Number.MAX_SAFE_INTEGER)) return sentence;
  return null;
}
