// Client-safe, no imports but the leaves it names: the frame of "Paste from spreadsheet" (owner
// ruling 17 of the 2026-11-26 screen review; sentences approved 2026-11-27,
// docs/execution/2026-11-26-ux-review/WORDING-TABLE.md rows T-60, T-61, T-108, T-109, T-140, T-141
// and point 8). Three screens paste through one grid (`src/components/PasteGrid.tsx`): the
// Customers list, the Parts list and every pick list.
//
// The server writes a row's whole line and the grid prints it as it is. A text cell's sentence
// follows the row and a colon (`Row 3: Code is required.`); a decimal cell's own `<Label>: <tail>`
// follows the row and a comma (`Row 3, Each weight (lb): must be greater than zero.`), which a
// fixed prefix in the page could not produce.
import { decimalSentence, readDecimal, type DecimalBox } from "./decimal-entry";
import { countText } from "./text-entry";

/** The most characters one paste holds. The three paste routes refuse a longer text and the grid
 *  refuses it before it sends, each measuring the text as typed (UTF-16 code units, white space
 *  included). */
export const PASTE_TEXT_MAX = 200_000;

/** The paste box has no name on a screen, so its sentence names the paste (point 8). */
export const PASTE_TOO_LONG = `The paste is too long. Use at most ${countText(PASTE_TEXT_MAX)} characters.`;

/** `PASTE_TOO_LONG` for a text over the limit, or null when it can be sent. */
export function pasteTooLong(text: string): string | null {
  return text.length > PASTE_TEXT_MAX ? PASTE_TOO_LONG : null;
}

/** A row's line for a sentence that stands by itself: `Row 3: <sentence>`. `row` is the 1-based
 *  line of the pasted text the row starts on. */
export function rowLine(row: number, sentence: string): string {
  return `Row ${row}: ${sentence}`;
}

/** A row's line for a cell that names itself, as a decimal box's refusal does
 *  (`<Label>: <tail>`): `Row 3, <Label>: <tail>`. */
export function rowCellLine(row: number, cellSentence: string): string {
  return `Row ${row}, ${cellSentence}`;
}

/** A pasted row's refused cell, before its row is written in front of it. A `sentence` stands by
 *  itself (a text box's `Part number is required.`); a `cell` names itself, as a decimal box's
 *  refusal does (`Each weight (lb): must be greater than zero.`). */
export type PastedRefusal = { kind: "sentence" | "cell"; text: string };

/** A refused cell's finished line: the row and a colon before a sentence, the row and a comma
 *  before a cell that names itself. */
export function pastedLine(row: number, refusal: PastedRefusal): string {
  return refusal.kind === "cell" ? rowCellLine(row, refusal.text) : rowLine(row, refusal.text);
}

/** A pasted decimal cell's `<label>: <sentence>`, or null when the cell fits `box`. The cell is
 *  read as the server's schema reads it (`decimalField`, `src/server/decimal-field.ts`): the one
 *  reading, the sentence for its fault, and the box with no `unit`, so a pasted figure keeps the
 *  sentence the server already said of it and only the name in front changes (owner: the ruling of
 *  2026-10-14 for the sentence, the approval of 2026-11-27 for the name). So a blank cell is "not a figure" here, where a page's `decimalRefusal`
 *  answers a blank box that must hold a figure in other words, and a percent box says the plain
 *  sentence. Whether a blank cell is read at all is the caller's question, as it is the schema's:
 *  an optional column's blank cell is never sent. */
export function pastedDecimalRefusal(label: string, cell: string, box: DecimalBox): string | null {
  const plain: DecimalBox = { intDigits: box.intDigits, scale: box.scale, min: box.min };
  const reading = readDecimal(cell, plain);
  return reading.ok ? null : `${label}: ${decimalSentence(reading.fault, plain)}`;
}

/** A row holding a cell past its last column. `labels` are the paste's columns as the hint above
 *  the grid names them, in order; `got` is how many cells the row held. */
export function tooManyColumns(labels: readonly string[], got: number): string {
  return `too many columns: expected ${labels.length} (${labels.join(", ")}) but got ${got}.`;
}
