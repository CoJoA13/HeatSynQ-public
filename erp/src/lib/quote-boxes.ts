// Client-safe: a quote's text boxes and its quoted quantity, each stated once (owner ruling 17 of
// the 2026-11-26 screen review; the sentences were approved on 2026-11-27,
// docs/execution/2026-11-26-ux-review/WORDING-TABLE.md rows T44 to T52). The quote page and New
// quote check a box through `textRefusal` (`text-entry.ts`) before they send, and the schemas in
// src/server/quotes.ts read the same `max`, so a refusal's sentence is true of what the server
// would refuse. `price-boxes.ts` holds the quote's decimal boxes in the same way.
//
// A label is the sentence's subject, with the screen's hint dropped (`RFQ number (prints)` is
// `RFQ number`). `trim` is set exactly where the schema trims before it measures
// (`z.string().trim().max(n)`); the others are measured as typed, as `z.string().max(n)` does.
// New quote's `…or free-text part number` is the same field as a free-text line's Part number and
// goes by that name (the owner's point 3).
import { INT4_MAX } from "./order-constants";
import type { TextBox } from "./text-entry";
import type { WholeNumberBox } from "./whole-number-entry";

/** The header's `RFQ number (prints)`: CREATE's and UPDATE's `rfqNumber`. */
export const RFQ_NUMBER: TextBox = { label: "RFQ number", max: 200, trim: true };
/** The header's `Notes (print on the quote)`: `notes`. */
export const QUOTE_NOTES: TextBox = { label: "Notes", max: 4000 };
/** The header's `Internal notes (never print)`: `internalNotes`. */
export const QUOTE_INTERNAL_NOTES: TextBox = { label: "Internal notes", max: 4000 };
/** A free-text line's `Part number (free text)`, and New quote's free-text part number:
 *  LINE's `partNumberText`. */
export const LINE_PART_NUMBER: TextBox = { label: "Part number", max: 60, trim: true };
/** A free-text line's `Name`: LINE's `partNameText`. */
export const LINE_PART_NAME: TextBox = { label: "Name", max: 200 };
/** A free-text line's `Description`: LINE's `partDescriptionText`. */
export const LINE_PART_DESCRIPTION: TextBox = { label: "Description", max: 4000 };
/** An operation's `Quote notes (print)`: PRICE's `notes`. */
export const OPERATION_QUOTE_NOTES: TextBox = { label: "Quote notes", max: 500 };
/** A line's `Quoted qty ("based on N pcs")`: LINE's `quotedQty`. The label is the page's own
 *  existing sentence's subject, kept as it was (`Line 1: quoted quantity must be …`); the box
 *  gained its ceiling, the column's. `satisfies`, so the schema reads a `max` that is always there. */
export const QUOTED_QTY = { label: "quoted quantity", min: 1, max: INT4_MAX } satisfies WholeNumberBox;
