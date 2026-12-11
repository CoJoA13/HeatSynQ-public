// Each filtered list's empty sentences and the parts of its `Filters:` line (ruling 7 of the
// 2026-11-26 screen review; WORDING.md 3.3's first table, approved 2026-11-27). The rule they keep is
// src/lib/list-filters.ts's header. A pure, client-safe leaf: a page hands in the filters its landed
// read was made under and, for a picker, `pickedLabel`'s answer (null for no filter, "" for a value
// set whose words are not on the page), so whether a list is as it opens follows the values sent.
import { OPEN_ORDER_STATUSES, type BoardFilters } from "./board-columns";
import { presetFor as boardPreset, BOARD_PRESETS } from "./board-presets";
import { presetFor as certPreset, CERT_PRESETS, type CertPrinted } from "./cert-list";
import { CERT_SCOPE_LABELS, type CertScopeValue } from "./cert-constants";
import { INVOICE_STATUS_LABELS, type InvoiceBalance, type InvoicePrinted, type InvoiceStatusValue } from "./invoice-constants";
import { presetFor as invoicingPreset, INVOICING_PRESETS, type ReadyFilters } from "./invoicing-list";
import { formatDate } from "./format";
import { auditEntityLabel } from "./audit-words";
import { emptyWords, named, picked, ranged, searched, ticked, type EmptyWords, type FilterPart } from "./list-filters";
import { ORDER_STATUSES, ORDER_STATUS_LABELS } from "./order-constants";
import { presetFor as quotePreset, QUOTE_PRESETS, type QuoteFilters } from "./quote-list";
import { QUOTE_EXPIRED_LABEL, QUOTE_STATUS_LABELS } from "./quote-constants";
import { presetFor as shippingPreset, SHIPPING_PRESETS } from "./shipping-presets";
import { CUSTOMER_PRESETS, presetFor as customerPreset } from "./customer-list";
import { PART_PRESETS, presetFor as partPreset } from "./part-list";
import type { ReceivablesPresetKey } from "./receivables-presets";

const tabLabel = <K extends string>(presets: readonly { key: K; label: string }[], key: K | null): string | null =>
  key === null ? null : presets.find((p) => p.key === key)?.label ?? null;

/** The Orders board. It opens on Open orders (`defaultFilters()`); a default saved view with any
 *  other setting is a filter changed (the owner's answer of 2026-12-01). */
export function boardEmptyWords(f: BoardFilters, customer: string | null): EmptyWords {
  const preset = boardPreset(f);
  const parts: FilterPart[] = [
    preset !== null ? tabLabel(BOARD_PRESETS, preset)
      : `Status: ${ORDER_STATUSES.filter((s) => f.status.includes(s)).map((s) => ORDER_STATUS_LABELS[s]).join(", ")}`,
    searched(f.search),
    picked("Customer", customer),
    ranged("Received", f.receivedFrom, f.receivedTo),
    ranged("Request", f.requestFrom, f.requestTo),
    ticked("Include voided", f.includeVoided),
  ];
  const atOpening = preset === "open" && f.status.length === OPEN_ORDER_STATUSES.length
    && parts.slice(1).every((p) => !p);
  return emptyWords(atOpening, "No open orders.", "No orders match these filters.", parts);
}

/** Shipping. It opens on Shipments; the tab is the Include voided box, so the box is not named twice. */
export function shippingEmptyWords(f: { search: string; customerId: string; from: string; to: string; includeVoided: boolean }, customer: string | null): EmptyWords {
  const parts: FilterPart[] = [
    tabLabel(SHIPPING_PRESETS, shippingPreset(f)),
    searched(f.search), picked("Customer", customer), ranged("Ship date", f.from, f.to),
  ];
  const atOpening = !f.includeVoided && parts.slice(1).every((p) => !p);
  return emptyWords(atOpening, "No shipments yet.", "No shipments match these filters.", parts);
}

/** Certifications. It opens on All certifications. */
export function certEmptyWords(f: { search: string; customerId: string; scope: CertScopeValue | ""; printed: CertPrinted; includeVoided: boolean }, customer: string | null): EmptyWords {
  const preset = certPreset(f);
  const parts: FilterPart[] = [
    preset !== null ? tabLabel(CERT_PRESETS, preset) : "Printed: Printed",
    searched(f.search), picked("Customer", customer),
    named("Scope", f.scope === "" ? null : CERT_SCOPE_LABELS[f.scope]),
    ticked("Show voided", f.includeVoided),
  ];
  const atOpening = preset === "all" && parts.slice(1).every((p) => !p);
  return emptyWords(atOpening, "No certifications yet.", "No certifications match these filters.", parts);
}

/** Quotes. It opens on All quotes; the Follow-up due and Expired tabs are the Follow-up due box and
 *  the Status select, named filter by filter when they light no tab. */
export function quoteEmptyWords(f: QuoteFilters, customer: string | null): EmptyWords {
  const preset = quotePreset(f);
  const status = f.status === "" ? null : f.status === "EXPIRED" ? `${QUOTE_EXPIRED_LABEL} (derived)` : QUOTE_STATUS_LABELS[f.status];
  const parts: FilterPart[] = [
    ...(preset !== null ? [tabLabel(QUOTE_PRESETS, preset)] : [ticked("Follow-up due", f.followUpDue), named("Status", status)]),
    searched(f.search), picked("Customer", customer),
    ranged("Quote date", f.quoteFrom, f.quoteTo),
    ranged("Effective", f.effectiveFrom, f.effectiveTo),
    ranged("Expires", f.expiryFrom, f.expiryTo),
  ];
  const atOpening = preset === "all" && parts.slice(1).every((p) => !p);
  return emptyWords(atOpening, "No quotes yet.", "No quotes match these filters.", parts);
}

/** Invoicing's Ready to invoice: its own Customer and Last ship date. */
export function readyEmptyWords(f: ReadyFilters, customer: string | null): EmptyWords {
  const parts: FilterPart[] = [picked("Customer", customer), ranged("Last ship date", f.from, f.to)];
  return emptyWords(parts.every((p) => !p), "No orders ready to invoice.", "No orders ready to invoice match these filters.", parts);
}

const INVOICE_OPENING: Record<"drafts" | "toPrint" | "register", string> = {
  drafts: "No draft invoices.", toPrint: "No invoices waiting to print.", register: "No invoices yet.",
};

/** Invoicing's Invoices & credits. Each of its three tabs, with nothing else set, says its own
 *  sentence (WORDING.md 3.3); a pair of selects no tab sets is named select by select. */
export function invoicesEmptyWords(f: { customerId: string; status: InvoiceStatusValue | ""; printed: InvoicePrinted | ""; balance: InvoiceBalance | ""; from: string; to: string }, customer: string | null): EmptyWords {
  const preset = invoicingPreset({ view: "invoices", status: f.status, printed: f.printed });
  const parts: FilterPart[] = [
    ...(preset !== null && preset !== "ready" ? [tabLabel(INVOICING_PRESETS, preset)] : [
      named("Status", f.status === "" ? null : INVOICE_STATUS_LABELS[f.status]),
      named("Printed", f.printed === "1" ? "Printed" : f.printed === "0" ? "Not printed" : null),
    ]),
    picked("Customer", customer),
    named("Balance", f.balance === "open" ? "Open" : null),
    ranged("Invoice date", f.from, f.to),
  ];
  const opening = preset === "drafts" || preset === "toPrint" || preset === "register" ? INVOICE_OPENING[preset] : null;
  const atOpening = opening !== null && parts.slice(1).every((p) => !p);
  return emptyWords(atOpening, opening ?? "", "No invoices match these filters.", parts);
}

/** Receivables' batches: the tab is the only filter, so each says its own sentence and no line. */
export function batchesEmptyWords(tab: ReceivablesPresetKey): EmptyWords {
  return { sentence: tab === "open" ? "No open batches." : tab === "posted" ? "No posted batches." : "No batches yet.", line: null };
}

/** Customers and Parts: the tab and the search box. */
export function customersEmptyWords(f: { showInactive: boolean; search: string }): EmptyWords {
  const parts: FilterPart[] = [tabLabel(CUSTOMER_PRESETS, customerPreset(f)), searched(f.search)];
  return emptyWords(!f.showInactive && !parts[1], "No active customers.", "No customers match these filters.", parts);
}
export function partsEmptyWords(f: { showInactive: boolean; search: string }): EmptyWords {
  const parts: FilterPart[] = [tabLabel(PART_PRESETS, partPreset(f)), searched(f.search)];
  return emptyWords(!f.showInactive && !parts[1], "No active parts.", "No parts match these filters.", parts);
}

/** A report's filters as its landed read was made under: its date range, named by the report's
 *  basis (the owner's answer of 2026-12-01), and its pickers' labels. Group by is not a filter. */
type ReportFilters = { from: string; to: string; customer: string | null; part?: string | null };
const reportParts = (basis: string, f: ReportFilters): FilterPart[] =>
  [ranged(basis, f.from, f.to), picked("Customer", f.customer), picked("Part", f.part ?? null)];
const reportWords = (basis: string, opening: string, filtered: string) => (f: ReportFilters): EmptyWords => {
  const parts = reportParts(basis, f);
  return emptyWords(parts.every((p) => !p), opening, filtered, parts);
};
export const backlogEmptyWords = reportWords("Received", "No orders in the backlog.", "No orders match these filters.");
export const shippedEmptyWords = reportWords("Ship date", "Nothing shipped yet.", "Nothing shipped matches these filters.");
export const turnaroundEmptyWords = reportWords("Completed", "No completed orders yet.", "No completed orders match these filters.");
export const salesEmptyWords = reportWords("Finalized", "No invoiced revenue yet.", "No invoiced revenue matches these filters.");
export const paymentsEmptyWords = reportWords("Received", "No posted payments yet.", "No posted payments match these filters.");

/** A/R aging opens with As of set to today; the line always names As of, the one filter always set. */
export function agingEmptyWords(f: { asOf: string; customer: string | null }, today: string): EmptyWords {
  const parts: FilterPart[] = [named("As of", formatDate(f.asOf)), picked("Customer", f.customer)];
  return emptyWords(f.asOf === today && f.customer === null, `No aging activity as of ${formatDate(f.asOf)}.`,
    "No aging activity matches these filters.", parts);
}

/** The Audit log's two boxes, as its Search button applied them. */
export function auditEmptyWords(f: { entity: string; actor: string }): EmptyWords {
  const parts: FilterPart[] = [named("Entity", f.entity && auditEntityLabel(f.entity)), named("Actor", f.actor)];
  return emptyWords(parts.every((p) => !p), "No events yet.", "No events match these filters.", parts);
}

/** A list whose one filter is a Show inactive box: what it says, and no line (WORDING.md 3.3). */
export function inactiveEmptySentence(list: "addresses" | "contacts" | "pickList", showInactive: boolean): string {
  switch (list) {
    case "addresses": return showInactive ? "No addresses yet." : "No active addresses.";
    case "contacts": return showInactive ? "No contacts yet." : "No active contacts.";
    case "pickList": return showInactive ? "No rows in this list yet." : "No active rows in this list.";
  }
}
