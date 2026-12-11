// Not a route — the shippers/response.ts precedent. Every invoice mutator in invoices.ts
// returns a bare `InvoiceDetail`, with the §5.8 needs-price/no-GL-account warnings exposed only
// through the separate pure `invoiceWarnings` export — nothing obliges a caller to invoke it, so
// `return NextResponse.json(await updateInvoice(...))` would silently drop the warning a screen
// is supposed to show. Every route that returns a single invoice (GET included — the shipment
// page's own "warnings on a plain load, not only right after an edit" reasoning applies here
// too) wraps its response through this ONE function instead of eight hand-copied call sites that
// could drift apart. Save lines answers through `invoiceLinesResponse` below, the same body built the
// same way plus the minimum lines that save added (#1134).
import { NextResponse } from "next/server";
import { invoiceWarnings, type InvoiceDetail, type SavedInvoiceLines } from "@/server/invoices";

// No `Promise<NextResponse>` annotation: it would erase the body type that
// `tests/api-answer-body-sweep.test.ts` reads to prove every api() answer carries a body (#569).
export async function invoiceResponse(detail: InvoiceDetail) {
  return NextResponse.json({ invoice: detail, warnings: await invoiceWarnings(detail) });
}

/** Save lines' answer (#1134): the same body, plus the step of each minimum line the save added
 *  (`saveInvoiceLines`), which the lines grid turns into its note. */
export async function invoiceLinesResponse(saved: SavedInvoiceLines) {
  return NextResponse.json({
    invoice: saved.detail, warnings: await invoiceWarnings(saved.detail), addedMinimums: saved.addedMinimums,
  });
}
