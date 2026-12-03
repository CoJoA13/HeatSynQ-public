// Ruling 17, PR 7a, Task 1 (WORDING-TABLE.md rows T1 to T4): the order hub's PO number, VS
// reference, Customer job and Order notes KEEP a text that is too long. Nothing is sent, the text
// stays in its box marked Not saved, and the order the page holds goes on holding the stored value.
//
// What runs here is the page's own code. Each box's `onFocus`, `onChange`, `onBlur`, `onKeyDown`
// and `value` are read from the page's JSX and run as written; `heldHeader`, `headerHold`, `noteFocus`,
// `onBlurSave`, `onEnterSave`, `shown`, `patchDraft`, `saveOrder`, `serial`, `applyMutation` and
// `load` are lifted from the page's source (tests/helpers/source-lift.ts says why); and under them
// run the real edit guard, the real hold (src/lib/held-boxes.ts over src/lib/held-texts.ts), the
// real mutation gate, write registry and drain. Only the network is a stand-in: `api` answers a
// promise the case settles by hand, so a payload lands exactly where the case says.
//
// A "render" here is the scope the handlers close over, rebuilt before every event from the state
// as it then stands: the order, and the overlay's snapshot. That is what React hands a handler.
//
// What it does not prove. No browser runs and nothing is drawn: the mark, Restore and the sentence
// are tests/held-mark.test.tsx, and what the screen does with them is the `enter-saves` flow. React's
// update queue is not run either: a state setter here applies at once.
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
import { ORDER_HEADER_TEXTS, type OrderHeaderText } from "../src/lib/order-boxes";
import { makeMutationGate } from "../src/lib/use-latest";
import { drainOtherKeys, makeWriteSignals, reReadAfter } from "../src/lib/drain-queue";
import { keepTravelerPrinted } from "../src/lib/traveler-printed";
import { ApiError, UnreadableAnswerError } from "../src/lib/fetcher";
import { recordSaved, savedShows, type SavedRecord } from "../src/lib/saved-mark";
import { clearUnsaved, markUnsaved, unsavedLabels, unsavedPresentExcluding } from "../src/lib/unsaved-guard";
import { NOT_PRINTED_ON_A_TAG, TAGS_UNSAVED_TITLE, containerTagsGate } from "../src/lib/container-tags-gate";
import { orderHubTabs } from "../src/lib/order-hub-tabs";
import { tabsWithUnsaved } from "../src/lib/record-tabs";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const HUB = "app/orders/[id]/page.tsx";
const HUB_FILE = `src/${HUB}`;

const parsed = new Map<string, ts.SourceFile>();
function parse(file: string): ts.SourceFile {
  if (!parsed.has(file)) {
    parsed.set(file, ts.createSourceFile(file, readFileSync(join(SRC, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
  }
  return parsed.get(file)!;
}
/** The one function declaration named `name` in the hub's file, run over `environment`. */
function fn<T>(name: string, environment: Record<string, unknown>): T {
  const source = parse(HUB);
  const found = all(source, ts.isFunctionDeclaration).filter((f) => f.name?.text === name);
  expect(found, `the hub declares function ${name} once`).toHaveLength(1);
  return run<T>(found[0].getText(source), environment);
}
/** The one `const name = …` in the hub's file, its initializer run over `environment`. */
function constant<T>(name: string, environment: Record<string, unknown>): T {
  const source = parse(HUB);
  const found = all(source, ts.isVariableDeclaration).filter((d) => ts.isIdentifier(d.name) && d.name.text === name && d.initializer);
  expect(found, `the hub declares const ${name} once`).toHaveLength(1);
  return run<T>(found[0].initializer!.getText(source), environment);
}
/** The one `<input>` or `<textarea>` whose `onFocus` registers `key`. */
function boxTag(key: OrderHeaderText): JsxTag {
  const found = jsxTags(HUB_FILE).filter((tag) => ["input", "textarea"].includes(tag.name) && tag.attr("onFocus") === `noteFocus("${key}")`);
  expect(found.map((tag) => tag.text), `the box whose onFocus is noteFocus("${key}")`).toHaveLength(1);
  return found[0];
}
const oneLine = (text: string | undefined) => text?.replace(/\s+/g, " ");
/** The HeldLine the page draws for box `key`. */
function heldLineTag(key: OrderHeaderText): JsxTag {
  const found = jsxTags(HUB_FILE).filter((tag) => tag.name === "HeldLine" && tag.attr("id") === `heldSentenceId("${key}")`);
  expect(found, `the HeldLine of ${key}`).toHaveLength(1);
  return found[0];
}
/** The `onRestore` the page hands the box's HeldLine, as written. */
const restoreOf = (key: OrderHeaderText): string => heldLineTag(key).attr("onRestore")!;

type Order = {
  id: string; poNumber: string; vsOrderNumber: string; customerJobNo: string; notes: string;
  travelerPrinted: boolean; other: string;
};
const STORED: Order = {
  id: "order-1", poNumber: "PO-7", vsOrderNumber: "VS-1", customerJobNo: "JOB-1", notes: "stored notes",
  travelerPrinted: false, other: "o0",
};
type Request = { url: string; init?: { method?: string; body?: string }; resolve: (answer: unknown) => void; reject: (error: unknown) => void };

/** Lets every promise the handlers left running settle. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const enterKey = (value: string) => ({ key: "Enter", currentTarget: { value }, preventDefault() {} });

function hub(stored: Order = STORED) {
  const editGuard = makeEditGuard();
  const store = makeHeldStore();
  let order: Order | null = { ...stored };
  const setOrder = vi.fn((next: Order | null | ((cur: Order | null) => Order | null)) => {
    order = typeof next === "function" ? next(order) : next;
  });
  const setError = vi.fn();
  const requests: Request[] = [];
  const api = vi.fn((url: string, init?: Request["init"]) =>
    new Promise((resolve, reject) => { requests.push({ url, init, resolve, reject }); }));
  let saved: SavedRecord = {};
  const savedMarks = {
    mark: vi.fn((key: string, value: string) => { saved = recordSaved(saved, key, value, false); }),
    shows: (key: string, text: string) => savedShows(saved, key, text),
  };
  const mutations = makeMutationGate();
  const writes = makeWriteSignals();
  const recoverySource = { begin: () => ({ accept: async () => {}, unavailable: () => {} }) };
  const page = {
    id: "order-1", editGuard, setOrder, setError, api, savedMarks, mutations, writes, recoverySource,
    useCallback: <T>(callback: T) => callback, keepTravelerPrinted, reReadAfter, drainOtherKeys,
    ApiError, UnreadableAnswerError, invalidateHistory: vi.fn(), invalidateOrderShipments: vi.fn(), invalidateOrderCerts: vi.fn(),
    setFinalizedInvoiceId: vi.fn(), queue: { current: new Map<string, Promise<unknown>>() }, inFlight: { current: new Map<string, Promise<unknown>>() },
  };
  // The page's own reads and writes, each behind a spy that counts its calls.
  const applyMutation = vi.fn(constant<(thunk: () => Promise<unknown>) => Promise<void>>("applyMutation", page));
  const load = vi.fn(constant<() => Promise<unknown>>("load", page));
  const serial = vi.fn(fn<(key: string, send: () => Promise<boolean>) => Promise<boolean>>("serial", page));
  const patchDraft = vi.fn(fn<(patch: Partial<Order>) => void>("patchDraft", page));
  const saveOrder = vi.fn(fn<(patch: Partial<Order>) => Promise<boolean>>("saveOrder", { ...page, applyMutation, load, serial }));

  /** One render's scope: what the handlers of that render close over. */
  const render = () => {
    const base = {
      editGuard, holds: { store, held: store.get() }, order, patchDraft, saveOrder, savedMarks,
      heldBoxes, heldFocus, typeHeld, restoreHeld, shownText, heldSentence, savedUnlessHeld, heldBoxAttributes, heldSentenceId,
      ORDER_HEADER_TEXTS,
    };
    const wiring = { ...base, heldHeader: constant<object>("heldHeader", base) };
    const withHold = { ...wiring, headerHold: constant<() => object>("headerHold", wiring) };
    return {
      ...withHold,
      noteFocus: constant("noteFocus", withHold),
      onBlurSave: fn("onBlurSave", withHold),
      onEnterSave: fn("onEnterSave", withHold),
      shown: constant("shown", withHold),
    };
  };
  function box(key: OrderHeaderText) {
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
    };
  }
  /** The requests still out, newest last, by method. */
  const patches = () => requests.filter((r) => r.init?.method === "PATCH");
  const reads = () => requests.filter((r) => r.init === undefined);
  return {
    box, store, state: () => order, setOrder, setError, api, requests, patches, reads, savedMarks,
    saveOrder, applyMutation, load, serial, patchDraft, inFlight: page.inFlight,
    /** A payload from the server, landed through the page's own `applyMutation`. */
    land: (fresh: Order) => applyMutation(async () => fresh),
  };
}
type Hub = ReturnType<typeof hub>;

/** Nothing of a save ran: no call of it, no queue entry, no registered write, no request, no
 *  request-settled signal, no rollback read, no banner line and no Saved mark. */
function nothingSent(page: Hub) {
  expect(page.saveOrder).not.toHaveBeenCalled();
  expect(page.serial).not.toHaveBeenCalled();
  expect(page.applyMutation).not.toHaveBeenCalled();
  expect(page.api).not.toHaveBeenCalled();
  expect(page.inFlight.current.size).toBe(0);
  expect(page.load).not.toHaveBeenCalled();
  expect(page.setError).not.toHaveBeenCalled();
  expect(page.savedMarks.mark).not.toHaveBeenCalled();
}

/** The four boxes: the field each PATCHes, its limit, and its sentence, a literal copied from
 *  WORDING-TABLE.md (T1 to T4). The notes' sentence says Notes; the box registers as Order notes. */
const BOXES: { row: string; key: OrderHeaderText; max: number; sentence: string; label: string }[] = [
  { row: "T1", key: "poNumber", max: 200, sentence: "PO number must be at most 200 characters.", label: "PO number" },
  { row: "T2", key: "vsOrderNumber", max: 60, sentence: "VS reference must be at most 60 characters.", label: "VS reference" },
  { row: "T3", key: "customerJobNo", max: 60, sentence: "Customer job must be at most 60 characters.", label: "Customer job" },
  { row: "T4", key: "notes", max: 4000, sentence: "Notes must be at most 4,000 characters.", label: "Order notes" },
];
const LONG_PO = "P".repeat(201);

afterEach(() => { for (const key of ["held-test-a", "held-test-b"]) clearUnsaved(key); });

describe.each(BOXES)("$row: the hub's $label, a text past $max characters", ({ key, max, sentence }) => {
  const tooLong = "x".repeat(max + 1);

  it(`is held under ${JSON.stringify(sentence)}: nothing is sent, the box keeps the text, and the order is put back to the stored value`, async () => {
    const page = hub(); const box = page.box(key);
    box.focus(); box.type(tooLong);
    // While it is typed the text is in the order, as every header box's is.
    expect(page.state()?.[key]).toBe(tooLong);
    box.blur();
    await settled();
    nothingSent(page);
    expect(box.held()).toBe(tooLong);
    expect(box.sentence()).toBe(sentence);
    expect(box.shown()).toBe(tooLong);
    expect(page.state()).toEqual(STORED);
  });

  it("a text exactly at the limit is saved as before, and is not held", async () => {
    const page = hub(); const box = page.box(key);
    const atLimit = "x".repeat(max);
    box.focus(); box.type(atLimit); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(page.saveOrder.mock.calls).toEqual([[{ [key]: atLimit }]]);
    expect(page.patches().map((r) => [r.url, r.init?.body])).toEqual([["/api/orders/order-1", JSON.stringify({ [key]: atLimit })]]);
    page.patches()[0].resolve({ ...STORED, [key]: atLimit });
    await settled();
    expect(page.state()?.[key]).toBe(atLimit);
    expect(page.savedMarks.mark.mock.calls).toEqual([[key, atLimit]]);
  });

  it("the text is measured as typed: spaces count, as the server's schema counts them", async () => {
    const page = hub(); const box = page.box(key);
    const padded = `${"x".repeat(max)} `;
    box.focus(); box.type(padded); box.blur();
    await settled();
    nothingSent(page);
    expect(box.held()).toBe(padded);
    expect(box.sentence()).toBe(sentence);
  });
});

describe("a held box, visited again", () => {
  /** A hub whose PO number box already holds a text too long, the cursor elsewhere, with every
   *  spy cleared: what the cases below count is what happens after the hold. */
  function heldPo(stored: Order = STORED) {
    const page = hub(stored); const po = page.box("poNumber");
    po.focus(); po.type(LONG_PO); po.blur();
    expect(po.held()).toBe(LONG_PO);
    for (const spy of [page.setOrder, page.patchDraft]) spy.mockClear();
    return { page, po };
  }

  it("a second refusal keeps it held with the text now in the box, and writes nothing into the order", async () => {
    const { page, po } = heldPo();
    const longer = `${LONG_PO}-more`;
    po.focus(); po.type(longer);
    // Typing into a held box writes the overlay, never the order.
    expect(page.patchDraft).not.toHaveBeenCalled();
    expect(page.state()).toEqual(STORED);
    po.blur();
    await settled();
    expect(po.held()).toBe(longer);
    expect(po.sentence()).toBe("PO number must be at most 200 characters.");
    expect(po.shown()).toBe(longer);
    // Not one write of the order across the whole second visit: not the typed text, and not a
    // second put-back either (the commit's at-focus argument is not what decides it).
    expect(page.setOrder).not.toHaveBeenCalled();
    expect(page.state()).toEqual(STORED);
    nothingSent(page);
  });

  it("tabbing through it sends nothing, keeps the text and its mark, and changes nothing at all", async () => {
    const { page, po } = heldPo();
    const before = page.store.get();
    po.focus(); po.blur();
    await settled();
    expect(page.store.get()).toBe(before);
    expect(po.shown()).toBe(LONG_PO);
    expect(page.setOrder).not.toHaveBeenCalled();
    nothingSent(page);
    // And Enter over the unchanged text is the same.
    po.focus(); po.enter();
    await settled();
    expect(page.store.get()).toBe(before);
    nothingSent(page);
  });

  it("a payload that lands while the cursor is in it lands whole: the order takes the new stored value and the box keeps its text", async () => {
    const { page, po } = heldPo();
    po.focus(); po.type(`${LONG_PO}!`);
    await page.land({ ...STORED, poNumber: "PO-8", other: "o1" });
    expect(page.state()).toEqual({ ...STORED, poNumber: "PO-8", other: "o1" });
    expect(po.shown()).toBe(`${LONG_PO}!`);
    // A second payload still lands whole: the guard learned the first one's value.
    await page.land({ ...STORED, poNumber: "PO-9", other: "o2" });
    expect(page.state()).toEqual({ ...STORED, poNumber: "PO-9", other: "o2" });
    expect(po.shown()).toBe(`${LONG_PO}!`);
    po.blur();
    await settled();
    expect(po.held()).toBe(`${LONG_PO}!`);
    expect(page.state()?.poNumber).toBe("PO-9");
    expect(page.saveOrder).not.toHaveBeenCalled();
  });

  it("a payload that lands while the cursor is elsewhere takes the order and leaves the held text", async () => {
    const { page, po } = heldPo();
    await page.land({ ...STORED, poNumber: "PO-8", other: "o1" });
    expect(page.state()).toEqual({ ...STORED, poNumber: "PO-8", other: "o1" });
    expect(po.shown()).toBe(LONG_PO);
    expect(po.sentence()).toBe("PO number must be at most 200 characters.");
  });

  it("a sibling box's save lands under it: the sibling is stored, and the held text is still in its box", async () => {
    const { page, po } = heldPo();
    const job = page.box("customerJobNo");
    job.focus(); job.type("JOB-2"); job.blur();
    await settled();
    expect(page.patches().map((r) => r.init?.body)).toEqual([JSON.stringify({ customerJobNo: "JOB-2" })]);
    page.patches()[0].resolve({ ...STORED, customerJobNo: "JOB-2" });
    await settled();
    expect(page.state()).toEqual({ ...STORED, customerJobNo: "JOB-2" });
    expect(po.shown()).toBe(LONG_PO);
    expect(job.held()).toBeUndefined();
  });

  it("typed back to the stored value it is released, and nothing is sent", async () => {
    const { page, po } = heldPo();
    po.focus(); po.type("PO-7"); po.blur();
    await settled();
    expect(po.held()).toBeUndefined();
    expect(page.store.get().size).toBe(0);
    expect(po.shown()).toBe("PO-7");
    expect(page.setOrder).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("typed back to the stored value and Enter pressed, it is released; leaving the box then sends nothing", async () => {
    const { page, po } = heldPo();
    po.focus(); po.type("PO-7"); po.enter();
    expect(po.held()).toBeUndefined();
    po.blur();
    await settled();
    nothingSent(page);
    expect(page.state()).toEqual(STORED);
  });

  it("the stored value it is compared with is the one the order holds now, after a payload changed it", async () => {
    const { page, po } = heldPo();
    po.focus();
    await page.land({ ...STORED, poNumber: "PO-8" });
    // The value stored NOW, typed back: released, nothing sent.
    po.type("PO-8"); po.blur();
    await settled();
    expect(po.held()).toBeUndefined();
    expect(page.saveOrder).not.toHaveBeenCalled();
  });

  it("a text that reads as an OLDER stored value is a change: it is released and saved once", async () => {
    const { page, po } = heldPo();
    po.focus();
    await page.land({ ...STORED, poNumber: "PO-8" });
    page.applyMutation.mockClear();
    // "PO-7" was the stored value when the box took the cursor; the order holds "PO-8" now.
    po.type("PO-7"); po.blur();
    await settled();
    expect(po.held()).toBeUndefined();
    expect(page.saveOrder.mock.calls).toEqual([[{ poNumber: "PO-7" }]]);
    expect(page.patches().map((r) => r.init?.body)).toEqual([JSON.stringify({ poNumber: "PO-7" })]);
  });

  it("and so it is by Enter: the older stored value typed and Enter pressed is saved once, the cursor kept", async () => {
    const { page, po } = heldPo();
    po.focus();
    await page.land({ ...STORED, poNumber: "PO-8" });
    po.type("PO-7"); po.enter();
    await settled();
    expect(po.held()).toBeUndefined();
    expect(page.saveOrder.mock.calls).toEqual([[{ poNumber: "PO-7" }]]);
    // And the value stored now, typed and entered, is released with nothing sent.
    const again = heldPo();
    again.po.focus();
    await again.page.land({ ...STORED, poNumber: "PO-8" });
    again.po.type("PO-8"); again.po.enter();
    await settled();
    expect(again.po.held()).toBeUndefined();
    expect(again.page.saveOrder).not.toHaveBeenCalled();
  });

  it("shortened to a text that fits, it is released and saved once through the page's own save", async () => {
    const { page, po } = heldPo();
    po.focus(); po.type("PO-8"); po.blur();
    // Released and handed to the save in the blur's own run; the queue sends it a tick later.
    expect(po.held()).toBeUndefined();
    expect(page.saveOrder.mock.calls).toEqual([[{ poNumber: "PO-8" }]]);
    await settled();
    expect(page.serial).toHaveBeenCalledOnce();
    expect(page.applyMutation).toHaveBeenCalledOnce();
    expect(page.patches().map((r) => [r.url, r.init?.method, r.init?.body]))
      .toEqual([["/api/orders/order-1", "PATCH", JSON.stringify({ poNumber: "PO-8" })]]);
    // The save's own optimistic write shows the text while the request is out.
    expect(po.shown()).toBe("PO-8");
    page.patches()[0].resolve({ ...STORED, poNumber: "PO-8" });
    await settled();
    expect(page.state()).toEqual({ ...STORED, poNumber: "PO-8" });
    expect(page.savedMarks.mark.mock.calls).toEqual([["poNumber", "PO-8"]]);
    expect(page.setError.mock.calls).toEqual([[null]]);
  });

  it("shortened and saved by Enter, with the cursor kept: typing on while the save is out survives its answer, and the blur saves once more", async () => {
    const { page, po } = heldPo();
    po.focus(); po.type("PO-8"); po.enter();
    expect(po.held()).toBeUndefined();
    expect(page.saveOrder.mock.calls).toEqual([[{ poNumber: "PO-8" }]]);
    await settled();
    po.type("PO-8b");
    page.patches()[0].resolve({ ...STORED, poNumber: "PO-8", other: "o1" });
    await settled();
    // The answer landed everywhere but under the cursor.
    expect(page.state()).toEqual({ ...STORED, poNumber: "PO-8b", other: "o1" });
    po.blur();
    expect(page.saveOrder.mock.calls).toEqual([[{ poNumber: "PO-8" }], [{ poNumber: "PO-8b" }]]);
  });

  it("an emptied box is a text that fits: released and saved as a blank, as a blank PO always was", async () => {
    const { page, po } = heldPo();
    po.focus(); po.type("");
    expect(po.shown()).toBe("");
    po.blur();
    expect(po.held()).toBeUndefined();
    expect(page.saveOrder.mock.calls).toEqual([[{ poNumber: "" }]]);
  });
});

describe("Restore", () => {
  function heldPo() {
    const page = hub(); const po = page.box("poNumber");
    po.focus(); po.type(LONG_PO); po.blur();
    for (const spy of [page.setOrder, page.patchDraft]) spy.mockClear();
    return { page, po };
  }

  it("puts the stored value back in the box and sends nothing", async () => {
    const { page, po } = heldPo();
    po.restore();
    await settled();
    expect(po.held()).toBeUndefined();
    expect(page.store.get().size).toBe(0);
    expect(po.shown()).toBe("PO-7");
    expect(page.setOrder).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("takes only its own box's text", () => {
    const { page, po } = heldPo();
    const notes = page.box("notes");
    notes.focus(); notes.type("n".repeat(4001)); notes.blur();
    po.restore();
    expect(po.held()).toBeUndefined();
    expect(notes.sentence()).toBe("Notes must be at most 4,000 characters.");
    expect(po.sentence()).toBeNull();
  });

  it("with the cursor in the box (its pointer-down keeps it there), leaving the box afterwards sends nothing", async () => {
    const { page, po } = heldPo();
    po.focus(); po.type(`${LONG_PO}!`);
    po.restore();
    expect(po.shown()).toBe("PO-7");
    po.blur();
    await settled();
    nothingSent(page);
    expect(page.state()).toEqual(STORED);
    // And Enter there is nothing either.
    po.focus(); po.enter();
    await settled();
    nothingSent(page);
  });

  it("with the cursor in the box, typing on goes to the order again: a payload beside it keeps the keystrokes, and the blur saves once", async () => {
    const { page, po } = heldPo();
    po.focus();
    po.restore();
    po.type("PO-8");
    expect(page.state()?.poNumber).toBe("PO-8");
    await page.land({ ...STORED, other: "o1" });
    expect(page.state()).toEqual({ ...STORED, poNumber: "PO-8", other: "o1" });
    page.applyMutation.mockClear();
    po.blur();
    await settled();
    expect(page.saveOrder.mock.calls).toEqual([[{ poNumber: "PO-8" }]]);
    expect(page.applyMutation).toHaveBeenCalledOnce();
  });
});

describe("a refused Enter", () => {
  it("holds the text with the cursor still in the box; typing on writes the overlay, and Enter tries the text again", async () => {
    const page = hub(); const po = page.box("poNumber");
    po.focus(); po.type(LONG_PO); po.enter();
    expect(po.held()).toBe(LONG_PO);
    expect(page.state()).toEqual(STORED);
    page.setOrder.mockClear();
    po.type(`${LONG_PO}!`);
    expect(page.setOrder).not.toHaveBeenCalled();
    expect(po.shown()).toBe(`${LONG_PO}!`);
    po.enter();
    expect(po.held()).toBe(`${LONG_PO}!`);
    po.blur();
    await settled();
    expect(po.held()).toBe(`${LONG_PO}!`);
    expect(page.setOrder).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("then shortened and Enter pressed: one save of the short text, and the blur after it sends nothing more", async () => {
    const page = hub(); const po = page.box("poNumber");
    po.focus(); po.type(LONG_PO); po.enter();
    po.type("PO-8"); po.enter();
    expect(po.held()).toBeUndefined();
    expect(page.saveOrder.mock.calls).toEqual([[{ poNumber: "PO-8" }]]);
    await settled();
    page.patches()[0].resolve({ ...STORED, poNumber: "PO-8" });
    await settled();
    po.blur();
    await settled();
    expect(page.saveOrder).toHaveBeenCalledOnce();
    expect(page.state()).toEqual({ ...STORED, poNumber: "PO-8" });
  });

  it("a payload that lands under the held text after it still lands whole", async () => {
    const page = hub(); const po = page.box("poNumber");
    po.focus(); po.type(LONG_PO); po.enter();
    await page.land({ ...STORED, poNumber: "PO-8", other: "o1" });
    expect(page.state()).toEqual({ ...STORED, poNumber: "PO-8", other: "o1" });
    expect(po.shown()).toBe(LONG_PO);
  });

  it("over a save still out: when that save then fails, its rollback read lands in the order under the held text", async () => {
    // Enter saves "PO-8" and the request is still out. A text too long is typed and Enter is
    // refused: the order is put back to "PO-8", the newest value the box was given. The save then
    // fails and the rollback read brings "PO-7". The order must end at "PO-7": were the refused
    // Enter to leave the guard on the session it opened for the commit, the put-back "PO-8" would
    // read as typed text and be kept over the read.
    const page = hub(); const po = page.box("poNumber");
    po.focus(); po.type("PO-8"); po.enter();
    await settled();
    expect(page.patches()).toHaveLength(1);
    po.type(LONG_PO); po.enter();
    expect(po.held()).toBe(LONG_PO);
    expect(page.state()?.poNumber).toBe("PO-8");
    page.patches()[0].reject(new ApiError("Order is voided", 409));
    await settled();
    expect(page.reads()).toHaveLength(1);
    page.reads()[0].resolve({ ...STORED, finalizedInvoiceId: null });
    await settled();
    expect(page.state()?.poNumber).toBe("PO-7");
    expect(page.setError.mock.calls).toEqual([["Order is voided"]]);
    // The refusal was the save's own; the held text is still in its box.
    expect(po.shown()).toBe(LONG_PO);
  });
});

describe("every other refusal of these boxes is the page's save's, as before", () => {
  it("a text that fits and the server refuses: sent, rolled back by the save's own read, and said in the banner; nothing is held", async () => {
    const page = hub(); const po = page.box("poNumber");
    po.focus(); po.type("PO-8"); po.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
    page.patches()[0].reject(new ApiError("Order is voided", 409));
    await settled();
    expect(page.load).toHaveBeenCalledOnce();
    page.reads()[0].resolve({ ...STORED, finalizedInvoiceId: null });
    await settled();
    expect(page.setError.mock.calls).toEqual([["Order is voided"]]);
    expect(po.held()).toBeUndefined();
    expect(page.store.get().size).toBe(0);
    // The read is wider than the order the page holds; every field of the order is the stored one.
    expect(page.state()).toEqual({ ...STORED, finalizedInvoiceId: null });
    expect(po.shown()).toBe("PO-7");
    expect(page.savedMarks.mark).not.toHaveBeenCalled();
  });

  it("a box the operator did not change sends nothing and is never held, whatever it stores", async () => {
    // A stored value past the limit (older data) is never refused: the box was not touched.
    const page = hub({ ...STORED, poNumber: LONG_PO }); const po = page.box("poNumber");
    po.focus(); po.blur();
    po.focus(); po.enter();
    await settled();
    expect(po.held()).toBeUndefined();
    nothingSent(page);
  });
});

describe("what else on the page reads these fields while a box is held", () => {
  it("the order the page holds, which the subtitle and the At a glance card read, shows the stored PO number", () => {
    const page = hub(); const po = page.box("poNumber");
    po.focus(); po.type(LONG_PO); po.blur();
    expect(page.state()?.poNumber).toBe("PO-7");
    // The two readers, pinned from their source: both read the order, neither the overlay.
    const hubSource = readFileSync(join(SRC, HUB), "utf8");
    expect(hubSource).toContain("{order.poNumber && <span> · {order.poNumber}</span>}");
    const glance = readFileSync(join(SRC, "app/orders/[id]/OrderAtAGlance.tsx"), "utf8");
    expect(glance).toContain('{ label: "PO", value: order.poNumber || "—" }');
    expect(glance).not.toMatch(/held|shown\(/i);
    // Nothing but the four boxes and their Saved marks reads the shown text.
    expect(hubSource.match(/\bshown\("/g)).toHaveLength(7);
  });

  it("no box reads Saved and Not saved together: a held box reads no Saved, over a value saved earlier in the visit or typed back to it", async () => {
    const page = hub(); const po = page.box("poNumber");
    po.focus(); po.type("PO-8"); po.blur();
    await settled();
    page.patches()[0].resolve({ ...STORED, poNumber: "PO-8" });
    await settled();
    const marks = jsxTags(HUB_FILE).filter((tag) => tag.name === "SavedMark" && tag.attr("label") === "PO number");
    expect(marks).toHaveLength(1);
    expect(marks[0].attr("show")).toBe('savedUnlessHeld(holds.held, "poNumber", savedMarks.shows("poNumber", shown("poNumber")))');
    // Read through the page's own expression, over a render's scope.
    const shows = () => {
      const scope = { held: page.store.get(), order: page.state()! };
      const shown = (key: OrderHeaderText) => shownText(scope.held, key, scope.order[key]);
      return run<boolean>(marks[0].attr("show")!, { savedMarks: page.savedMarks, shown, savedUnlessHeld, holds: { held: scope.held } });
    };
    // Saved while the box shows the saved text.
    expect(shows()).toBe(true);
    // Held over that saved value: the order still holds it, the box shows the long text. No Saved.
    po.focus(); po.type(LONG_PO); po.blur();
    expect(page.state()?.poNumber).toBe("PO-8");
    expect(po.sentence()).not.toBeNull();
    expect(shows()).toBe(false);
    // Still held, and typed to a text the page's record of landed saves would call Saved: the
    // record alone says yes, and the box, which is held until its commit, still reads no Saved.
    po.focus(); po.type("PO-8");
    expect(po.shown()).toBe("PO-8");
    expect(page.savedMarks.shows("poNumber", po.shown())).toBe(true);
    expect(po.sentence()).not.toBeNull();
    expect(shows()).toBe(false);
    // Released by the blur (the text is the stored value): not held, and Saved again.
    po.blur();
    expect(po.sentence()).toBeNull();
    expect(shows()).toBe(true);
    // And Restore from a hold does the same.
    po.focus(); po.type(LONG_PO); po.blur();
    expect(shows()).toBe(false);
    po.restore();
    expect(shows()).toBe(true);
  });

  it.each(["vsOrderNumber", "customerJobNo"] as const)("%s: its Saved mark is gated the same way", (key) => {
    const marks = jsxTags(HUB_FILE).filter((tag) => tag.name === "SavedMark" && tag.attr("show")?.includes(`"${key}"`));
    expect(marks.map((tag) => tag.attr("show"))).toEqual([`savedUnlessHeld(holds.held, "${key}", savedMarks.shows("${key}", shown("${key}")))`]);
  });
});

describe("the four boxes in the page's source", () => {
  it.each(BOXES)("$label: types through the hold first, commits by its key on blur (and on Enter, a single-line box), and shows the held text over the order", ({ key }) => {
    const tag = boxTag(key);
    expect(tag.attr("value")).toBe(`shown("${key}")`);
    expect(oneLine(tag.attr("onChange"))).toBe(`(e) => { if (!typeHeld(holds.store, "${key}", e.target.value)) patchDraft({ ${key}: e.target.value }); }`);
    expect(tag.attr("onBlur")).toBe(`(e) => onBlurSave(e, "${key}")`);
    // A textarea takes no Enter commit: Enter is a new line.
    expect(tag.attr("onKeyDown")).toBe(tag.name === "textarea" ? undefined : `(e) => onEnterSave(e, "${key}")`);
    expect(tag.name).toBe(key === "notes" ? "textarea" : "input");
    // aria-invalid and aria-describedby, while held, through the one helper.
    expect(tag.text).toContain(`{...heldBoxAttributes(holds.held, "${key}")}`);
  });

  it.each(BOXES)("$label: its mark, Restore and sentence are one HeldLine after its <label>, under the box's own label", ({ key, label }) => {
    const source = parse(HUB);
    const lines = all(source, ts.isJsxSelfClosingElement).filter((el) => el.tagName.getText(source) === "HeldLine"
      && el.getText(source).includes(`heldSentenceId("${key}")`));
    expect(lines).toHaveLength(1);
    const text = lines[0].getText(source).replace(/\s+/g, " ");
    expect(text).toBe(`<HeldLine id={heldSentenceId("${key}")} label={ORDER_HEADER_TEXTS.${key}.label} sentence={heldSentence(holds.held, "${key}", ORDER_HEADER_TEXTS.${key}.box)} onRestore={() => restoreHeld(holds.store, "${key}")} />`);
    // One name does for both on this page: the box's accessible name is the name it registers under.
    expect(text).not.toContain("boxName");
    expect(ORDER_HEADER_TEXTS[key].label).toBe(label);
    // It is a child of a <div>, and the element before it is the <label> that holds the box: a
    // Restore button inside that label, ahead of the box, would be the control the label names.
    const parent = lines[0].parent;
    expect(ts.isJsxElement(parent) && parent.openingElement.tagName.getText(source)).toBe("div");
    const siblings = (parent as ts.JsxElement).children.filter((child) => ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child));
    expect(siblings).toHaveLength(2);
    expect(ts.isJsxElement(siblings[0]) && siblings[0].openingElement.tagName.getText(source)).toBe("label");
    expect(siblings[0].getText(source)).toContain(`noteFocus("${key}")`);
    expect(siblings[1]).toBe(lines[0]);
  });

  it("the page states no limit and no sentence of its own: each comes from the box", () => {
    const text = readFileSync(join(SRC, HUB), "utf8");
    expect(text).not.toMatch(/must be at most/);
    expect(text).toContain("box: (key) => ORDER_HEADER_TEXTS[key].box,");
    expect(ORDER_HEADER_TEXTS.poNumber.box).toEqual({ label: "PO number", max: 200 });
    expect(ORDER_HEADER_TEXTS.vsOrderNumber.box).toEqual({ label: "VS reference", max: 60 });
    expect(ORDER_HEADER_TEXTS.customerJobNo.box).toEqual({ label: "Customer job", max: 60 });
    expect(ORDER_HEADER_TEXTS.notes.box).toEqual({ label: "Notes", max: 4000 });
  });

  it("the server's schema reads each limit from the same box, and trims none of the four", () => {
    const text = readFileSync(join(SRC, "server/order-edit.ts"), "utf8");
    expect(text).toContain("poNumber: z.string().max(ORDER_PO_NUMBER.max).optional(),");
    expect(text).toContain("vsOrderNumber: z.string().max(ORDER_VS_REFERENCE.max).optional(),");
    expect(text).toContain("customerJobNo: z.string().max(ORDER_CUSTOMER_JOB.max).optional(),");
    expect(text).toContain("notes: z.string().max(ORDER_NOTES.max).optional(),");
    for (const { box } of Object.values(ORDER_HEADER_TEXTS)) expect("trim" in box).toBe(false);
  });
});

describe("a held box is unsaved work: the tab badge and the two print gates", () => {
  /** The traveler print gate's exclusion list and its title, read from DocumentsSection's source:
   *  the list is not exported, and adding to it is what this guards against. */
  const documents = readFileSync(join(SRC, "app/orders/[id]/DocumentsSection.tsx"), "utf8");
  const travelerList = JSON.parse(/const NOT_PRINTED_ON_A_TRAVELER = (\[[^\]]*\]) as const;/.exec(documents)![1]) as string[];
  const TRAVELER_TITLE =
    "Save the changes first, restore a value marked Not saved, or press Remove again on a line marked Removal not confirmed — a print archives what the server holds";
  const open = { allowed: true, disabled: false, title: undefined };
  const tagsGate = () => containerTagsGate({
    voided: false, viewGate: open, draftsReady: true, unsaved: unsavedPresentExcluding(NOT_PRINTED_ON_A_TAG), rows: 1,
  });

  it("neither exclusion list gained a label: they are the lists they were", () => {
    expect(travelerList).toEqual(["Serials", "Charges"]);
    expect([...NOT_PRINTED_ON_A_TAG]).toEqual(["Serials", "Charges", "Loads"]);
    expect(documents).toContain("const unsavedGrids = useUnsavedPresent(NOT_PRINTED_ON_A_TRAVELER);");
    expect(documents).toContain(`title: "${TRAVELER_TITLE}",`);
  });

  /** The registration, applied by hand. Nothing in node runs a component's effects, so the one
   *  line of `useUnsavedSection`'s effect (mark while dirty, else clear) is retyped here and fed
   *  what the PAGE hands each box's HeldLine in this render: the name to register under, and
   *  whether it is held (a HeldLine is held exactly while it has a sentence, which is what
   *  `HeldMark` is handed: tests/held-mark.test.tsx). The real effect joining a held box to a
   *  closed print is the `enter-saves` flow's to show. */
  const applyRegistrations = (page: Hub) => {
    for (const { key } of BOXES) {
      const box = page.box(key);
      if (box.sentence() !== null) markUnsaved(`held-test-${key}`, box.registersAs());
      else clearUnsaved(`held-test-${key}`);
    }
  };
  afterEach(() => { for (const { key } of BOXES) clearUnsaved(`held-test-${key}`); });

  it.each(BOXES)("$label held, through the page's handlers, with its registration applied by hand: traveler printing and Print tags close under their existing titles, Overview badges, and all three open again once restored", ({ key, label, max }) => {
    const page = hub(); const box = page.box(key);
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    expect(unsavedPresentExcluding(travelerList)).toBe(false);
    expect(tagsGate()).toBe(open);

    box.focus(); box.type("x".repeat(max + 1)); box.blur();
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([label]);
    expect(unsavedPresentExcluding(travelerList)).toBe(true);
    expect(tagsGate()).toEqual({ allowed: false, disabled: true, title: TAGS_UNSAVED_TITLE });
    expect(tabsWithUnsaved(orderHubTabs([1]), unsavedLabels())).toEqual(new Set(["overview"]));

    // Typing in the held box, and a text that would fit, change nothing until the commit.
    box.focus(); box.type("ok");
    applyRegistrations(page);
    expect(unsavedPresentExcluding(travelerList)).toBe(true);

    box.restore();
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    expect(unsavedPresentExcluding(travelerList)).toBe(false);
    expect(tagsGate()).toBe(open);
    expect(tabsWithUnsaved(orderHubTabs([1]), unsavedLabels())).toEqual(new Set());
  });

  it("typing, and a save in flight, register nothing: only a held box does (registrations applied by hand)", async () => {
    const page = hub(); const po = page.box("poNumber");
    po.focus(); po.type("PO-8");
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    po.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    expect(unsavedPresentExcluding(travelerList)).toBe(false);
  });

  describe("a click straight from the box, before the gates have closed: both prints ask the page's hold store itself", () => {
    const containers = "src/app/orders/[id]/ContainersSection.tsx";

    it("the page hands its hold store to the traveler controller and to the Containers section, and to nothing else", () => {
      const tags = jsxTags(HUB_FILE);
      expect(tags.filter((tag) => tag.attr("heldStore") !== undefined).map((tag) => [tag.name, tag.attr("heldStore")]))
        .toEqual([["TravelerProvider", "holds.store"], ["ContainersSection", "holds.store"]]);
      // The section hands it on to its Print tags link.
      expect(jsxTags(containers).filter((tag) => tag.attr("heldStore") !== undefined).map((tag) => [tag.name, tag.attr("heldStore")]))
        .toEqual([["PrintTagsLink", "heldStore"]]);
    });

    it("the traveler print's admission check asks the store beside the registry (its two answers are tests/print-tab.test.ts)", () => {
      expect(documents.replace(/\s+/g, " ")).toContain(
        "unsavedPresentExcluding(NOT_PRINTED_ON_A_TRAVELER) || (heldStore !== undefined && anyHeld(heldStore.get()))) { "
        + 'setError("Review the saved order before printing. Resolve its retained or unsaved changes first."); return; }');
      expect(documents).toContain("}, [orderId, load, onPrinted, loads, printGate.allowed, draftStore, pathname, heldStore]);");
    });

    /** Print tags' open link: its one `onClick`, read from the section's JSX and run over a store. */
    const tagsClick = (heldStore: unknown) => {
      const links = jsxTags(containers).filter((tag) => tag.name === "a" && tag.attr("href") === "containerTagsHref(orderId)");
      expect(links).toHaveLength(1);
      const preventDefault = vi.fn();
      run<(e: unknown) => void>(links[0].attr("onClick")!, { heldStore, anyHeld })({ preventDefault });
      return preventDefault;
    };

    it.each(BOXES)("$label typed too long and Print tags pressed with no Tab: the press's blur holds the text, and the click, whose link is still drawn open, is not followed", ({ key, max }) => {
      const page = hub(); const box = page.box(key);
      // Nothing held: the link is followed, as it always was.
      expect(tagsClick(page.store)).not.toHaveBeenCalled();
      box.focus(); box.type("x".repeat(max + 1));
      // Typed, the cursor still in the box: nothing is held yet, and nothing stops the link.
      expect(tagsClick(page.store)).not.toHaveBeenCalled();
      // Pointer-down on the link takes the cursor out of the box: its blur commits, and holds.
      box.blur();
      // The click. No registration has been applied: the registry, and so the gate that would
      // draw the link closed, are as they were before the blur.
      expect(unsavedLabels()).toEqual([]);
      expect(tagsGate()).toBe(open);
      expect(tagsClick(page.store)).toHaveBeenCalledOnce();
      // The traveler print's question of the same store, at the same instant.
      expect(anyHeld(page.store.get())).toBe(true);
      box.restore();
      expect(tagsClick(page.store)).not.toHaveBeenCalled();
      expect(anyHeld(page.store.get())).toBe(false);
    });

    it("a mount that hands the link no store follows it as before", () => {
      expect(tagsClick(undefined)).not.toHaveBeenCalled();
    });
  });

  it("a section the traveler does not print from still does not close it; a held box's label beside it does (both registered by hand)", () => {
    markUnsaved("held-test-a", "Serials");
    expect(unsavedPresentExcluding(travelerList)).toBe(false);
    markUnsaved("held-test-b", "PO number");
    expect(unsavedPresentExcluding(travelerList)).toBe(true);
  });
});
