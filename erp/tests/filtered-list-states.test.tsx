// Ruling 7, PR 4 (owner rulings of 2026-11-26; WORDING.md 3.2's choice 5 and 3.3's first table,
// approved 2026-11-27; the owner's two answers of 2026-12-01): a filtered list says `Loading…` until
// its read lands, a plain sentence as it opens, and once a filter is changed, that nothing matches
// with a `Filters:` line naming each filter in force; a typeahead picker says `No matches`. The
// leaves are run; each page's wiring is read from its source, as tests/list-loading-states.test.tsx
// reads PR 3's.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EmptyList, FilteredList, FilteredStateRow } from "@/components/PageStatus";
import {
  dateRange, emptyWords, filteredListState, filtersLine, named, picked, pickedLabel, ranged, searched, ticked,
} from "@/lib/list-filters";
import {
  agingEmptyWords, auditEmptyWords, backlogEmptyWords, batchesEmptyWords, boardEmptyWords, certEmptyWords,
  customersEmptyWords, inactiveEmptySentence, invoicesEmptyWords, partsEmptyWords, paymentsEmptyWords,
  quoteEmptyWords, readyEmptyWords, salesEmptyWords, shippedEmptyWords, shippingEmptyWords, turnaroundEmptyWords,
} from "@/lib/filtered-list-words";
import { defaultFilters } from "@/lib/board-columns";
import { DEFAULT_FILTERS as QUOTE_DEFAULTS } from "@/lib/quote-list";
import { READY_DEFAULTS } from "@/lib/invoicing-list";
import { showsNoMatches } from "@/lib/combobox";

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../src/${path}`, import.meta.url)), "utf8");
const flat = (text: string) => text.replace(/\s+/g, " ");

describe("the Filters line's parts (WORDING.md 3.2's rules)", () => {
  it("names a filter by its label and value, and leaves a blank one out", () => {
    expect(named("Customer", "ACME · Acme Corp")).toBe("Customer: ACME · Acme Corp");
    expect(named("Customer", "  ")).toBeNull();
    expect(named("Customer", null)).toBeNull();
  });
  it("quotes a search, trimmed", () => {
    expect(searched("  4471 ")).toBe('Search: "4471"');
    expect(searched("")).toBeNull();
  });
  it("names a tick box only while ticked", () => {
    expect(ticked("Include voided", true)).toBe("Include voided");
    expect(ticked("Include voided", false)).toBeNull();
  });
  it("words a date range from, through, or both", () => {
    expect(dateRange("2026-11-01", "")).toBe("from 11/01/2026");
    expect(dateRange("", "2026-11-30")).toBe("through 11/30/2026");
    expect(dateRange("2026-11-01", "2026-11-30")).toBe("11/01/2026 – 11/30/2026");
    expect(dateRange("", "")).toBeNull();
    expect(ranged("Received", "2026-11-01", "")).toBe("Received: from 11/01/2026");
  });
  it("joins the parts in force with a middle dot, and has no line with none", () => {
    expect(filtersLine(["Open orders", null, false, undefined, "Customer: ACME · Acme Corp"]))
      .toBe("Filters: Open orders · Customer: ACME · Acme Corp");
    expect(filtersLine([null, false])).toBeNull();
  });
  it("says the opening sentence with no line, else the filtered sentence and the line", () => {
    expect(emptyWords(true, "No open orders.", "No orders match these filters.", ["Open orders"]))
      .toEqual({ sentence: "No open orders.", line: null });
    expect(emptyWords(false, "No open orders.", "No orders match these filters.", ["All orders"]))
      .toEqual({ sentence: "No orders match these filters.", line: "Filters: All orders" });
  });
  it("names a picked value by the label its picker shows, nothing for the blank, and the label alone for a value it cannot name", () => {
    const options = [{ value: "", label: "All customers" }, { value: "c1", label: "ACME · Acme Corp" }];
    expect(pickedLabel(options, "c1")).toBe("ACME · Acme Corp");
    expect(pickedLabel(options, "")).toBeNull();
    // A value set whose words are not on the page (the list unread, or unreadable): still in force.
    expect(pickedLabel(options, "gone")).toBe("");
    expect(pickedLabel([], "c1")).toBe("");
    expect(picked("Customer", "ACME · Acme Corp")).toBe("Customer: ACME · Acme Corp");
    expect(picked("Customer", "")).toBe("Customer");
    expect(picked("Customer", null)).toBeNull();
  });
});

describe("filteredListState", () => {
  const at = (landedFor: string | null, key: string | null, failed: boolean, count: number) =>
    filteredListState({ landedFor, key, failed, count });
  it("says Loading… until a read lands", () => {
    expect(at(null, "q", false, 0)).toBe("loading");
  });
  it("says nothing beside a failed read with no rows", () => {
    expect(at(null, "q", true, 0)).toBe("none");
    expect(at("q", "q", true, 0)).toBe("none");
  });
  it("says the empty words only for a read that landed for the filters now set", () => {
    expect(at("q", "q", false, 0)).toBe("empty");
    expect(at("old", "q", false, 0)).toBe("loading");
  });
  it("keeps rows a read put on screen while a newer read is out or failed", () => {
    expect(at("old", "q", false, 3)).toBe("rows");
    expect(at("q", "q", true, 3)).toBe("rows");
  });
});

describe("FilteredList and its row form", () => {
  const words = { sentence: "No orders match these filters.", line: "Filters: All orders" };
  const list = (state: Parameters<typeof FilteredList>[0]["state"]) =>
    renderToStaticMarkup(<FilteredList state={state} words={words}><table /></FilteredList>);
  it("draws each state", () => {
    expect(list("loading")).toContain("Loading…");
    expect(list("loading")).not.toContain("<table");
    expect(list("none")).toBe("");
    expect(list("empty")).toContain("No orders match these filters.");
    expect(list("empty")).toContain("Filters: All orders");
    expect(list("empty")).not.toContain("<table");
    expect(list("rows")).toBe("<table></table>");
  });
  it("draws no line when the words have none", () => {
    expect(renderToStaticMarkup(<EmptyList sentence="No open orders." />)).not.toContain("Filters:");
  });
  it("as a row above an Add row: nothing once rows show or beside a failure", () => {
    const row = (state: Parameters<typeof FilteredStateRow>[0]["state"]) =>
      renderToStaticMarkup(<table><tbody><FilteredStateRow state={state} words={words} colSpan={5} /></tbody></table>);
    expect(row("loading")).toContain("Loading…");
    expect(row("empty")).toContain('colSpan="5"');
    expect(row("empty")).toContain("Filters: All orders");
    expect(row("rows")).toBe("<table><tbody></tbody></table>");
    expect(row("none")).toBe("<table><tbody></tbody></table>");
  });
});

describe("each list's words (WORDING.md 3.3)", () => {
  it("the Orders board: WORDING.md 3.2's own example", () => {
    expect(boardEmptyWords(defaultFilters(), null)).toEqual({ sentence: "No open orders.", line: null });
    expect(boardEmptyWords({ ...defaultFilters(), customerId: "c1", receivedFrom: "2026-11-01" }, "ACME · Acme Corp")).toEqual({
      sentence: "No orders match these filters.",
      line: "Filters: Open orders · Customer: ACME · Acme Corp · Received: from 11/01/2026",
    });
  });
  it("the board names a status mix that lights no tab box by box, in the boxes' order", () => {
    const words = boardEmptyWords({ ...defaultFilters(), status: ["SHIPPED", "OPEN"], search: "4471", includeVoided: true }, null);
    expect(words.line).toBe('Filters: Status: Open, Shipped · Search: "4471" · Include voided');
    expect(boardEmptyWords({ ...defaultFilters(), status: [] }, null).line).toBe("Filters: All orders");
  });
  it("a customer the page cannot name is still a filter: never the opening sentence (Codex on #1106)", () => {
    const unread = pickedLabel([], "c1");
    expect(boardEmptyWords({ ...defaultFilters(), customerId: "c1" }, unread))
      .toEqual({ sentence: "No orders match these filters.", line: "Filters: Open orders · Customer" });
    expect(agingEmptyWords({ asOf: "2026-11-27", customer: unread }, "2026-11-27").sentence).toBe("No aging activity matches these filters.");
    expect(backlogEmptyWords({ from: "", to: "", customer: null, part: unread }).line).toBe("Filters: Part");
  });
  it("the board's opening sentence is the built-in Open orders setting alone (the owner's answer of 2026-12-01)", () => {
    // A default saved view that sets anything else is a filter changed.
    expect(boardEmptyWords({ ...defaultFilters(), requestTo: "2026-12-31" }, null).sentence).toBe("No orders match these filters.");
  });
  it("Shipping names its tab, never the Include voided box twice", () => {
    const base = { search: "", customerId: "", from: "", to: "", includeVoided: false };
    expect(shippingEmptyWords(base, null)).toEqual({ sentence: "No shipments yet.", line: null });
    expect(shippingEmptyWords({ ...base, includeVoided: true }, null))
      .toEqual({ sentence: "No shipments match these filters.", line: "Filters: Shipment history" });
    expect(shippingEmptyWords({ ...base, to: "2026-11-30" }, null).line).toBe("Filters: Shipments · Ship date: through 11/30/2026");
  });
  it("Certifications", () => {
    const base = { search: "", customerId: "", scope: "" as const, printed: "" as const, includeVoided: false };
    expect(certEmptyWords(base, null)).toEqual({ sentence: "No certifications yet.", line: null });
    expect(certEmptyWords({ ...base, printed: "0" }, null).line).toBe("Filters: Not printed");
    expect(certEmptyWords({ ...base, printed: "1", scope: "LOAD", includeVoided: true }, null).line)
      .toBe("Filters: Printed: Printed · Scope: By load · Show voided");
  });
  it("Quotes", () => {
    expect(quoteEmptyWords(QUOTE_DEFAULTS, null)).toEqual({ sentence: "No quotes yet.", line: null });
    expect(quoteEmptyWords({ ...QUOTE_DEFAULTS, followUpDue: true }, null).line).toBe("Filters: Follow-up due");
    expect(quoteEmptyWords({ ...QUOTE_DEFAULTS, followUpDue: true, status: "OPEN" }, null).line)
      .toBe("Filters: Follow-up due · Status: Open");
    expect(quoteEmptyWords({ ...QUOTE_DEFAULTS, status: "CLOSED", expiryFrom: "2026-01-01", expiryTo: "2026-06-30" }, null).line)
      .toBe("Filters: Status: Closed · Expires: 01/01/2026 – 06/30/2026");
  });
  it("Invoicing's Ready to invoice", () => {
    expect(readyEmptyWords(READY_DEFAULTS, null)).toEqual({ sentence: "No orders ready to invoice.", line: null });
    expect(readyEmptyWords({ ...READY_DEFAULTS, from: "2999-01-01" }, null)).toEqual({
      sentence: "No orders ready to invoice match these filters.", line: "Filters: Last ship date: from 01/01/2999",
    });
  });
  it("Invoicing's three tabs each open on their own sentence", () => {
    const base = { customerId: "", balance: "" as const, from: "", to: "" };
    expect(invoicesEmptyWords({ ...base, status: "DRAFT", printed: "" }, null).sentence).toBe("No draft invoices.");
    expect(invoicesEmptyWords({ ...base, status: "FINALIZED", printed: "0" }, null).sentence).toBe("No invoices waiting to print.");
    expect(invoicesEmptyWords({ ...base, status: "", printed: "" }, null)).toEqual({ sentence: "No invoices yet.", line: null });
    expect(invoicesEmptyWords({ ...base, status: "DRAFT", printed: "", balance: "open" }, "ACME · Acme Corp")).toEqual({
      sentence: "No invoices match these filters.", line: "Filters: Drafts · Customer: ACME · Acme Corp · Balance: Open",
    });
    expect(invoicesEmptyWords({ ...base, status: "FINALIZED", printed: "1" }, null).line)
      .toBe("Filters: Status: Finalized · Printed: Printed");
  });
  it("Batches: the tab is the only filter, so no line", () => {
    expect(batchesEmptyWords("open")).toEqual({ sentence: "No open batches.", line: null });
    expect(batchesEmptyWords("posted")).toEqual({ sentence: "No posted batches.", line: null });
    expect(batchesEmptyWords("all")).toEqual({ sentence: "No batches yet.", line: null });
  });
  it("Customers and Parts", () => {
    expect(customersEmptyWords({ showInactive: false, search: "" })).toEqual({ sentence: "No active customers.", line: null });
    expect(customersEmptyWords({ showInactive: false, search: "zz" }))
      .toEqual({ sentence: "No customers match these filters.", line: 'Filters: Active customers · Search: "zz"' });
    expect(partsEmptyWords({ showInactive: false, search: "" })).toEqual({ sentence: "No active parts.", line: null });
    expect(partsEmptyWords({ showInactive: true, search: "" }))
      .toEqual({ sentence: "No parts match these filters.", line: "Filters: Include inactive" });
  });
  it("the reports name their date range by the report's basis (the owner's answer of 2026-12-01)", () => {
    const none = { from: "", to: "", customer: null, part: null };
    expect(backlogEmptyWords(none)).toEqual({ sentence: "No orders in the backlog.", line: null });
    expect(shippedEmptyWords(none).sentence).toBe("Nothing shipped yet.");
    expect(turnaroundEmptyWords(none).sentence).toBe("No completed orders yet.");
    expect(salesEmptyWords(none).sentence).toBe("No invoiced revenue yet.");
    expect(paymentsEmptyWords(none).sentence).toBe("No posted payments yet.");
    const some = { from: "2026-11-01", to: "2026-11-30", customer: "ACME · Acme Corp", part: "P-1 · Plate" };
    expect(backlogEmptyWords(some)).toEqual({ sentence: "No orders match these filters.",
      line: "Filters: Received: 11/01/2026 – 11/30/2026 · Customer: ACME · Acme Corp · Part: P-1 · Plate" });
    expect(shippedEmptyWords(some).line).toMatch(/^Filters: Ship date: /);
    expect(shippedEmptyWords(some).sentence).toBe("Nothing shipped matches these filters.");
    expect(turnaroundEmptyWords(some).line).toMatch(/^Filters: Completed: /);
    expect(salesEmptyWords(some).line).toMatch(/^Filters: Finalized: /);
    expect(salesEmptyWords(some).sentence).toBe("No invoiced revenue matches these filters.");
    expect(paymentsEmptyWords(some).line).toMatch(/^Filters: Received: /);
  });
  it("A/R aging opens on today and always names As of", () => {
    expect(agingEmptyWords({ asOf: "2026-11-27", customer: null }, "2026-11-27"))
      .toEqual({ sentence: "No aging activity as of 11/27/2026.", line: null });
    expect(agingEmptyWords({ asOf: "2026-11-01", customer: "ACME · Acme Corp" }, "2026-11-27")).toEqual({
      sentence: "No aging activity matches these filters.", line: "Filters: As of: 11/01/2026 · Customer: ACME · Acme Corp",
    });
  });
  it("the Audit log", () => {
    expect(auditEmptyWords({ entity: "", actor: "" })).toEqual({ sentence: "No events yet.", line: null });
    expect(auditEmptyWords({ entity: "customerAddress", actor: "Pat" }))
      .toEqual({ sentence: "No events match these filters.", line: "Filters: Entity: Customer address · Actor: Pat" });
  });
  it("Addresses, Contacts and Pick lists say their sentence by Show inactive", () => {
    expect(inactiveEmptySentence("addresses", false)).toBe("No active addresses.");
    expect(inactiveEmptySentence("addresses", true)).toBe("No addresses yet.");
    expect(inactiveEmptySentence("contacts", false)).toBe("No active contacts.");
    expect(inactiveEmptySentence("contacts", true)).toBe("No contacts yet.");
    expect(inactiveEmptySentence("pickList", false)).toBe("No active rows in this list.");
    expect(inactiveEmptySentence("pickList", true)).toBe("No rows in this list yet.");
  });
});

describe("a typeahead picker says No matches", () => {
  const opts = [{ value: "a", label: "ACME · Acme Corp" }];
  it("only while open with typed text no option holds", () => {
    expect(showsNoMatches(true, "zz", [])).toBe(true);
    expect(showsNoMatches(true, "  ", [])).toBe(false);
    expect(showsNoMatches(false, "zz", [])).toBe(false);
    expect(showsNoMatches(true, "ac", opts)).toBe(false);
  });
  it("draws it as a status line beside the listbox, leaving Enter and aria-expanded to the list", () => {
    const src = flat(read("components/Combobox.tsx"));
    expect(src).toContain("const noMatches = showsNoMatches(open, query, filtered);");
    expect(src).toContain('{noMatches && ( <div role="status"');
    expect(src).toContain("aria-expanded={showList}");
    expect(src).toContain("const action = enterAction(open, showList, filtered, highlight);");
  });
});

describe("each list draws through the shared states, worded from the filters its landed read was sent with", () => {
  it.each([
    ["app/page.tsx", "setLandedFor(query);", "boardEmptyWords({ ...filters, search: debouncedSearch }"],
    ["app/shipping/ShippingList.tsx", "setLandedFor(query);", "shippingEmptyWords({ ...filters, search: debouncedSearch }"],
    ["app/certs/CertList.tsx", "setLandedFor(query);", "certEmptyWords(filters,"],
    ["app/quotes/Quotes.tsx", "setLandedFor(query);", "quoteEmptyWords({ ...filters, search: debouncedSearch }"],
    ["app/receivables/ReceivablesList.tsx", "setLandedFor(status);", "batchesEmptyWords(presetFor({ status }))"],
    ["app/receivables/aging/AgingReport.tsx", "setLandedFor(query);", "agingEmptyWords({ asOf,"],
  ])("%s", (path, landing, words) => {
    const src = flat(read(path));
    expect(src).toContain(landing);
    expect(src).toContain("<FilteredList state={filteredListState({ landedFor, key:");
    expect(src).toContain(words);
    expect(src).not.toMatch(/setLoaded\(true\)/);
  });
  it.each([
    ["backlog/BacklogReport", "backlogEmptyWords"], ["shipped/ShippedReport", "shippedEmptyWords"],
    ["turnaround/TurnaroundReport", "turnaroundEmptyWords"], ["sales/SalesReport", "salesEmptyWords"],
    ["payments/PaymentsReport", "paymentsEmptyWords"],
  ])("the %s report, on the query its result was read for", (path, words) => {
    const src = flat(read(`app/reports/${path}.tsx`));
    expect(src).toContain("<FilteredList state={filteredListState({ landedFor: appliedQuery, key: query, failed: error !== null, count: result.rows.length })}");
    expect(src).toContain(`${words}({ from, to, customer: pickedLabel(customerOptions(customers), customerId)`);
    expect(src).not.toMatch(/ in range</);
  });
  it("Invoicing's two lists, on their applied queries", () => {
    const src = flat(read("app/invoicing/InvoicingList.tsx"));
    expect(src).toContain("filteredListState({ landedFor: appliedReadyQuery, key: readyQuery, failed: candidatesError !== null, count: candidates.length })");
    expect(src).toContain("filteredListState({ landedFor: appliedQuery, key: query, failed: invoicesError !== null, count: invoices.length })");
    expect(src).not.toContain("candidatesLoaded");
    expect(src).not.toContain("invoicesLoaded");
  });
  it.each([
    ["app/customers/page.tsx", "customersEmptyWords({ showInactive, search: debouncedSearch })", "failed: loadError !== null"],
    ["app/parts/page.tsx", "partsEmptyWords({ showInactive, search: debouncedSearch })", "failed: listError !== null"],
  ])("%s says it in a row above its Add row", (path, words, failed) => {
    const src = flat(read(path));
    expect(src).toContain("setLandedFor(query);");
    expect(src).toContain(`<FilteredStateRow state={filteredListState({ landedFor, key: query, ${failed}, count: rows.length })}`);
    expect(src).toContain(words);
  });
  it("a customer's Addresses and Contacts, by the Show inactive setting each read was made under", () => {
    const src = flat(read("app/customers/[id]/page.tsx"));
    expect(src).toContain("setListsReadFor(readFor); setListsFailed(false);");
    expect(src).toContain(".catch((e: unknown) => { setListsFailed(true); throw e; })");
    expect(src).toContain('landedFor: listsReadFor && String(listsReadFor.addresses), key: String(showInactiveAddresses)');
    expect(src).toContain('landedFor: listsReadFor && String(listsReadFor.contacts), key: String(showInactiveContacts)');
  });
  it("Pick lists, by the Show inactive setting its read was sent with", () => {
    const src = flat(read("components/ReferenceTable.tsx"));
    expect(src).toContain("const inactive = showInactiveNow.current;");
    expect(src).toContain("setLandedFor(String(inactive)); setRowsFailed(false);");
    expect(src).toContain('inactiveEmptySentence("pickList", showInactive)');
  });
  it("the Audit log, by the boxes its Search sent, and Loading… over an empty list while a newer Search is out", () => {
    const src = flat(read("app/admin/audit/page.tsx"));
    expect(src).toContain("const sent = { entity, actor }; const search = ++searches.current; setSentSearch(search);");
    expect(src).toContain("setShownFor(sent); setLandedSearch(search); setFailed(false);");
    expect(src).toContain("landedFor: landedSearch === null ? null : String(landedSearch), key: String(sentSearch)");
    expect(src).toContain("auditEmptyWords(shownFor ?? { entity: \"\", actor: \"\" })");
  });
});
