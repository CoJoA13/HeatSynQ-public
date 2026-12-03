// Ruling 17, PR 6, Task 2 (WORDING-TABLE.md rows T5, T6, T19 and T55): a cleared date on the order
// hub (Received date, Request date), the saved shipment (Ship date) and the invoice or credit
// draft (Invoice date) is refused by the page, in its approved sentence, before anything is sent.
//
// Since the owner's answer 1 of 2026-11-29 each box saves when it is LEFT or on Enter, no longer on
// each change, so the refusal is asked at the box's commit (`commitDate`, `commitShipDate`,
// `commitInvoiceDate`), which the edit guard calls with the box's value and the last date the box
// was given (through src/lib/date-boxes.ts, which also tells it when the date is half-typed; a
// half-typed required date reads as "" and is refused as an emptied one is). While the date was
// typed the page's record held what the box reported, so a refused
// commit also writes the record back to that given date, through the page's `patchDraft`, and
// answers `false`. A date the box does hold is handed to the page's header save (`saveOrder`,
// `patchHeader`). The commit, `patchDraft` and the save are lifted from the page's own source and
// run together here (tests/helpers/source-lift.ts says why), over spies for everything the save
// reaches: the page's state setter, its per-key queue, `applyMutation` (where a write is
// registered, #550 and #573), `api`, the request-settled map and `load`. So "nothing was sent" is
// read off the production save, not off a stand-in for it. The boxes driven through the real edit
// guard, key by key, are tests/date-boxes-save-on-leaving.test.ts.
//
// What it does not prove. No browser runs: that the box shows the stored date again rests on the
// page's record being written back (asserted here) and on the input being controlled by that record
// (pinned from the source below), and React then puts a controlled input back on its value. The
// servers' own refusals of a cleared date, unchanged, are in tests/cleared-date-server.test.ts.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { all, run } from "./helpers/source-lift";
import { jsxTags } from "./helpers/jsx-source";
import { ORDER_DATE_LABELS, orderDateRefusal } from "../src/lib/order-boxes";
import { SHIP_DATE_REQUIRED, shipDateRefusal } from "../src/lib/shipment-boxes";
import { INVOICE_DATE, invoiceDateRefusal } from "../src/lib/money-boxes";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));

function parse(file: string): ts.SourceFile {
  return ts.createSourceFile(file, readFileSync(join(SRC, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}
/** The one function declaration named `name` in `source`, as its source text. */
function declared(source: ts.SourceFile, name: string): string {
  const found = all(source, ts.isFunctionDeclaration).filter((f) => f.name?.text === name);
  expect(found, `${source.fileName} declares ${name} once`).toHaveLength(1);
  return found[0].getText(source);
}

type Page = {
  /** The page's file under `src/`. */
  file: string;
  /** The page's header save, the date box's commit, and the state setter both feed. */
  save: string; handler: string; setter: string;
  /** The names the commit reads from the box's leaf. */
  leaf: Record<string, unknown>;
  /** The record's id as the page holds it, and the URL its header PATCH goes to. */
  url: string;
};

const HUB: Page = {
  file: "app/orders/[id]/page.tsx", save: "saveOrder", handler: "commitDate", setter: "setOrder",
  leaf: { orderDateRefusal }, url: "/api/orders/record-1",
};
const SHIPMENT: Page = {
  file: "app/shipping/[id]/ShipmentDetail.tsx", save: "patchHeader", handler: "commitShipDate", setter: "setShipper",
  leaf: { shipDateRefusal }, url: "/api/shippers/record-1",
};
const INVOICE: Page = {
  file: "app/invoicing/[id]/InvoiceDetail.tsx", save: "patchHeader", handler: "commitInvoiceDate", setter: "setInvoice",
  leaf: { invoiceDateRefusal }, url: "/api/invoices/record-1",
};

type Stored = Record<string, string>;

/** The page's own commit over the page's own `patchDraft` and header save, with a spy at every seam
 *  the save reaches. `held` is the record as the page holds it when the commit runs; `answer` is
 *  what the PATCH answers. */
function mount(page: Page, held: Stored, answer: () => Promise<unknown> = async () => ({ id: "record-1" })) {
  const source = parse(page.file);
  let state: Stored | null = { ...held };
  const setState = vi.fn((next: Stored | null | ((cur: Stored | null) => Stored | null)) => {
    state = typeof next === "function" ? next(state) : next;
  });
  const setError = vi.fn();
  const serial = vi.fn((_key: string, fn: () => Promise<boolean>) => fn());
  // The page's `applyMutation` registers the write (`writes.dispatched`) as it sends it: a call
  // here is a registered write, and no call is none.
  const applyMutation = vi.fn((thunk: () => Promise<unknown>) => thunk());
  const api = vi.fn(answer);
  const inFlight = { current: new Map<string, Promise<unknown>>() };
  const load = vi.fn(async () => {});
  const drainOtherKeys = vi.fn(async () => {});
  const savedMarks = { mark: vi.fn() };
  class UnreadableAnswerError extends Error {}
  const save = run<(patch: object) => Promise<boolean>>(declared(source, page.save), {
    [page.setter]: setState, serial, applyMutation, api, id: "record-1", inFlight, setError, drainOtherKeys, load,
    savedMarks, invalidateOrderCerts: () => {}, UnreadableAnswerError,
  });
  const sent = vi.fn(save);
  const patchDraft = vi.fn(run<(patch: object) => void>(declared(source, "patchDraft"), { [page.setter]: setState }));
  // The commit reaches the record through `patchDraft` alone: it is not handed the setter, so a
  // commit that called the setter itself would fail as a name the environment lacks.
  const handler = run<(...args: string[]) => void | false>(declared(source, page.handler),
    { ...page.leaf, setError, [page.save]: sent, patchDraft });
  return { handler, state: () => state, setState, setError, serial, applyMutation, api, inFlight, load, savedMarks, sent, patchDraft };
}

/** Every date box of the three pages that may not be blank: the page, the arguments its commit
 *  takes ahead of the box's value, the field it PATCHes, and its sentence, a literal copied from
 *  WORDING-TABLE.md. */
const BOXES: { row: string; page: Page; args: string[]; field: string; sentence: string }[] = [
  { row: "T5", page: HUB, args: ["receivedDate"], field: "receivedDate", sentence: "Received date is required." },
  { row: "T6", page: HUB, args: ["requestDate"], field: "requestDate", sentence: "Request date is required." },
  { row: "T19", page: SHIPMENT, args: [], field: "shipDate", sentence: "Enter a ship date." },
  { row: "T55", page: INVOICE, args: [], field: "invoiceDate", sentence: "Invoice date is required." },
];

const STORED: Stored = {
  id: "record-1", receivedDate: "2026-11-20", requestDate: "2026-11-27", shipDate: "2026-11-21",
  invoiceDate: "2026-11-22", poNumber: "PO-7",
};

describe.each(BOXES)("$row: $page.file, $field cleared", ({ page, args, field, sentence }) => {
  /** The record as the page holds it when an emptied box is committed: the field holds what the
   *  box reported while it was typed in, nothing. */
  const emptied: Stored = { ...STORED, [field]: "" };

  it(`says ${JSON.stringify(sentence)} in the page's banner, sends nothing and registers no write`, () => {
    const done = mount(page, emptied);
    expect(done.handler(...args, "", STORED[field])).toBe(false);
    expect(done.setError.mock.calls).toEqual([[sentence]]);
    // Nothing of the save ran: no call of it, no queue entry, no registered write, no request, no
    // request-settled signal, no rollback read, no Saved mark.
    expect(done.sent).not.toHaveBeenCalled();
    expect(done.serial).not.toHaveBeenCalled();
    expect(done.applyMutation).not.toHaveBeenCalled();
    expect(done.api).not.toHaveBeenCalled();
    expect(done.inFlight.current.size).toBe(0);
    expect(done.load).not.toHaveBeenCalled();
    expect(done.savedMarks.mark).not.toHaveBeenCalled();
  });

  it("writes the page's record back to the date the box was given, once and through patchDraft, so the box shows the stored date again", () => {
    const done = mount(page, emptied);
    done.handler(...args, "", STORED[field]);
    expect(done.patchDraft.mock.calls).toEqual([[{ [field]: STORED[field] }]]);
    expect(done.setState).toHaveBeenCalledOnce();
    expect(done.state()).toEqual(STORED);
    expect(done.state()?.[field]).toBe(STORED[field]);
  });

  it("refuses in the commit's own run, and answers false: the guard's sign that the box is back on a date it was given", () => {
    const done = mount(page, emptied);
    const answered = done.handler(...args, "", STORED[field]);
    expect(done.setError.mock.calls).toEqual([[sentence]]);
    expect(answered).toBe(false);
  });

  it("a real date still saves: one PATCH of that field through the page's header save", async () => {
    const done = mount(page, { ...STORED, [field]: "2026-12-01" });
    // The commit answers nothing: neither `false` (a refusal) nor a text for the guard to learn.
    expect(done.handler(...args, "2026-12-01", STORED[field])).toBeUndefined();
    expect(done.sent.mock.calls).toEqual([[{ [field]: "2026-12-01" }]]);
    expect(await done.sent.mock.results[0].value).toBe(true);
    expect(done.applyMutation).toHaveBeenCalledOnce();
    expect(done.api.mock.calls).toEqual([[page.url, { method: "PATCH", body: JSON.stringify({ [field]: "2026-12-01" }) }]]);
    // The commit wrote nothing itself: the one write of the record is the save's optimistic one.
    expect(done.patchDraft).not.toHaveBeenCalled();
    expect(done.setState).toHaveBeenCalledOnce();
    expect(done.state()).toEqual({ ...STORED, [field]: "2026-12-01" });
    expect(done.setError.mock.calls).toEqual([[null]]);
    expect(done.savedMarks.mark.mock.calls.map((call) => call.slice(0, 2))).toEqual([[field, "2026-12-01"]]);
  });

  it("a date the server refuses is still the server's to refuse: it is sent, and its words are shown", async () => {
    const done = mount(page, { ...STORED, [field]: "2026-02-30" }, async () => { throw new Error(`"2026-02-30" is not a valid date (yyyy-mm-dd) for ${field}`); });
    expect(done.handler(...args, "2026-02-30", STORED[field])).toBeUndefined();
    expect(await done.sent.mock.results[0].value).toBe(false);
    expect(done.api).toHaveBeenCalledOnce();
    expect(done.load).toHaveBeenCalledOnce();
    expect(done.setError.mock.calls).toEqual([[`"2026-02-30" is not a valid date (yyyy-mm-dd) for ${field}`]]);
  });
});

describe("the date boxes commit through the handlers, and no other call hands a header save one of these dates as its patch's first key", () => {
  const dateInputs = (file: string) => jsxTags(`src/${file}`)
    .filter((tag) => tag.name === "input" && tag.attr("type") === "date")
    .map((tag) => [tag.attr("value"), tag.attr("onChange"), tag.attr("onBlur"), tag.attr("onKeyDown"), tag.attr("disabled")]);

  it("the order hub: each date types into the order and commits on blur and on Enter through commitDate; the Target date, which may be cleared, beside them", () => {
    expect(dateInputs(HUB.file)).toEqual([
      ["order.receivedDate", "(e) => patchDraft({ receivedDate: e.target.value })",
        '(e) => onBlurDate(e, "receivedDate")', '(e) => onEnterDate(e, "receivedDate")', "!editGate.allowed"],
      ["order.requestDate", "(e) => patchDraft({ requestDate: e.target.value })",
        '(e) => onBlurDate(e, "requestDate")', '(e) => onEnterDate(e, "requestDate")', "!editGate.allowed"],
      ['order.targetDate ?? ""', "(e) => patchDraft({ targetDate: e.target.value || null })",
        '(e) => onBlurDate(e, "targetDate")', '(e) => onEnterDate(e, "targetDate")', "!editGate.allowed"],
    ]);
  });

  it("the saved shipment: Ship date through commitShipDate", () => {
    expect(dateInputs(SHIPMENT.file)).toEqual([
      ["shipper.shipDate", "(e) => patchDraft({ shipDate: e.target.value })",
        '(e) => onBlurDate(e, "shipDate")', '(e) => onEnterDate(e, "shipDate")', "!editGate.allowed"],
    ]);
  });

  it("the invoice draft: Invoice date through commitInvoiceDate", () => {
    expect(dateInputs(INVOICE.file)).toEqual([
      ["invoice.invoiceDate", "(e) => patchDraft({ invoiceDate: e.target.value })",
        '(e) => onBlurDate(e, "invoiceDate")', '(e) => onEnterDate(e, "invoiceDate")', "!editGate.allowed"],
    ]);
  });

  // What this reads is the page's source text less the commit: a call of `saveOrder(` or
  // `patchHeader(` whose argument is an inline object opening with one of the four fields. A patch
  // built elsewhere, or one holding the field after another key, is not seen.
  it.each([HUB, SHIPMENT, INVOICE])("$file: outside the commit, no call of the header save opens an inline patch with one of these dates", (page) => {
    const source = parse(page.file);
    const rest = source.getFullText().replace(declared(source, page.handler), "");
    expect(rest).not.toMatch(/\b(?:saveOrder|patchHeader)\(\s*\{\s*(?:receivedDate|requestDate|shipDate|invoiceDate)\b/);
    // And the commit is named once beside its own declaration: where the page hands it to its date
    // wiring (src/lib/date-boxes.ts), which calls it at a blur and at Enter. Parsed, so a comment is
    // not counted.
    const named = all(source, ts.isIdentifier).filter((node) => node.text === page.handler);
    expect(named).toHaveLength(2);
  });
});

describe("each sentence is built from the box's label, stated once", () => {
  it("the leaves answer the approved sentence for a cleared box and nothing for a box that holds anything", () => {
    expect(orderDateRefusal("receivedDate", "")).toBe("Received date is required.");
    expect(orderDateRefusal("requestDate", "")).toBe("Request date is required.");
    expect(shipDateRefusal("")).toBe("Enter a ship date.");
    expect(invoiceDateRefusal("")).toBe("Invoice date is required.");
    // A date the server cannot read, and spaces a date input never hands over, are not this
    // rule's: the server refuses them in its own words.
    for (const held of ["2026-12-01", "2026-02-30", "12/01/2026", " "]) {
      expect(orderDateRefusal("receivedDate", held)).toBeNull();
      expect(orderDateRefusal("requestDate", held)).toBeNull();
      expect(shipDateRefusal(held)).toBeNull();
      expect(invoiceDateRefusal(held)).toBeNull();
    }
  });

  it("the labels are the pages' own: each date box's <label> text, read from the page's source, is the leaf's", () => {
    /** The text of the `<label>` that holds the date input whose `value` is `value`, as the page's
     *  source writes it: the label's own JSX text, white space trimmed. */
    const labelOf = (page: Page, value: string): string[] => {
      const source = parse(page.file);
      const holds = (label: ts.JsxElement) => all(label, ts.isJsxSelfClosingElement).some((tag) =>
        tag.tagName.getText(source) === "input"
        && tag.attributes.properties.some((p) => ts.isJsxAttribute(p) && p.name.getText(source) === "type"
          && p.initializer !== undefined && ts.isStringLiteral(p.initializer) && p.initializer.text === "date")
        && tag.attributes.properties.some((p) => ts.isJsxAttribute(p) && p.name.getText(source) === "value"
          && p.initializer !== undefined && ts.isJsxExpression(p.initializer) && p.initializer.expression?.getText(source) === value));
      return all(source, ts.isJsxElement)
        .filter((el) => el.openingElement.tagName.getText(source) === "label" && holds(el))
        .map((el) => el.children.filter(ts.isJsxText).map((text) => text.text.trim()).join(""));
    };
    expect(labelOf(HUB, "order.receivedDate")).toEqual([ORDER_DATE_LABELS.receivedDate]);
    expect(labelOf(HUB, "order.requestDate")).toEqual([ORDER_DATE_LABELS.requestDate]);
    expect(labelOf(INVOICE, "invoice.invoiceDate")).toEqual([INVOICE_DATE]);
    // And the leaf's labels are the table's words (rows T5, T6 and T55).
    expect(ORDER_DATE_LABELS).toEqual({ receivedDate: "Received date", requestDate: "Request date" });
    expect(INVOICE_DATE).toBe("Invoice date");
    // The Ship date has no label constant: its sentence is New shipment's, not built from a label
    // (row T19). The page's label is held to the words that sentence names the box by.
    expect(labelOf(SHIPMENT, "shipper.shipDate")).toEqual(["Ship date"]);
    expect(SHIP_DATE_REQUIRED).toBe("Enter a ship date.");
    expect(SHIP_DATE_REQUIRED.toLowerCase()).toContain(labelOf(SHIPMENT, "shipper.shipDate")[0].toLowerCase());
  });

  it("no file under src types one of the four sentences but the leaf that states the ship date's", () => {
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(join(SRC, dir), { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (/\.tsx?$/.test(entry.name)) files.push(path);
      }
    };
    walk("");
    expect(files.length).toBeGreaterThan(100);
    /** The files whose string literals or JSX text hold `sentence`: a comment that quotes it is not one. */
    const typing = (sentence: string) => files.filter((file) => {
      const text = readFileSync(join(SRC, file), "utf8");
      if (!text.includes(sentence)) return false;
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      return all(source, (node): node is ts.Node =>
        (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) || ts.isJsxText(node)) && node.getText(source).includes(sentence)).length > 0;
    });
    expect(typing("Enter a ship date.")).toEqual(["lib/shipment-boxes.ts"]);
    for (const sentence of ["Received date is required.", "Request date is required.", "Invoice date is required."]) {
      expect(typing(sentence), sentence).toEqual([]);
    }
  });

  it("New shipment's Save reads the ship date sentence from the same constant", () => {
    const text = readFileSync(join(SRC, "lib/new-shipment-recovery.ts"), "utf8");
    expect(text).toContain("if (!d.shipDate) problem(SHIP_DATE_REQUIRED, SHIPMENT_BOX.shipDate);");
  });
});
