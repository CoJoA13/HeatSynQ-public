// Client-safe, no imports but the leaves it names: the Surcharges screen's Name and Position boxes,
// its Add form's refusals, and the Selected surcharge's refusals of a Position that is no whole
// number and of its kind's figure emptied (owner ruling 17 of the 2026-11-26 screen review;
// sentences approved 2026-11-27, docs/execution/2026-11-26-ux-review/WORDING-TABLE.md rows T-149 to
// T-157). The screen checks here before it sends, and `FIELDS.name` and `FIELDS.position` in
// src/server/surcharges.ts read the same `max` and `min`. The rate and amount boxes themselves are
// src/lib/rate-boxes.ts's.
import { decimalRefusal } from "./decimal-entry";
import type { SurchargeKindValue } from "./invoice-constants";
import { SURCHARGE_AMOUNT, SURCHARGE_RATE } from "./rate-boxes";
import { textRefusal, type TextBox } from "./text-entry";
import { sentWholeNumberRefusal, type WholeNumberBox } from "./whole-number-entry";

/** A surcharge's Name: `FIELDS.name`, 1 to 60 characters, trimmed before it is measured. */
export const SURCHARGE_NAME: TextBox = { label: "Name", max: 60, trim: true };
/** The screen's sentence for a blank Name, as the Selected surcharge's Name box has always said
 *  it: no full stop (the owner's point 15, T-149). */
export const SURCHARGE_NAME_REQUIRED = "Name is required";
/** A surcharge's Position: `FIELDS.position`, a whole number of at least 0. It has no ceiling of
 *  its own (none was added), so its schema's is the largest safe integer. */
export const SURCHARGE_POSITION: WholeNumberBox = { label: "Position", min: 0 };
/** A surcharge with no figure for its kind: the Add form's figure box left blank (T-151, T-152; it
 *  shows no label and takes its kind's), and the Selected surcharge's Rate (%) or Amount ($) box
 *  emptied (T-154, T-155). The server says the same of a request that goes round the screen
 *  (`SAVE`'s rule, src/server/surcharges.ts). */
export const PERCENT_NEEDS_RATE = `${SURCHARGE_RATE.label}: a percent surcharge needs a rate.`;
export const FLAT_NEEDS_AMOUNT = `${SURCHARGE_AMOUNT.label}: a flat surcharge needs an amount.`;

/** The Add form's refusal, or null when it can be sent. Its line is the page's one-line banner, so
 *  this is the first refused box in the order the form draws them: Name, then the figure. */
export function addSurchargeRefusal(draft: { name: string; kind: SurchargeKindValue; valueText: string }): string | null {
  if (draft.name.trim() === "") return SURCHARGE_NAME_REQUIRED;
  const name = textRefusal(draft.name, SURCHARGE_NAME);
  if (name !== null) return name;
  // A blank figure is sent as none (`percentToDecimal`, and the amount's own blank test), which the
  // schema refuses for the kind; any other text is the decimal rule's, by the kind's box.
  if (draft.valueText.trim() === "") return draft.kind === "PERCENT" ? PERCENT_NEEDS_RATE : FLAT_NEEDS_AMOUNT;
  const box = draft.kind === "PERCENT" ? SURCHARGE_RATE : SURCHARGE_AMOUNT;
  return decimalRefusal(box.label, draft.valueText, box.box);
}

/** The Selected surcharge's Position box: its one sentence when the page must not send, else null
 *  (T-156, T-157, and the table's point 13: it replaces the box's older sentence, which was untrue
 *  of a fraction and of a negative). The page keeps its own reading of the text, `Number()` of it,
 *  so `sent` is the number it would send and `typed` is asked only whether it is blank
 *  (`sentWholeNumberRefusal`). */
export function surchargePositionRefusal(typed: string, sent: unknown): string | null {
  return sentWholeNumberRefusal(SURCHARGE_POSITION, typed, sent);
}

/** The Selected surcharge's Rate (%) or Amount ($) box emptied (T-154, T-155), judged on what the
 *  box would send: the kind the card shows, with that kind's own figure as none. Anything else is
 *  null: a figure (0 is one), the OTHER kind's figure as none (the whole-row body sends that
 *  anyway), and a patch that names no kind (Minimum amount, Position, Name), which is sent with
 *  the stored kind and its stored figure. */
export function emptiedFigureRefusal(
  sent: { kind?: SurchargeKindValue; rate?: unknown; amount?: unknown },
): string | null {
  if (sent.kind === "PERCENT" && sent.rate === null) return PERCENT_NEEDS_RATE;
  if (sent.kind === "FLAT" && sent.amount === null) return FLAT_NEEDS_AMOUNT;
  return null;
}
