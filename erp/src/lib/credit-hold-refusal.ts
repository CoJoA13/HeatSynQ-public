// The shipment doors' credit-hold refusal (spec §5.4; the 2026-08-06 extension ruling): one
// sentence the server answers and the pages read back, stated once here.
//
// The server answers it as transport: the customer named, then the path to their record,
//
//   ACME · Acme Corp is on credit hold — see /customers/<id> to lift it
//
// and no screen prints that. A page shows
//
//   ACME · Acme Corp is on credit hold — see their record to lift it.
//
// with the record linked (R5 of the 2026-11-26 screen review's wording; New shipment has shown it
// so since Phase 4, and the saved shipment printed the transport raw). `RefusalText`
// (src/components) draws what `readCreditHoldRefusal` reads, so a page never builds the path and
// the two ends cannot drift: tests/shipper-children.test.ts and tests/shippers.test.ts feed each
// door's real refusal through the reader.
//
// Client-safe and import-free: `src/server/shippers.ts` builds the sentence from it, and the
// pages read it.

/** The sentence `creditHoldGate` (src/server/shippers.ts) refuses with: New shipment's Save, the
 *  saved shipment's Add order and its Save lines, for an actor without `override_credit_hold`. */
export function creditHoldRefusal(customer: { id: string; code: string; name: string }): string {
  return `${customer.code} · ${customer.name} is on credit hold — see /customers/${customer.id} to lift it`;
}

/** What a page shows of that sentence: the words before the link, and the customer's record. Null
 *  for any other message, a list of refusals that holds the sentence on one of its lines included
 *  (no door answers it inside a list). */
export function readCreditHoldRefusal(message: string): { lead: string; href: string } | null {
  // The target is a customer's id and nothing more (ids are cuids: letters and digits; a hyphen and
  // an underscore are allowed for the tests' short ids). A path that climbs, goes deeper, or carries
  // a query or a fragment is not this sentence, so it stays text: this reader runs on every
  // `PanelMessage` in the app.
  const m = message.match(/^(.*) — see (\/customers\/[A-Za-z0-9_-]+) to lift it$/);
  return m ? { lead: m[1], href: m[2] } : null;
}
