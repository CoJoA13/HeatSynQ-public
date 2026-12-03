// The owner's answer 1 of 2026-11-29 (docs/execution/2026-11-26-ux-review/WORDING.md, "Five answers
// after the lane"): the five self-saving date boxes save when they are LEFT or on Enter, as every
// other one-line box does, and no longer on each change. They are the saved order's Received date,
// Request date and Target date, the saved shipment's Ship date and the invoice or credit draft's
// Invoice date.
//
// Why. A date input reports an incomplete or impossible date as empty, and a keyboard edit passes
// through one (01/31 with the month typed over as 02 is 02/31). Saving on each change, the page
// refused that empty value and wrote the stored date back into the box in the middle of the edit,
// which reset what was being typed: the probe (docs/execution/2026-11-29-date-boxes/probe.md) saw
// 01/15 saved where 02/15 was typed, and a Target date cleared, then saved twice.
//
// What runs here is each page's own code. Every box's `value`, `onFocus`, `onChange`, `onBlur` and
// `onKeyDown` are read from the page's JSX and run as written; the box's commit, the page's
// `patchDraft`, its header save (`saveOrder`, `patchHeader`), `serial`, `applyMutation` and `load`
// are lifted from the page's source (tests/helpers/source-lift.ts says why); and under them run the
// real edit guard, the real mutation gate, write registry and drain. Only the network is a
// stand-in: `api` answers a promise the case settles by hand, so a payload lands exactly where the
// case says. A "render" is the scope the handlers close over, rebuilt before every event from the
// state as it then stands, which is what React hands a handler.
//
// The second two answers of 2026-11-29 (WORDING.md, "Two more answers on the date boxes") are here
// too. A half-typed or impossible date, which the browser reports as "" with `validity.badInput`,
// is not a change: at a commit the Target date goes back to the saved date with no message, and a
// required date is refused in its existing sentence and put back, as an emptied one is. And a blur
// that leaves the cursor in the box while the date is half-typed (the window losing focus: the box
// is still `document.activeElement`) commits nothing and changes nothing, and the focus that
// brings the cursor back takes no new guard session. Each box commits through
// src/lib/date-boxes.ts, which tests/date-boxes-leaf.test.ts holds on its own.
//
// The box here is a stand-in input that behaves as the suite's Chromium did on a bare page
// (task-1-report.md): a key that leaves the date incomplete makes it report "" and `badInput`, and
// fires a change only when its value was not "" already; a write of its value redraws its parts.
// After every handler the stand-in is written the record's value when the two differ, which is
// what React does to a controlled input. `setWhole` is a value set on the focused box the way the
// app's browser reported it under Playwright's `fill` (probe.md, "The first flow run"): the value
// is set, the box's focus fires a SECOND time carrying the new value, and only then the change.
// That second focus is supplied by hand here; whether a pick from the calendar fires one on the
// real pages is not measured. `document` is a stand-in too: its `activeElement` is the
// box from its focus to a blur that is a leave.
//
// What it does not prove. No browser runs. That a date input reports an impossible date as empty,
// that React leaves the parts being typed alone when the record already holds what the box
// reports, and what Enter does natively in a date input, are the `enter-saves` flow's and the
// browser's. A pick from the calendar is not driven by any test or flow: here a pick is one change
// to a whole date, the same three calls as a typed one, and what the browser does around it rests
// on the report's stand-in page alone. That switching windows blurs the box while it stays the
// active element, and fires its focus on the way back, is what the code assumes and no browser
// has shown it. React's update queue is not run either: a state setter here applies at once.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { all, run } from "./helpers/source-lift";
import { jsxTags, type JsxTag } from "./helpers/jsx-source";
import { makeEditGuard } from "../src/lib/use-edit-guard";
import { makeMutationGate } from "../src/lib/use-latest";
import { drainOtherKeys, makeWriteSignals, reReadAfter } from "../src/lib/drain-queue";
import { keepTravelerPrinted } from "../src/lib/traveler-printed";
import { ApiError, UnreadableAnswerError } from "../src/lib/fetcher";
import { recordSaved, savedShows, type SavedRecord } from "../src/lib/saved-mark";
import { NOTHING_PRINTED, mergePrinted } from "../src/lib/shipment-remove-order";
import { dateBoxes, dateFocus, dateSavedShows, halfTyped, makeDateEdits } from "../src/lib/date-boxes";
import { orderDateRefusal } from "../src/lib/order-boxes";
import { shipDateRefusal } from "../src/lib/shipment-boxes";
import { invoiceDateRefusal } from "../src/lib/money-boxes";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));

const parsed = new Map<string, ts.SourceFile>();
function parse(file: string): ts.SourceFile {
  if (!parsed.has(file)) {
    parsed.set(file, ts.createSourceFile(file, readFileSync(join(SRC, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
  }
  return parsed.get(file)!;
}
/** The one function declaration named `name` in `file`, as its source text. */
function declared(file: string, name: string): string {
  const source = parse(file);
  const found = all(source, ts.isFunctionDeclaration).filter((f) => f.name?.text === name);
  expect(found, `${file} declares function ${name} once`).toHaveLength(1);
  return found[0].getText(source);
}
const fn = <T,>(file: string, name: string, environment: Record<string, unknown>): T => run<T>(declared(file, name), environment);
/** The one `const name = …` in `file`, as its initializer's source on one line. */
function constantText(file: string, name: string): string {
  const source = parse(file);
  const found = all(source, ts.isVariableDeclaration).filter((d) => ts.isIdentifier(d.name) && d.name.text === name && d.initializer);
  expect(found, `${file} declares const ${name} once`).toHaveLength(1);
  return found[0].initializer!.getText(source).replace(/\s+/g, " ");
}
/** The one `const name = …` in `file`, its initializer run over `environment`. */
function constant<T>(file: string, name: string, environment: Record<string, unknown>): T {
  const source = parse(file);
  const found = all(source, ts.isVariableDeclaration).filter((d) => ts.isIdentifier(d.name) && d.name.text === name && d.initializer);
  expect(found, `${file} declares const ${name} once`).toHaveLength(1);
  return run<T>(found[0].initializer!.getText(source), environment);
}

type Rec = Record<string, unknown> & { id: string };
type Request = { url: string; init?: { method?: string; body?: string }; resolve: (answer: unknown) => void; reject: (error: unknown) => void };
type Setter = ReturnType<typeof vi.fn>;

/** One of the three pages: where its record lives, what saves it, and the seams its own reads and
 *  writes reach beyond the ones every page shares. */
type PageSpec = {
  name: string;
  /** The page's file under `src/`. */
  file: string;
  /** The state binding its boxes read, the setter beside it, and its header save. */
  state: string; setter: string; save: string;
  url: string;
  stored: Rec;
  /** What a read and a write of the record both answer. */
  answer: (record: Rec) => unknown;
  /** The seams `load`, `applyMutation` and the save reach on this page alone. */
  seams: () => Record<string, unknown>;
  /** The page's own date wiring, lifted over one render's scope: the names its date boxes'
   *  attributes read beyond the guard, the record, `patchDraft` and the Saved marks. */
  wiring: (scope: Record<string, unknown>) => Record<string, unknown>;
};

/** A page's date wiring, lifted over a scope that already holds its commit: `dateFocusWiring` (the
 *  half a focus needs), `dateWiring` (the page's call of src/lib/date-boxes.ts) and the three
 *  names its boxes' attributes read. */
function dateWiringOf(file: string, scope: Record<string, unknown>): Record<string, unknown> {
  const half = { ...scope, dateFocusWiring: constant<object>(file, "dateFocusWiring", scope) };
  const withWiring = { ...half, dateWiring: constant<() => object>(file, "dateWiring", half) };
  return {
    ...withWiring,
    noteDateFocus: constant(file, "noteDateFocus", withWiring),
    onBlurDate: fn(file, "onBlurDate", withWiring),
    onEnterDate: fn(file, "onEnterDate", withWiring),
  };
}

const HUB_FILE = "app/orders/[id]/page.tsx";
const HUB: PageSpec = {
  name: "the saved order", file: HUB_FILE, state: "order", setter: "setOrder", save: "saveOrder", url: "/api/orders/record-1",
  stored: {
    id: "record-1", receivedDate: "2026-01-31", requestDate: "2026-01-31", targetDate: "2026-01-31",
    poNumber: "PO-7", travelerPrinted: false, finalizedInvoiceId: null, other: "o0",
  },
  answer: (record) => record,
  seams: () => ({ keepTravelerPrinted, invalidateOrderShipments: vi.fn(), invalidateOrderCerts: vi.fn(), setFinalizedInvoiceId: vi.fn() }),
  wiring: (scope) => dateWiringOf(HUB_FILE, { ...scope, commitDate: fn(HUB_FILE, "commitDate", { ...scope, orderDateRefusal }) }),
};
const SHIPMENT_FILE = "app/shipping/[id]/ShipmentDetail.tsx";
const SHIPMENT: PageSpec = {
  name: "the saved shipment", file: SHIPMENT_FILE, state: "shipper", setter: "setShipper", save: "patchHeader", url: "/api/shippers/record-1",
  stored: { id: "record-1", shipDate: "2026-01-31", route: "R1", packageCount: null, other: "o0" },
  answer: (shipper) => ({ shipper, warnings: [], printed: NOTHING_PRINTED, shipToAddress: null }),
  seams: () => ({
    mergePrinted, setWarnings: vi.fn(), setPrintedOrders: vi.fn(), setShipToAddress: vi.fn(),
    storedPackageCount: { current: null as number | string | null },
  }),
  wiring: (scope) => dateWiringOf(SHIPMENT_FILE, { ...scope, commitShipDate: fn(SHIPMENT_FILE, "commitShipDate", { ...scope, shipDateRefusal }) }),
};
const INVOICE_FILE = "app/invoicing/[id]/InvoiceDetail.tsx";
const INVOICE: PageSpec = {
  name: "the invoice draft", file: INVOICE_FILE, state: "invoice", setter: "setInvoice", save: "patchHeader", url: "/api/invoices/record-1",
  stored: { id: "record-1", invoiceDate: "2026-01-31", poNumber: "PO-7", other: "o0" },
  answer: (invoice) => ({ invoice, warnings: [] }),
  seams: () => ({ setWarnings: vi.fn() }),
  wiring: (scope) => dateWiringOf(INVOICE_FILE, { ...scope, commitInvoiceDate: fn(INVOICE_FILE, "commitInvoiceDate", { ...scope, invoiceDateRefusal }) }),
};

/** The five boxes: the page, the field each saves, its label, the source of its `value`, and, for a
 *  date that may not be blank, PR 6's sentence, a literal copied from WORDING-TABLE.md (T5, T6, T19
 *  and T55). The Target date may be blank: it has none. */
type Box = { spec: PageSpec; field: string; label: string; value: string; sentence: string | null };
const BOXES: Box[] = [
  { spec: HUB, field: "receivedDate", label: "Received date", value: "order.receivedDate", sentence: "Received date is required." },
  { spec: HUB, field: "requestDate", label: "Request date", value: "order.requestDate", sentence: "Request date is required." },
  { spec: HUB, field: "targetDate", label: "Target date", value: 'order.targetDate ?? ""', sentence: null },
  { spec: SHIPMENT, field: "shipDate", label: "Ship date", value: "shipper.shipDate", sentence: "Enter a ship date." },
  { spec: INVOICE, field: "invoiceDate", label: "Invoice date", value: "invoice.invoiceDate", sentence: "Invoice date is required." },
];
const REQUIRED = BOXES.filter((box) => box.sentence !== null);
const TARGET = BOXES[2];
const named = (boxes: Box[]) => boxes.map((box) => [`${box.spec.name}, ${box.label}`, box] as const);

/** The one date input of the page whose `value` is the box's. */
function dateInput(box: Box): JsxTag {
  const found = jsxTags(`src/${box.spec.file}`)
    .filter((tag) => tag.name === "input" && tag.attr("type") === "date" && tag.attr("value") === box.value);
  expect(found.map((tag) => tag.text), `${box.spec.file}: the date input whose value is ${box.value}`).toHaveLength(1);
  return found[0];
}
/** The one Saved mark the page draws for the box. */
function savedMark(box: Box): JsxTag {
  const found = jsxTags(`src/${box.spec.file}`).filter((tag) => tag.name === "SavedMark" && tag.attr("label") === box.label);
  expect(found.map((tag) => tag.text), `${box.spec.file}: the Saved mark labelled ${box.label}`).toHaveLength(1);
  return found[0];
}

/** Lets every promise the handlers left running settle. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const enterKey = (input: object) => ({ key: "Enter", currentTarget: input, preventDefault() {} });

function mount(box: Box, stored: Rec = box.spec.stored) {
  const { spec } = box;
  const editGuard = makeEditGuard();
  let record: Rec | null = { ...stored };
  const setRecord = vi.fn((next: Rec | null | ((cur: Rec | null) => Rec | null)) => {
    record = typeof next === "function" ? next(record) : next;
  });
  const setError = vi.fn();
  const requests: Request[] = [];
  const api = vi.fn((url: string, init?: Request["init"]) =>
    new Promise((resolve, reject) => { requests.push({ url, init, resolve, reject }); }));
  let saved: SavedRecord = {};
  const savedMarks = {
    mark: vi.fn((key: string, value: string, opts?: { decimal?: boolean }) => { saved = recordSaved(saved, key, value, opts?.decimal ?? false); }),
    shows: (key: string, text: string) => savedShows(saved, key, text),
  };
  // The hub's one piece of state beside the order: the date box that has the cursor and the date
  // it held when it took it. The Lines section is handed that date while the Received date is
  // typed, and the Target date's Saved mark is not drawn over its empty box while it has the cursor.
  let dateEntry: { field: string; given: string } | null = null;
  const setDateEntry = vi.fn((next: { field: string; given: string } | null) => { dateEntry = next; });
  // The box itself, the document it sits in, and the page's record of a blur passed over.
  let boxValue = String(stored[box.field] ?? ""); let boxBad = false;
  const input = {
    get value() { return boxValue; },
    set value(next: string) { boxValue = next; boxBad = false; },
    validity: { get badInput() { return boxBad; } },
  };
  const body = {};
  const fakeDocument: { activeElement: unknown } = { activeElement: body };
  const dateEdits = makeDateEdits();
  const environment: Record<string, unknown> = {
    id: "record-1", editGuard, [spec.setter]: setRecord, setError, api, savedMarks,
    mutations: makeMutationGate(), writes: makeWriteSignals(),
    recoverySource: { begin: () => ({ accept: async () => {}, unavailable: () => {} }) },
    useCallback: <T,>(callback: T) => callback, reReadAfter, drainOtherKeys, ApiError, UnreadableAnswerError,
    invalidateHistory: vi.fn(),
    queue: { current: new Map<string, Promise<unknown>>() }, inFlight: { current: new Map<string, Promise<unknown>>() },
    ...spec.seams(),
  };
  // The page's own reads and writes, each behind a spy that counts its calls.
  const applyMutation = vi.fn(constant<(thunk: () => Promise<unknown>) => Promise<void>>(spec.file, "applyMutation", environment));
  const load = vi.fn(constant<() => Promise<unknown>>(spec.file, "load", environment));
  const serial = vi.fn(fn<(key: string, send: () => Promise<boolean>) => Promise<boolean>>(spec.file, "serial", environment));
  const patchDraft = vi.fn(fn<(patch: Rec) => void>(spec.file, "patchDraft", environment));
  const save = vi.fn(fn<(patch: Rec) => Promise<boolean>>(spec.file, spec.save, { ...environment, applyMutation, load, serial }));

  /** One render's scope: what the handlers of that render close over. */
  const render = () => {
    const scope: Record<string, unknown> = {
      editGuard, [spec.state]: record, patchDraft, [spec.save]: save, savedMarks, setError,
      dateEntry, setDateEntry, dateEdits, dateBoxes, dateFocus, dateSavedShows, document: fakeDocument,
    };
    return { ...scope, ...spec.wiring(scope) };
  };
  const tag = dateInput(box);
  const attr = (name: string): string => {
    const text = tag.attr(name);
    expect(text, `${box.label}: an ${name}`).toBeDefined();
    return text!;
  };
  const shown = () => run<string>(attr("value"), render());
  /** What React does after a render: a controlled box that reports another value than the record
   *  holds is written the record's, which redraws its parts. Asked before a blur or a key too,
   *  since a payload may have landed since the last handler. */
  const draw = () => { if (input.value !== shown()) input.value = shown(); };
  const patches = () => requests.filter((r) => r.init?.method === "PATCH");
  return {
    shown, input,
    /** What the box itself reports, as distinct from what the record holds. */
    boxValue: () => input.value, halfTyped: () => halfTyped(input),
    focus: () => { draw(); fakeDocument.activeElement = input; run<(e: unknown) => void>(attr("onFocus"), render())({ target: input }); draw(); },
    /** What the box reports after a keystroke or a pick: a whole date, or "" for an emptied box. */
    type: (text: string) => { input.value = text; run<(e: unknown) => void>(attr("onChange"), render())({ target: input }); draw(); },
    /** A key that leaves the date half-typed or impossible: the box reports "" and says why, and
     *  fires a change only when it did not report "" already. */
    halfType: () => {
      const changed = boxValue !== "";
      boxValue = ""; boxBad = true;
      if (changed) run<(e: unknown) => void>(attr("onChange"), render())({ target: input });
      if (input.value !== shown()) input.value = shown();
    },
    /** A value set on the box while it has the cursor, as the app's browser reported it: the value,
     *  then the box's focus fired again carrying it, then the change. */
    setWhole: (text: string) => {
      input.value = text;
      run<(e: unknown) => void>(attr("onFocus"), render())({ target: input });
      run<(e: unknown) => void>(attr("onChange"), render())({ target: input });
      draw();
    },
    /** A blur. `kept`: the box is still the document's active element, as when the window loses focus. */
    blur: (kept = false) => { draw(); if (!kept) fakeDocument.activeElement = body; run<(e: unknown) => void>(attr("onBlur"), render())({ target: input }); draw(); },
    /** The cursor coming back after a blur that kept it: the box's focus fires again, with nothing redrawn. */
    refocus: () => { fakeDocument.activeElement = input; run<(e: unknown) => void>(attr("onFocus"), render())({ target: input }); draw(); },
    enter: () => { draw(); run<(e: unknown) => void>(attr("onKeyDown"), render())(enterKey(input)); draw(); },
    /** Enter, and then the box's focus fired again BEFORE React redraws the box: the focus carries
     *  whatever the Enter's own handler left in the box (after a half-typed Enter, the "" that
     *  `clearHalfTyped` wrote). Supplied by hand; no browser has been seen firing it there. */
    enterThenFocus: () => {
      draw();
      run<(e: unknown) => void>(attr("onKeyDown"), render())(enterKey(input));
      const carried = input.value;
      run<(e: unknown) => void>(attr("onFocus"), render())({ target: input });
      draw();
      return carried;
    },
    key: (key: string) => { draw(); run<(e: unknown) => void>(attr("onKeyDown"), render())({ ...enterKey(input), key }); draw(); },
    /** Whether the page draws the box's Saved mark in this render: the page's own expression. */
    marked: () => run<boolean>(savedMark(box).attr("show")!, render()),
    /** The page's commit of this box, called as the wiring calls it. */
    commit: (value: string, atFocus: string, half = false) => {
      const scope = render() as Record<string, (...args: (string | boolean)[]) => void | false>;
      if (spec === HUB) return scope.commitDate(box.field, value, atFocus, half);
      return scope[spec === SHIPMENT ? "commitShipDate" : "commitInvoiceDate"](value, atFocus);
    },
    render,
    state: () => record, setRecord, setError, api, requests, patches, savedMarks,
    reads: () => requests.filter((r) => r.init === undefined),
    save, applyMutation, load, serial, patchDraft, inFlight: environment.inFlight as { current: Map<string, Promise<unknown>> },
    setDateEntry,
    /** A payload from the server, landed through the page's own `applyMutation`. */
    land: async (fresh: Rec) => { await applyMutation(async () => spec.answer(fresh)); draw(); },
    /** The one PATCH out, answered with the record as the server now holds it. */
    answerPatch: (fresh: Rec) => { patches().at(-1)!.resolve(spec.answer(fresh)); },
  };
}
type Mounted = ReturnType<typeof mount>;

/** Nothing of a save ran: no call of it, no queue entry, no registered write, no request, no
 *  request-settled signal, no rollback read and no Saved mark. */
function nothingSent(page: Mounted) {
  expect(page.save).not.toHaveBeenCalled();
  expect(page.serial).not.toHaveBeenCalled();
  expect(page.applyMutation).not.toHaveBeenCalled();
  expect(page.api).not.toHaveBeenCalled();
  expect(page.inFlight.current.size).toBe(0);
  expect(page.load).not.toHaveBeenCalled();
  expect(page.savedMarks.mark).not.toHaveBeenCalled();
}
/** The bodies of the PATCHes sent, oldest first. */
const bodies = (page: Mounted) => page.patches().map((r) => [r.url, r.init?.body]);
/** What the record holds for an empty box: the Target date's none is null, a required date's "". */
const emptied = (box: Box) => (box === TARGET ? null : "");
/** Every value a setter call left the record's field on, in call order. */
function fieldHistory(box: Box, page: Mounted, from: Rec): unknown[] {
  let record: Rec | null = { ...from };
  return (page.setRecord as Setter).mock.calls.map(([next]) => {
    record = typeof next === "function" ? (next as (cur: Rec | null) => Rec | null)(record) : (next as Rec | null);
    return record?.[box.field];
  });
}

describe.each(named(BOXES))("%s: typing", (_name, box) => {
  it("a change writes the page's record and sends nothing", async () => {
    const page = mount(box);
    page.focus(); page.type("2026-03-04");
    await settled();
    expect(page.state()?.[box.field]).toBe("2026-03-04");
    expect(page.shown()).toBe("2026-03-04");
    expect(page.patchDraft.mock.calls).toEqual([[{ [box.field]: "2026-03-04" }]]);
    nothingSent(page);
    expect(page.setError).not.toHaveBeenCalled();
  });

  // What a pick from the calendar hands the page, by the report's stand-in page: one change to a
  // whole date with the cursor still in the box. No test or flow makes a pick; this is those calls.
  it("one change to a whole date with the cursor still in the box saves nothing, and leaving saves it once", async () => {
    const page = mount(box);
    page.focus(); page.type("2026-06-09");
    await settled();
    nothingSent(page);
    page.blur();
    await settled();
    expect(bodies(page)).toEqual([[box.spec.url, JSON.stringify({ [box.field]: "2026-06-09" })]]);
  });

  it("an incomplete date is written as the box reports it, empty, and is never put back in the middle of the edit", async () => {
    const page = mount(box);
    page.focus(); page.halfType();
    await settled();
    expect(page.halfTyped()).toBe(true);
    // The record holds what the box reports, so React has nothing to write into the box and the
    // segments being typed are left alone.
    expect(page.state()?.[box.field]).toBe(emptied(box));
    expect(page.shown()).toBe("");
    nothingSent(page);
    expect(page.setError).not.toHaveBeenCalled();
  });

  it("the probe's keys (01/31 stored, month 02, then day 1, then 5): one save, of 02/15, sent when the box is left", async () => {
    const page = mount(box);
    page.focus();
    page.halfType(); // 02/31 is no date
    page.type("2026-02-01");
    page.type("2026-02-15");
    await settled();
    nothingSent(page);
    expect(page.setError).not.toHaveBeenCalled();
    // Three writes of the record while typing, each what the box reported, and none the stored date.
    expect(fieldHistory(box, page, box.spec.stored)).toEqual([emptied(box), "2026-02-01", "2026-02-15"]);
    page.blur();
    await settled();
    expect(page.save.mock.calls).toEqual([[{ [box.field]: "2026-02-15" }]]);
    expect(bodies(page)).toEqual([[box.spec.url, JSON.stringify({ [box.field]: "2026-02-15" })]]);
    page.answerPatch({ ...box.spec.stored, [box.field]: "2026-02-15" });
    await settled();
    expect(page.state()?.[box.field]).toBe("2026-02-15");
    expect(page.patches()).toHaveLength(1);
    expect(page.reads()).toHaveLength(0);
    expect(page.setError.mock.calls).toEqual([[null]]);
  });
});

describe.each(named(BOXES))("%s: the commit", (_name, box) => {
  it("leaving the box saves the date it holds, with one PATCH of that field, unedited", async () => {
    const page = mount(box);
    page.focus(); page.type("2026-03-04"); page.blur();
    await settled();
    expect(page.save.mock.calls).toEqual([[{ [box.field]: "2026-03-04" }]]);
    expect(bodies(page)).toEqual([[box.spec.url, JSON.stringify({ [box.field]: "2026-03-04" })]]);
    page.answerPatch({ ...box.spec.stored, [box.field]: "2026-03-04", other: "o1" });
    await settled();
    expect(page.state()).toEqual({ ...box.spec.stored, [box.field]: "2026-03-04", other: "o1" });
    expect(page.savedMarks.mark.mock.calls.map((call) => call.slice(0, 2))).toEqual([[box.field, "2026-03-04"]]);
  });

  it("Enter saves it the same way, and leaving the box afterwards sends nothing more", async () => {
    const page = mount(box);
    page.focus(); page.type("2026-03-04"); page.enter();
    await settled();
    expect(bodies(page)).toEqual([[box.spec.url, JSON.stringify({ [box.field]: "2026-03-04" })]]);
    page.answerPatch({ ...box.spec.stored, [box.field]: "2026-03-04" });
    await settled();
    page.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
    expect(page.save).toHaveBeenCalledOnce();
  });

  it("any other key commits nothing", async () => {
    const page = mount(box);
    page.focus(); page.type("2026-03-04");
    for (const key of ["Tab", "ArrowUp", "5", " ", "Escape"]) page.key(key);
    await settled();
    nothingSent(page);
  });

  it("a box left on the date it held when it took the cursor sends nothing, typed away and back included", async () => {
    const page = mount(box);
    page.focus(); page.blur();
    page.focus(); page.type("2026-03-04"); page.halfType(); page.type(String(box.spec.stored[box.field])); page.blur();
    page.focus(); page.type("2026-03-04"); page.type(String(box.spec.stored[box.field])); page.enter(); page.blur();
    await settled();
    nothingSent(page);
    expect(page.setError).not.toHaveBeenCalled();
    expect(page.state()).toEqual(box.spec.stored);
  });

  it("the Saved mark shows once the save has landed, goes when the box holds another date, and names the box", async () => {
    const page = mount(box);
    expect(page.marked()).toBe(false);
    page.focus(); page.type("2026-03-04");
    expect(page.marked()).toBe(false);
    page.blur();
    await settled();
    // Sent and not yet landed: no mark.
    expect(page.marked()).toBe(false);
    page.answerPatch({ ...box.spec.stored, [box.field]: "2026-03-04" });
    await settled();
    expect(page.marked()).toBe(true);
    page.focus(); page.type("2026-03-05");
    expect(page.marked()).toBe(false);
    page.type("2026-03-04");
    expect(page.marked()).toBe(true);
    expect(savedMark(box).attr("label")).toBe(box.label);
  });

  it("a save the server refuses is the page's header save's to report, as for its other boxes: the stored date is read back and the server's words go in the banner", async () => {
    const page = mount(box);
    page.focus(); page.type("2026-03-04"); page.blur();
    await settled();
    page.patches()[0].reject(new Error("The order is voided."));
    await settled();
    // The save's own rollback: one read of the record, applied through the guard.
    expect(page.load).toHaveBeenCalledOnce();
    expect(page.reads()).toHaveLength(1);
    page.reads()[0].resolve(box.spec.answer({ ...box.spec.stored, other: "o2" }));
    await settled();
    expect(page.state()).toEqual({ ...box.spec.stored, other: "o2" });
    expect(page.shown()).toBe(String(box.spec.stored[box.field]));
    expect(page.setError.mock.calls).toEqual([["The order is voided."]]);
    expect(page.savedMarks.mark).not.toHaveBeenCalled();
    expect(page.marked()).toBe(false);
  });

  it("a save refused after Enter, the cursor still in the box: the stored date comes back, and leaving sends nothing", async () => {
    const page = mount(box);
    page.focus(); page.type("2026-03-04"); page.enter();
    await settled();
    page.patches()[0].reject(new Error("The order is voided."));
    await settled();
    page.reads()[0].resolve(box.spec.answer(box.spec.stored));
    await settled();
    expect(page.shown()).toBe(String(box.spec.stored[box.field]));
    page.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
  });
});

describe.each(named(BOXES))("%s: a payload landing while the box has the cursor", (_name, box) => {
  it("keeps the date being typed, an incomplete one included, and lands everything else", async () => {
    const page = mount(box);
    page.focus(); page.type("2026-03-04");
    await page.land({ ...box.spec.stored, [box.field]: "2026-01-20", other: "o1" });
    expect(page.state()).toEqual({ ...box.spec.stored, [box.field]: "2026-03-04", other: "o1" });
    page.halfType();
    await page.land({ ...box.spec.stored, [box.field]: "2026-01-21", other: "o2" });
    expect(page.state()).toEqual({ ...box.spec.stored, [box.field]: emptied(box), other: "o2" });
    expect(page.shown()).toBe("");
    expect(page.halfTyped()).toBe(true);
    expect(page.api).not.toHaveBeenCalled();
  });

  it("a box with the cursor in it and nothing typed shows the date the payload brings, and leaving it sends nothing", async () => {
    const page = mount(box);
    page.focus();
    await page.land({ ...box.spec.stored, [box.field]: "2026-01-20", other: "o1" });
    expect(page.shown()).toBe("2026-01-20");
    page.blur();
    await settled();
    expect(page.save).not.toHaveBeenCalled();
    expect(page.api).not.toHaveBeenCalled();
    expect(page.state()).toEqual({ ...box.spec.stored, [box.field]: "2026-01-20", other: "o1" });
  });

  it("with no cursor in the box, a payload lands whole", async () => {
    const page = mount(box);
    page.focus(); page.blur();
    await page.land({ ...box.spec.stored, [box.field]: "2026-01-20", other: "o1" });
    expect(page.state()).toEqual({ ...box.spec.stored, [box.field]: "2026-01-20", other: "o1" });
  });
});

describe.each(named(REQUIRED))("%s: left empty", (_name, box) => {
  const stored = String(box.spec.stored[box.field]);

  it(`is refused at the commit as ${JSON.stringify(box.sentence)} in the page's banner: nothing is sent and the record is back on the stored date`, async () => {
    const page = mount(box);
    page.focus(); page.type("");
    expect(page.setError).not.toHaveBeenCalled();
    page.blur();
    await settled();
    expect(page.setError.mock.calls).toEqual([[box.sentence]]);
    nothingSent(page);
    expect(page.state()).toEqual(box.spec.stored);
    expect(page.shown()).toBe(stored);
  });

  it("a half-typed or impossible date left in the box (the browser's badInput) is refused in the same sentence and put back", async () => {
    const page = mount(box);
    page.focus(); page.type("2026-02-01"); page.halfType();
    expect(page.halfTyped()).toBe(true);
    page.blur();
    await settled();
    expect(page.setError.mock.calls).toEqual([[box.sentence]]);
    nothingSent(page);
    expect(page.state()).toEqual(box.spec.stored);
    // The box is drawn the stored date again: nothing of the half-typed date is left in it.
    expect(page.boxValue()).toBe(stored);
    expect(page.halfTyped()).toBe(false);
  });

  it("the same on Enter, the cursor kept: refused once, the session kept, and leaving sends nothing", async () => {
    const page = mount(box);
    page.focus(); page.halfType(); page.enter();
    expect(page.setError.mock.calls).toEqual([[box.sentence]]);
    expect(page.boxValue()).toBe(stored);
    page.blur();
    await settled();
    expect(page.setError.mock.calls).toEqual([[box.sentence]]);
    nothingSent(page);
    expect(page.state()).toEqual(box.spec.stored);
  });

  it("a half-typed commit answers false, as an emptied one does", () => {
    expect(mount(box).commit("", stored, true)).toBe(false);
  });

  it("the commit answers false, so a refused Enter keeps the guard's session: the box is back on a date it was given, and leaving it sends nothing and refuses nothing more", async () => {
    const page = mount(box);
    expect(page.commit("", stored)).toBe(false);
    page.setError.mockClear(); page.patchDraft.mockClear();
    page.focus(); page.type(""); page.enter();
    expect(page.setError.mock.calls).toEqual([[box.sentence]]);
    expect(page.state()).toEqual(box.spec.stored);
    page.blur();
    await settled();
    expect(page.setError.mock.calls).toEqual([[box.sentence]]);
    nothingSent(page);
    expect(page.state()).toEqual(box.spec.stored);
  });

  it("the date put back is the last one the box was given: a payload that landed while it was typed in", async () => {
    const page = mount(box);
    page.focus(); page.halfType();
    await page.land({ ...box.spec.stored, [box.field]: "2026-01-20", other: "o1" });
    page.applyMutation.mockClear();
    page.blur();
    await settled();
    expect(page.setError.mock.calls).toEqual([[box.sentence]]);
    expect(page.state()).toEqual({ ...box.spec.stored, [box.field]: "2026-01-20", other: "o1" });
    nothingSent(page);
  });

  it("a date typed after the refusal is saved, once", async () => {
    const page = mount(box);
    page.focus(); page.type(""); page.blur();
    page.focus(); page.type("2026-03-04"); page.blur();
    await settled();
    expect(bodies(page)).toEqual([[box.spec.url, JSON.stringify({ [box.field]: "2026-03-04" })]]);
  });

  it("a real date answers nothing, never false or a text, and is handed to the save unedited", () => {
    const page = mount(box);
    expect(page.commit("2026-03-04", stored)).toBeUndefined();
    expect(page.save.mock.calls).toEqual([[{ [box.field]: "2026-03-04" }]]);
    expect(page.setError).not.toHaveBeenCalled();
    expect(page.patchDraft).not.toHaveBeenCalled();
  });
});

describe("the saved order, Target date: it may be blank", () => {
  it("emptied and left, it is saved as none, with one PATCH of null, and reads Saved over the empty box", async () => {
    const page = mount(TARGET);
    page.focus(); page.type(""); page.blur();
    await settled();
    expect(page.save.mock.calls).toEqual([[{ targetDate: null }]]);
    expect(bodies(page)).toEqual([[HUB.url, JSON.stringify({ targetDate: null })]]);
    expect(page.setError).not.toHaveBeenCalled();
    page.answerPatch({ ...HUB.stored, targetDate: null });
    await settled();
    expect(page.state()?.targetDate).toBeNull();
    expect(page.shown()).toBe("");
    expect(page.marked()).toBe(true);
  });

  it("emptied on Enter the same, and the commit answers nothing", async () => {
    expect(mount(TARGET).commit("", "2026-01-31")).toBeUndefined();
    const page = mount(TARGET);
    page.focus(); page.type(""); page.enter();
    await settled();
    expect(page.save.mock.calls).toEqual([[{ targetDate: null }]]);
  });

  it("a blank Target date given a date saves it; left blank it sends nothing", async () => {
    const blank = { ...HUB.stored, targetDate: null };
    const untouched = mount(TARGET, blank);
    untouched.focus(); untouched.type(""); untouched.blur();
    await settled();
    nothingSent(untouched);
    const page = mount(TARGET, blank);
    expect(page.shown()).toBe("");
    page.focus(); page.type("2026-03-04"); page.blur();
    await settled();
    expect(bodies(page)).toEqual([[HUB.url, JSON.stringify({ targetDate: "2026-03-04" })]]);
  });

  it("typed through an impossible date and on to a real one, it is never cleared on the way: no PATCH of null", async () => {
    const page = mount(TARGET);
    page.focus(); page.halfType(); page.type("2026-02-01"); page.type("2026-02-15"); page.blur();
    await settled();
    expect(bodies(page)).toEqual([[HUB.url, JSON.stringify({ targetDate: "2026-02-15" })]]);
  });
});

describe("the saved order, Target date: a half-typed or impossible date is not a change (the owner's answer, 2026-11-29)", () => {
  it("left half-typed over a saved date: nothing is sent, no message shows, and the record and the box are back on the saved date", async () => {
    const page = mount(TARGET);
    page.focus(); page.halfType();
    expect(page.state()?.targetDate).toBeNull();
    page.blur();
    await settled();
    nothingSent(page);
    expect(page.setError).not.toHaveBeenCalled();
    expect(page.state()).toEqual(HUB.stored);
    expect(page.boxValue()).toBe("2026-01-31");
    expect(page.halfTyped()).toBe(false);
    expect(page.marked()).toBe(false);
  });

  it("the same on Enter, the cursor kept; the commit answers false, so leaving the box then sends nothing", async () => {
    expect(mount(TARGET).commit("", "2026-01-31", true)).toBe(false);
    const page = mount(TARGET);
    page.focus(); page.halfType(); page.enter();
    expect(page.state()).toEqual(HUB.stored);
    expect(page.boxValue()).toBe("2026-01-31");
    page.blur();
    await settled();
    nothingSent(page);
    expect(page.setError).not.toHaveBeenCalled();
  });

  it("a box emptied WHOLE is still a change: it saves none", async () => {
    const page = mount(TARGET);
    page.focus(); page.type("");
    expect(page.halfTyped()).toBe(false);
    page.blur();
    await settled();
    expect(bodies(page)).toEqual([[HUB.url, JSON.stringify({ targetDate: null })]]);
  });

  it("left half-typed over NO saved date: nothing is sent, and the parts the box still drew are dropped, so it shows none", async () => {
    const page = mount(TARGET, { ...HUB.stored, targetDate: null });
    page.focus(); page.halfType();
    expect(page.halfTyped()).toBe(true);
    page.blur();
    await settled();
    nothingSent(page);
    expect(page.setError).not.toHaveBeenCalled();
    expect(page.state()?.targetDate).toBeNull();
    expect(page.boxValue()).toBe("");
    expect(page.halfTyped()).toBe(false);
  });

  it("the Saved mark never sits beside a date that was not saved: after none was saved, a date half-typed into the box shows no mark while the cursor is in it, and the mark is true again once it is left", async () => {
    const page = mount(TARGET);
    // Clear the date and save none.
    page.focus(); page.type(""); page.blur();
    await settled();
    page.answerPatch({ ...HUB.stored, targetDate: null });
    await settled();
    expect(page.marked()).toBe(true); // an empty box, left, over a saved none
    // The cursor back in the box: it reads empty, and may be half-typed. The page cannot see which
    // (typing into an empty box fires no change), so it claims nothing.
    page.focus();
    expect(page.marked()).toBe(false);
    page.halfType();
    expect(page.state()?.targetDate).toBeNull();
    expect(page.marked()).toBe(false);
    // Left half-typed: the parts are dropped, the box shows none, and none is what is saved.
    page.blur();
    await settled();
    expect(page.halfTyped()).toBe(false);
    expect(page.boxValue()).toBe("");
    expect(page.marked()).toBe(true);
    expect(page.patches()).toHaveLength(1);
  });

  it("a whole date typed after a saved none shows no mark until it is saved", async () => {
    const page = mount(TARGET, { ...HUB.stored, targetDate: null });
    page.focus(); page.type("2026-03-04");
    expect(page.marked()).toBe(false);
    page.blur();
    await settled();
    page.answerPatch({ ...HUB.stored, targetDate: "2026-03-04" });
    await settled();
    expect(page.marked()).toBe(true);
  });
});

describe.each(named(BOXES))("%s: a focus event on the box while it already has the cursor", (_name, box) => {
  const stored = String(box.spec.stored[box.field]);

  it("a value set on the focused box, its focus fired again before the change: leaving saves that date, judged against the date from before", async () => {
    const page = mount(box);
    page.focus(); page.setWhole("2026-03-04"); page.blur();
    await settled();
    expect(page.save.mock.calls).toEqual([[{ [box.field]: "2026-03-04" }]]);
    expect(bodies(page)).toEqual([[box.spec.url, JSON.stringify({ [box.field]: "2026-03-04" })]]);
  });

  it("the same on Enter; and set back to the date the visit began with, nothing is sent", async () => {
    const page = mount(box);
    page.focus(); page.setWhole("2026-03-04"); page.enter();
    await settled();
    expect(bodies(page)).toEqual([[box.spec.url, JSON.stringify({ [box.field]: "2026-03-04" })]]);
    const back = mount(box);
    back.focus(); back.setWhole("2026-03-04"); back.setWhole(stored); back.blur();
    await settled();
    nothingSent(back);
  });

  it("an emptied required date after such a set is put back on the date the visit began with, never the one the second focus carried", async () => {
    const page = mount(box);
    page.focus(); page.setWhole("2026-03-04"); page.type(""); page.blur();
    await settled();
    if (box.sentence === null) {
      expect(bodies(page)).toEqual([[box.spec.url, JSON.stringify({ [box.field]: null })]]);
    } else {
      expect(page.setError.mock.calls).toEqual([[box.sentence]]);
      nothingSent(page);
      expect(page.state()).toEqual(box.spec.stored);
    }
  });

  it("a half-typed Enter, the box's focus fired again carrying the empty value its parts were dropped to, then a leave: nothing is sent and the box shows the date it was given", async () => {
    const page = mount(box);
    page.focus(); page.halfType();
    expect(page.enterThenFocus()).toBe("");
    expect(page.boxValue()).toBe(stored);
    page.setError.mockClear();
    page.blur();
    await settled();
    // Taken for a new visit, that focus would have recorded "" as the date the box was given, and
    // the stored date the box was then redrawn would have read as typed and been sent.
    nothingSent(page);
    expect(page.setError).not.toHaveBeenCalled();
    expect(page.state()).toEqual(box.spec.stored);
    expect(page.boxValue()).toBe(stored);
  });

  it("an Enter that saves, the box's focus fired again, then a leave: nothing more is sent", async () => {
    const page = mount(box);
    page.focus(); page.type("2026-03-04");
    expect(page.enterThenFocus()).toBe("2026-03-04");
    await settled();
    page.answerPatch({ ...box.spec.stored, [box.field]: "2026-03-04" });
    await settled();
    page.blur();
    await settled();
    // This holds with or without the visit rule: a focus taken for a new visit would record the
    // sent date, which is also what the guard's session after an accepted Enter holds. No single
    // line owns it; the hub's case below is the one the rule decides.
    expect(page.patches()).toHaveLength(1);
  });

  it("after the box is left, the next focus is a new visit: a box left unchanged then sends nothing", async () => {
    const page = mount(box);
    page.focus(); page.setWhole("2026-03-04"); page.blur();
    await settled();
    page.answerPatch({ ...box.spec.stored, [box.field]: "2026-03-04" });
    await settled();
    page.focus(); page.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
  });
});

describe.each(named(BOXES))("%s: left half-typed after an Enter that saved in the same visit", (_name, box) => {
  it("the record goes back to the date that Enter sent, never to the date the box held when it took the cursor", async () => {
    const page = mount(box);
    page.focus(); page.type("2026-03-04"); page.enter();
    await settled();
    page.answerPatch({ ...box.spec.stored, [box.field]: "2026-03-04" });
    await settled();
    page.halfType();
    page.setError.mockClear();
    page.blur();
    await settled();
    expect(page.state()?.[box.field]).toBe("2026-03-04");
    expect(page.boxValue()).toBe("2026-03-04");
    expect(page.patches()).toHaveLength(1);
    expect(page.setError.mock.calls).toEqual(box.sentence === null ? [] : [[box.sentence]]);
  });
});

describe.each(named(BOXES))("%s: a blur that is not a leave (the window loses focus while the box keeps the cursor)", (_name, box) => {
  const stored = String(box.spec.stored[box.field]);

  it("over a half-typed date it commits nothing and changes nothing: no save, no refusal, no put-back", async () => {
    const page = mount(box);
    page.focus(); page.halfType();
    page.setRecord.mockClear();
    page.blur(true);
    await settled();
    nothingSent(page);
    expect(page.setError).not.toHaveBeenCalled();
    expect(page.setRecord).not.toHaveBeenCalled();
    expect(page.state()?.[box.field]).toBe(emptied(box));
    expect(page.boxValue()).toBe("");
    expect(page.halfTyped()).toBe(true);
  });

  it("the edit goes on when the cursor comes back: the rest of the date typed and the box left is one save of that date", async () => {
    const page = mount(box);
    page.focus(); page.halfType(); page.blur(true); page.refocus();
    page.type("2026-02-01"); page.type("2026-02-15"); page.blur();
    await settled();
    expect(bodies(page)).toEqual([[box.spec.url, JSON.stringify({ [box.field]: "2026-02-15" })]]);
    expect(page.setError).not.toHaveBeenCalled();
  });

  it("the cursor coming back takes no new session: left half-typed afterwards, the box goes back to the date from before the edit, never to an empty one", async () => {
    const page = mount(box);
    page.focus(); page.halfType(); page.blur(true); page.refocus(); page.blur();
    await settled();
    nothingSent(page);
    expect(page.state()).toEqual(box.spec.stored);
    expect(page.boxValue()).toBe(stored);
    expect(page.setError.mock.calls).toEqual(box.sentence === null ? [] : [[box.sentence]]);
  });

  it("a payload landing while the window is away keeps the half-typed date, and the date put back afterwards is the payload's", async () => {
    const page = mount(box);
    page.focus(); page.halfType(); page.blur(true);
    await page.land({ ...box.spec.stored, [box.field]: "2026-01-20", other: "o1" });
    expect(page.state()).toEqual({ ...box.spec.stored, [box.field]: emptied(box), other: "o1" });
    expect(page.halfTyped()).toBe(true);
    page.applyMutation.mockClear();
    page.refocus(); page.blur();
    await settled();
    nothingSent(page);
    expect(page.state()).toEqual({ ...box.spec.stored, [box.field]: "2026-01-20", other: "o1" });
  });

  it("over a WHOLE date it commits as built, as the page's text boxes do on a window switch", async () => {
    const page = mount(box);
    page.focus(); page.type("2026-03-04"); page.blur(true);
    await settled();
    expect(bodies(page)).toEqual([[box.spec.url, JSON.stringify({ [box.field]: "2026-03-04" })]]);
  });

  it("over a box emptied whole it commits as built: a required date is refused, the Target date saves none", async () => {
    const page = mount(box);
    page.focus(); page.type(""); page.blur(true);
    await settled();
    if (box.sentence === null) {
      expect(bodies(page)).toEqual([[box.spec.url, JSON.stringify({ [box.field]: null })]]);
    } else {
      expect(page.setError.mock.calls).toEqual([[box.sentence]]);
      nothingSent(page);
      expect(page.state()).toEqual(box.spec.stored);
    }
  });
});

describe("the saved order: the Lines section is handed the stored Received date while its box is typed in", () => {
  const RECEIVED = BOXES[0];
  /** The `receivedDate` the page hands the Lines section in this render: the page's own expression. */
  const handed = (page: Mounted) => {
    const lines = jsxTags(`src/${HUB_FILE}`).filter((tag) => tag.name === "LinesSection");
    expect(lines).toHaveLength(1);
    return run<string>(lines[0].attr("receivedDate")!, page.render());
  };

  it("its quote reads are judged against the stored date (ruling 6): never an incomplete date, which they would read as today, nor one not yet saved", async () => {
    const page = mount(RECEIVED);
    expect(handed(page)).toBe("2026-01-31");
    page.focus();
    expect(handed(page)).toBe("2026-01-31");
    const seen: string[] = [];
    for (const text of ["", "2026-02-01", "2026-02-15"]) { page.type(text); seen.push(handed(page)); }
    expect(seen).toEqual(["2026-01-31", "2026-01-31", "2026-01-31"]);
    page.blur();
    // Left: the section follows the order again, which holds the date being saved, as it did
    // when the box saved on each change.
    expect(handed(page)).toBe("2026-02-15");
    await settled();
    page.answerPatch({ ...HUB.stored, receivedDate: "2026-02-15" });
    await settled();
    expect(handed(page)).toBe("2026-02-15");
  });

  it("a refused empty date hands it the stored date throughout, and a box left unchanged releases it", async () => {
    const page = mount(RECEIVED);
    page.focus(); page.type("");
    expect(handed(page)).toBe("2026-01-31");
    page.blur();
    expect(handed(page)).toBe("2026-01-31");
    expect(page.setDateEntry.mock.calls).toEqual([[{ field: "receivedDate", given: "2026-01-31" }], [null]]);
    // A box left with nothing typed runs no commit, and still releases the date held for the section.
    page.setDateEntry.mockClear();
    page.focus(); page.blur();
    expect(page.setDateEntry.mock.calls).toEqual([[{ field: "receivedDate", given: "2026-01-31" }], [null]]);
    await page.land({ ...HUB.stored, receivedDate: "2026-01-20" });
    expect(handed(page)).toBe("2026-01-20");
  });

  it("a blur that keeps the cursor in a half-typed box keeps the date held for the section, and the cursor coming back does not take the empty box for it", () => {
    const page = mount(RECEIVED);
    page.focus(); page.halfType(); page.blur(true);
    expect(handed(page)).toBe("2026-01-31");
    page.refocus();
    expect(handed(page)).toBe("2026-01-31");
    expect(page.setDateEntry.mock.calls).toEqual([[{ field: "receivedDate", given: "2026-01-31" }]]);
  });

  it("a second focus on the Received date box, carrying a value set meanwhile, does not move the date held for the section: it stays the one from the start of the visit", () => {
    const page = mount(RECEIVED);
    page.focus(); page.setWhole("2026-03-04");
    expect(handed(page)).toBe("2026-01-31");
    expect(page.setDateEntry.mock.calls).toEqual([[{ field: "receivedDate", given: "2026-01-31" }]]);
  });

  it("an Enter that saves, then a focus fired on the same box: the hub's record of the visit is still the date from its start, for each of its three boxes", async () => {
    for (const box of [BOXES[0], BOXES[1], BOXES[2]]) {
      const page = mount(box);
      page.focus(); page.type("2026-03-04");
      page.enterThenFocus();
      expect(page.setDateEntry.mock.calls, box.label).toEqual([[{ field: box.field, given: "2026-01-31" }]]);
      await settled();
      page.answerPatch({ ...HUB.stored, [box.field]: "2026-03-04" });
      await settled();
      page.blur();
      await settled();
      expect(page.setDateEntry.mock.calls, box.label).toEqual([[{ field: box.field, given: "2026-01-31" }], [null]]);
      expect(page.patches(), box.label).toHaveLength(1);
    }
    // And the Lines section goes on being handed the Received date from the start of the visit.
    const page = mount(RECEIVED);
    page.focus(); page.type("2026-03-04"); page.enterThenFocus();
    expect(handed(page)).toBe("2026-01-31");
  });

  it("the cursor in the Request date or the Target date hands the section the order's own Received date", () => {
    for (const box of [BOXES[1], BOXES[2]]) {
      const page = mount(box);
      page.focus(); page.type("2026-03-04");
      expect(handed(page), box.label).toBe("2026-01-31");
      page.enter(); page.blur();
      expect(handed(page), box.label).toBe("2026-01-31");
    }
  });
});

describe("the five boxes in the pages' source", () => {
  const wiringOf = (box: Box) => {
    const tag = dateInput(box);
    return ["onFocus", "onChange", "onBlur", "onKeyDown", "disabled", "title", "aria-label"].map((name) => tag.attr(name));
  };

  it("the saved order: each types through patchDraft, registers its focus, and commits by its field on blur and on Enter", () => {
    expect(wiringOf(BOXES[0])).toEqual([
      'noteDateFocus("receivedDate")', "(e) => patchDraft({ receivedDate: e.target.value })",
      '(e) => onBlurDate(e, "receivedDate")', '(e) => onEnterDate(e, "receivedDate")', "!editGate.allowed", "editGate.title", "Received date",
    ]);
    expect(wiringOf(BOXES[1])).toEqual([
      'noteDateFocus("requestDate")', "(e) => patchDraft({ requestDate: e.target.value })",
      '(e) => onBlurDate(e, "requestDate")', '(e) => onEnterDate(e, "requestDate")', "!editGate.allowed", "editGate.title", "Request date",
    ]);
    expect(wiringOf(BOXES[2])).toEqual([
      'noteDateFocus("targetDate")', "(e) => patchDraft({ targetDate: e.target.value || null })",
      '(e) => onBlurDate(e, "targetDate")', '(e) => onEnterDate(e, "targetDate")', "!editGate.allowed", "editGate.title", "Target date",
    ]);
  });

  it("the saved shipment and the invoice draft: each types through patchDraft, and registers and commits through the page's date wiring", () => {
    expect(wiringOf(BOXES[3])).toEqual([
      'noteDateFocus("shipDate")', "(e) => patchDraft({ shipDate: e.target.value })",
      '(e) => onBlurDate(e, "shipDate")', '(e) => onEnterDate(e, "shipDate")', "!editGate.allowed", "editGate.title", "Ship date",
    ]);
    expect(wiringOf(BOXES[4])).toEqual([
      'noteDateFocus("invoiceDate")', "(e) => patchDraft({ invoiceDate: e.target.value })",
      '(e) => onBlurDate(e, "invoiceDate")', '(e) => onEnterDate(e, "invoiceDate")', "!editGate.allowed", "editGate.title", "Invoice date",
    ]);
  });

  it.each([HUB, SHIPMENT, INVOICE])("$file: these are the page's only date inputs, and none saves from its onChange", (spec) => {
    const inputs = jsxTags(`src/${spec.file}`).filter((tag) => tag.name === "input" && tag.attr("type") === "date");
    expect(inputs.map((tag) => tag.attr("value"))).toEqual(BOXES.filter((box) => box.spec === spec).map((box) => box.value));
    for (const tag of inputs) {
      expect(tag.attr("onChange")).not.toMatch(/saveOrder|patchHeader|commit|changeDate|changeShipDate|changeInvoiceDate/);
      // A date box has no length limit and is not a held box.
      expect(tag.text).not.toMatch(/heldBoxAttributes|typeHeld|noteFocus\(/);
    }
  });

  it.each([HUB, SHIPMENT, INVOICE])("$file: the page's header save is called for a date from its commit alone", (spec) => {
    const source = parse(spec.file).getFullText();
    const commits = spec === HUB ? ["commitDate"] : [spec === SHIPMENT ? "commitShipDate" : "commitInvoiceDate"];
    const rest = commits.reduce((text, name) => text.replace(declared(spec.file, name), ""), source);
    expect(rest).not.toMatch(/\b(?:saveOrder|patchHeader)\(\s*\{\s*(?:receivedDate|requestDate|targetDate|shipDate|invoiceDate)\b/);
    // And nothing of the handlers that saved on each change is left.
    expect(source).not.toMatch(/\bchange(?:Ship|Invoice)?Date\b/);
  });

  it("each Saved mark reads the date its box shows, and sits in the label that holds the box", () => {
    expect(BOXES.map((box) => savedMark(box).attr("show"))).toEqual([
      'savedMarks.shows("receivedDate", order.receivedDate)',
      'savedMarks.shows("requestDate", order.requestDate)',
      'dateSavedShows(savedMarks.shows("targetDate", order.targetDate ?? ""), order.targetDate ?? "", dateEntry?.field === "targetDate")',
      'savedMarks.shows("shipDate", shipper.shipDate)',
      'savedMarks.shows("invoiceDate", invoice.invoiceDate)',
    ]);
    for (const box of BOXES) {
      const source = parse(box.spec.file);
      const labels = all(source, ts.isJsxElement).filter((el) => el.openingElement.tagName.getText(source) === "label"
        && el.getText(source).includes(`value={${box.value}}`) && el.getText(source).includes('type="date"'));
      expect(labels, box.label).toHaveLength(1);
      expect(labels[0].getText(source), box.label).toContain(`<SavedMark label="${box.label}"`);
      expect(labels[0].children.filter(ts.isJsxText).map((text) => text.text.trim()).join(""), box.label).toBe(box.label);
    }
  });

  it.each([HUB, SHIPMENT, INVOICE])("$file: the three functions its date boxes name are the page's date wiring and nothing else", (spec) => {
    const one = (name: string) => declared(spec.file, name).replace(/\s+/g, " ");
    // The focus is built in the render, so it is built from the half that reaches no save.
    expect(constantText(spec.file, "noteDateFocus")).toMatch(/^dateFocus<[^>]+>\(dateFocusWiring\)$/);
    expect(constantText(spec.file, "dateFocusWiring")).toContain("guard: editGuard, edits: dateEdits");
    expect(constantText(spec.file, "dateFocusWiring")).not.toMatch(/commit|saveOrder|patchHeader/);
    expect(one("onBlurDate")).toContain("{ dateWiring().onBlur(e, field); }");
    expect(one("onEnterDate")).toContain("{ dateWiring().onEnter(e, field); }");
    // The wiring is handed the guard, the page's record of a blur passed over, the document's
    // active element as it is when asked, and the page's commit.
    const source = parse(spec.file);
    const wiring = all(source, ts.isVariableDeclaration).filter((d) => ts.isIdentifier(d.name) && d.name.text === "dateWiring");
    expect(wiring).toHaveLength(1);
    const text = wiring[0].getText(source).replace(/\s+/g, " ");
    expect(text).toContain("guard: editGuard, edits: dateEdits, active: () => document.activeElement,");
    expect(text).not.toContain("dateFocusWiring");
    expect(parse(spec.file).getFullText()).toContain("const dateEdits = useDateEdits();");
  });

  it("the hub tells its one piece of state which date box has the cursor, at a focus that is a new visit and at a blur that is a leave", () => {
    const text = constantText(HUB_FILE, "dateWiring");
    expect(text).toContain("commit: commitDate,");
    expect(text).toContain("left: () => setDateEntry(null),");
    expect(constantText(HUB_FILE, "dateFocusWiring")).toContain("entered: (field: OrderDateBox, value: string) => setDateEntry({ field, given: value }),");
    const lines = jsxTags(`src/${HUB_FILE}`).filter((tag) => tag.name === "LinesSection");
    expect(lines[0].attr("receivedDate")).toBe('dateEntry?.field === "receivedDate" ? dateEntry.given : order.receivedDate');
  });
});
