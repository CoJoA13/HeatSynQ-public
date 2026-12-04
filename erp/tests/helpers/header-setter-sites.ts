// The six guard pages' header-box sites and the customer page's keyed list cells (#574): the two
// lists tests/header-setters.test.ts lifts each `onChange` from and tests/functional-setter-sweep.test.ts
// checks its derived census against.
//
// It is a helper module rather than an export of the per-site test because a vitest test file that
// imports another test file registers the imported file's suites a second time, under the importer:
// the ts-parse.ts precedent, "type-checked and linted but never executed as a suite".
//
// Both lists are hand-written: 36 header rows, 8 keyed-cell rows. What keeps them from rotting is
// the sweep's two agreement checks: every `onChange` in a guard-calling file that calls the bare
// `patchDraft` is derived from the parsed source, and the set of (file, property) pairs must equal
// the header list's; every `onChange` in such a file that calls a guard-fed setter itself is derived
// too, and the set of (file, setter, property) triples must equal the keyed-cell list's. A row added
// to either without a site, or a site added without a row, reds its check.

export type HeaderSetterPage = {
  /** The page's file, under `erp/`. */
  file: string;
  /** The state binding the boxes read at render (`order`, `shipper`, …) and the setter beside it. */
  state: string;
  setter: string;
  /** How a box registers its key with the guard: the `onFocus` expression for key `k`. */
  focus: (k: string) => string;
  /** The keys of the page's header boxes, in source order. A key read from a render-time
   *  variable (the customer's standing notes, `[key]`) is `{ key, computed: true }`. */
  keys: (string | { key: string; computed: true })[];
  /** The keys whose box asks the hold before it types (ruling 17, PRs 7a and 7b): its `onChange` hands the
   *  keystroke to `typeHeld(holds.store, key, text)` first and calls `patchDraft` only when that
   *  answers false. Absent on a page with no held boxes. A key not listed must not ask. */
  held?: string[];
};

/**
 * The identifier a computed site reads its key from: the customer page's standing notes map three
 * keys through one `textarea`, whose `onFocus` and `onChange` both spell `[key]`. The per-site test
 * builds the `onFocus` it looks for from it, and the sweep spells the derived property `[key]`.
 */
export const COMPUTED_KEY_IDENTIFIER = "key";

/** The order hub's four header texts that keep a text that is too long (rows T1 to T4). */
const ORDER_HELD = ["poNumber", "vsOrderNumber", "customerJobNo", "notes"];
/** The saved shipment's six header texts that keep a text that is too long (rows T20 to T23, T25, T26). */
const SHIPMENT_HELD = ["route", "comments", "freightClass", "freightDescription", "proNumber", "scacCode"];
/** The customer page's eight header texts that keep a text that is too long (rows T-63 and T-65 to
 *  T-71), as six sites: the three Standing notes are one `textarea`, listed by its first key. */
const CUSTOMER_HELD = ["code", "name", "phone", "defaultPo", "invoiceFolder", "orderNotes"];

export const HEADER_SETTER_PAGES: HeaderSetterPage[] = [
  {
    // Two spellings on one page: the four texts with a limit register through the hold's
    // `noteFocus`; the three date boxes, which save when they are left (the owner's answer 1 of
    // 2026-11-29) and are not held, register through the page's `noteDateFocus`. The Target date
    // types `e.target.value || null`, which is the typed text for any text typed.
    file: "src/app/orders/[id]/page.tsx", state: "order", setter: "setOrder",
    focus: (k) => (ORDER_HELD.includes(k) ? `noteFocus("${k}")` : `noteDateFocus("${k}")`),
    keys: ["poNumber", "vsOrderNumber", "customerJobNo", "receivedDate", "requestDate", "targetDate", "notes"],
    held: ORDER_HELD,
  },
  {
    // Two spellings on one page: the six texts with a limit register through the hold's
    // `noteFocus`; the Ship date registers through the page's `noteDateFocus` (its date wiring,
    // src/lib/date-boxes.ts); Freight amount and Package count register with the guard themselves.
    file: "src/app/shipping/[id]/ShipmentDetail.tsx", state: "shipper", setter: "setShipper",
    focus: (k) => (SHIPMENT_HELD.includes(k) ? `noteFocus("${k}")` : k === "shipDate" ? `noteDateFocus("${k}")` : `editGuard.onFocusField("${k}")`),
    keys: ["shipDate", "route", "comments", "freightAmount", "freightClass", "freightDescription", "packageCount", "proNumber", "scacCode"],
    held: SHIPMENT_HELD,
  },
  {
    // The four header texts (rows T53, T54, T56, T57), all held, and the Invoice date, a date box
    // that saves when it is left and registers through the page's `noteDateFocus`.
    file: "src/app/invoicing/[id]/InvoiceDetail.tsx", state: "invoice", setter: "setInvoice",
    focus: (k) => (k === "invoiceDate" ? `noteDateFocus("${k}")` : `noteFocus("${k}")`),
    keys: ["poNumber", "termsName", "invoiceDate", "billTo", "shipTo"],
    held: ["poNumber", "termsName", "billTo", "shipTo"],
  },
  {
    // The two notes (rows T41, T42), both held.
    file: "src/app/certs/[id]/CertDetail.tsx", state: "cert", setter: "setCert",
    focus: (k) => `noteFocus("${k}")`,
    keys: ["freeform", "internalNotes"],
    held: ["freeform", "internalNotes"],
  },
  {
    // Two spellings on one page, as on the saved shipment: the texts with a limit register
    // through the hold's `noteFocus`; the three figures and Request days override, which are not
    // held, register through the page's `noteFocusC`, as before.
    file: "src/app/customers/[id]/page.tsx", state: "c", setter: "setC",
    focus: (k) => (CUSTOMER_HELD.includes(k) ? `noteFocus("${k}")` : `noteFocusC("${k}")`),
    keys: ["code", "name", "phone", "defaultPo", "creditLimit", "financeChargeRate", "salesTaxRate", "requestDaysOverride",
      "invoiceFolder", { key: "orderNotes", computed: true }],
    held: CUSTOMER_HELD,
  },
  {
    file: "src/app/admin/billing/page.tsx", state: "cfg", setter: "setCfg",
    focus: (k) => `editGuard.onFocusField("${k}")`,
    keys: ["salesTaxRate", "certChargeDefault", "financeChargeRate"],
  },
];

/**
 * Each page's sites as `file|property`, the spelling the sweep derives from the parsed source: a
 * plain key as written, a computed one as `[key]` (one row per `onChange`, so the customer's three
 * standing notes are one site). Sorted, duplicates kept, so two sites on one key would show.
 */
export function headerSetterSiteKeys(): string[] {
  return HEADER_SETTER_PAGES.flatMap((page) => page.keys.map((entry) =>
    `${page.file}|${typeof entry === "string" ? entry : `[${COMPUTED_KEY_IDENTIFIER}]`}`)).sort();
}

export type KeyedCellPage = {
  /** The page's file, under `erp/`. */
  file: string;
  /** The collection the cells register with the guard (`noteFocusCell`'s first argument) and the
   *  rows' setter, fed through `applyRows`. The rows' render copy is deliberately not named here:
   *  the per-site test runs each handler without it, so an updater that read it would throw. */
  collection: "addresses" | "contacts";
  setter: string;
  /** The identifier the row is bound to in the list's `map` callback, whose `.id` the handler's
   *  updater and the box's `onFocus` both read. */
  row: string;
  /** The row fields the cells set, in source order. */
  fields: string[];
};

/**
 * The customer page's keyed list cells: each `onChange` reads the typed text in the handler and
 * hands its `applyRows`-fed setter an updater over the rows alone, setting one field of the row
 * whose id it closed over. Each cell keeps a text that is too long (ruling 17, PR 7b), so its
 * `onChange` asks the hold first (`typeHeld`, by the cell's key: collection, row id and field)
 * and types into the rows only when that answers false. The `onFocus` each cell is found by is
 * `noteFocusCell(addressCell(<row>, "<field>"))` or `noteFocusCell(contactCell(<row>, "<field>"))`,
 * spelled as the page spells it (the per-site test compares the attribute's source exactly).
 */
export const KEYED_CELL_PAGES: KeyedCellPage[] = [
  {
    file: "src/app/customers/[id]/page.tsx", collection: "addresses", setter: "setAddresses",
    row: "a", fields: ["name", "street", "city", "state", "zip"],
  },
  {
    file: "src/app/customers/[id]/page.tsx", collection: "contacts", setter: "setContacts",
    row: "ct", fields: ["name", "email", "phone"],
  },
];

/** The `onFocus` expression of the cell of `page` on `field`, as the page spells it. */
export const keyedCellFocus = (page: KeyedCellPage, field: string): string =>
  `noteFocusCell(${page.collection === "addresses" ? "addressCell" : "contactCell"}(${page.row}, "${field}"))`;

/**
 * Each keyed cell as `file|setter|property`, the spelling the sweep derives from the parsed source.
 * Sorted, duplicates kept, so two cells on one field would show.
 */
export function keyedCellSiteKeys(): string[] {
  return KEYED_CELL_PAGES.flatMap((page) => page.fields.map((field) => `${page.file}|${page.setter}|${field}`)).sort();
}
