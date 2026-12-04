// Ruling 17, PR 7b, Task 1 (WORDING-TABLE.md rows T-63 and T-65 to T-71): the customer page's
// Customer code, Customer name, Phone, three Standing notes, Default PO and Invoice folder KEEP a
// text that is too long. Nothing is sent, the text stays in its box marked Not saved, and the
// customer the page holds goes on holding the stored value.
//
// What runs here is the page's own code. Each box's `onFocus`, `onChange`, `onBlur`, `onKeyDown`
// and `value` are read from the page's JSX and run as written; `heldHeader`, `headerHold`,
// `noteFocus`, `onBlurHeld`, `onEnterHeld`, `boxShows`, `commitHeaderText`, `commitCustomerCode`,
// `commitCustomerName`, `commitInvoiceFolder`, `patchDraft`, `save`, `serial`, `fetchDetail`,
// `applyDetail`, `load` and `rollbackLoad` are lifted from the page's source
// (tests/helpers/source-lift.ts says why); and under them run the real edit guard, the real hold
// (src/lib/held-boxes.ts over src/lib/held-texts.ts) and the real save scope. Only the network is
// a stand-in: `api` answers a promise the case settles by hand, so a payload lands exactly where
// the case says.
//
// A "render" here is the scope the handlers close over, rebuilt before every event from the state
// as it then stands: the customer, and the overlay's snapshot. That is what React hands a handler.
//
// What it does not prove. No browser runs and nothing is drawn: the mark, Restore and the sentence
// are tests/held-mark.test.tsx. React's update queue is not run either: a state setter here applies
// at once. The server's own limits, bound for bound, are tests/customer-header-text-server.test.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { all, run } from "./helpers/source-lift";
import { jsxTags, mentions, renderedFrom, type JsxTag } from "./helpers/jsx-source";
import { makeEditGuard } from "../src/lib/use-edit-guard";
import { heldBoxAttributes, heldBoxes, heldFocus, heldSentenceId, makeHeldStore, pruneHeldWhere, restoreHeld, typeHeld } from "../src/lib/held-boxes";
import { ofSurvivingRows } from "../src/lib/customer-row-holds";
import { heldSentence, savedUnlessHeld, shownText } from "../src/lib/held-texts";
import { CUSTOMER_HEADER_TEXTS, STANDING_NOTES, customerHeaderRefusal, type CustomerHeaderText } from "../src/lib/customer-boxes";
import { customerTabs } from "../src/lib/customer-tabs";
import { tabsWithUnsaved } from "../src/lib/record-tabs";
import { normalizeInvoiceFolder } from "../src/lib/invoice-folder-entry";
import { makeSaveScope } from "../src/lib/save-scope";
import { makeLatestGate } from "../src/lib/use-latest";
import { percentFromFraction } from "../src/lib/rate-display";
import { ApiError } from "../src/lib/fetcher";
import { recordSaved, savedShows, type SavedRecord } from "../src/lib/saved-mark";
import { clearUnsaved, markUnsaved, unsavedLabels } from "../src/lib/unsaved-guard";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const PAGE = "app/customers/[id]/page.tsx";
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
const oneLine = (text: string | undefined) => text?.replace(/\s+/g, " ");

/** The three Standing notes are one `<textarea>` drawn three times, its key a render-time `key`. */
const isNote = (key: CustomerHeaderText) => STANDING_NOTES.includes(key);
/** A box's key as the page's JSX spells it: a literal, or the notes' `key`. */
const spelled = (key: CustomerHeaderText) => (isNote(key) ? "key" : `"${key}"`);
/** The one `<input>` or `<textarea>` whose `onFocus` registers `key` through the hold. */
function boxTag(key: CustomerHeaderText): JsxTag {
  const found = jsxTags(PAGE_FILE).filter((tag) => ["input", "textarea"].includes(tag.name) && tag.attr("onFocus") === `noteFocus(${spelled(key)})`);
  expect(found.map((tag) => tag.text), `the box whose onFocus is noteFocus(${spelled(key)})`).toHaveLength(1);
  return found[0];
}
/** The one HeldLine the page draws for a header box, for whichever box `heldLine(key)` is asked
 *  about. The page draws a second, for a cell of a saved address or contact row (`cellLine`,
 *  tests/customer-row-held-boxes.test.ts): the header's is the one keyed by `key`. */
function heldLineTag(): JsxTag {
  const all = jsxTags(PAGE_FILE).filter((tag) => tag.name === "HeldLine");
  expect(all, "the page's two HeldLines: the header boxes' and the row cells'").toHaveLength(2);
  const found = all.filter((tag) => tag.attr("id") === "heldSentenceId(key)");
  expect(found, "the header boxes' HeldLine").toHaveLength(1);
  return found[0];
}

type Customer = {
  id: string; code: string; name: string; phone: string; orderNotes: string; shippingNotes: string; invoiceNotes: string;
  defaultPo: string; invoiceFolder: string; salesTaxRate: string; other: string;
};
const ACME = "Z:\\Customers\\Acme";
/** The customer as the page holds it once read: a null Sales tax rate is shown as "" (`applyDetail`). */
const STORED: Customer = {
  id: "cust-1", code: "ACME", name: "Acme Foundry", phone: "555-0100", orderNotes: "order note", shippingNotes: "ship note",
  invoiceNotes: "invoice note", defaultPo: "PO-7", invoiceFolder: ACME, salesTaxRate: "", other: "o0",
};
type Request = { url: string; init?: { method?: string; body?: string }; resolve: (answer: unknown) => void; reject: (error: unknown) => void };

/** Lets every promise the handlers left running settle. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const enterKey = (value: string) => ({ key: "Enter", currentTarget: { value }, preventDefault() {} });
const x = (n: number) => "x".repeat(n);
/** A folder path of exactly `n` characters that normalising leaves as it is. */
const folder = (n: number) => `Z:\\${x(n - 3)}`;

function customerPage(stored: Customer = STORED) {
  const editGuard = makeEditGuard();
  const store = makeHeldStore();
  let c: Customer | null = { ...stored };
  const setC = vi.fn((next: Customer | null | ((cur: Customer | null) => Customer | null)) => {
    c = typeof next === "function" ? next(c) : next;
  });
  const setError = vi.fn();
  const setFolderFoundFor = vi.fn();
  const requests: Request[] = [];
  const api = vi.fn((url: string, init?: Request["init"]) =>
    new Promise((resolve, reject) => { requests.push({ url, init, resolve, reject }); }));
  let saved: SavedRecord = {};
  const savedMarks = {
    mark: vi.fn((key: string, value: string, options?: { decimal?: boolean }) => { saved = recordSaved(saved, key, value, options?.decimal ?? false); }),
    shows: (key: string, text: string) => savedShows(saved, key, text),
  };
  const scope = makeSaveScope();
  const saveScope = { begin: vi.fn(scope.begin), reload: vi.fn(scope.reload) };
  const page = {
    id: "cust-1", editGuard, setC, setError, setFolderFoundFor, api, savedMarks, saveScope, setListsReadFor: vi.fn(), setListsFailed: vi.fn(),
    useCallback: <T>(callback: T) => callback, percentFromFraction, normalizeInvoiceFolder, customerHeaderRefusal,
    setAddresses: vi.fn(), setContacts: vi.fn(), showInactiveAddresses: false, showInactiveContacts: false,
    invalidateHistory: vi.fn(), queue: { current: new Map<string, Promise<unknown>>() }, folderNotice: makeLatestGate(),
    CUSTOMER_DECIMAL_FIELDS: new Set<string>(),
    // A landing of the lists prunes the hold's ROW entries by the rows that survive (Task 2), over
    // this same overlay: a header box's entry is not a row's, and every case below that reloads
    // under a held header box proves the prune leaves it.
    holds: { store }, pruneHeldWhere, ofSurvivingRows,
  };
  // The page's own reads and writes, each behind a spy that counts its calls.
  const fetchDetail = constant<() => Promise<unknown>>("fetchDetail", page);
  const applyDetail = constant<(data: unknown) => void>("applyDetail", page);
  const reads = { ...page, fetchDetail, applyDetail };
  const load = vi.fn(constant<() => Promise<void>>("load", reads));
  const rollbackLoad = vi.fn(constant<() => Promise<void>>("rollbackLoad", reads));
  const serial = vi.fn(fn<(key: string, send: () => Promise<boolean>) => Promise<boolean>>("serial", page));
  const patchDraft = vi.fn(fn<(patch: Partial<Customer>) => void>("patchDraft", page));
  const save = vi.fn(fn<(body: Partial<Customer>, display?: Partial<Customer>) => Promise<boolean>>("save", { ...page, serial, rollbackLoad }));
  const commits = { ...page, save, patchDraft };
  const withCommits = {
    ...commits,
    commitCustomerCode: fn("commitCustomerCode", commits),
    commitCustomerName: fn("commitCustomerName", commits),
    commitInvoiceFolder: fn("commitInvoiceFolder", commits),
  };
  const commitHeaderText = vi.fn(fn<(key: CustomerHeaderText, text: string, atFocus: string) => void | false | string>("commitHeaderText", withCommits));

  /** One render's scope: what the handlers of that render close over. */
  const render = (key: CustomerHeaderText) => {
    const base = {
      editGuard, holds: { store, held: store.get() }, c, key, patchDraft, commitHeaderText, savedMarks,
      heldBoxes, heldFocus, typeHeld, restoreHeld, shownText, heldSentence, savedUnlessHeld, heldBoxAttributes, heldSentenceId,
      CUSTOMER_HEADER_TEXTS, normalizeInvoiceFolder, customerHeaderRefusal,
    };
    const wiring = { ...base, heldHeader: constant<object>("heldHeader", base) };
    const withHold = { ...wiring, headerHold: constant<() => object>("headerHold", wiring) };
    return {
      ...withHold,
      noteFocus: constant("noteFocus", withHold),
      onBlurHeld: fn("onBlurHeld", withHold),
      onEnterHeld: fn("onEnterHeld", withHold),
      boxShows: constant("boxShows", withHold),
    };
  };
  function box(key: CustomerHeaderText) {
    const tag = boxTag(key);
    const attr = (name: string): string => {
      const text = tag.attr(name);
      expect(text, `${key}: an ${name}`).toBeDefined();
      return text!;
    };
    const line = heldLineTag();
    const shown = () => run<string>(attr("value"), render(key));
    return {
      shown,
      focus: () => run<(e: unknown) => void>(attr("onFocus"), render(key))({ target: { value: shown() } }),
      type: (text: string) => run<(e: unknown) => void>(attr("onChange"), render(key))({ target: { value: text } }),
      blur: () => run<(e: unknown) => void>(attr("onBlur"), render(key))({ target: { value: shown() } }),
      enter: () => run<(e: unknown) => void>(attr("onKeyDown"), render(key))(enterKey(shown())),
      restore: () => run<() => void>(line.attr("onRestore")!, render(key))(),
      /** The held text, or undefined for a box that is not held. */
      held: () => store.get().get(key),
      /** The sentence the page hands the box's HeldLine in this render: the page's own expression. */
      sentence: () => run<string | null>(line.attr("sentence")!, render(key)),
      /** The name the page hands the box's HeldLine to register under, and the one it is named for. */
      registersAs: () => run<string>(line.attr("label")!, render(key)),
      boxName: () => run<string>(line.attr("boxName")!, render(key)),
    };
  }
  const puts = () => requests.filter((r) => r.init?.method === "PUT");
  const gets = () => requests.filter((r) => r.init === undefined);
  /** The folder "Folder found." speaks for, as the page's state would hold it: every call of its
   *  setter applied in order, a value or an updater. */
  const folderFoundFor = () => (setFolderFoundFor.mock.calls as [string | null | ((shownFor: string | null) => string | null)][])
    .reduce<string | null>((shownFor, [next]) => (typeof next === "function" ? next(shownFor) : next), null);
  return {
    folderFoundFor,
    /** Whether the page draws "Folder found." in this render: its own `folderNoticeShows`. */
    folderNoticeShows: () => constant<boolean>("folderNoticeShows", { savedUnlessHeld, holds: { held: store.get() }, folderFoundFor: folderFoundFor() }),
    box, store, state: () => c, setC, setError, setFolderFoundFor, api, requests, puts, gets, savedMarks, saveScope,
    save, serial, patchDraft, load, rollbackLoad, commitHeaderText,
    /** Answers the newest read of the page (its three GETs: the customer, addresses, contacts). */
    answerRead: async (fresh: Customer) => {
      const [customer, addresses, contacts] = gets().slice(-3);
      customer.resolve(fresh); addresses.resolve([]); contacts.resolve([]);
      await settled();
    },
  };
}
type Page = ReturnType<typeof customerPage>;

/** Nothing of a save ran: no call of it, no queue entry, no request, no registered save, no
 *  rollback read, no banner line and no Saved mark. */
function nothingSent(page: Page) {
  expect(page.save).not.toHaveBeenCalled();
  expect(page.serial).not.toHaveBeenCalled();
  expect(page.api).not.toHaveBeenCalled();
  expect(page.saveScope.begin).not.toHaveBeenCalled();
  expect(page.rollbackLoad).not.toHaveBeenCalled();
  expect(page.load).not.toHaveBeenCalled();
  expect(page.setError).not.toHaveBeenCalled();
  expect(page.savedMarks.mark).not.toHaveBeenCalled();
}

/** The eight boxes: the field each PUTs, its limit, whether its schema trims, the tab it sits on,
 *  and three literals copied from WORDING-TABLE.md and the page: its sentence, the name it
 *  registers under (the sentence's subject), and its accessible name. `tooLong` is a text past the
 *  limit as the page measures it; `atLimit` one exactly at it. */
type Row = {
  row: string; key: CustomerHeaderText; max: number; trims: boolean; tab: string; sentence: string; label: string; name: string;
  tooLong: string; atLimit: string; fits: string;
};
const BOXES: Row[] = [
  { row: "T-63", key: "code", max: 30, trims: true, tab: "overview", sentence: "Customer code must be at most 30 characters.", label: "Customer code", name: "Customer code", tooLong: x(31), atLimit: x(30), fits: "BOLT" },
  { row: "T-65", key: "name", max: 200, trims: true, tab: "overview", sentence: "Customer name must be at most 200 characters.", label: "Customer name", name: "Customer name", tooLong: x(201), atLimit: x(200), fits: "Bolt Works" },
  { row: "T-66", key: "phone", max: 50, trims: true, tab: "overview", sentence: "Phone must be at most 50 characters.", label: "Phone", name: "Customer phone", tooLong: x(51), atLimit: x(50), fits: "555-0199" },
  { row: "T-67", key: "orderNotes", max: 4000, trims: false, tab: "overview", sentence: "Standing notes: At order entry must be at most 4,000 characters.", label: "Standing notes: At order entry", name: "At order entry", tooLong: x(4001), atLimit: x(4000), fits: "new order note" },
  { row: "T-68", key: "shippingNotes", max: 4000, trims: false, tab: "overview", sentence: "Standing notes: At shipping must be at most 4,000 characters.", label: "Standing notes: At shipping", name: "At shipping", tooLong: x(4001), atLimit: x(4000), fits: "new ship note" },
  { row: "T-69", key: "invoiceNotes", max: 4000, trims: false, tab: "overview", sentence: "Standing notes: At invoicing must be at most 4,000 characters.", label: "Standing notes: At invoicing", name: "At invoicing", tooLong: x(4001), atLimit: x(4000), fits: "new invoice note" },
  { row: "T-70", key: "defaultPo", max: 200, trims: false, tab: "terms", sentence: "Default PO must be at most 200 characters.", label: "Default PO", name: "Default PO", tooLong: x(201), atLimit: x(200), fits: "PO-8" },
  { row: "T-71", key: "invoiceFolder", max: 1000, trims: false, tab: "terms", sentence: "Invoice folder must be at most 1,000 characters.", label: "Invoice folder", name: "Invoice folder", tooLong: folder(1001), atLimit: folder(1000), fits: "Z:\\Customers\\Bolt" },
];
const INPUTS = BOXES.filter((b) => !isNote(b.key));
const put = (body: object) => ["/api/customers/cust-1", "PUT", JSON.stringify(body)];
const sent = (page: Page) => page.puts().map((r) => [r.url, r.init?.method, r.init?.body]);

describe.each(BOXES)("$row: the customer page's $label, a text past $max characters", ({ key, sentence, tooLong, atLimit, trims, max }) => {
  it(`is held under ${JSON.stringify(sentence)}: nothing is sent, the box keeps the text, and the customer is put back to the stored value`, async () => {
    const page = customerPage(); const box = page.box(key);
    box.focus(); box.type(tooLong);
    // While it is typed the text is in the customer, as every header box's is.
    expect(page.state()?.[key]).toBe(tooLong);
    box.blur();
    await settled();
    nothingSent(page);
    expect(box.held()).toBe(tooLong);
    expect(box.sentence()).toBe(sentence);
    expect(box.shown()).toBe(tooLong);
    expect(page.state()).toEqual(STORED);
  });

  it("a text exactly at the limit is saved as before, through the page's save, and is not held", async () => {
    const page = customerPage(); const box = page.box(key);
    box.focus(); box.type(atLimit); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(box.sentence()).toBeNull();
    expect(page.save.mock.calls).toEqual([[{ [key]: atLimit }]]);
    expect(sent(page)).toEqual([put({ [key]: atLimit })]);
    page.puts()[0].resolve({ ok: true });
    await settled();
    expect(page.state()?.[key]).toBe(atLimit);
    expect(page.savedMarks.mark.mock.calls).toEqual([[key, atLimit, { decimal: false }]]);
    expect(page.setError.mock.calls).toEqual([[null]]);
    expect(page.rollbackLoad).not.toHaveBeenCalled();
  });

  if (key !== "invoiceFolder") {
    it(trims
      ? "the text is measured trimmed, as the server's schema trims it: spaces around a text at the limit are not counted, and it is sent trimmed"
      : "the text is measured as typed: spaces count, as the server's schema counts them", async () => {
      const page = customerPage(); const box = page.box(key);
      const padded = trims ? `  ${x(max)}  ` : `${x(max)} `;
      box.focus(); box.type(padded); box.blur();
      await settled();
      if (trims) {
        expect(box.held()).toBeUndefined();
        expect(sent(page)).toEqual([put({ [key]: x(max) })]);
      } else {
        nothingSent(page);
        expect(box.held()).toBe(padded);
        expect(box.sentence()).toBe(sentence);
      }
    });
  }

  if (trims) {
    it("a text past the limit with spaces around it is held as the box will send it, trimmed", async () => {
      const page = customerPage(); const box = page.box(key);
      box.focus(); box.type(` ${tooLong} `); box.blur();
      await settled();
      nothingSent(page);
      expect(box.held()).toBe(tooLong);
      expect(page.state()).toEqual(STORED);
    });
  }
});

describe.each(BOXES)("$row: $label held, visited again", ({ key, sentence, tooLong, fits }) => {
  /** A page whose box already holds a text too long, the cursor elsewhere, with every spy
   *  cleared: what the cases below count is what happens after the hold. */
  function heldBox(stored: Customer = STORED) {
    const page = customerPage(stored); const box = page.box(key);
    box.focus(); box.type(tooLong); box.blur();
    expect(box.held()).toBe(tooLong);
    for (const spy of [page.setC, page.patchDraft, page.commitHeaderText]) spy.mockClear();
    return { page, box };
  }

  it("typing in it writes the overlay, never the customer, and a second refusal keeps it held with the text now in the box", async () => {
    const { page, box } = heldBox();
    const longer = `${tooLong}more`;
    box.focus(); box.type(longer);
    expect(page.patchDraft).not.toHaveBeenCalled();
    expect(page.state()).toEqual(STORED);
    expect(box.shown()).toBe(longer);
    box.blur();
    await settled();
    expect(box.held()).toBe(longer);
    expect(box.sentence()).toBe(sentence);
    // Not one write of the customer across the whole second visit: not the typed text, and not a
    // second put-back either (the commit's at-focus argument is not what decides it).
    expect(page.setC).not.toHaveBeenCalled();
    expect(page.commitHeaderText).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("tabbing through it sends nothing, keeps the text and its mark, and changes nothing at all", async () => {
    const { page, box } = heldBox();
    const before = page.store.get();
    box.focus(); box.blur();
    await settled();
    expect(page.store.get()).toBe(before);
    expect(box.shown()).toBe(tooLong);
    expect(page.setC).not.toHaveBeenCalled();
    expect(page.commitHeaderText).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("typed back to the stored value it is released, and nothing is sent", async () => {
    const { page, box } = heldBox();
    box.focus(); box.type(STORED[key]); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(page.store.get().size).toBe(0);
    expect(box.shown()).toBe(STORED[key]);
    expect(page.setC).not.toHaveBeenCalled();
    expect(page.commitHeaderText).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("shortened to a text that fits, it is released and saved once through the page's own save, with the text as the page sends it", async () => {
    const { page, box } = heldBox();
    box.focus(); box.type(fits); box.blur();
    // Released and handed to the page's commit in the blur's own run; the queue sends it a tick later.
    expect(box.held()).toBeUndefined();
    expect(page.commitHeaderText.mock.calls).toEqual([[key, fits, STORED[key]]]);
    expect(page.save.mock.calls).toEqual([[{ [key]: fits }]]);
    await settled();
    expect(page.serial).toHaveBeenCalledOnce();
    expect(page.saveScope.begin).toHaveBeenCalledOnce();
    expect(sent(page)).toEqual([put({ [key]: fits })]);
    // The save's own optimistic write shows the text while the request is out.
    expect(box.shown()).toBe(fits);
    page.puts()[0].resolve({ ok: true });
    await settled();
    expect(page.state()).toEqual({ ...STORED, [key]: fits });
    expect(page.savedMarks.mark.mock.calls).toEqual([[key, fits, { decimal: false }]]);
    expect(page.setError.mock.calls).toEqual([[null]]);
  });

  it("Restore puts the stored value back in the box and sends nothing, and leaving the box after it sends nothing either", async () => {
    const { page, box } = heldBox();
    // The cursor in the box, as Restore's pointer-down keeps it.
    box.focus(); box.type(`${tooLong}!`);
    box.restore();
    expect(box.held()).toBeUndefined();
    expect(page.store.get().size).toBe(0);
    expect(box.shown()).toBe(STORED[key]);
    box.blur();
    await settled();
    expect(page.setC).not.toHaveBeenCalled();
    expect(page.commitHeaderText).not.toHaveBeenCalled();
    nothingSent(page);
    expect(page.state()).toEqual(STORED);
  });

  it("a reload that lands while the cursor is in it lands whole: the customer takes the new stored value and the box keeps its text", async () => {
    const { page, box } = heldBox();
    box.focus(); box.type(`${tooLong}!`);
    const fresh = { ...STORED, [key]: fits, other: "o1" };
    const reading = page.load();
    await settled();
    await page.answerRead(fresh);
    await reading;
    expect(page.state()).toEqual(fresh);
    expect(box.shown()).toBe(`${tooLong}!`);
    // A second reload still lands whole: the guard learned the first one's value.
    const again = { ...STORED, [key]: STORED[key], other: "o2" };
    const second = page.load();
    await settled();
    await page.answerRead(again);
    await second;
    expect(page.state()).toEqual(again);
    expect(box.shown()).toBe(`${tooLong}!`);
    box.blur();
    await settled();
    expect(box.held()).toBe(`${tooLong}!`);
    expect(page.save).not.toHaveBeenCalled();
  });

  it("a reload that lands while the cursor is elsewhere takes the customer and leaves the held text, its sentence and its mark", async () => {
    const { page, box } = heldBox();
    const fresh = { ...STORED, [key]: fits, other: "o1" };
    const reading = page.rollbackLoad();
    await settled();
    await page.answerRead(fresh);
    await reading;
    expect(page.state()).toEqual(fresh);
    expect(box.shown()).toBe(tooLong);
    expect(box.sentence()).toBe(sentence);
    // The stored value it is compared with is the one the customer holds now.
    box.focus(); box.type(fits); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(page.save).not.toHaveBeenCalled();
  });

  it("a sibling box's refused save rolls the page back under it: the read lands in the customer, the banner keeps the save's sentence, and the held text is still in its box", async () => {
    const { page, box } = heldBox();
    const sibling = page.box(key === "defaultPo" ? "phone" : "defaultPo");
    const siblingKey = key === "defaultPo" ? "phone" : "defaultPo";
    sibling.focus(); sibling.type("changed"); sibling.blur();
    await settled();
    expect(sent(page)).toEqual([put({ [siblingKey]: "changed" })]);
    page.puts()[0].reject(new ApiError("Customer not found", 404));
    await settled();
    // The page's own rollback read (the save's catch), through the save scope and the guard.
    expect(page.rollbackLoad).toHaveBeenCalledOnce();
    await page.answerRead({ ...STORED, other: "o1" });
    expect(page.state()).toEqual({ ...STORED, other: "o1" });
    expect(page.setError.mock.calls).toEqual([["Customer not found"]]);
    expect(box.shown()).toBe(tooLong);
    expect(box.sentence()).toBe(sentence);
    expect(sibling.held()).toBeUndefined();
  });
});

describe("a held single-line box and Enter", () => {
  it.each(INPUTS)("$label: a refused Enter holds the text with the cursor still in the box; shortened and entered it is saved once, and the blur after it sends nothing more", async ({ key, tooLong, fits, sentence }) => {
    const page = customerPage(); const box = page.box(key);
    box.focus(); box.type(tooLong); box.enter();
    expect(box.held()).toBe(tooLong);
    expect(box.sentence()).toBe(sentence);
    expect(page.state()).toEqual(STORED);
    nothingSent(page);
    page.setC.mockClear();
    // Typing on writes the overlay; Enter over the same text changes nothing.
    box.type(`${tooLong}!`);
    expect(page.setC).not.toHaveBeenCalled();
    box.enter();
    expect(box.held()).toBe(`${tooLong}!`);
    nothingSent(page);
    box.type(fits); box.enter();
    expect(box.held()).toBeUndefined();
    expect(page.save.mock.calls).toEqual([[{ [key]: fits }]]);
    await settled();
    page.puts()[0].resolve({ ok: true });
    await settled();
    box.blur();
    await settled();
    expect(page.save).toHaveBeenCalledOnce();
    expect(page.state()).toEqual({ ...STORED, [key]: fits });
  });

  it.each(INPUTS)("$label: typed back to the stored value and Enter pressed, it is released; leaving the box then sends nothing", async ({ key, tooLong }) => {
    const page = customerPage(); const box = page.box(key);
    box.focus(); box.type(tooLong); box.blur();
    box.focus(); box.type(STORED[key]); box.enter();
    expect(box.held()).toBeUndefined();
    box.blur();
    await settled();
    nothingSent(page);
    expect(page.state()).toEqual(STORED);
  });

  it("a payload that lands under a text a refused Enter held still lands whole", async () => {
    const page = customerPage(); const code = page.box("code");
    code.focus(); code.type(x(31)); code.enter();
    const reading = page.load();
    await settled();
    await page.answerRead({ ...STORED, code: "BOLT", other: "o1" });
    await reading;
    expect(page.state()).toEqual({ ...STORED, code: "BOLT", other: "o1" });
    expect(code.shown()).toBe(x(31));
  });

  it("the three Standing notes are textareas and take no Enter commit: Enter is a new line", () => {
    const tag = boxTag("orderNotes");
    expect(tag.name).toBe("textarea");
    expect(tag.attr("onKeyDown")).toBeUndefined();
    // One <textarea> in the source draws all three.
    for (const key of STANDING_NOTES) expect(boxTag(key).text).toBe(tag.text);
  });
});

// What these cases prove is the OUTCOME: a blank is refused in the page's banner and is never
// held. They do not prove an order: a blank is never too long, so the hold sends it to the box's
// commit with or without `pageRefuses` (the page's own comment at `commitHeaderText` says so).
describe("a blank Customer code or Customer name is the page's to refuse, not the hold's (ruling 17, PR 6: rows T-62 and T-64)", () => {
  const BLANKS = [
    { key: "code" as const, sentence: "Customer code is required." },
    { key: "name" as const, sentence: "Customer name is required." },
  ];

  it.each(BLANKS)("$key left blank is refused in the page's banner as before, sends nothing, and is put back, not held", async ({ key, sentence }) => {
    for (const typed of ["", "   "]) {
      const page = customerPage(); const box = page.box(key);
      box.focus(); box.type(typed); box.blur();
      await settled();
      expect(page.setError.mock.calls).toEqual([[sentence]]);
      expect(page.save).not.toHaveBeenCalled();
      expect(page.api).not.toHaveBeenCalled();
      expect(box.held()).toBeUndefined();
      expect(box.sentence()).toBeNull();
      expect(box.shown()).toBe(STORED[key]);
      expect(page.state()).toEqual(STORED);
    }
  });

  it.each(BLANKS)("$key held, then emptied: the held text goes, the blank is refused in the page's sentence, and the box shows the stored value", async ({ key, sentence }) => {
    const page = customerPage(); const box = page.box(key);
    box.focus(); box.type(x(201)); box.blur();
    expect(box.held()).toBe(x(201));
    box.focus(); box.type("  "); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(page.setError.mock.calls).toEqual([[sentence]]);
    expect(page.save).not.toHaveBeenCalled();
    expect(page.api).not.toHaveBeenCalled();
    expect(box.shown()).toBe(STORED[key]);
    expect(page.state()).toEqual(STORED);
  });

  it.each(BLANKS)("$key: a blank Enter is refused as the blur is, and leaving the box after it sends and says nothing more", async ({ key, sentence }) => {
    const page = customerPage(); const box = page.box(key);
    box.focus(); box.type(""); box.enter();
    expect(page.setError.mock.calls).toEqual([[sentence]]);
    expect(box.shown()).toBe(STORED[key]);
    box.blur();
    await settled();
    expect(page.setError.mock.calls).toEqual([[sentence]]);
    expect(page.save).not.toHaveBeenCalled();
  });

  it("the other six take a blank: it fits, and is saved as a blank always was", async () => {
    for (const key of ["phone", "orderNotes", "shippingNotes", "invoiceNotes", "defaultPo", "invoiceFolder"] as const) {
      const page = customerPage(); const box = page.box(key);
      box.focus(); box.type(""); box.blur();
      await settled();
      expect(box.held()).toBeUndefined();
      expect(page.save.mock.calls).toEqual([[{ [key]: "" }]]);
    }
  });
});

describe("T-71: the Invoice folder is measured and sent normalised", () => {
  it("a paste past the limit as typed and within it normalised is not held: it is sent normalised, as before", async () => {
    // 1,000 characters once the quotes, the padding and the trailing backslash are gone.
    const pasted = `  "${folder(1000)}\\"  `;
    expect(pasted.length).toBeGreaterThan(1000);
    expect(normalizeInvoiceFolder(pasted)).toBe(folder(1000));
    const page = customerPage(); const box = page.box("invoiceFolder");
    box.focus(); box.type(pasted); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(page.save.mock.calls).toEqual([[{ invoiceFolder: folder(1000) }]]);
    expect(sent(page)).toEqual([put({ invoiceFolder: folder(1000) })]);
    // The notice clears as the save is sent, as before the hold.
    expect(page.setFolderFoundFor.mock.calls).toEqual([[null]]);
  });

  it("a paste past the limit normalised is held as it was pasted, quotes and all, and the customer keeps the stored folder", async () => {
    const pasted = `"${folder(1001)}"`;
    const page = customerPage(); const box = page.box("invoiceFolder");
    box.focus(); box.type(pasted); box.blur();
    await settled();
    nothingSent(page);
    expect(box.held()).toBe(pasted);
    expect(box.sentence()).toBe("Invoice folder must be at most 1,000 characters.");
    expect(page.state()).toEqual(STORED);
    // The notice is not touched by a text that was never sent.
    expect(page.setFolderFoundFor).not.toHaveBeenCalled();
  });

  it("held, then pasted as the stored folder in another spelling: it reads as the stored value, so it is released and nothing is sent", async () => {
    const page = customerPage(); const box = page.box("invoiceFolder");
    box.focus(); box.type(folder(1001)); box.blur();
    page.setC.mockClear();
    box.focus(); box.type('"Z:/Customers/Acme/"'); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(box.shown()).toBe(ACME);
    nothingSent(page);
    expect(page.state()).toEqual(STORED);
  });

  it("held, then the stored folder pasted in another spelling and Enter pressed: released, and neither the Enter nor leaving the box sends anything", async () => {
    const page = customerPage(); const box = page.box("invoiceFolder");
    box.focus(); box.type(folder(1001)); box.blur();
    box.focus(); box.type('"Z:/Customers/Acme/"'); box.enter();
    expect(box.held()).toBeUndefined();
    expect(box.shown()).toBe(ACME);
    box.blur();
    await settled();
    expect(page.save).not.toHaveBeenCalled();
    expect(page.api).not.toHaveBeenCalled();
    expect(page.setError).not.toHaveBeenCalled();
    expect(page.state()).toEqual(STORED);
  });

  it("held, then shortened: the page's own commit sends it normalised and shows the notice once it lands", async () => {
    const page = customerPage(); const box = page.box("invoiceFolder");
    box.focus(); box.type(folder(1001)); box.blur();
    box.focus(); box.type('"z:/Customers/Beta/"'); box.blur();
    expect(box.held()).toBeUndefined();
    expect(page.save.mock.calls).toEqual([[{ invoiceFolder: "z:\\Customers\\Beta" }]]);
    await settled();
    page.puts()[0].resolve({ ok: true });
    await settled();
    expect(page.setFolderFoundFor.mock.calls).toEqual([[null], ["z:\\Customers\\Beta"]]);
    expect(page.state()?.invoiceFolder).toBe("z:\\Customers\\Beta");
  });

  // The lane's choice under the owner's delegation (PR 7b fix round 1), mirroring the approved
  // rule that Saved is never drawn beside a held box: "Folder found." speaks for the stored folder,
  // so it is not drawn beside a held text, and no new sentence is said in its place.
  it("\"Folder found.\" is not drawn while the box is held, the hold never clears what it speaks for, and Restore draws it again", async () => {
    const page = customerPage(); const box = page.box("invoiceFolder");
    const BOLT = "Z:\\Customers\\Bolt";
    // A folder is saved and found in this visit: the notice is drawn for it.
    box.focus(); box.type(BOLT); box.blur();
    await settled();
    page.puts()[0].resolve({ ok: true });
    await settled();
    expect(page.state()?.invoiceFolder).toBe(BOLT);
    expect(page.folderFoundFor()).toBe(BOLT);
    expect(page.folderNoticeShows()).toBe(true);
    const callsBeforeTheHold = page.setFolderFoundFor.mock.calls.length;
    // A paste that is too long is held over it: the notice is not drawn beside Not saved.
    box.focus(); box.type(folder(1001)); box.blur();
    await settled();
    expect(box.held()).toBe(folder(1001));
    expect(page.folderNoticeShows()).toBe(false);
    // The hold wrote nothing to the notice's state: it still speaks for the stored folder.
    expect(page.setFolderFoundFor.mock.calls).toHaveLength(callsBeforeTheHold);
    expect(page.folderFoundFor()).toBe(BOLT);
    // Restore: the stored folder is in the box again, and it is still the found one.
    box.restore();
    expect(box.shown()).toBe(BOLT);
    expect(page.folderNoticeShows()).toBe(true);
    expect(page.setFolderFoundFor.mock.calls).toHaveLength(callsBeforeTheHold);
    expect(page.puts()).toHaveLength(1);
  });

  it("with no folder found there is no notice to draw, held or not", () => {
    const page = customerPage(); const box = page.box("invoiceFolder");
    expect(page.folderNoticeShows()).toBe(false);
    box.focus(); box.type(folder(1001)); box.blur();
    expect(page.folderNoticeShows()).toBe(false);
    box.restore();
    expect(page.folderNoticeShows()).toBe(false);
  });

  it("the notice's span is drawn on that one condition (a source pin: no test renders the page)", () => {
    expect(oneLine(renderedFrom(PAGE_FILE, "span").find((text) => text.includes("FOLDER_FOUND"))))
      .toBe('folderNoticeShows && <span role="status" className="ml-2 text-xs text-ink-800">{FOLDER_FOUND}</span>');
  });

  it("a folder the server refuses is the save's refusal, as before: the banner, the rollback read, and nothing held", async () => {
    const page = customerPage(); const box = page.box("invoiceFolder");
    box.focus(); box.type("Z:\\Customers\\Beta"); box.blur();
    await settled();
    page.puts()[0].reject(new ApiError("No folder was found at that path. Check it in Windows Explorer, then paste it again.", 400));
    await settled();
    expect(page.rollbackLoad).toHaveBeenCalledOnce();
    await page.answerRead(STORED);
    expect(page.setError.mock.calls).toEqual([["No folder was found at that path. Check it in Windows Explorer, then paste it again."]]);
    expect(box.held()).toBeUndefined();
    expect(box.shown()).toBe(ACME);
    expect(page.setFolderFoundFor.mock.calls.at(0)).toEqual([null]);
  });
});

describe("every other refusal of these boxes is the page's save's, as before", () => {
  it.each(BOXES)("$label: a text that fits and the server refuses is sent, rolled back by the save's own read, and said in the banner; nothing is held", async ({ key, fits }) => {
    const page = customerPage(); const box = page.box(key);
    box.focus(); box.type(fits); box.blur();
    await settled();
    expect(sent(page)).toEqual([put({ [key]: fits })]);
    page.puts()[0].reject(new ApiError("A customer with that code already exists", 400));
    await settled();
    expect(page.rollbackLoad).toHaveBeenCalledOnce();
    await page.answerRead(STORED);
    expect(page.setError.mock.calls).toEqual([["A customer with that code already exists"]]);
    expect(box.held()).toBeUndefined();
    expect(page.store.get().size).toBe(0);
    expect(page.state()).toEqual(STORED);
    expect(box.shown()).toBe(STORED[key]);
    expect(page.savedMarks.mark).not.toHaveBeenCalled();
  });

  it.each(BOXES)("$label: a box the operator did not change sends nothing and is never held, whatever it stores", async ({ key, tooLong }) => {
    // A stored value past the limit (older data) is never refused: the box was not touched.
    const page = customerPage({ ...STORED, [key]: tooLong }); const box = page.box(key);
    box.focus(); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    nothingSent(page);
  });
});

describe("a box that is not held is the guard's, as before the hold", () => {
  it.each(BOXES)("$label: typing while a reload lands keeps the keystrokes, since the box still registers its key with the guard, and the blur saves them once", async ({ key, fits }) => {
    const page = customerPage(); const box = page.box(key);
    box.focus(); box.type(fits);
    const reading = page.load();
    await settled();
    await page.answerRead({ ...STORED, other: "o1" });
    await reading;
    expect(page.state()).toEqual({ ...STORED, [key]: fits, other: "o1" });
    box.blur();
    await settled();
    expect(page.save.mock.calls).toEqual([[{ [key]: fits }]]);
    expect(box.held()).toBeUndefined();
  });

  it.each(BOXES)("$label: after Restore with the cursor still in the box, typing goes to the customer again and a reload beside it keeps the keystrokes", async ({ key, tooLong, fits }) => {
    const page = customerPage(); const box = page.box(key);
    box.focus(); box.type(tooLong); box.blur();
    box.focus();
    box.restore();
    box.type(fits);
    expect(page.state()?.[key]).toBe(fits);
    const reading = page.load();
    await settled();
    await page.answerRead({ ...STORED, other: "o1" });
    await reading;
    expect(page.state()).toEqual({ ...STORED, [key]: fits, other: "o1" });
    box.blur();
    await settled();
    expect(page.save.mock.calls).toEqual([[{ [key]: fits }]]);
  });
});

/** The `label` the page's source hands each input's Saved mark: a literal, or for the Invoice
 *  folder the name of the constant it reads. */
const SAVED_MARK_NAMES: Partial<Record<CustomerHeaderText, string>> = {
  code: "Customer code", name: "Customer name", phone: "Phone", defaultPo: "Default PO", invoiceFolder: "INVOICE_FOLDER_LABEL",
};

describe("what else on the page reads these fields while a box is held", () => {
  it("the customer the page holds, which the title and the subtitle read, shows the stored code and name", () => {
    const page = customerPage();
    for (const key of ["code", "name"] as const) { const box = page.box(key); box.focus(); box.type(x(201)); box.blur(); }
    expect(page.state()).toEqual(STORED);
    const header = jsxTags(PAGE_FILE).filter((tag) => tag.name === "PageHeader");
    // Both are read from `c`, the stored customer, never from the text a box shows.
    expect(header.map((tag) => [oneLine(tag.attr("title")), tag.attr("subtitle")])).toEqual([["`${c.code} — ${c.name}`", "customerSubtitle(c)"]]);
  });

  it.each(INPUTS)("$label: its Saved mark is drawn through savedUnlessHeld, over the text the box shows", ({ key }) => {
    // The header's mark, by the header's own reading of the box: a row cell's mark names its field
    // too (`"name"`, `"phone"`), and reads `cellShows`.
    const marks = jsxTags(PAGE_FILE).filter((tag) => tag.name === "SavedMark" && tag.attr("show")?.includes(`boxShows("${key}")`));
    expect(marks.map((tag) => tag.attr("show"))).toEqual([`savedUnlessHeld(holds.held, "${key}", savedMarks.shows("${key}", boxShows("${key}")))`]);
    // The mark's own name is as it was before the hold: each box's own, written out. Phone's mark
    // is named `Phone` where its box is named `Customer phone`; the folder's reads the constant.
    expect(marks[0].attr("label")).toBe(SAVED_MARK_NAMES[key]);
  });

  it("no box reads Saved and Not saved together: a held box reads no Saved, over a value saved earlier in the visit or typed back to it", async () => {
    const page = customerPage(); const po = page.box("defaultPo");
    po.focus(); po.type("PO-8"); po.blur();
    await settled();
    page.puts()[0].resolve({ ok: true });
    await settled();
    const [mark] = jsxTags(PAGE_FILE).filter((tag) => tag.name === "SavedMark" && tag.attr("show")?.includes('"defaultPo"'));
    const shows = () => {
      const held = page.store.get(); const c = page.state()!;
      const boxShows = (key: CustomerHeaderText) => shownText(held, key, c[key]);
      return run<boolean>(mark.attr("show")!, { savedMarks: page.savedMarks, boxShows, savedUnlessHeld, holds: { held } });
    };
    expect(shows()).toBe(true);
    // Held over that saved value: the customer still holds it, the box shows the long text. No Saved.
    po.focus(); po.type(x(201)); po.blur();
    expect(page.state()?.defaultPo).toBe("PO-8");
    expect(shows()).toBe(false);
    // Still held, and typed to the text the page's record of landed saves would call Saved.
    po.focus(); po.type("PO-8");
    expect(page.savedMarks.shows("defaultPo", po.shown())).toBe(true);
    expect(shows()).toBe(false);
    // Released by the blur (the text is the stored value): not held, and Saved again.
    po.blur();
    expect(shows()).toBe(true);
    po.focus(); po.type(x(201)); po.blur();
    expect(shows()).toBe(false);
    po.restore();
    expect(shows()).toBe(true);
  });
});

describe("the eight boxes in the page's source", () => {
  it.each(BOXES)("$label: shows the held text over the customer, types through the hold first, and commits by its key on blur (and on Enter, a single-line box)", ({ key }) => {
    const tag = boxTag(key);
    const k = spelled(key);
    expect(tag.attr("value")).toBe(`boxShows(${k})`);
    expect(oneLine(tag.attr("onChange"))).toBe(isNote(key)
      ? "(e) => { if (!typeHeld(holds.store, key, e.target.value)) patchDraft({ [key]: e.target.value }); }"
      : `(e) => { if (!typeHeld(holds.store, "${key}", e.target.value)) patchDraft({ ${key}: e.target.value }); }`);
    expect(tag.attr("onBlur")).toBe(`(e) => onBlurHeld(e, ${k})`);
    expect(tag.attr("onKeyDown")).toBe(tag.name === "textarea" ? undefined : `(e) => onEnterHeld(e, ${k})`);
    expect(tag.name).toBe(isNote(key) ? "textarea" : "input");
    expect(tag.attr("readOnly")).toBe("!canEdit.allowed");
    // aria-invalid and aria-describedby, while held, through the one helper.
    expect(tag.text).toContain(`{...heldBoxAttributes(holds.held, ${k})}`);
  });

  it("the three Standing notes are drawn from the leaf's list, each under its own words", () => {
    const source = readFileSync(join(SRC, PAGE), "utf8");
    expect(source).toContain("{STANDING_NOTES.map((key) => (");
    expect(source).toContain("{CUSTOMER_HEADER_TEXTS[key].name}");
    expect([...STANDING_NOTES]).toEqual(["orderNotes", "shippingNotes", "invoiceNotes"]);
  });

  it("the page draws one HeldLine, by the box's key: registered under the sentence's subject, named for the box's accessible name", () => {
    const tag = heldLineTag();
    expect(oneLine(tag.text)).toBe(
      "<HeldLine id={heldSentenceId(key)} label={CUSTOMER_HEADER_TEXTS[key].box.label} boxName={CUSTOMER_HEADER_TEXTS[key].name} "
      + "sentence={heldSentence(holds.held, key, CUSTOMER_HEADER_TEXTS[key].box)} onRestore={() => restoreHeld(holds.store, key)} />");
    const source = parse();
    const declared = all(source, ts.isVariableDeclaration).filter((d) => ts.isIdentifier(d.name) && d.name.text === "heldLine");
    expect(declared).toHaveLength(1);
    expect(oneLine(declared[0].initializer!.getText(source))).toMatch(/^\(key: CustomerHeaderText\) => \(\s*<HeldLine /);
  });

  it.each(BOXES)("$label: its mark, Restore and sentence are drawn after its <label>, never inside it", ({ key }) => {
    const source = parse();
    const k = spelled(key);
    const calls = all(source, ts.isCallExpression).filter((call) => call.expression.getText(source) === "heldLine" && call.arguments[0]?.getText(source) === k);
    expect(calls, `heldLine(${k})`).toHaveLength(1);
    // `{heldLine(key)}` is a child of a <div>, and the element before it is the <label> that holds
    // the box: a Restore button inside that label would join the box's accessible name.
    const expression = calls[0].parent;
    expect(ts.isJsxExpression(expression)).toBe(true);
    const parent = expression.parent;
    expect(ts.isJsxElement(parent) && parent.openingElement.tagName.getText(source)).toBe("div");
    const children = (parent as ts.JsxElement).children.filter((child) => !ts.isJsxText(child));
    expect(children).toHaveLength(2);
    expect(ts.isJsxElement(children[0]) && children[0].openingElement.tagName.getText(source)).toBe("label");
    expect(children[0].getText(source)).toContain(`noteFocus(${k})`);
    expect(children[0].getText(source)).not.toContain("heldLine");
    expect(children[1]).toBe(expression);
  });

  it.each(BOXES)("$label registers as $label, is named $name for its mark and Restore, and its sentence is its box's", ({ key, label, name, sentence, tooLong }) => {
    const page = customerPage(); const box = page.box(key);
    expect(box.sentence()).toBeNull();
    expect(box.registersAs()).toBe(label);
    expect(box.boxName()).toBe(name);
    box.focus(); box.type(tooLong); box.blur();
    expect(box.sentence()).toBe(sentence);
    // The sentence is the registered name and the limit: "its sentence's subject".
    expect(sentence.startsWith(`${label} must be at most `)).toBe(true);
    // The accessible name is the box's own: the aria-label of an input, the words of a note's label.
    const tag = boxTag(key);
    if (tag.name === "input") expect([name, "INVOICE_FOLDER_LABEL"]).toContain(tag.attr("aria-label"));
    else expect(tag.attr("aria-label")).toBeUndefined();
  });

  it("the page states no limit and no sentence of its own: each comes from the box the server's schema reads", () => {
    const text = readFileSync(join(SRC, PAGE), "utf8");
    expect(text).not.toMatch(/must be at most/);
    expect(text).toContain("box: (key) => CUSTOMER_HEADER_TEXTS[key].box,");
    expect(Object.fromEntries(Object.entries(CUSTOMER_HEADER_TEXTS).map(([key, text]) => [key, text.box]))).toEqual({
      code: { label: "Customer code", max: 30, trim: true },
      name: { label: "Customer name", max: 200, trim: true },
      phone: { label: "Phone", max: 50, trim: true },
      orderNotes: { label: "Standing notes: At order entry", max: 4000 },
      shippingNotes: { label: "Standing notes: At shipping", max: 4000 },
      invoiceNotes: { label: "Standing notes: At invoicing", max: 4000 },
      defaultPo: { label: "Default PO", max: 200 },
      invoiceFolder: { label: "Invoice folder", max: 1000 },
    });
    // At order entry reads the pasted Order notes column's limit: the leaf states it once.
    const leaf = readFileSync(join(SRC, "lib/customer-boxes.ts"), "utf8");
    expect(leaf).toContain('export const STANDING_ORDER_NOTES: TextBox = { label: "Standing notes: At order entry", max: PASTED_ORDER_NOTES.max };');
  });

  it("the hold is handed the page's own commits, the folder's normaliser and the page's blank check", () => {
    const source = parse();
    const hold = all(source, ts.isVariableDeclaration).filter((d) => ts.isIdentifier(d.name) && d.name.text === "headerHold");
    expect(hold).toHaveLength(1);
    const text = oneLine(hold[0].initializer!.getText(source))!;
    expect(text).toContain("guard: editGuard,");
    expect(text).toContain("putBack: (key, stored) => patchDraft({ [key]: stored }),");
    expect(text).toContain("save: commitHeaderText,");
    expect(text).toContain('normalize: (key) => (key === "invoiceFolder" ? normalizeInvoiceFolder : undefined),');
    expect(text).toContain('pageRefuses: (key, text) => (key === "code" || key === "name") && customerHeaderRefusal(key, text) !== null,');
  });
});

describe("a held box is unsaved work: the leave prompt's label and the tab badge", () => {
  /** The registration, applied by hand. Nothing in node runs a component's effects, so the one
   *  line of `useUnsavedSection`'s effect (mark while dirty, else clear) is retyped here and fed
   *  what the PAGE hands each box's HeldLine in this render: the name to register under, and
   *  whether it is held (a HeldLine is held exactly while it has a sentence, which is what
   *  `HeldMark` is handed: tests/held-mark.test.tsx). */
  const applyRegistrations = (page: Page) => {
    for (const { key } of BOXES) {
      const box = page.box(key);
      if (box.sentence() !== null) markUnsaved(`held-test-${key}`, box.registersAs());
      else clearUnsaved(`held-test-${key}`);
    }
  };
  afterEach(() => { for (const { key } of BOXES) clearUnsaved(`held-test-${key}`); });

  it.each(BOXES)("$label held, through the page's handlers, with its registration applied by hand: it is listed as $label, its tab badges, and both clear once restored", ({ key, label, tab, tooLong }) => {
    const page = customerPage(); const box = page.box(key);
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    expect(tabsWithUnsaved(customerTabs(), unsavedLabels())).toEqual(new Set());

    box.focus(); box.type(tooLong); box.blur();
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([label]);
    expect(tabsWithUnsaved(customerTabs(), unsavedLabels())).toEqual(new Set([tab]));

    // Typing in the held box, and a text that would fit, change nothing until the commit.
    box.focus(); box.type("ok");
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([label]);

    box.restore();
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    expect(tabsWithUnsaved(customerTabs(), unsavedLabels())).toEqual(new Set());
  });

  it("typing, and a save in flight, register nothing: only a held box does (registrations applied by hand)", async () => {
    const page = customerPage(); const po = page.box("defaultPo");
    po.focus(); po.type("PO-8");
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    po.blur();
    await settled();
    expect(page.puts()).toHaveLength(1);
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
  });

  it("the tab leaf lists each box's registered name on the tab the page draws it on, and nothing else", () => {
    const source = readFileSync(join(SRC, PAGE), "utf8");
    const panel = (from: string, to: string) => source.slice(source.indexOf(from), source.indexOf(to));
    const overview = panel("overview: (", "addresses: (");
    const terms = panel("terms: (", "defaults: (");
    const onOverview = BOXES.filter((b) => b.tab === "overview");
    const onTerms = BOXES.filter((b) => b.tab === "terms");
    for (const { key } of onOverview) expect(overview, key).toContain(`noteFocus(${spelled(key)})`);
    for (const { key } of onTerms) expect(terms, key).toContain(`noteFocus(${spelled(key)})`);
    expect(jsxTags(PAGE_FILE).filter((tag) => tag.attr("onFocus")?.startsWith("noteFocus(")).map((tag) => tag.attr("onFocus"))).toEqual([
      'noteFocus("code")', 'noteFocus("name")', 'noteFocus("phone")', "noteFocus(key)", 'noteFocus("defaultPo")', 'noteFocus("invoiceFolder")',
    ]);
    const tabs = customerTabs();
    expect(tabs.find((t) => t.key === "overview")?.sections).toEqual(onOverview.map((b) => b.label));
    expect(tabs.find((t) => t.key === "terms")?.sections).toEqual(onTerms.map((b) => b.label));
    for (const t of tabs.filter((tab) => !["overview", "terms"].includes(tab.key))) expect(t.sections).toEqual([]);
    // The labels the leaf types are the ones the boxes word their sentences with.
    expect(BOXES.map((b) => CUSTOMER_HEADER_TEXTS[b.key].box.label)).toEqual(BOXES.map((b) => b.label));
  });

  it("the page mounts the tabs from the leaf, hands the registry no scope, and gates nothing on unsaved work", () => {
    const tabs = jsxTags(PAGE_FILE).filter((tag) => tag.name === "RecordTabs");
    expect(tabs.map((tag) => tag.attr("tabs"))).toEqual(["customerTabs()"]);
    // Nothing on this page archives paper or replaces rows over a held box: it reads the unsaved
    // registry nowhere, so no control takes a title from it. Parsed: a comment is not a use.
    for (const name of ["useUnsavedPresent", "unsavedPresentInScope", "unsavedPresentExcluding", "askDiscard", "confirmDiscard", "useUnsavedSection", "SaveButton", "anyHeld"]) {
      expect(`${name}: ${mentions(PAGE_FILE, name)}`).toBe(`${name}: 0`);
    }
  });
});
