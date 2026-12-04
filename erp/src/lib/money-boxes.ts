// Client-safe, no imports but the leaves it names: each money box, as the invoice draft, the
// receipt batch, the apply panels and the customer page show it, and its limits, as its column holds
// them (the shipment-boxes.ts shape). The screens name a refused box with `label` and check it with
// `box`; the server's schemas build their rule from the same `box` (`decimalBoxField`), so a screen
// and the server cannot disagree on a limit.
//
// Below the decimal boxes are these screens' texts with a limit (owner ruling 17 of the 2026-11-26
// screen review; sentences approved 2026-11-27, WORDING-TABLE.md rows T58 and T60 to T62). Each is
// stated once here: a screen checks the text it is about to send against it, and every schema in
// src/server that states the limit reads the same figure, so a refusal's limit is the one the
// server holds.
import type { DecimalBox } from "./decimal-entry";
import { INT4_MAX } from "./order-constants";
import { requiredSentence, type TextBox } from "./text-entry";
import { NET_WEIGHT_LB } from "./weight-terms";
import type { WholeNumberBox } from "./whole-number-entry";

export type MoneyBox = { label: string; box: DecimalBox };

/** An invoice or credit memo draft line's Net weight; a credit memo keeps the billed weight's sign. */
export const INVOICE_LINE_NET_WEIGHT: MoneyBox = { label: NET_WEIGHT_LB, box: { intDigits: 10, scale: 2 } };
/** A draft line's Amount; a credit memo's carries the sign flipped, so no min. */
export const INVOICE_LINE_AMOUNT: MoneyBox = { label: "Amount", box: { intDigits: 10, scale: 2 } };
/** A receipt batch's apply grid: one box on the server for a payment and a write-off line. */
export const APPLY_LINE_AMOUNT: MoneyBox = { label: "Amount", box: { intDigits: 10, scale: 2, min: "positive" } };
/** The grid's Write-off column: the same box under its own heading. */
export const APPLY_LINE_WRITE_OFF: MoneyBox = { label: "Write-off", box: APPLY_LINE_AMOUNT.box };
/** An open item's credit application amount. */
export const AMOUNT_TO_APPLY: MoneyBox = { label: "Amount to apply", box: { intDigits: 10, scale: 2, min: "positive" } };
/** An open item's write-off amount. */
export const AMOUNT_TO_WRITE_OFF: MoneyBox = { label: "Amount to write off", box: { intDigits: 10, scale: 2, min: "positive" } };
/** A payment's amount on a receipt batch. */
export const PAYMENT_AMOUNT: MoneyBox = { label: "Payment amount", box: { intDigits: 10, scale: 2, min: "positive" } };
/** A receipt batch's optional control total; no min. */
export const CONTROL_TOTAL: MoneyBox = { label: "Control total", box: { intDigits: 10, scale: 2 } };
/** A customer's credit limit; no min. */
export const CREDIT_LIMIT: MoneyBox = { label: "Credit limit", box: { intDigits: 10, scale: 2 } };

// ---- whole numbers ----

/** A draft line's Qty: `LINE_INPUT.qty` (src/server/invoices.ts), an INTEGER column that may hold
 *  none. The label is the subject of the row's own sentence (`Part / operation line 2: quantity
 *  must be a whole number from 0 to 2,147,483,647.`, the owner's of 2026-11-27, ruling 17 row T59),
 *  not the column's heading. `satisfies`, so the schema reads a `max` that is always there. Save
 *  lines keeps its own reading of the typed text (`Number`, a blank is no quantity); only the
 *  bounds and the sentence come from here. Before the ruling the schema stated neither bound, and
 *  a quantity below zero was stored. */
export const INVOICE_LINE_QUANTITY = { label: "quantity", min: 0, max: INT4_MAX } satisfies WholeNumberBox;

// ---- texts ----
// None of these schemas trims before it measures (`z.string().max(n)`), so no box here carries
// `trim`: a screen measures the text it sends, as the server will. Which text that is differs by
// screen and is said at each box.

/** A draft line's Description: `LINE_INPUT.description` (src/server/invoices.ts). Save lines sends
 *  it as typed. */
export const INVOICE_LINE_DESCRIPTION: TextBox = { label: "Description", max: 4000 };
/** Add payment's Check #: `ADD_PAYMENT.reference` (src/server/receipts.ts), sent as typed. */
export const PAYMENT_REFERENCE: TextBox = { label: "Check #", max: 200 };
/** A write-off's Reason: `APPLY.lines[].reason` and `WRITE_OFF.reason` (src/server/applications.ts).
 *  The receipt batch's apply grid sends it trimmed; the customer page's Write off sends it as typed
 *  and the service trims it after the schema has measured it. */
export const WRITE_OFF_REASON: TextBox = { label: "Reason", max: 4000 };

// ---- the invoice and credit page's four header texts ----
// Owner ruling 17, PR 7a (WORDING-TABLE.md rows T53, T54, T56 and T57). Each saves when it is left,
// so a text past its limit is not refused in a form's list: the page sends nothing and KEEPS it in
// the box, marked Not saved (src/lib/held-texts.ts). `box` is the subject and the limit of the
// sentence, and `UPDATE_INVOICE` (src/server/invoices.ts) reads the same `max`. That schema trims
// none of the four, so each is measured as typed.

/** PO number: `poNumber`, the invoice's own snapshot of the order's. */
export const INVOICE_PO_NUMBER: TextBox = { label: "PO number", max: 200 };
/** Terms: `termsName`. */
export const INVOICE_TERMS: TextBox = { label: "Terms", max: 200 };
/** Bill to: `billTo`, the address block as it prints. */
export const INVOICE_BILL_TO: TextBox = { label: "Bill to", max: 4000 };
/** Ship to: `shipTo`. */
export const INVOICE_SHIP_TO: TextBox = { label: "Ship to", max: 4000 };
/** The four boxes by the field each PATCHes: the box, and the label the box shows, which is the
 *  name it registers under while it holds a text that is too long. On this page a box's sentence
 *  subject and its visible label are the same words. */
export const INVOICE_HEADER_TEXTS = {
  poNumber: { box: INVOICE_PO_NUMBER, label: "PO number" },
  termsName: { box: INVOICE_TERMS, label: "Terms" },
  billTo: { box: INVOICE_BILL_TO, label: "Bill to" },
  shipTo: { box: INVOICE_SHIP_TO, label: "Ship to" },
} as const satisfies Record<string, { box: TextBox; label: string }>;
export type InvoiceHeaderText = keyof typeof INVOICE_HEADER_TEXTS;

// ---- dates ----

/** An invoice or credit memo draft's Invoice date, as the page labels it. */
export const INVOICE_DATE = "Invoice date";

/** `Invoice date is required.` for the draft's cleared Invoice date box (ruling 17,
 *  WORDING-TABLE.md row T55), or null when it holds anything. The box is a date input, asked when
 *  it is left or on Enter, and it holds a date or nothing (an incomplete or impossible date reads
 *  as nothing); a date the server cannot read is the server's to refuse, in its own words. */
export function invoiceDateRefusal(value: string): string | null {
  return value === "" ? requiredSentence(INVOICE_DATE) : null;
}
