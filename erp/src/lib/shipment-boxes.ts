// Client-safe, no imports but the leaves it names: each shipment box's label, as the shipment
// screens show it, and its limits, as its column holds them (the order-boxes.ts shape). The screens
// name a refused box with `label` and check it with `box`; the server's shipment schemas build their
// rule from the same `box` (`decimalBoxField`), so a screen and the server cannot disagree on a limit.
//
// Below the decimal boxes are both shipment pages' whole numbers and texts (owner ruling 17 of the
// 2026-11-26 screen review; sentences approved 2026-11-27, WORDING-TABLE.md rows T24 and T27 to
// T40). Each is stated once here: a page checks a box against it before it sends, and every schema
// in src/server/shippers.ts that states the limit reads the same figure, so a refusal's ceiling is
// the one the server holds.
import type { DecimalBox } from "./decimal-entry";
import { TARE_EACH, type OrderBox } from "./order-boxes";
import { INT4_MAX } from "./order-constants";
import type { TextBox } from "./text-entry";
import type { WholeNumberBox } from "./whole-number-entry";

export type ShipmentBox = { label: string; box: DecimalBox };

/** A shipment line's Ship now net weight: zero is allowed, a figure is required. */
export const SHIP_NOW_NET_WEIGHT: ShipmentBox = {
  label: "Ship now net weight (lb)", box: { intDigits: 10, scale: 2, min: "nonnegative" },
};
/** A shipment container row's Tare each: the same box as an order's, so one definition. */
export const SHIPMENT_TARE_EACH: OrderBox = TARE_EACH;
/** A shipment's billed freight. */
export const FREIGHT_AMOUNT: ShipmentBox = {
  label: "Freight amount", box: { intDigits: 10, scale: 2, min: "nonnegative" },
};

// ---- whole numbers ----
// A label here is the subject of the box's own existing sentence, kept as each screen words it
// (`Line 1: ship-now quantity must be …`, `Container 1: containers must be …`), not the column's
// heading. `satisfies`, so a schema reads a `max` that is always there. Each page keeps its own
// reading of the typed text (`Number`, `Number.isInteger`); only the bounds and the sentence come
// from here.

/** A shipment's Package count: `Shipper.packageCount`, an INTEGER column; a blank box is none. */
export const PACKAGE_COUNT = { label: "Package count", min: 0, max: INT4_MAX } satisfies WholeNumberBox;
/** A shipment line's Ship now qty: `SHIP_LINE.qty`, an INTEGER column; zero is allowed. */
export const SHIP_NOW_QUANTITY = { label: "ship-now quantity", min: 0, max: INT4_MAX } satisfies WholeNumberBox;
/** A shipment container row's Containers: `SHIP_CONTAINER.count`, an INTEGER column. The order's
 *  own box (`order-boxes.ts`) is worded with a capital; the shipment screens' sentence is not. */
export const SHIPMENT_CONTAINER_COUNT = { label: "containers", min: 1, max: INT4_MAX } satisfies WholeNumberBox;

// ---- texts ----
// No shipment schema trims before it measures (`z.string().max(n)`), so no box here carries
// `trim`: a page measures the text it sends, as the server will.

/** The header's Route: CREATE's and UPDATE's `route`. */
export const SHIPMENT_ROUTE: TextBox = { label: "Route", max: 200 };
/** The header's Comments: `comments`. */
export const SHIPMENT_COMMENTS: TextBox = { label: "Comments", max: 4000 };
/** Freight class: `freightClass`. */
export const SHIPMENT_FREIGHT_CLASS: TextBox = { label: "Freight class", max: 30 };
/** Freight description: `freightDescription`. */
export const SHIPMENT_FREIGHT_DESCRIPTION: TextBox = { label: "Freight description", max: 200 };
/** Pro number: `proNumber`. */
export const SHIPMENT_PRO_NUMBER: TextBox = { label: "Pro number", max: 30 };
/** SCAC: `scacCode`. */
export const SHIPMENT_SCAC: TextBox = { label: "SCAC", max: 30 };
/** The saved shipment's six self-saving header texts, by the field each PATCHes: the box, and the
 *  label the box shows, which is the name it registers under while it holds a text that is too long
 *  (ruling 17, PR 7a; WORDING-TABLE.md rows T20 to T23, T25 and T26; src/lib/held-texts.ts). On
 *  this page a box's sentence subject and its visible label are the same words. */
export const SHIPMENT_HEADER_TEXTS = {
  route: { box: SHIPMENT_ROUTE, label: "Route" },
  comments: { box: SHIPMENT_COMMENTS, label: "Comments" },
  freightClass: { box: SHIPMENT_FREIGHT_CLASS, label: "Freight class" },
  freightDescription: { box: SHIPMENT_FREIGHT_DESCRIPTION, label: "Freight description" },
  proNumber: { box: SHIPMENT_PRO_NUMBER, label: "Pro number" },
  scacCode: { box: SHIPMENT_SCAC, label: "SCAC" },
} as const satisfies Record<string, { box: TextBox; label: string }>;
export type ShipmentHeaderText = keyof typeof SHIPMENT_HEADER_TEXTS;
/** The credit-hold override reason a held customer's save carries: CREATE's `creditHoldReason`, the
 *  one that rides Save lines, and the one the saved shipment's Add order sends. The box has no
 *  visible label; this is its spoken name. */
export const CREDIT_HOLD_OVERRIDE_REASON: TextBox = { label: "Credit hold override reason", max: 1000 };
/** The Reverse dialog's reason: `REVERSE_SHIPPER.reason`. The label is the dialog's line less its
 *  bracketed hint and its colon (`reason-prompt.ts`). */
export const REVERSE_REASON: TextBox = { label: "Reason for reversing", max: 1000 };

// ---- dates ----

/** A shipment with no Ship date: New shipment's own sentence (its Save's list, src/lib/
 *  new-shipment-recovery.ts), which the saved shipment's Ship date box says too when it is cleared
 *  (ruling 17, WORDING-TABLE.md row T19: an existing sentence is kept, not reworded). Stated once,
 *  here; both screens read it. */
export const SHIP_DATE_REQUIRED = "Enter a ship date.";

/** `Enter a ship date.` for the saved shipment's cleared Ship date box, or null when it holds
 *  anything. The box is a date input, asked when it is left or on Enter, and it holds a date or
 *  nothing (an incomplete or impossible date reads as nothing); a date the server cannot read is
 *  the server's to refuse, in its own words. */
export function shipDateRefusal(value: string): string | null {
  return value === "" ? SHIP_DATE_REQUIRED : null;
}
