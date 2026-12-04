// Client-safe, no imports but the leaves it names: each box on the part page, its inspections and a
// cert's readings, and its limits, as its column holds them (the money-boxes.ts shape). The screens
// name a refused box with `label` and check it with `box`; the server's schemas build their rule from
// the same `box` (`decimalBoxField`), so a screen and the server cannot disagree on a limit.
//
// Each weight and Load weight keep the minimum they always had. An inspection's Min and Max and a
// reading's value gain `nonnegative` (decimal entry design §9, owner ruling O1): a figure below zero
// is refused on the server and on the screens alike.
import { decimalRefusal, readDecimal, type DecimalBox } from "./decimal-entry";
import { pastedDecimalRefusal, type PastedRefusal } from "./paste-entry";
import { requiredRefusal, textRefusal, type TextBox } from "./text-entry";
import { EACH_WEIGHT_LB } from "./weight-terms";
import { LOAD_QTY } from "./whole-number-boxes";

export type PartBox = { label: string; box: DecimalBox };

/** A part's Each weight (Decimal(10,4), required). */
export const EACH_WEIGHT: PartBox = { label: EACH_WEIGHT_LB, box: { intDigits: 6, scale: 4, min: "positive" } };
/** A part's Load weight (Decimal(10,2)); the part page's own label, not a term in weight-terms.ts. */
export const LOAD_WEIGHT: PartBox = { label: "Load weight (lb)", box: { intDigits: 8, scale: 2, min: "positive" } };
/** An inspection's Min (Decimal(10,4)). */
export const INSPECTION_MIN: PartBox = { label: "Min", box: { intDigits: 6, scale: 4, min: "nonnegative" } };
/** An inspection's Max: Min's box under its own heading. */
export const INSPECTION_MAX: PartBox = { label: "Max", box: INSPECTION_MIN.box };
/** A cert reading's value (Decimal(10,4)). */
export const READING_VALUE: PartBox = { label: "Value", box: { intDigits: 6, scale: 4, min: "nonnegative" } };

/** The most readings one requirement of a certification holds: `REQUIREMENT_PATCH.readings`
 *  (src/server/cert-results.ts). Stated once (owner ruling 17 of the 2026-11-26 screen review, row
 *  T43): Save readings refuses one more in the block's own line, and the schema reads this figure. */
export const READINGS_PER_REQUIREMENT = 500;

// ---- the certification page's two notes ----
// Owner ruling 17, PR 7a (WORDING-TABLE.md rows T41 and T42). Each saves when it is left, so a text
// past its limit is not refused in a form's list: the page sends nothing and KEEPS it in the box,
// marked Not saved (src/lib/held-texts.ts). `box` is the subject and the limit of the sentence, and
// `UPDATE_CERT` (src/server/certs.ts) reads the same `max`. That schema trims neither, so each is
// measured as typed. `label` is the name the box registers as unsaved work under, and the name its
// mark and its Restore control carry: the label's own words, without the hint the screen shows
// beside them (`(prints on the certification)`, `(never print)`).

/** Certification text: `freeform`, which prints on the certification. */
export const CERT_FREEFORM: TextBox = { label: "Certification text", max: 4000 };
/** Internal notes: `internalNotes`, which never print. */
export const CERT_INTERNAL_NOTES: TextBox = { label: "Internal notes", max: 4000 };
/** The two boxes by the field each PATCHes. */
export const CERT_NOTES_TEXTS = {
  freeform: { box: CERT_FREEFORM, label: "Certification text" },
  internalNotes: { box: CERT_INTERNAL_NOTES, label: "Internal notes" },
} as const satisfies Record<string, { box: TextBox; label: string }>;
export type CertNotesText = keyof typeof CERT_NOTES_TEXTS;

// ---- the Add rows' texts and their refusals ----
// Owner ruling 17 of the 2026-11-26 screen review (sentences approved 2026-11-27,
// docs/execution/2026-11-26-ux-review/WORDING-TABLE.md rows T-92 to T-94, T-115, T-118 and T-120).
// Each text box is stated once: the Add row checks it before it sends, and the schema that states
// its limit (src/server/parts.ts, part-inspections.ts) reads the same `max`. `trim` is set exactly
// where the schema trims before it measures.

/** A part's Part number: FIELDS' `partNumber`, required. Not a quote line's free-text part number
 *  (`quote-boxes.ts`), which is another column. */
export const PART_NUMBER: TextBox = { label: "Part number", max: 60, trim: true };
/** The part page's Part number box left blank (spaces alone included: the schema trims), or null
 *  when it holds a text. The box saves when it is left, and the page asks this first (ruling 17,
 *  PR 6; row T-110). A text past the box's limit answers null here: the page keeps that one in its
 *  box, unsent (the hold, PR 7b; `PART_IDENTITY_TEXTS` below). */
export function blankPartNumberRefusal(text: string): string | null {
  return requiredRefusal(text, PART_NUMBER);
}
/** The parts list's Add row with no customer picked: CREATE's `customerId`. */
export const PICK_A_CUSTOMER = "Pick a customer.";
/** A part's Name: FIELDS' `name`. Optional display text, measured as typed (the schema does not
 *  trim it). Read today by the Parts paste (T-97) and the schema. */
export const PART_NAME: TextBox = { label: "Name", max: 200 };
/** A part's Description: FIELDS' `description`, measured as typed (T-98). */
export const PART_DESCRIPTION: TextBox = { label: "Description", max: 4000 };
/** A part's Process name: FIELDS' `processName`, measured as typed (T-99). */
export const PART_PROCESS_NAME: TextBox = { label: "Process name", max: 200 };

// ---- the part page's four Identity texts ----
// Owner ruling 17, PR 7b (WORDING-TABLE.md rows T-111 to T-114). Each saves when it is left, so a
// text past its limit is not refused in a form's list: the page sends nothing and KEEPS it in the
// box, marked Not saved (src/lib/held-texts.ts). Each box is the subject and the limit of its
// sentence, the name it registers under as unsaved work, and the name its mark and its Restore
// control carry (the box's own label is its accessible name on this page).
//
// A box is measured as the schema will measure what THIS PAGE sends. Part number's schema trims.
// Name's and Process name's do not, but the page sends each trimmed (its blur and its Enter commit
// through the edit guard's `trim`, as they did before the hold), so the page's box for each says
// `trim`: spaces around a text at the limit are not counted, because they are not sent. The
// Parts paste and the schema go on reading `PART_NAME` and `PART_PROCESS_NAME`, measured as typed.
// Description is a textarea sent as typed.

/** The part page's Name box: `PART_NAME`'s label and limit, measured as the page sends it, trimmed. */
export const PART_PAGE_NAME: TextBox = { ...PART_NAME, trim: true };
/** The part page's Process name box: `PART_PROCESS_NAME`'s, measured as the page sends it, trimmed. */
export const PART_PAGE_PROCESS_NAME: TextBox = { ...PART_PROCESS_NAME, trim: true };
/** The four boxes by the field each PATCHes, in the order the Part identity card draws them. */
export const PART_IDENTITY_TEXTS = {
  partNumber: PART_NUMBER,
  name: PART_PAGE_NAME,
  description: PART_DESCRIPTION,
  processName: PART_PAGE_PROCESS_NAME,
} as const satisfies Record<string, TextBox>;
export type PartIdentityText = keyof typeof PART_IDENTITY_TEXTS;

/** The parts paste's columns as the hint above the grid and the too-many-columns sentence name
 *  them, in the order they are pasted (`PART_PASTE_COLUMNS`, `part-constants.ts`; T-108). The
 *  part's customer has no label on a screen: `Customer code` is the Excel export's heading
 *  (WORDING-TABLE.md point 10). */
export const PART_PASTE_LABELS: readonly string[] = [
  "Customer code", PART_NUMBER.label, PART_NAME.label, PART_DESCRIPTION.label, PART_PROCESS_NAME.label, "Material",
  EACH_WEIGHT.label, LOAD_QTY.label, LOAD_WEIGHT.label, "Serialization required",
];

/** A pasted part row's refused cell, or null when the row can be created: the first refused cell
 *  in the order the columns are pasted (ruling 17, T-95 to T-107). Part number must hold a text
 *  and Each weight a figure; a blank Load weight is none, and is not read. The three link and
 *  yes/no cells and Load quantity are the service's, which asks them first (`pasteParts`). A text
 *  cell answers a sentence; a weight cell names itself and keeps the server's sentence, read as
 *  the schema reads it (`pastedDecimalRefusal`), so a blank Each weight is "enter a number …"
 *  here, never the Add row's "must be greater than zero." */
export function pastedPartRefusal(row: {
  partNumber: string; name: string; description: string; processName: string; eachWeight: string; loadWeight: string;
}): PastedRefusal | null {
  const sentence = textRefusal(row.partNumber, PART_NUMBER, { required: true })
    ?? textRefusal(row.name, PART_NAME)
    ?? textRefusal(row.description, PART_DESCRIPTION)
    ?? textRefusal(row.processName, PART_PROCESS_NAME);
  if (sentence !== null) return { kind: "sentence", text: sentence };
  const cell = pastedDecimalRefusal(EACH_WEIGHT.label, row.eachWeight, EACH_WEIGHT.box)
    ?? (row.loadWeight === "" ? null : pastedDecimalRefusal(LOAD_WEIGHT.label, row.loadWeight, LOAD_WEIGHT.box));
  return cell === null ? null : { kind: "cell", text: cell };
}

/** The parts list's Add row's refusal, or null when it can be sent. Its line is the page's
 *  one-line banner, so this is the first refused box in the order the row draws them: Customer,
 *  Part number, Each weight. */
export function addPartRefusal(draft: { customerId: string; partNumber: string; eachWeight: string }): string | null {
  if (draft.customerId === "") return PICK_A_CUSTOMER;
  return textRefusal(draft.partNumber, PART_NUMBER, { required: true })
    ?? decimalRefusal(EACH_WEIGHT.label, draft.eachWeight, EACH_WEIGHT.box, { required: true });
}

/** An inspection's Sample qty: display text (`8`, `100%`), `sampleQty`. Measured as typed, on the
 *  Add row and in a saved row's cell, which keeps a text that is too long (the hold, PR 7b;
 *  src/lib/inspection-holds.ts). */
export const INSPECTION_SAMPLE_QTY: TextBox = { label: "Sample qty", max: 60 };
/** An inspection's Location: `location`. */
export const INSPECTION_LOCATION: TextBox = { label: "Location", max: 200 };
/** Min above Max, on the Inspections Add row. */
export const MIN_ABOVE_MAX = `${INSPECTION_MIN.label} cannot be more than ${INSPECTION_MAX.label}.`;

/** Whether a typed Min is above a typed Max: the two figures compared as the server compares them
 *  (`part-inspections.ts`: strictly above, equal allowed), each read by the one decimal rule. False
 *  while either box is blank or is not a figure its box takes (neither reads as one): a blank is
 *  no bound, and a refused box has its own sentence. */
export function minAboveMax(min: string, max: string): boolean {
  const low = readDecimal(min, INSPECTION_MIN.box);
  const high = readDecimal(max, INSPECTION_MAX.box);
  return low.ok && high.ok && low.value > high.value;
}

/** A saved inspection row's Min above its Max, or null: the figure the Min or Max box is about to
 *  save against the row's OTHER side as the page holds it (a number as loaded, or the text a save
 *  of that box left there), through `minAboveMax`. `row` is the row's inspection code, which
 *  leads the sentence (ruling 17, PR 6; row T-116). Equal passes, a blank other side passes, and
 *  a figure its own box refuses answers null: that box's decimal sentence is asked first. */
export function savedInspectionPairRefusal(
  field: "min" | "max", value: string, other: number | string | null | undefined, row: string,
): string | null {
  const held = String(other ?? "");
  const above = field === "min" ? minAboveMax(value, held) : minAboveMax(held, value);
  return above ? `${row}: ${MIN_ABOVE_MAX}` : null;
}

/** The Inspections Add row's refusals, one to a line in the order the row draws its boxes (Min,
 *  Max, the pair, Sample qty, Location), or null when the row can be sent. */
export function addInspectionRefusal(draft: { min: string; max: string; sampleQty: string; location: string }): string | null {
  const refused = [
    decimalRefusal(INSPECTION_MIN.label, draft.min, INSPECTION_MIN.box),
    decimalRefusal(INSPECTION_MAX.label, draft.max, INSPECTION_MAX.box),
    minAboveMax(draft.min, draft.max) ? MIN_ABOVE_MAX : null,
    textRefusal(draft.sampleQty, INSPECTION_SAMPLE_QTY),
    textRefusal(draft.location, INSPECTION_LOCATION),
  ].filter((line): line is string => line !== null);
  return refused.length > 0 ? refused.join("\n") : null;
}
