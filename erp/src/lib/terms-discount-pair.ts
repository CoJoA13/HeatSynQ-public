// Client-safe and pure: what leaving Terms' Discount % or Discount days box on an existing row does
// (owner ruling 2026-11-02 on #680, under R18). The server takes the two both or neither
// (`assertDiscountPairAfterUpdate`, src/server/reference.ts), so they cannot save one key at a time
// as the other pick-list boxes do. Leaving one box holds its text until the other is filled, one save
// then sends both, and clearing both removes the discount. Nothing here says whether a figure is
// allowed: the table checks each box when it is left, before it asks this.
import { DISCOUNT_PERCENT } from "./rate-boxes";
import { inlineDecimalSave } from "./reference-inline-edit";
import { DISCOUNT_DAYS } from "./whole-number-boxes";

export type DiscountRow = Readonly<Record<string, unknown>>;
/** The text in each box the operator has typed in. A box left out shows its stored figure. */
export type DiscountTexts = { discountPercent?: string; discountDays?: string };

export type DiscountPairSave =
  | { kind: "none" }
  | { kind: "hold" }
  | { kind: "send"; discountPercent: string | null; discountDays: string | null };

const shown = (stored: unknown, typed: string | undefined) =>
  (typed ?? (stored === null || stored === undefined ? "" : String(stored))).trim();

/** What the pair does with these boxes over `row`'s stored figures. */
export function discountPairSave(row: DiscountRow, typed: DiscountTexts): DiscountPairSave {
  const percent = shown(row.discountPercent, typed.discountPercent);
  const days = shown(row.discountDays, typed.discountDays);
  const changed = inlineDecimalSave(row.discountPercent, percent).send
    || inlineDecimalSave(row.discountDays, days).send;
  if (!changed) return { kind: "none" };
  if ((percent === "") !== (days === "")) return { kind: "hold" };
  return { kind: "send", discountPercent: percent === "" ? null : percent, discountDays: days === "" ? null : days };
}

/** The pair's sentence after its first word, which the Add row and a pasted row share. */
const DISCOUNT_PAIR_WORDS = `early-pay discount needs both ${DISCOUNT_PERCENT.label} and ${DISCOUNT_DAYS.label}.`;

/** The Add row's sentence for one of the pair typed without the other (owner ruling 17 of the
 *  2026-11-26 screen review, rows T-127 and T-128). The Add row has no row name to lead with. */
export const ADD_DISCOUNT_PAIR_REFUSAL = `An ${DISCOUNT_PAIR_WORDS}`;

/** A pasted Terms row's sentence for one of the pair without the other (ruling 17, T-138). It
 *  follows the row and a colon (`Row 3: an early-pay discount needs both …`), so it opens in lower
 *  case, as the owner approved it. */
export const PASTED_DISCOUNT_PAIR_REFUSAL = `an ${DISCOUNT_PAIR_WORDS}`;

const filled = (text: string | undefined) => (text ?? "").trim() !== "";

/** The Add row's refusal of its two discount boxes as typed, or null when they can be sent. A box
 *  is filled exactly when the Add row sends it: it drops a box that is blank once trimmed, and the
 *  server judges the pair by which keys arrive (`requireDiscountPair`, src/server/reference.ts), so
 *  0 is a figure. Whether a filled box holds a figure the rule allows is each box's own check. */
export function addDiscountPairRefusal(typed: DiscountTexts): string | null {
  return filled(typed.discountPercent) !== filled(typed.discountDays) ? ADD_DISCOUNT_PAIR_REFUSAL : null;
}

/** A pasted Terms row's refusal of its two discount cells, or null when the row can be created. A
 *  cell is filled exactly when the paste sends it: it drops a blank cell, and the server judges the
 *  pair by which keys arrive, so 0 is a figure. Whether a filled cell holds a figure its rule allows
 *  is that cell's own check, asked first: the pair is judged only when neither cell is refused
 *  (`pastedReferenceRefusal`, src/lib/reference-constants.ts). */
export function pastedDiscountPairRefusal(cells: DiscountTexts): string | null {
  return filled(cells.discountPercent) !== filled(cells.discountDays) ? PASTED_DISCOUNT_PAIR_REFUSAL : null;
}
