// Pure constants — safe to import from client components (no server imports).
export const PRICE_PER = ["EACH", "LB", "PER_100", "PER_1000", "LOT"] as const;
export type PricePerValue = (typeof PRICE_PER)[number];
export const PRICE_PER_LABELS: Record<PricePerValue, string> = {
  EACH: "Each", LB: "Per lb", PER_100: "Per 100", PER_1000: "Per 1,000", LOT: "Lot (flat)",
};
/** The basis as the invoice and the quote print it after their `price_per` label (#1137 item 2, owner rulings
 *  2026-12-04 for the invoice and 2026-12-05 for the quote): "Price per Each", "Price per lb", "Price per 100",
 *  "Price per 1,000", "Price per Lot". The screens' names above read as options on their own, and pasted after
 *  "Price per" they printed "Price per Per lb"; the paper keeps its own words here and the screens keep theirs, so
 *  do not fold the two back into one map. It lives here, not in a builder, because no builder writes "lb" itself
 *  (tests/printed-unit-sweep.test.ts): the word comes with the data, through `invoicePdfDataFromDetail`
 *  (`invoices.ts`, the print path's and `readInvoicePdfData`'s) and `readQuotePdfData` (`quotes.ts`). */
export const PRICE_PER_PAPER_LABELS: Record<PricePerValue, string> = {
  EACH: "Each", LB: "lb", PER_100: "100", PER_1000: "1,000", LOT: "Lot",
};

export const PART_FIELD_TYPES = ["TEXT", "NUMBER", "DATE", "CHECKBOX"] as const;
export type PartFieldTypeValue = (typeof PART_FIELD_TYPES)[number];
/** Each type as the Part fields screen names it (#1147 item 5c). */
export const PART_FIELD_TYPE_LABELS: Record<PartFieldTypeValue, string> = { TEXT: "Text", NUMBER: "Number", DATE: "Date", CHECKBOX: "Checkbox" };

/** Column order for spreadsheet paste (Task 9), as the schema keys them; the hint above the paste
 *  box and the too-many-columns sentence name them by `PART_PASTE_LABELS` (`part-boxes.ts`).
 *  Pricing is deliberately absent: Phase 5A moved it off `Part` onto `PartPrice` rows keyed by
 *  process step code, edited on their own grid and NOT part of the parts paste contract
 *  (P5A design spec §4.1). `processName` (Phase 7 Task 15) sits right after `description`, the
 *  SAME relative position it holds in the Excel export (src/app/api/parts/export/route.ts) —
 *  paste stays a positional subsequence of export so a part survives export → edit → paste back
 *  (HANDOFF's "Export/paste round-trip" contract; do not split the two apart). */
export const PART_PASTE_COLUMNS = [
  "customerCode", "partNumber", "name", "description", "processName", "materialName",
  "eachWeight", "loadQty", "loadWeight", "serializationRequired",
] as const;
