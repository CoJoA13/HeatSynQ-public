// Client-safe, no imports but the leaves it names: each order box's label, as the order screens
// show it, and its limits, as its column holds them. The screens name a refused box with `label`
// and check it with `box`; the server's order schemas build their rule from the same `box`
// (`decimalBoxField`), so a screen and the server cannot disagree on a limit.
//
// Below the decimal boxes are the saved order's whole numbers and texts (owner ruling 17 of the
// 2026-11-26 screen review; sentences approved 2026-11-27, WORDING-TABLE.md rows T7 to T16). Each
// is stated once here: the saved order's sections check a box against it before they send, and the
// schemas in src/server/order-internals.ts, order-edit.ts and order-loads.ts read the same figure,
// so a refusal's ceiling is the one the server holds. New order (src/app/orders/new/page.tsx)
// keeps its own figures and sentences and reads none of these.
import type { DecimalBox } from "./decimal-entry";
import { INT4_MAX } from "./order-constants";
import { requiredSentence, type TextBox } from "./text-entry";
import { NET_WEIGHT_LB, TARE_EACH_LB } from "./weight-terms";
import type { WholeNumberBox } from "./whole-number-entry";

export type OrderBox = { label: string; box: DecimalBox };

/** An order line's or a rider's Net weight: it must hold a figure above zero. */
export const LINE_NET_WEIGHT: OrderBox = { label: NET_WEIGHT_LB, box: { intDigits: 10, scale: 2, min: "positive" } };
/** A load's Net weight: zero is allowed here (a load with a quantity may carry none). */
export const LOAD_NET_WEIGHT: OrderBox = { label: NET_WEIGHT_LB, box: { intDigits: 10, scale: 2, min: "nonnegative" } };
export const TARE_EACH: OrderBox = { label: TARE_EACH_LB, box: { intDigits: 10, scale: 2, min: "nonnegative" } };
export const SCALE_GROSS: OrderBox = { label: "Scale gross (lb)", box: { intDigits: 10, scale: 2, min: "nonnegative" } };
export const CHARGE_AMOUNT: OrderBox = { label: "Amount", box: { intDigits: 10, scale: 2, min: "nonnegative" } };
/** The order-entry load adjustment's weight per load. */
export const WEIGHT_PER_LOAD: OrderBox = { label: "Weight per load (lb)", box: { intDigits: 8, scale: 2, min: "positive" } };

// ---- whole numbers ----
// A label here is the subject of the box's own existing sentence, kept as that screen words it
// (`Lead: quantity must be …`, `Container 1: Containers must be …`), not the column's heading.
// `satisfies`, so a schema reads a `max` that is always there. Each page keeps its own reading of
// the typed text (`Number`, `Number.isInteger`); only the bounds and the sentence come from here.

/** A line's or a rider's Qty: the server's `LINE_QTY`, a sanity bound, not the column's. */
export const LINE_QUANTITY = { label: "quantity", min: 1, max: 10_000_000 } satisfies WholeNumberBox;
/** A container row's Containers: `OrderContainer.count`, an INTEGER column. */
export const CONTAINER_COUNT = { label: "Containers", min: 1, max: INT4_MAX } satisfies WholeNumberBox;
/** A container row's Pieces (total), where the row states one: `OrderContainer.pieces`. */
export const CONTAINER_PIECES = { label: "Pieces", min: 1, max: INT4_MAX } satisfies WholeNumberBox;
/** A load's Qty, where the load states one: `Load.qty`, an INTEGER column. */
export const LOAD_QUANTITY = { label: "quantity", min: 1, max: INT4_MAX } satisfies WholeNumberBox;

// ---- texts ----
// `trim` is set exactly where the schema trims before it measures (`z.string().trim().max(n)`).

/** A container row's Cust Cont Id: `customerContainerId`, measured as typed. The label is New
 *  order's sentence's own words for the box. */
export const CUSTOMER_CONTAINER_ID: TextBox = { label: "customer container ID", max: 60 };
/** One serial: `SERIAL_ITEM.serial`, trimmed and then 1 to 120 characters. */
export const SERIAL_TEXT: TextBox = { label: "serial", max: 120, trim: true };
/** A serial's description: `SERIAL_ITEM.description`, measured as typed. */
export const SERIAL_DESCRIPTION: TextBox = { label: "description", max: 500 };
/** A charge's Description: `CHARGE_ITEM.description`, trimmed and then 1 to 500 characters. */
export const CHARGE_DESCRIPTION: TextBox = { label: "description", max: 500, trim: true };
/** The most serials one line holds: the array bound on a line's `serials` and on Save serials. */
export const SERIALS_PER_LINE = 10_000;

// ---- the saved order's header texts (the hold) ----
// The order hub's four self-saving text boxes (ruling 17, PR 7a; WORDING-TABLE.md rows T1 to T4).
// Each saves when it is left, so a text past its limit is not refused in a form's list: the page
// sends nothing and KEEPS it in the box, marked Not saved (src/lib/held-texts.ts). `box` is the
// subject and the limit of the sentence, and `UPDATE_ORDER` (src/server/order-edit.ts) reads the
// same `max`, as the create schema does (src/server/order-create.ts: the same four columns, the
// same limits; New order's page keeps its own figures and sentences). Neither schema trims any of
// the four, so each is measured as typed. `label` is what the
// box is called on the screen: the name it registers as unsaved work under, and the name its mark
// and its Restore control carry. The two differ for the notes: the box is labelled Order notes and
// its sentence says Notes, New order's existing words for the same field (the owner's choice 2).

export const ORDER_PO_NUMBER: TextBox = { label: "PO number", max: 200 };
export const ORDER_VS_REFERENCE: TextBox = { label: "VS reference", max: 60 };
export const ORDER_CUSTOMER_JOB: TextBox = { label: "Customer job", max: 60 };
export const ORDER_NOTES: TextBox = { label: "Notes", max: 4000 };

/** The four boxes by the field each PATCHes. */
export const ORDER_HEADER_TEXTS = {
  poNumber: { box: ORDER_PO_NUMBER, label: "PO number" },
  vsOrderNumber: { box: ORDER_VS_REFERENCE, label: "VS reference" },
  customerJobNo: { box: ORDER_CUSTOMER_JOB, label: "Customer job" },
  notes: { box: ORDER_NOTES, label: "Order notes" },
} as const satisfies Record<string, { box: TextBox; label: string }>;
export type OrderHeaderText = keyof typeof ORDER_HEADER_TEXTS;

// ---- dates ----
// The saved order's two required dates (ruling 17, WORDING-TABLE.md rows T5 and T6). Each is a date
// input, which holds a date or nothing (an incomplete or impossible date reads as nothing), and
// nothing is what the page refuses when the box is left or on Enter, before it sends: the box's
// label, then `is required.` The Target date is not here: a cleared one is a write the server takes. The server's own sentence for a date it cannot read
// (`"…" is not a valid date (yyyy-mm-dd) for Received date`, src/server/order-internals.ts) is
// left as it is, and is still what a request that goes round the screen reads.

/** The two date boxes by the field each PATCHes, and the label each shows. */
export const ORDER_DATE_LABELS = { receivedDate: "Received date", requestDate: "Request date" } as const;
export type OrderDateField = keyof typeof ORDER_DATE_LABELS;

/** `Received date is required.` or `Request date is required.` for a cleared box, or null when it
 *  holds anything: a date the server cannot read is the server's to refuse, in its own words. */
export function orderDateRefusal(field: OrderDateField, value: string): string | null {
  return value === "" ? requiredSentence(ORDER_DATE_LABELS[field]) : null;
}
