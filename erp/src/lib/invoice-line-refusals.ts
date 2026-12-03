// Client-safe leaf: every refusal of an invoice or credit memo draft's line boxes, decided before
// "Save lines" sends anything (#517). The page shows its lines as two tables, Part / operation
// lines (kind PART or OPERATION) and Surcharges (every other kind), so a box is named by its table
// and its row in that table, which is what the operator counts on the screen. The grid's own
// order interleaves the two, so numbering over the whole grid would call a surcharge row "line 2"
// where the screen shows it as the first row of its table. Refusals come in the screen's order:
// the first table's rows, then the second's, and within a row the Description, the quantity, the
// Net weight, the Amount.
//
// The Description (owner ruling 17 of the 2026-11-26 screen review, row T58) is the row's one text
// with a limit a box can pass. Save lines sends it as typed, so it is measured as typed, against
// the limit the lines schema reads (`INVOICE_LINE_DESCRIPTION`).
import { decimalRefusal } from "./decimal-entry";
//
// The quantity (ruling 17, row T59; the owner's sentence of 2026-11-27) keeps the page's own
// reading: a blank is no quantity, and anything else is what `Number` makes of the text. It must be
// a whole number within `INVOICE_LINE_QUANTITY`, the bounds the lines schema reads, and one
// sentence says so whichever way it fails. A quantity below zero, which the box took before, is
// refused.
import { INVOICE_LINE_AMOUNT, INVOICE_LINE_DESCRIPTION, INVOICE_LINE_NET_WEIGHT, INVOICE_LINE_QUANTITY } from "./money-boxes";
import { textRefusal } from "./text-entry";
import { wholeNumberSentence } from "./whole-number-entry";

export type InvoiceLineText = { kind: string; description: string; qty: string; weight: string; amount: string };

function tableRefusals(table: string, rows: readonly InvoiceLineText[]): string[] {
  const refusals: string[] = [];
  for (const [i, row] of rows.entries()) {
    const name = `${table} line ${i + 1}`;
    const description = textRefusal(row.description, INVOICE_LINE_DESCRIPTION, { place: name });
    if (description !== null) refusals.push(description);
    if (row.qty.trim() !== "") {
      const qty = Number(row.qty);
      if (!Number.isInteger(qty) || qty < INVOICE_LINE_QUANTITY.min || qty > INVOICE_LINE_QUANTITY.max) {
        refusals.push(wholeNumberSentence(INVOICE_LINE_QUANTITY, name));
      }
    }
    const weight = decimalRefusal(`${name}, ${INVOICE_LINE_NET_WEIGHT.label}`, row.weight, INVOICE_LINE_NET_WEIGHT.box);
    if (weight !== null) refusals.push(weight);
    const amount = decimalRefusal(`${name}, ${INVOICE_LINE_AMOUNT.label}`, row.amount, INVOICE_LINE_AMOUNT.box, { required: true });
    if (amount !== null) refusals.push(amount);
  }
  return refusals;
}

/** Every refusal of the draft's rows, in grid order within each of the two tables. */
export function invoiceLineRefusals(rows: readonly InvoiceLineText[]): string[] {
  const isPartOp = (r: InvoiceLineText) => r.kind === "PART" || r.kind === "OPERATION";
  return [
    ...tableRefusals("Part / operation", rows.filter(isPartOp)),
    ...tableRefusals("Surcharges", rows.filter(r => !isPartOp(r))),
  ];
}
