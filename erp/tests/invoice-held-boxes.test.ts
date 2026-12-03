// Ruling 17, PR 7a, Task 3 (WORDING-TABLE.md rows T53, T54, T56 and T57): the invoice and credit
// page's PO number, Terms, Bill to and Ship to KEEP a text that is too long. Nothing is sent, the
// text stays in its box marked Not saved, the invoice the page holds goes on holding the stored
// value, and Finalize, Recalculate lines and Print each wait under a title of their own.
//
// It is the order hub's mechanism, unchanged (tests/order-hub-held-boxes.test.ts and
// tests/shipment-held-boxes.test.ts are the same method on those pages). What runs here is the
// page's own code. Each box's `onFocus`, `onChange`, `onBlur`, `onKeyDown` and `value` are read
// from the page's JSX and run as written; `heldHeader`, `headerHold`, `noteFocus`, `onBlurSave`,
// `onEnterSave`, `boxShows`, `patchDraft`, `patchHeader`, `serial`, `applyMutation`, `load` and the
// three gates are lifted from the page's source (tests/helpers/source-lift.ts says why); and under
// them run the real edit guard, the real hold (src/lib/held-boxes.ts over src/lib/held-texts.ts),
// the real mutation gate, write registry and drain. Only the network is a stand-in: `api` answers
// a promise the case settles by hand, so a payload lands exactly where the case says.
//
// A "render" here is the scope the handlers close over, rebuilt before every event from the state
// as it then stands: the invoice, and the overlay's snapshot. That is what React hands a handler.
//
// What it does not prove. No browser runs and nothing is drawn: the mark, Restore and the sentence
// are tests/held-mark.test.tsx, and what the screen does with them is the `money-decimal-entry`
// flow's invoice step. React's update queue is not run either: a state setter here applies at
// once. The server's half, that `updateInvoice` holds the same four limits and measures a text as
// sent, is tests/invoices.test.ts ("holds each header text to the limit its box states").
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { all, run } from "./helpers/source-lift";
import { jsxTags, type JsxTag } from "./helpers/jsx-source";
import { makeEditGuard } from "../src/lib/use-edit-guard";
import { heldBoxAttributes, heldBoxes, heldFocus, heldSentenceId, makeHeldStore, restoreHeld, typeHeld } from "../src/lib/held-boxes";
import { anyHeld, heldSentence, savedUnlessHeld, shownText } from "../src/lib/held-texts";
import { INVOICE_HEADER_TEXTS, type InvoiceHeaderText } from "../src/lib/money-boxes";
import { INVOICE_UNSAVED_TITLES, invoiceActionLabels, invoiceTabs } from "../src/lib/invoice-tabs";
import { makeMutationGate } from "../src/lib/use-latest";
import { drainOtherKeys, makeWriteSignals, reReadAfter } from "../src/lib/drain-queue";
import { ApiError, UnreadableAnswerError } from "../src/lib/fetcher";
import { recordSaved, savedShows, type SavedRecord } from "../src/lib/saved-mark";
import { clearUnsaved, markUnsaved, unsavedCount, unsavedLabels } from "../src/lib/unsaved-guard";
import { tabsWithUnsaved } from "../src/lib/record-tabs";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const PAGE = "app/invoicing/[id]/InvoiceDetail.tsx";
const PAGE_FILE = `src/${PAGE}`;

let parsedPage: ts.SourceFile | undefined;
function parse(): ts.SourceFile {
  parsedPage ??= ts.createSourceFile(PAGE, readFileSync(join(SRC, PAGE), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  return parsedPage;
}
/** The one function declaration named `name` in the page's file, run over `environment`. */
function fn<T>(name: string, environment: Record<string, unknown>): T {
  const source = parse();
  const found = all(source, ts.isFunctionDeclaration).filter((f) => f.name?.text === name);
  expect(found, `the page declares function ${name} once`).toHaveLength(1);
  return run<T>(found[0].getText(source), environment);
}
/** The one `const name = …` in the page's file, its initializer run over `environment`. */
function constant<T>(name: string, environment: Record<string, unknown>): T {
  const source = parse();
  const found = all(source, ts.isVariableDeclaration).filter((d) => ts.isIdentifier(d.name) && d.name.text === name && d.initializer);
  expect(found, `the page declares const ${name} once`).toHaveLength(1);
  return run<T>(found[0].initializer!.getText(source), environment);
}
/** The one `<input>` or `<textarea>` whose `onFocus` registers `key`. */
function boxTag(key: InvoiceHeaderText): JsxTag {
  const found = jsxTags(PAGE_FILE).filter((tag) => ["input", "textarea"].includes(tag.name) && tag.attr("onFocus") === `noteFocus("${key}")`);
  expect(found.map((tag) => tag.text), `the box whose onFocus is noteFocus("${key}")`).toHaveLength(1);
  return found[0];
}
const oneLine = (text: string | undefined) => text?.replace(/\s+/g, " ");
/** The HeldLine the page draws for box `key`. */
function heldLineTag(key: InvoiceHeaderText): JsxTag {
  const found = jsxTags(PAGE_FILE).filter((tag) => tag.name === "HeldLine" && tag.attr("id") === `heldSentenceId("${key}")`);
  expect(found, `the HeldLine of ${key}`).toHaveLength(1);
  return found[0];
}
/** The `onRestore` the page hands the box's HeldLine, as written. */
const restoreOf = (key: InvoiceHeaderText): string => heldLineTag(key).attr("onRestore")!;

type Invoice = {
  id: string; kind: "INVOICE" | "CREDIT"; status: "DRAFT" | "FINALIZED"; deletedAt: string | null;
  poNumber: string; termsName: string; billTo: string; shipTo: string; invoiceDate: string; other: string;
};
const STORED: Invoice = {
  id: "invoice-1", kind: "INVOICE", status: "DRAFT", deletedAt: null,
  poNumber: "PO-7", termsName: "Net 30", billTo: "Acme\n1 Main St", shipTo: "Acme Dock\n2 Side St", invoiceDate: "2026-11-22", other: "o0",
};
/** What a read and a write of the invoice both answer: the record, and its warnings. */
const answerOf = (invoice: Invoice) => ({ invoice, warnings: [] });
type Request = { url: string; init?: { method?: string; body?: string }; resolve: (answer: unknown) => void; reject: (error: unknown) => void };

/** Lets every promise the handlers left running settle. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const enterKey = (value: string) => ({ key: "Enter", currentTarget: { value }, preventDefault() {} });

function invoicePage(stored: Invoice = STORED) {
  const editGuard = makeEditGuard();
  const store = makeHeldStore();
  let invoice: Invoice | null = { ...stored };
  const setInvoice = vi.fn((next: Invoice | null | ((cur: Invoice | null) => Invoice | null)) => {
    invoice = typeof next === "function" ? next(invoice) : next;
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
  const mutations = makeMutationGate();
  const writes = makeWriteSignals();
  const recoverySource = { begin: () => ({ accept: async () => {}, unavailable: () => {} }) };
  const environment = {
    id: "invoice-1", editGuard, setInvoice, setError, api, savedMarks, mutations, writes, recoverySource,
    useCallback: <T>(callback: T) => callback, reReadAfter, drainOtherKeys,
    ApiError, UnreadableAnswerError, invalidateHistory: vi.fn(), setWarnings: vi.fn(),
    queue: { current: new Map<string, Promise<unknown>>() }, inFlight: { current: new Map<string, Promise<unknown>>() },
  };
  // The page's own reads and writes, each behind a spy that counts its calls.
  const applyMutation = vi.fn(constant<(thunk: () => Promise<unknown>) => Promise<void>>("applyMutation", environment));
  const load = vi.fn(constant<() => Promise<unknown>>("load", environment));
  const serial = vi.fn(fn<(key: string, send: () => Promise<boolean>) => Promise<boolean>>("serial", environment));
  const patchDraft = vi.fn(fn<(patch: Partial<Invoice>) => void>("patchDraft", environment));
  const patchHeader = vi.fn(fn<(patch: Partial<Invoice>) => Promise<boolean>>("patchHeader", { ...environment, applyMutation, load, serial }));

  /** One render's scope: what the handlers of that render close over. */
  const render = () => {
    const base = {
      editGuard, holds: { store, held: store.get() }, invoice, patchDraft, patchHeader, savedMarks,
      heldBoxes, heldFocus, typeHeld, restoreHeld, shownText, heldSentence, savedUnlessHeld, heldBoxAttributes, heldSentenceId,
      INVOICE_HEADER_TEXTS,
    };
    const wiring = { ...base, heldHeader: constant<object>("heldHeader", base) };
    const withHold = { ...wiring, headerHold: constant<() => object>("headerHold", wiring) };
    return {
      ...withHold,
      noteFocus: constant("noteFocus", withHold),
      onBlurSave: fn("onBlurSave", withHold),
      onEnterSave: fn("onEnterSave", withHold),
      boxShows: constant("boxShows", withHold),
    };
  };
  function box(key: InvoiceHeaderText) {
    const tag = boxTag(key);
    const attr = (name: string): string => {
      const text = tag.attr(name);
      expect(text, `${key}: an ${name}`).toBeDefined();
      return text!;
    };
    const shown = () => run<string>(attr("value"), render());
    return {
      shown,
      focus: () => run<(e: unknown) => void>(attr("onFocus"), render())({ target: { value: shown() } }),
      type: (text: string) => run<(e: unknown) => void>(attr("onChange"), render())({ target: { value: text } }),
      blur: () => run<(e: unknown) => void>(attr("onBlur"), render())({ target: { value: shown() } }),
      enter: () => run<(e: unknown) => void>(attr("onKeyDown"), render())(enterKey(shown())),
      restore: () => run<() => void>(restoreOf(key), render())(),
      /** The held text, or undefined for a box that is not held. */
      held: () => store.get().get(key),
      /** The sentence the page hands the box's HeldLine in this render: the page's own expression. */
      sentence: () => run<string | null>(heldLineTag(key).attr("sentence")!, render()),
      /** The name the page hands the box's HeldLine to register under. */
      registersAs: () => run<string>(heldLineTag(key).attr("label")!, render()),
      /** What the page spreads onto the box in this render: the box's own `{...}` expression, read
       *  from its JSX and run. */
      attributes: () => {
        const spread = tag.text.match(/\{\.\.\.([^{}]+)\}/);
        expect(spread, `${key}: the spread on the box`).not.toBeNull();
        return run<Record<string, unknown>>(spread![1], render());
      },
    };
  }
  /** The requests sent, oldest first, by kind. */
  const patches = () => requests.filter((r) => r.init?.method === "PATCH");
  const reads = () => requests.filter((r) => r.init === undefined);
  return {
    box, store, state: () => invoice, setInvoice, setError, api, requests, patches, reads, savedMarks,
    patchHeader, applyMutation, load, serial, patchDraft, inFlight: environment.inFlight,
    /** A payload from the server, landed through the page's own `applyMutation`. */
    land: (fresh: Invoice) => applyMutation(async () => answerOf(fresh)),
  };
}
type Page = ReturnType<typeof invoicePage>;

/** Nothing of a save ran: no call of it, no queue entry, no registered write, no request, no
 *  request-settled signal, no rollback read, no banner line and no Saved mark. */
function nothingSent(page: Page) {
  expect(page.patchHeader).not.toHaveBeenCalled();
  expect(page.serial).not.toHaveBeenCalled();
  expect(page.applyMutation).not.toHaveBeenCalled();
  expect(page.api).not.toHaveBeenCalled();
  expect(page.inFlight.current.size).toBe(0);
  expect(page.load).not.toHaveBeenCalled();
  expect(page.setError).not.toHaveBeenCalled();
  expect(page.savedMarks.mark).not.toHaveBeenCalled();
}

/** The four boxes: the field each PATCHes, its limit, and its sentence, a literal copied from
 *  WORDING-TABLE.md (T53, T54, T56, T57). Each registers under its own visible label. */
const BOXES: { row: string; key: InvoiceHeaderText; max: number; sentence: string; label: string; tag: "input" | "textarea" }[] = [
  { row: "T53", key: "poNumber", max: 200, sentence: "PO number must be at most 200 characters.", label: "PO number", tag: "input" },
  { row: "T54", key: "termsName", max: 200, sentence: "Terms must be at most 200 characters.", label: "Terms", tag: "input" },
  { row: "T56", key: "billTo", max: 4000, sentence: "Bill to must be at most 4,000 characters.", label: "Bill to", tag: "textarea" },
  { row: "T57", key: "shipTo", max: 4000, sentence: "Ship to must be at most 4,000 characters.", label: "Ship to", tag: "textarea" },
];
const INPUTS = BOXES.filter((box) => box.tag === "input");
const LONG_TERMS = "T".repeat(201);
const TERMS_SENTENCE = "Terms must be at most 200 characters.";

afterEach(() => { for (const key of ["held-test-a", "held-test-b"]) clearUnsaved(key); });

describe.each(BOXES)("$row: the invoice's $label, a text past $max characters", ({ key, max, sentence }) => {
  const tooLong = "x".repeat(max + 1);

  it(`is held under ${JSON.stringify(sentence)}: nothing is sent, the box keeps the text, and the invoice is put back to the stored value`, async () => {
    const page = invoicePage(); const box = page.box(key);
    box.focus(); box.type(tooLong);
    // While it is typed the text is in the invoice, as every header box's is.
    expect(page.state()?.[key]).toBe(tooLong);
    box.blur();
    await settled();
    nothingSent(page);
    expect(box.held()).toBe(tooLong);
    expect(box.sentence()).toBe(sentence);
    expect(box.shown()).toBe(tooLong);
    expect(page.state()).toEqual(STORED);
    // The box is marked invalid and names its sentence, and only while it is held.
    expect(box.attributes()).toEqual({ "aria-invalid": true, "aria-describedby": `held-${key}` });
    box.restore();
    expect(box.attributes()).toEqual({});
  });

  it("a text exactly at the limit is saved as before, through patchHeader once, and is not held", async () => {
    const page = invoicePage(); const box = page.box(key);
    const atLimit = "x".repeat(max);
    box.focus(); box.type(atLimit); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(page.patchHeader.mock.calls).toEqual([[{ [key]: atLimit }]]);
    expect(page.patches().map((r) => [r.url, r.init?.body])).toEqual([["/api/invoices/invoice-1", JSON.stringify({ [key]: atLimit })]]);
    page.patches()[0].resolve(answerOf({ ...STORED, [key]: atLimit }));
    await settled();
    expect(page.state()?.[key]).toBe(atLimit);
    expect(page.savedMarks.mark.mock.calls).toEqual([[key, atLimit]]);
    expect(page.setError.mock.calls).toEqual([[null]]);
  });

  it("the text is measured as typed: spaces count, as the server's schema counts them", async () => {
    const page = invoicePage(); const box = page.box(key);
    const padded = `${"x".repeat(max)} `;
    box.focus(); box.type(padded); box.blur();
    await settled();
    nothingSent(page);
    expect(box.held()).toBe(padded);
    expect(box.sentence()).toBe(sentence);
  });

  it("registers with the guard under its own field: a text typed into it survives a payload that lands beside the keystrokes", async () => {
    const page = invoicePage(); const box = page.box(key);
    box.focus(); box.type("typed");
    await page.land({ ...STORED, other: "o1" });
    // The payload landed everywhere but under the cursor.
    expect(page.state()).toEqual({ ...STORED, [key]: "typed", other: "o1" });
    expect(box.shown()).toBe("typed");
  });

  it("typed back to the stored value it is released and nothing is sent; Restore does the same", async () => {
    const page = invoicePage(); const box = page.box(key);
    box.focus(); box.type(tooLong); box.blur();
    box.focus(); box.type(STORED[key]); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(box.shown()).toBe(STORED[key]);
    nothingSent(page);
    box.focus(); box.type(tooLong); box.blur();
    expect(box.held()).toBe(tooLong);
    box.restore();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(box.shown()).toBe(STORED[key]);
    expect(page.state()).toEqual(STORED);
    nothingSent(page);
  });
});

describe("a held box, visited again", () => {
  /** A page whose Terms box already holds a text too long, the cursor elsewhere, with the two
   *  record spies cleared: what the cases below count is what happens after the hold. */
  function heldTerms(stored: Invoice = STORED) {
    const page = invoicePage(stored); const terms = page.box("termsName");
    terms.focus(); terms.type(LONG_TERMS); terms.blur();
    expect(terms.held()).toBe(LONG_TERMS);
    for (const spy of [page.setInvoice, page.patchDraft]) spy.mockClear();
    return { page, terms };
  }

  it("a second refusal keeps it held with the text now in the box, and writes nothing into the invoice", async () => {
    const { page, terms } = heldTerms();
    const longer = `${LONG_TERMS}-more`;
    terms.focus(); terms.type(longer);
    // Typing into a held box writes the overlay, never the invoice.
    expect(page.patchDraft).not.toHaveBeenCalled();
    expect(page.state()).toEqual(STORED);
    terms.blur();
    await settled();
    expect(terms.held()).toBe(longer);
    expect(terms.sentence()).toBe(TERMS_SENTENCE);
    expect(terms.shown()).toBe(longer);
    // Not one write of the invoice across the whole second visit: not the typed text, and not a
    // second put-back either (the commit's at-focus argument is not what decides it).
    expect(page.setInvoice).not.toHaveBeenCalled();
    expect(page.state()).toEqual(STORED);
    nothingSent(page);
  });

  it("tabbing through it sends nothing, keeps the text and its mark, and changes nothing at all", async () => {
    const { page, terms } = heldTerms();
    const before = page.store.get();
    terms.focus(); terms.blur();
    await settled();
    expect(page.store.get()).toBe(before);
    expect(terms.shown()).toBe(LONG_TERMS);
    expect(page.setInvoice).not.toHaveBeenCalled();
    nothingSent(page);
    // And Enter over the unchanged text is the same.
    terms.focus(); terms.enter();
    await settled();
    expect(page.store.get()).toBe(before);
    nothingSent(page);
  });

  it("a payload that lands while the cursor is in it lands whole: the invoice takes the new stored value and the box keeps its text", async () => {
    const { page, terms } = heldTerms();
    terms.focus(); terms.type(`${LONG_TERMS}!`);
    await page.land({ ...STORED, termsName: "Net 45", other: "o1" });
    expect(page.state()).toEqual({ ...STORED, termsName: "Net 45", other: "o1" });
    expect(terms.shown()).toBe(`${LONG_TERMS}!`);
    // A second payload still lands whole: the guard learned the first one's value.
    await page.land({ ...STORED, termsName: "Net 60", other: "o2" });
    expect(page.state()).toEqual({ ...STORED, termsName: "Net 60", other: "o2" });
    expect(terms.shown()).toBe(`${LONG_TERMS}!`);
    terms.blur();
    await settled();
    expect(terms.held()).toBe(`${LONG_TERMS}!`);
    expect(page.state()?.termsName).toBe("Net 60");
    expect(page.patchHeader).not.toHaveBeenCalled();
  });

  it("a payload that lands while the cursor is elsewhere takes the invoice and leaves the held text", async () => {
    const { page, terms } = heldTerms();
    await page.land({ ...STORED, termsName: "Net 45", other: "o1" });
    expect(page.state()).toEqual({ ...STORED, termsName: "Net 45", other: "o1" });
    expect(terms.shown()).toBe(LONG_TERMS);
    expect(terms.sentence()).toBe(TERMS_SENTENCE);
  });

  it("a sibling box's save lands under it: the sibling is stored, and the held text is still in its box", async () => {
    const { page, terms } = heldTerms();
    const po = page.box("poNumber");
    po.focus(); po.type("PO-8"); po.blur();
    await settled();
    expect(page.patches().map((r) => r.init?.body)).toEqual([JSON.stringify({ poNumber: "PO-8" })]);
    page.patches()[0].resolve(answerOf({ ...STORED, poNumber: "PO-8" }));
    await settled();
    expect(page.state()).toEqual({ ...STORED, poNumber: "PO-8" });
    expect(terms.shown()).toBe(LONG_TERMS);
    expect(po.held()).toBeUndefined();
  });

  it("typed back to the stored value and Enter pressed, it is released; leaving the box then sends nothing", async () => {
    const { page, terms } = heldTerms();
    terms.focus(); terms.type("Net 30"); terms.enter();
    expect(terms.held()).toBeUndefined();
    terms.blur();
    await settled();
    nothingSent(page);
    expect(page.setInvoice).not.toHaveBeenCalled();
    expect(page.state()).toEqual(STORED);
  });

  it("the stored value it is compared with is the one the invoice holds now, after a payload changed it", async () => {
    const { page, terms } = heldTerms();
    terms.focus();
    await page.land({ ...STORED, termsName: "Net 45" });
    // The value stored NOW, typed back: released, nothing sent.
    terms.type("Net 45"); terms.blur();
    await settled();
    expect(terms.held()).toBeUndefined();
    expect(page.patchHeader).not.toHaveBeenCalled();
  });

  it("a text that reads as an OLDER stored value is a change: it is released and saved once, by a blur and by Enter alike", async () => {
    for (const commit of ["blur", "enter"] as const) {
      const { page, terms } = heldTerms();
      terms.focus();
      await page.land({ ...STORED, termsName: "Net 45" });
      page.applyMutation.mockClear();
      // "Net 30" was the stored value when the box took the cursor; the invoice holds "Net 45" now.
      terms.type("Net 30"); terms[commit]();
      await settled();
      expect(terms.held()).toBeUndefined();
      expect(page.patchHeader.mock.calls).toEqual([[{ termsName: "Net 30" }]]);
      expect(page.patches().map((r) => r.init?.body)).toEqual([JSON.stringify({ termsName: "Net 30" })]);
    }
  });

  it("shortened to a text that fits, it is released and saved once through the page's own patchHeader", async () => {
    const { page, terms } = heldTerms();
    terms.focus(); terms.type("Net 45"); terms.blur();
    // Released and handed to the save in the blur's own run; the queue sends it a tick later.
    expect(terms.held()).toBeUndefined();
    expect(page.patchHeader.mock.calls).toEqual([[{ termsName: "Net 45" }]]);
    await settled();
    expect(page.serial).toHaveBeenCalledOnce();
    expect(page.applyMutation).toHaveBeenCalledOnce();
    expect(page.patches().map((r) => [r.url, r.init?.method, r.init?.body]))
      .toEqual([["/api/invoices/invoice-1", "PATCH", JSON.stringify({ termsName: "Net 45" })]]);
    // The save's own optimistic write shows the text while the request is out.
    expect(terms.shown()).toBe("Net 45");
    page.patches()[0].resolve(answerOf({ ...STORED, termsName: "Net 45" }));
    await settled();
    expect(page.state()).toEqual({ ...STORED, termsName: "Net 45" });
    expect(page.savedMarks.mark.mock.calls).toEqual([["termsName", "Net 45"]]);
    expect(page.setError.mock.calls).toEqual([[null]]);
  });

  it("shortened and saved by Enter, with the cursor kept: typing on while the save is out survives its answer, and the blur saves once more", async () => {
    const { page, terms } = heldTerms();
    terms.focus(); terms.type("Net 45"); terms.enter();
    expect(terms.held()).toBeUndefined();
    expect(page.patchHeader.mock.calls).toEqual([[{ termsName: "Net 45" }]]);
    await settled();
    terms.type("Net 45b");
    page.patches()[0].resolve(answerOf({ ...STORED, termsName: "Net 45", other: "o1" }));
    await settled();
    // The answer landed everywhere but under the cursor.
    expect(page.state()).toEqual({ ...STORED, termsName: "Net 45b", other: "o1" });
    terms.blur();
    expect(page.patchHeader.mock.calls).toEqual([[{ termsName: "Net 45" }], [{ termsName: "Net 45b" }]]);
  });

  it("an emptied box is a text that fits: released and saved as a blank, as blank Terms always were", async () => {
    const { page, terms } = heldTerms();
    terms.focus(); terms.type("");
    expect(terms.shown()).toBe("");
    terms.blur();
    expect(terms.held()).toBeUndefined();
    expect(page.patchHeader.mock.calls).toEqual([[{ termsName: "" }]]);
  });
});

describe("Restore", () => {
  function heldTerms() {
    const page = invoicePage(); const terms = page.box("termsName");
    terms.focus(); terms.type(LONG_TERMS); terms.blur();
    for (const spy of [page.setInvoice, page.patchDraft]) spy.mockClear();
    return { page, terms };
  }

  it("puts the stored value back in the box and sends nothing", async () => {
    const { page, terms } = heldTerms();
    terms.restore();
    await settled();
    expect(terms.held()).toBeUndefined();
    expect(page.store.get().size).toBe(0);
    expect(terms.shown()).toBe("Net 30");
    expect(page.setInvoice).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("takes only its own box's text", () => {
    const { page, terms } = heldTerms();
    const billTo = page.box("billTo");
    billTo.focus(); billTo.type("b".repeat(4001)); billTo.blur();
    terms.restore();
    expect(terms.held()).toBeUndefined();
    expect(billTo.sentence()).toBe("Bill to must be at most 4,000 characters.");
    expect(terms.sentence()).toBeNull();
  });

  it("with the cursor in the box (its pointer-down keeps it there), leaving the box afterwards sends nothing", async () => {
    const { page, terms } = heldTerms();
    terms.focus(); terms.type(`${LONG_TERMS}!`);
    terms.restore();
    expect(terms.shown()).toBe("Net 30");
    terms.blur();
    await settled();
    nothingSent(page);
    expect(page.state()).toEqual(STORED);
    // And Enter there is nothing either.
    terms.focus(); terms.enter();
    await settled();
    nothingSent(page);
  });

  it("with the cursor in the box, typing on goes to the invoice again: a payload beside it keeps the keystrokes, and the blur saves once", async () => {
    const { page, terms } = heldTerms();
    terms.focus();
    terms.restore();
    terms.type("Net 45");
    expect(page.state()?.termsName).toBe("Net 45");
    await page.land({ ...STORED, other: "o1" });
    expect(page.state()).toEqual({ ...STORED, termsName: "Net 45", other: "o1" });
    page.applyMutation.mockClear();
    terms.blur();
    await settled();
    expect(page.patchHeader.mock.calls).toEqual([[{ termsName: "Net 45" }]]);
    expect(page.applyMutation).toHaveBeenCalledOnce();
  });
});

describe("a refused Enter (the two single-line boxes; Bill to and Ship to take no Enter)", () => {
  it.each(INPUTS)("$label: holds the text with the cursor still in the box; typing on writes the overlay, and Enter tries the text again", async ({ key, max }) => {
    const tooLong = "x".repeat(max + 1);
    const page = invoicePage(); const box = page.box(key);
    box.focus(); box.type(tooLong); box.enter();
    expect(box.held()).toBe(tooLong);
    expect(page.state()).toEqual(STORED);
    page.setInvoice.mockClear();
    box.type(`${tooLong}!`);
    expect(page.setInvoice).not.toHaveBeenCalled();
    expect(box.shown()).toBe(`${tooLong}!`);
    box.enter();
    expect(box.held()).toBe(`${tooLong}!`);
    box.blur();
    await settled();
    expect(box.held()).toBe(`${tooLong}!`);
    expect(page.setInvoice).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("then shortened and Enter pressed: one save of the short text, and the blur after it sends nothing more", async () => {
    const page = invoicePage(); const terms = page.box("termsName");
    terms.focus(); terms.type(LONG_TERMS); terms.enter();
    terms.type("Net 45"); terms.enter();
    expect(terms.held()).toBeUndefined();
    expect(page.patchHeader.mock.calls).toEqual([[{ termsName: "Net 45" }]]);
    await settled();
    page.patches()[0].resolve(answerOf({ ...STORED, termsName: "Net 45" }));
    await settled();
    terms.blur();
    await settled();
    expect(page.patchHeader).toHaveBeenCalledOnce();
    expect(page.state()).toEqual({ ...STORED, termsName: "Net 45" });
  });

  it("then typed on, still too long, and the box left: held with the text now in it, and nothing sent", async () => {
    const page = invoicePage(); const po = page.box("poNumber");
    po.focus(); po.type("P".repeat(201)); po.enter();
    po.type("P".repeat(240)); po.blur();
    await settled();
    expect(po.held()).toBe("P".repeat(240));
    expect(po.sentence()).toBe("PO number must be at most 200 characters.");
    expect(page.state()).toEqual(STORED);
    nothingSent(page);
  });

  it("a payload that lands under the held text after it still lands whole", async () => {
    const page = invoicePage(); const terms = page.box("termsName");
    terms.focus(); terms.type(LONG_TERMS); terms.enter();
    await page.land({ ...STORED, termsName: "Net 45", other: "o1" });
    expect(page.state()).toEqual({ ...STORED, termsName: "Net 45", other: "o1" });
    expect(terms.shown()).toBe(LONG_TERMS);
  });

  it("over a save still out: when that save then fails, its rollback read lands in the invoice under the held text", async () => {
    // Enter saves "Net 45" and the request is still out. A text too long is typed and Enter is
    // refused: the invoice is put back to "Net 45", the newest value the box was given. The save
    // then fails and the rollback read brings "Net 30". The invoice must end at "Net 30": were the
    // refused Enter to leave the guard on the session it opened for the commit, the put-back
    // "Net 45" would read as typed text and be kept over the read.
    const page = invoicePage(); const terms = page.box("termsName");
    terms.focus(); terms.type("Net 45"); terms.enter();
    await settled();
    expect(page.patches()).toHaveLength(1);
    terms.type(LONG_TERMS); terms.enter();
    expect(terms.held()).toBe(LONG_TERMS);
    expect(page.state()?.termsName).toBe("Net 45");
    page.patches()[0].reject(new ApiError("Invoice #1001 is finalized and locked — unlock it before editing", 400));
    await settled();
    expect(page.reads()).toHaveLength(1);
    page.reads()[0].resolve(answerOf(STORED));
    await settled();
    expect(page.state()?.termsName).toBe("Net 30");
    expect(page.setError.mock.calls).toEqual([["Invoice #1001 is finalized and locked — unlock it before editing"]]);
    // The refusal was the save's own; the held text is still in its box.
    expect(terms.shown()).toBe(LONG_TERMS);
  });
});

describe("every other refusal of these boxes is patchHeader's, as before", () => {
  it("a text that fits and the server refuses: sent, rolled back by the save's own read, and said in the banner; nothing is held", async () => {
    const page = invoicePage(); const terms = page.box("termsName");
    terms.focus(); terms.type("Net 45"); terms.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
    page.patches()[0].reject(new ApiError("Invoice not found", 404));
    await settled();
    expect(page.load).toHaveBeenCalledOnce();
    page.reads()[0].resolve(answerOf(STORED));
    await settled();
    expect(page.setError.mock.calls).toEqual([["Invoice not found"]]);
    expect(terms.held()).toBeUndefined();
    expect(page.store.get().size).toBe(0);
    expect(page.state()).toEqual(STORED);
    expect(terms.shown()).toBe("Net 30");
    expect(page.savedMarks.mark).not.toHaveBeenCalled();
  });

  it("a box the operator did not change sends nothing and is never held, whatever it stores", async () => {
    // A stored value past the limit (older data) is never refused: the box was not touched.
    const page = invoicePage({ ...STORED, termsName: LONG_TERMS }); const terms = page.box("termsName");
    terms.focus(); terms.blur();
    terms.focus(); terms.enter();
    await settled();
    expect(terms.held()).toBeUndefined();
    nothingSent(page);
  });

  it("patchHeader, its catch and its rollback read are the page's own, as they were: the hold calls it and adds nothing to it", () => {
    const source = parse();
    const text = all(source, ts.isFunctionDeclaration).find((f) => f.name?.text === "patchHeader")!.getText(source);
    expect(text).not.toMatch(/held|Held|holds/);
    expect(text).toContain("await drainOtherKeys(inFlight.current, key);\n        await load().catch(() => {});\n        setError((e as Error).message);\n        return false;");
    // The four boxes reach it through the hold's `save`; the Invoice date keeps its own commit.
    const page = readFileSync(join(SRC, PAGE), "utf8");
    expect(page).toContain("save: (key, text) => void patchHeader({ [key]: text }),");
    expect(page.match(/\bpatchHeader\(/g)).toHaveLength(3); // its declaration, the hold's save, and commitInvoiceDate
    const date = all(source, ts.isFunctionDeclaration).find((f) => f.name?.text === "commitInvoiceDate")!.getText(source);
    expect(date).not.toMatch(/held|Held|holds/);
    expect(date).toContain("void patchHeader({ invoiceDate: value });");
  });
});

describe("a box that is read-only", () => {
  it.each(BOXES)("$label: is read-only whenever the page's edit gate is closed, so a finalized, discarded or view-only invoice cannot type a text into it", ({ key }) => {
    expect(boxTag(key).attr("readOnly")).toBe("!editGate.allowed");
    expect(boxTag(key).attr("title")).toBe("editGate.title");
  });

  it.each(BOXES)("$label: its Restore takes no gate, so a text held before the page became read-only can still be restored", ({ key }) => {
    const source = parse();
    const line = all(source, ts.isJsxSelfClosingElement).find((el) => el.tagName.getText(source) === "HeldLine"
      && el.getText(source).includes(`heldSentenceId("${key}")`))!;
    const names = line.attributes.properties.map((p) => (ts.isJsxAttribute(p) ? p.name.getText(source) : "spread"));
    expect(names).toEqual(["id", "label", "sentence", "onRestore"]);
    expect(line.getText(source)).not.toMatch(/editGate|disabled|finalized|discarded/);
    // And nothing the line is drawn inside is conditional on a gate: its parent is the box's <div>.
    expect(ts.isJsxElement(line.parent) && line.parent.openingElement.tagName.getText(source)).toBe("div");
  });

  it.each([
    ["finalized (a Finalize whose request was out when the box was left, or one made elsewhere)", { status: "FINALIZED" as const }],
    ["discarded (Discard asks nothing about unsaved work)", { deletedAt: "2026-11-28T00:00:00.000Z" }],
  ])("held, then the invoice is %s and that payload lands: the text and its sentence stay, leaving the box sends nothing, and Restore still clears it", async (_how, locked) => {
    const page = invoicePage(); const terms = page.box("termsName");
    terms.focus(); terms.type(LONG_TERMS); terms.blur();
    await page.land({ ...STORED, ...locked });
    expect(page.state()).toEqual({ ...STORED, ...locked });
    expect(terms.shown()).toBe(LONG_TERMS);
    expect(terms.sentence()).toBe(TERMS_SENTENCE);
    page.applyMutation.mockClear();
    // A read-only box cannot be typed into; a visit to it commits the text it shows, still too long.
    terms.focus(); terms.blur();
    terms.focus(); terms.enter();
    await settled();
    expect(terms.held()).toBe(LONG_TERMS);
    nothingSent(page);
    terms.restore();
    expect(terms.held()).toBeUndefined();
    expect(terms.shown()).toBe("Net 30");
    nothingSent(page);
  });

  it("the header boxes are not closed while Finalize's request is out, which is how a box can be held on an invoice that then finalizes", () => {
    // `editGate` reads the permission and the invoice's status alone; the page's busy hold is kept
    // out of it (the comment at `busyRef` says why), so a box can be left over a long text while
    // Finalize is out. The case above is what the page does when that Finalize then lands.
    const source = parse();
    const editGate = all(source, ts.isVariableDeclaration).filter((d) => ts.isIdentifier(d.name) && d.name.text === "editGate");
    expect(editGate.map((d) => d.initializer!.getText(source))).toEqual(['statusLocked(gate(perms, "invoicing.edit"), finalized, discarded)']);
  });
});

describe("what else on the page reads these fields while a box is held", () => {
  it("nothing but the four boxes and the two Saved marks reads the shown text", () => {
    const text = readFileSync(join(SRC, PAGE), "utf8");
    // Four `value`s, and two Saved marks: the Bill to and Ship to textareas never had one.
    expect(text.match(/\bboxShows\("/g)).toHaveLength(6);
    expect(jsxTags(PAGE_FILE).filter((tag) => tag.name === "SavedMark" && /"billTo"|"shipTo"/.test(tag.attr("show") ?? ""))).toEqual([]);
    expect(jsxTags(PAGE_FILE).filter((tag) => tag.name === "HeldLine")).toHaveLength(4);
    expect(Object.keys(INVOICE_HEADER_TEXTS)).toEqual(BOXES.map((box) => box.key));
  });

  it("no box reads Saved and Not saved together: a held box reads no Saved, over a value saved earlier in the visit or typed back to it", async () => {
    const page = invoicePage(); const terms = page.box("termsName");
    terms.focus(); terms.type("Net 45"); terms.blur();
    await settled();
    page.patches()[0].resolve(answerOf({ ...STORED, termsName: "Net 45" }));
    await settled();
    const marks = jsxTags(PAGE_FILE).filter((tag) => tag.name === "SavedMark" && tag.attr("label") === "Terms");
    expect(marks).toHaveLength(1);
    expect(marks[0].attr("show")).toBe('savedUnlessHeld(holds.held, "termsName", savedMarks.shows("termsName", boxShows("termsName")))');
    // Read through the page's own expression, over a render's scope.
    const shows = () => {
      const scope = { held: page.store.get(), invoice: page.state()! };
      const boxShows = (key: InvoiceHeaderText) => shownText(scope.held, key, scope.invoice[key]);
      return run<boolean>(marks[0].attr("show")!, { savedMarks: page.savedMarks, boxShows, savedUnlessHeld, holds: { held: scope.held } });
    };
    // Saved while the box shows the saved text.
    expect(shows()).toBe(true);
    // Held over that saved value: the invoice still holds it, the box shows the long text. No Saved.
    terms.focus(); terms.type(LONG_TERMS); terms.blur();
    expect(page.state()?.termsName).toBe("Net 45");
    expect(terms.sentence()).not.toBeNull();
    expect(shows()).toBe(false);
    // Still held, and typed to a text the page's record of landed saves would call Saved: the
    // record alone says yes, and the box, which is held until its commit, still reads no Saved.
    terms.focus(); terms.type("Net 45");
    expect(terms.shown()).toBe("Net 45");
    expect(page.savedMarks.shows("termsName", terms.shown())).toBe(true);
    expect(terms.sentence()).not.toBeNull();
    expect(shows()).toBe(false);
    // Released by the blur (the text is the stored value): not held, and Saved again.
    terms.blur();
    expect(terms.sentence()).toBeNull();
    expect(shows()).toBe(true);
    // And Restore from a hold does the same.
    terms.focus(); terms.type(LONG_TERMS); terms.blur();
    expect(shows()).toBe(false);
    terms.restore();
    expect(shows()).toBe(true);
  });

  it("PO number's Saved mark is gated the same way", () => {
    const marks = jsxTags(PAGE_FILE).filter((tag) => tag.name === "SavedMark" && tag.attr("show")?.includes('"poNumber"'));
    expect(marks.map((tag) => tag.attr("show"))).toEqual(['savedUnlessHeld(holds.held, "poNumber", savedMarks.shows("poNumber", boxShows("poNumber")))']);
  });

  it("the Invoice date is not held: it keeps its own commit, on blur and on Enter through the page's date wiring, and registers nothing with the hold", () => {
    const found = jsxTags(PAGE_FILE).filter((tag) => tag.name === "input" && tag.attr("type") === "date");
    expect(found).toHaveLength(1);
    expect(found[0].attr("onChange")).toBe("(e) => patchDraft({ invoiceDate: e.target.value })");
    expect(found[0].attr("onFocus")).toBe('noteDateFocus("invoiceDate")');
    expect(found[0].attr("onBlur")).toBe('(e) => onBlurDate(e, "invoiceDate")');
    expect(found[0].attr("onKeyDown")).toBe('(e) => onEnterDate(e, "invoiceDate")');
    expect(found[0].attr("value")).toBe("invoice.invoiceDate");
    expect(found[0].text).not.toContain("heldBoxAttributes");
  });
});

describe("the four boxes in the page's source", () => {
  it.each(BOXES)("$label: types through the hold first, commits by its key on blur (and on Enter, a single-line box), and shows the held text over the invoice", ({ key, tag: name }) => {
    const tag = boxTag(key);
    expect(tag.name).toBe(name);
    expect(tag.attr("value")).toBe(`boxShows("${key}")`);
    expect(oneLine(tag.attr("onChange"))).toBe(`(e) => { if (!typeHeld(holds.store, "${key}", e.target.value)) patchDraft({ ${key}: e.target.value }); }`);
    expect(tag.attr("onBlur")).toBe(`(e) => onBlurSave(e, "${key}")`);
    // A textarea takes no Enter commit: Enter is a new line.
    expect(tag.attr("onKeyDown")).toBe(name === "textarea" ? undefined : `(e) => onEnterSave(e, "${key}")`);
    // aria-invalid and aria-describedby, while held, through the one helper.
    expect(tag.text).toContain(`{...heldBoxAttributes(holds.held, "${key}")}`);
  });

  it.each(BOXES)("$label: its mark, Restore and sentence are one HeldLine after its <label>, under the box's own label", ({ key, label }) => {
    const source = parse();
    const lines = all(source, ts.isJsxSelfClosingElement).filter((el) => el.tagName.getText(source) === "HeldLine"
      && el.getText(source).includes(`heldSentenceId("${key}")`));
    expect(lines).toHaveLength(1);
    const text = lines[0].getText(source).replace(/\s+/g, " ");
    expect(text).toBe(`<HeldLine id={heldSentenceId("${key}")} label={INVOICE_HEADER_TEXTS.${key}.label} sentence={heldSentence(holds.held, "${key}", INVOICE_HEADER_TEXTS.${key}.box)} onRestore={() => restoreHeld(holds.store, "${key}")} />`);
    // One name does for both on this page: the box's accessible name is the name it registers under.
    expect(text).not.toContain("boxName");
    expect(INVOICE_HEADER_TEXTS[key].label).toBe(label);
    // The visible label, the box's own accessible name and the sentence's subject are one word.
    expect(INVOICE_HEADER_TEXTS[key].box.label).toBe(label);
    if (boxTag(key).name === "input") expect(boxTag(key).attr("aria-label")).toBe(label);
    // It is a child of a bare <div>, the grid's item now, and the element before it is the
    // <label> that holds the box: a Restore button inside that label, ahead of the box, would be
    // the control the label names.
    const parent = lines[0].parent;
    expect(ts.isJsxElement(parent) && parent.openingElement.getText(source)).toBe("<div>");
    const siblings = (parent as ts.JsxElement).children.filter((child) => ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child));
    expect(siblings).toHaveLength(2);
    expect(ts.isJsxElement(siblings[0]) && siblings[0].openingElement.getText(source)).toBe('<label className="block">');
    expect(siblings[0].getText(source)).toContain(`noteFocus("${key}")`);
    expect(siblings[1]).toBe(lines[0]);
  });

  it("the page states no limit and no sentence of its own: each comes from the box", () => {
    const text = readFileSync(join(SRC, PAGE), "utf8");
    expect(text).not.toMatch(/must be at most/);
    expect(text).toContain("box: (key) => INVOICE_HEADER_TEXTS[key].box,");
    expect(INVOICE_HEADER_TEXTS.poNumber.box).toEqual({ label: "PO number", max: 200 });
    expect(INVOICE_HEADER_TEXTS.termsName.box).toEqual({ label: "Terms", max: 200 });
    expect(INVOICE_HEADER_TEXTS.billTo.box).toEqual({ label: "Bill to", max: 4000 });
    expect(INVOICE_HEADER_TEXTS.shipTo.box).toEqual({ label: "Ship to", max: 4000 });
  });

  it("the server's update schema reads each limit from the same box, states none of its own, and trims none of the four", () => {
    const text = readFileSync(join(SRC, "server/invoices.ts"), "utf8");
    expect(text).toContain("poNumber: z.string().max(INVOICE_PO_NUMBER.max).optional(),");
    expect(text).toContain("termsName: z.string().max(INVOICE_TERMS.max).optional(),");
    expect(text).toContain("billTo: z.string().max(INVOICE_BILL_TO.max).optional(),");
    expect(text).toContain("shipTo: z.string().max(INVOICE_SHIP_TO.max).optional(),");
    expect(text).not.toMatch(/(?:poNumber|termsName|billTo|shipTo): z\.string\(\)\.(?:trim\(\)|max\(\d)/);
    for (const { box } of Object.values(INVOICE_HEADER_TEXTS)) expect("trim" in box).toBe(false);
  });
});

describe("a held box is unsaved work: the tab badge, and Finalize, Recalculate lines and Print", () => {
  const TITLES = {
    finalize: "Save the changes first, or restore a value marked Not saved — finalize freezes what the server holds",
    recalculate: "Save the changes first, or restore a value marked Not saved — a recalculate replaces every line",
    print: "Save the changes first, or restore a value marked Not saved — a print archives what the server holds",
  };
  const open = { allowed: true, disabled: false, title: undefined };

  it("each title is the approved sentence, stated once, in the page's leaf; the three old ones are gone from the page", () => {
    expect(INVOICE_UNSAVED_TITLES).toEqual(TITLES);
    const pageText = readFileSync(join(SRC, PAGE), "utf8");
    expect(pageText).not.toContain("Save the line changes first");
    expect(pageText).not.toContain("Save the changes first");
    const leaf = readFileSync(join(SRC, "lib/invoice-tabs.ts"), "utf8");
    for (const title of Object.values(TITLES)) expect(leaf.split(`"${title}"`)).toHaveLength(2);
    // The page reads the whole registry once, with no exclusion list, and each gate reads its own title.
    expect(pageText.match(/useUnsavedPresent\(\)/g)).toHaveLength(1);
    expect(pageText).toContain("const unsavedLines = useUnsavedPresent();");
    expect(pageText).toContain("? { allowed: false, disabled: true, title: INVOICE_UNSAVED_TITLES.finalize }");
    expect(pageText).toContain("? { allowed: false, disabled: true, title: INVOICE_UNSAVED_TITLES.recalculate }");
    expect(pageText).toContain("? { allowed: false, disabled: true, title: INVOICE_UNSAVED_TITLES.print }");
  });

  it("the titles do not differ by kind, though the buttons' labels do", () => {
    expect(invoiceActionLabels("INVOICE").finalize).not.toBe(invoiceActionLabels("CREDIT").finalize);
    const leaf = readFileSync(join(SRC, "lib/invoice-tabs.ts"), "utf8");
    expect(leaf.split("export const INVOICE_UNSAVED_TITLES = {")).toHaveLength(2);
    const declared = leaf.slice(leaf.indexOf("export const INVOICE_UNSAVED_TITLES = {"));
    const body = declared.slice(0, declared.indexOf("} as const"));
    // Three plain strings and nothing computed: no kind, no template.
    expect(body.split("\n").slice(1).map((line) => line.trim().split(":")[0]).filter(Boolean)).toEqual(["finalize", "recalculate", "print"]);
    expect(body).not.toMatch(/kind|word|\$\{|`/);
  });

  /** The page's three gates, lifted, over the real registry: `useUnsavedPresent()` with no list is
   *  "anything registered" (use-unsaved-section.ts), which is `unsavedCount() > 0` here. A viewer
   *  who holds every permission, so an open gate is the permission's own. */
  const gates = ({ kind = "INVOICE" as Invoice["kind"], finalized = false, discarded = false } = {}) => {
    const scope = {
      discarded, finalized, unsavedLines: unsavedCount() > 0, invoice: { kind }, moneyGate: open,
      gate: () => open, perms: [], INVOICE_UNSAVED_TITLES,
    };
    type Lifted = { allowed: boolean; disabled: boolean; title: string | undefined };
    return {
      finalizeGate: constant<Lifted>("finalizeGate", scope),
      recalcGate: constant<Lifted>("recalcGate", scope),
      printGate: constant<Lifted>("printGate", scope),
    };
  };

  /** The controls that read each of the three gates, derived by parsing: every JSX attribute whose
   *  expression names the gate (an attribute that holds elements of its own, the header's
   *  `actions`, is not a control's), and every `ActionMenu` item whose `disabled` or `title` does. */
  function gateReaders(gate: string): [string, string, string][] {
    const source = parse();
    const names = new RegExp(`\\b${gate}\\b`);
    const holdsElements = (node: ts.Node) =>
      all(node, (n): n is ts.JsxOpeningLikeElement => ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)).length > 0;
    const attributes = all(source, ts.isJsxAttribute)
      .filter((attribute) => attribute.initializer !== undefined && !holdsElements(attribute.initializer)
        && attribute.name.getText(source) !== "items" && names.test(attribute.initializer.getText(source)))
      .map((attribute): [string, string, string] => {
        const value = attribute.initializer!;
        const expression = ts.isJsxExpression(value) ? value.expression!.getText(source) : value.getText(source);
        return [attribute.parent.parent.tagName.getText(source), attribute.name.getText(source), expression];
      });
    const menu = all(source, ts.isJsxAttribute).filter((attribute) => attribute.name.getText(source) === "items"
      && attribute.parent.parent.tagName.getText(source) === "ActionMenu");
    const items = menu.flatMap((attribute) => all(attribute, ts.isPropertyAssignment))
      .filter((property) => ["disabled", "title"].includes(property.name.getText(source)) && names.test(property.initializer.getText(source)))
      .map((property): [string, string, string] => ["ActionMenu item", property.name.getText(source), property.initializer.getText(source)]);
    return [...attributes, ...items];
  }
  const CONTROLS = {
    finalizeGate: [["button", "disabled", "!finalizeGate.allowed || busy !== null"], ["button", "title", "finalizeGate.title"]],
    printGate: [["button", "disabled", "!printGate.allowed || printing"], ["button", "title", "printGate.title"]],
    recalcGate: [["ActionMenu item", "disabled", "!recalcGate.allowed || busy !== null"], ["ActionMenu item", "title", "recalcGate.title"]],
  };

  it("the controls that read the three gates are Finalize, Print and the Recalculate lines menu item, and each reads its one gate", () => {
    for (const [gate, readers] of Object.entries(CONTROLS)) expect(gateReaders(gate), gate).toEqual(readers);
    // By what each does: the two buttons' clicks, and the menu item's label and its select.
    const tags = jsxTags(PAGE_FILE);
    expect(tags.filter((tag) => tag.name === "button" && tag.attr("title") === "finalizeGate.title").map((tag) => tag.attr("onClick"))).toEqual(["() => void finalize()"]);
    expect(tags.filter((tag) => tag.name === "button" && tag.attr("title") === "printGate.title").map((tag) => tag.attr("onClick"))).toEqual(["() => void printInvoice()"]);
    expect(readFileSync(join(SRC, PAGE), "utf8")).toContain(
      '{ label: busy === "recalc" ? "Recalculating…" : labels.recalculate, disabled: !recalcGate.allowed || busy !== null, title: recalcGate.title, onSelect: () => void recalculate() },');
  });

  /** Every reader of the three gates, run as written over the gates of this moment, with nothing
   *  busy and nothing printing: `[gate, attribute, value]`. */
  const controlsNow = (options?: Parameters<typeof gates>[0]) => {
    const now = gates(options);
    return (Object.keys(CONTROLS) as (keyof typeof CONTROLS)[]).flatMap((gate) =>
      gateReaders(gate).map(([, attribute, expression]) => [gate, attribute, run<unknown>(expression, { ...now, busy: null, printing: false })]));
  };
  const titleOf = { finalizeGate: TITLES.finalize, printGate: TITLES.print, recalcGate: TITLES.recalculate };

  /** The registration, applied by hand. Nothing in node runs a component's effects, so the one
   *  line of `useUnsavedSection`'s effect (mark while dirty, else clear) is retyped here and fed
   *  what the PAGE hands each box's HeldLine in this render: the name to register under, and
   *  whether it is held (a HeldLine is held exactly while it has a sentence, which is what
   *  `HeldMark` is handed: tests/held-mark.test.tsx). The real effect joining a held box to a
   *  closed Finalize is the `money-decimal-entry` flow's to show. */
  const applyRegistrations = (page: Page) => {
    for (const { key } of BOXES) {
      const box = page.box(key);
      if (box.sentence() !== null) markUnsaved(`held-test-${key}`, box.registersAs());
      else clearUnsaved(`held-test-${key}`);
    }
  };
  afterEach(() => { for (const { key } of BOXES) clearUnsaved(`held-test-${key}`); });

  it.each(BOXES)("$label held, through the page's handlers, with its registration applied by hand: Finalize, Recalculate lines and Print each close under their own new title, Header badges, and all open again once restored", ({ key, label, max }) => {
    const page = invoicePage(); const box = page.box(key);
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    expect(gates()).toEqual({ finalizeGate: open, recalcGate: open, printGate: open });
    expect(controlsNow().map(([, , value]) => value)).toEqual([false, undefined, false, undefined, false, undefined]);

    box.focus(); box.type("x".repeat(max + 1)); box.blur();
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([label]);
    expect(gates()).toEqual({
      finalizeGate: { allowed: false, disabled: true, title: TITLES.finalize },
      recalcGate: { allowed: false, disabled: true, title: TITLES.recalculate },
      printGate: { allowed: false, disabled: true, title: TITLES.print },
    });
    // Six attributes over three controls: every `disabled` is true and every `title` is its own sentence.
    const closed = controlsNow();
    expect(closed).toHaveLength(6);
    for (const [gate, attribute, value] of closed) {
      expect(value, `${gate} ${attribute}`).toBe(attribute === "disabled" ? true : titleOf[gate as keyof typeof titleOf]);
    }
    expect(tabsWithUnsaved(invoiceTabs(), unsavedLabels())).toEqual(new Set(["header"]));

    // Typing in the held box, and a text that would fit, change nothing until the commit.
    box.focus(); box.type("ok");
    applyRegistrations(page);
    expect(gates().finalizeGate.title).toBe(TITLES.finalize);

    box.restore();
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    expect(gates()).toEqual({ finalizeGate: open, recalcGate: open, printGate: open });
    for (const [gate, attribute, value] of controlsNow()) {
      expect(value, `${gate} ${attribute}`).toBe(attribute === "disabled" ? false : undefined);
    }
    expect(tabsWithUnsaved(invoiceTabs(), unsavedLabels())).toEqual(new Set());
  });

  it("a credit's page reads the same three titles, but for Recalculate, which a credit never offers", () => {
    markUnsaved("held-test-a", "Terms");
    expect(gates({ kind: "CREDIT" })).toEqual({
      finalizeGate: { allowed: false, disabled: true, title: TITLES.finalize },
      recalcGate: { allowed: false, disabled: true, title: "A credit cannot be recalculated" },
      printGate: { allowed: false, disabled: true, title: TITLES.print },
    });
  });

  it("an unsaved lines grid closes the same three controls under the same titles, and badges its own tab", () => {
    markUnsaved("held-test-a", "Invoice lines");
    expect(controlsNow().filter(([, attribute]) => attribute === "title").map(([, , value]) => value))
      .toEqual([TITLES.finalize, TITLES.print, TITLES.recalculate]);
    expect(tabsWithUnsaved(invoiceTabs(), unsavedLabels())).toEqual(new Set(["lines"]));
    markUnsaved("held-test-b", "Bill to");
    expect(tabsWithUnsaved(invoiceTabs(), unsavedLabels())).toEqual(new Set(["header", "lines"]));
  });

  it("the other refusal titles are as they were, and answer ahead of the unsaved one: a finalized invoice's Finalize, a discarded invoice's Finalize and Print", () => {
    markUnsaved("held-test-a", "Terms");
    // Held on an invoice that then finalized: Finalize says so; Recalculate and Print wait on the box.
    expect(gates({ finalized: true })).toEqual({
      finalizeGate: { allowed: false, disabled: true, title: "Already finalized" },
      recalcGate: { allowed: false, disabled: true, title: TITLES.recalculate },
      printGate: { allowed: false, disabled: true, title: TITLES.print },
    });
    expect(gates({ discarded: true })).toEqual({
      finalizeGate: { allowed: false, disabled: true, title: "Invoice is discarded" },
      recalcGate: { allowed: false, disabled: true, title: TITLES.recalculate },
      printGate: { allowed: false, disabled: true, title: "Invoice is discarded — nothing to print" },
    });
    clearUnsaved("held-test-a");
    // Restored: a finalized invoice prints again.
    expect(gates({ finalized: true }).printGate).toBe(open);
  });

  it("a box CAN become held on an invoice that is already read-only: Finalize's answer lands under a box with typed text, and leaving the box holds it; nothing is sent, the invoice is put back, and Restore opens Print again", async () => {
    // The review's sequence. Finalize's request is out, and the header boxes stay open meanwhile.
    // Terms too long are typed: into the invoice, as every keystroke is. Finalize's answer lands
    // under the cursor, and the guard keeps the field being typed in: the invoice is finalized,
    // the box is read-only now, and it still shows the typed text. The box is then left.
    const page = invoicePage(); const terms = page.box("termsName");
    terms.focus(); terms.type(LONG_TERMS);
    await page.land({ ...STORED, status: "FINALIZED" });
    expect(page.state()).toEqual({ ...STORED, status: "FINALIZED", termsName: LONG_TERMS });
    expect(terms.held()).toBeUndefined();
    page.applyMutation.mockClear();
    terms.blur();
    await settled();
    expect(terms.held()).toBe(LONG_TERMS);
    expect(terms.sentence()).toBe("Terms must be at most 200 characters.");
    expect(terms.shown()).toBe(LONG_TERMS);
    // The invoice is back at the stored Terms, and is still the finalized one the answer brought.
    expect(page.state()).toEqual({ ...STORED, status: "FINALIZED" });
    nothingSent(page);
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual(["Terms"]);
    expect(gates({ finalized: true })).toEqual({
      finalizeGate: { allowed: false, disabled: true, title: "Already finalized" },
      recalcGate: { allowed: false, disabled: true, title: TITLES.recalculate },
      printGate: { allowed: false, disabled: true, title: TITLES.print },
    });
    // Restore, which takes no gate, clears it and opens the print it closed.
    terms.restore();
    applyRegistrations(page);
    expect(terms.held()).toBeUndefined();
    expect(terms.shown()).toBe("Net 30");
    expect(unsavedLabels()).toEqual([]);
    expect(gates({ finalized: true }).printGate).toBe(open);
    expect(page.state()).toEqual({ ...STORED, status: "FINALIZED" });
    nothingSent(page);
  });

  describe("a click straight from the box, before the gates have closed: each handler asks the hold store itself", () => {
    /** The page's `unsavedAtClick` and its three handlers, lifted, over the page's own hold store
     *  and the unsaved answer of the render the click's handler belongs to. Everything a handler
     *  would send through is a spy: `hold` and `applyMutation` for Finalize and Recalculate, the
     *  pending tab and `trackedFetch` for Print (which here answers a refusal of its own, so the
     *  handler ends). */
    function handlers(page: Page, unsavedLines = false) {
      const setTotalsMessage = vi.fn<(message: string | null) => void>();
      const setPrintError = vi.fn<(message: string | null) => void>();
      const hold = vi.fn(() => true);
      const api = vi.fn(async (url: string, init?: { method?: string }) => { void url; void init; return answerOf(STORED); });
      const applyMutation = vi.fn(async (thunk: () => Promise<unknown>) => { await thunk(); });
      const tab = { show: vi.fn(), close: vi.fn(), blocked: false };
      const openPendingTab = vi.fn(() => tab);
      const trackedFetch = vi.fn(async (url: string, init?: { method?: string }) => {
        void url; void init;
        return new Response(JSON.stringify({ error: "answered by the test" }), { status: 400 });
      });
      const unsavedAtClick = constant<() => boolean>("unsavedAtClick", { anyHeld, holds: { store: page.store }, unsavedLines });
      const scope = {
        unsavedAtClick, INVOICE_UNSAVED_TITLES, setTotalsMessage, setPrintError, hold, release: vi.fn(), applyMutation, api, id: "invoice-1",
        openPendingTab, window: {}, trackedFetch, setPrinting: vi.fn(), setPrintWarning: vi.fn(), setDocsRefresh: vi.fn(),
        printWarningSentence: () => null,
      };
      return {
        finalize: fn<() => Promise<void>>("finalize", scope), recalculate: fn<() => Promise<void>>("recalculate", scope),
        printInvoice: fn<() => Promise<void>>("printInvoice", scope),
        setTotalsMessage, setPrintError, hold, api, applyMutation, openPendingTab, trackedFetch,
      };
    }
    /** Nothing of any of the three was sent or begun. */
    function nothingBegun(h: ReturnType<typeof handlers>) {
      expect(h.hold).not.toHaveBeenCalled();
      expect(h.applyMutation).not.toHaveBeenCalled();
      expect(h.api).not.toHaveBeenCalled();
      expect(h.openPendingTab).not.toHaveBeenCalled();
      expect(h.trackedFetch).not.toHaveBeenCalled();
    }

    it("the question is the hold store as it stands, or the render's unsaved answer: stated once, and asked first by each of the three", () => {
      const text = readFileSync(join(SRC, PAGE), "utf8");
      expect(text).toContain("const unsavedAtClick = () => anyHeld(holds.store.get()) || unsavedLines;");
      const source = parse();
      const firstLine = (name: string) => all(source, ts.isFunctionDeclaration).find((f) => f.name?.text === name)!.body!.statements[0].getText(source);
      expect(firstLine("finalize")).toBe("if (unsavedAtClick()) { setTotalsMessage(INVOICE_UNSAVED_TITLES.finalize); return; }");
      expect(firstLine("recalculate")).toBe("if (unsavedAtClick()) { setTotalsMessage(INVOICE_UNSAVED_TITLES.recalculate); return; }");
      expect(firstLine("printInvoice")).toBe("if (unsavedAtClick()) { setPrintError(INVOICE_UNSAVED_TITLES.print); return; }");
      // And the three are still what the three controls call (the readers' case above pins each).
      expect(text.match(/\bunsavedAtClick\(\)/g)).toHaveLength(3);
    });

    it("Terms typed too long and Finalize pressed with no Tab: the press's blur holds the text, and the click, whose render still reads nothing unsaved, is refused in Finalize's own sentence with nothing sent", async () => {
      const page = invoicePage(); const terms = page.box("termsName");
      terms.focus(); terms.type(LONG_TERMS);
      // Pointer-down on the button takes the cursor out of the box: its blur commits, and holds.
      terms.blur();
      expect(terms.held()).toBe(LONG_TERMS);
      // The click. No registration has been applied: the registry, and so the render's gates, are
      // as they were before the blur.
      expect(unsavedLabels()).toEqual([]);
      expect(gates().finalizeGate).toBe(open);
      const h = handlers(page);
      await h.finalize();
      expect(h.setTotalsMessage.mock.calls).toEqual([[TITLES.finalize]]);
      expect(h.setPrintError).not.toHaveBeenCalled();
      nothingBegun(h);
      nothingSent(page);
    });

    it("the same press on Recalculate lines and on Print: each refused in its own sentence, in its own slot, and Print opens no tab", async () => {
      const page = invoicePage(); const billTo = page.box("billTo");
      billTo.focus(); billTo.type("b".repeat(4001)); billTo.blur();
      const h = handlers(page);
      await h.recalculate();
      expect(h.setTotalsMessage.mock.calls).toEqual([[TITLES.recalculate]]);
      await h.printInvoice();
      expect(h.setPrintError.mock.calls).toEqual([[TITLES.print]]);
      nothingBegun(h);
      nothingSent(page);
    });

    it("the render's own unsaved answer refuses each the same way, with no box held (unsaved lines)", async () => {
      const h = handlers(invoicePage(), true);
      await h.finalize(); await h.recalculate(); await h.printInvoice();
      expect(h.setTotalsMessage.mock.calls).toEqual([[TITLES.finalize], [TITLES.recalculate]]);
      expect(h.setPrintError.mock.calls).toEqual([[TITLES.print]]);
      nothingBegun(h);
    });

    it("nothing held and nothing unsaved: each goes on as it always did", async () => {
      const page = invoicePage();
      const h = handlers(page);
      await h.finalize();
      expect(h.hold.mock.calls).toEqual([["finalize"]]);
      expect(h.api.mock.calls).toEqual([["/api/invoices/invoice-1/finalize", { method: "POST" }]]);
      await h.recalculate();
      expect(h.hold.mock.calls).toEqual([["finalize"], ["recalc"]]);
      expect(h.api.mock.calls.at(-1)).toEqual(["/api/invoices/invoice-1/recalculate", { method: "POST" }]);
      expect(h.setTotalsMessage.mock.calls).toEqual([[null], [null]]);
      await h.printInvoice();
      expect(h.openPendingTab).toHaveBeenCalledOnce();
      expect(h.trackedFetch.mock.calls).toEqual([["/api/invoices/invoice-1/print", { method: "POST" }]]);
      // The print's own refusal, as the test's stand-in answered it: not the unsaved sentence.
      expect(h.setPrintError.mock.calls).toEqual([[null], ["answered by the test"]]);
    });

    it("once the box is restored the same click goes through", async () => {
      const page = invoicePage(); const terms = page.box("termsName");
      terms.focus(); terms.type(LONG_TERMS); terms.blur();
      const refused = handlers(page);
      await refused.finalize();
      nothingBegun(refused);
      terms.restore();
      const h = handlers(page);
      await h.finalize();
      expect(h.api.mock.calls).toEqual([["/api/invoices/invoice-1/finalize", { method: "POST" }]]);
      expect(h.setTotalsMessage.mock.calls).toEqual([[null]]);
    });
  });

  it("typing, and a save in flight, register nothing: only a held box does (registrations applied by hand)", async () => {
    const page = invoicePage(); const terms = page.box("termsName");
    terms.focus(); terms.type("Net 45");
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    terms.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    expect(gates()).toEqual({ finalizeGate: open, recalcGate: open, printGate: open });
  });

  it("Header lists the four labels the boxes register under, and nothing else gained a label", () => {
    const tabs = invoiceTabs();
    expect(tabs.find((tab) => tab.key === "header")!.sections).toEqual(Object.values(INVOICE_HEADER_TEXTS).map((text) => text.label));
    expect(tabs.find((tab) => tab.key === "header")!.sections).toEqual(BOXES.map((box) => box.label));
    expect(tabs.find((tab) => tab.key === "lines")!.sections).toEqual(["Invoice lines"]);
    expect(tabs.find((tab) => tab.key === "documents")!.sections).toEqual([]);
  });
});
