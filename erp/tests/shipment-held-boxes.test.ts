// Ruling 17, PR 7a, Task 2 (WORDING-TABLE.md rows T20 to T23, T25 and T26): the saved shipment's
// Route, Comments, Freight class, Freight description, Pro number and SCAC KEEP a text that is too
// long. Nothing is sent, the text stays in its box marked Not saved, the shipment the page holds
// goes on holding the stored value, and every print on the page waits under one title.
//
// It is the order hub's mechanism, unchanged (tests/order-hub-held-boxes.test.ts is the same
// method on that page). What runs here is the page's own code. Each box's `onFocus`, `onChange`,
// `onBlur`, `onKeyDown` and `value` are read from the page's JSX and run as written; `heldHeader`,
// `headerHold`, `noteFocus`, `onBlurSave`, `onEnterSave`, `boxShows`, `patchDraft`, `patchHeader`,
// `serial`, `applyMutation`, `load` and `printGate` are lifted from the page's source
// (tests/helpers/source-lift.ts says why); and under them run the real edit guard, the real hold
// (src/lib/held-boxes.ts over src/lib/held-texts.ts), the real mutation gate, write registry and
// drain. Only the network is a stand-in: `api` answers a promise the case settles by hand, so a
// payload lands exactly where the case says.
//
// A "render" here is the scope the handlers close over, rebuilt before every event from the state
// as it then stands: the shipment, and the overlay's snapshot. That is what React hands a handler.
//
// What it does not prove. No browser runs and nothing is drawn: the mark, Restore and the sentence
// are tests/held-mark.test.tsx, and what the screen does with them is the `shipment-decimal-entry`
// flow's last step. React's update queue is not run either: a state setter here applies at once.
// The server's half, that `updateShipper` holds the same six limits and measures a text as sent,
// is tests/shippers.test.ts ("the saved shipment's six header texts: the update schema holds the
// same limits").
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
import { SHIPMENT_HEADER_TEXTS, type ShipmentHeaderText } from "../src/lib/shipment-boxes";
import { SHIPMENT_PRINT_UNSAVED_TITLE } from "../src/lib/shipment-gates";
import { shipmentTabs } from "../src/lib/shipment-tabs";
import { NOTHING_PRINTED, mergePrinted } from "../src/lib/shipment-remove-order";
import { makeMutationGate } from "../src/lib/use-latest";
import { drainOtherKeys, makeWriteSignals, reReadAfter } from "../src/lib/drain-queue";
import { ApiError, UnreadableAnswerError } from "../src/lib/fetcher";
import { recordSaved, savedShows, type SavedRecord } from "../src/lib/saved-mark";
import { clearUnsaved, markUnsaved, unsavedCount, unsavedLabels, unsavedPresentInScope, shipmentOrderScope } from "../src/lib/unsaved-guard";
import { tabsWithUnsaved } from "../src/lib/record-tabs";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const PAGE = "app/shipping/[id]/ShipmentDetail.tsx";
const PAGE_FILE = `src/${PAGE}`;
const PANEL = "app/shipping/[id]/ShipmentOrderPanel.tsx";

const parsed = new Map<string, ts.SourceFile>();
function parse(file: string): ts.SourceFile {
  if (!parsed.has(file)) {
    parsed.set(file, ts.createSourceFile(file, readFileSync(join(SRC, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
  }
  return parsed.get(file)!;
}
/** The one function declaration named `name` in the page's file, run over `environment`. */
function fn<T>(name: string, environment: Record<string, unknown>): T {
  const source = parse(PAGE);
  const found = all(source, ts.isFunctionDeclaration).filter((f) => f.name?.text === name);
  expect(found, `the page declares function ${name} once`).toHaveLength(1);
  return run<T>(found[0].getText(source), environment);
}
/** The one `const name = …` in the page's file, its initializer run over `environment`. */
function constant<T>(name: string, environment: Record<string, unknown>): T {
  const source = parse(PAGE);
  const found = all(source, ts.isVariableDeclaration).filter((d) => ts.isIdentifier(d.name) && d.name.text === name && d.initializer);
  expect(found, `the page declares const ${name} once`).toHaveLength(1);
  return run<T>(found[0].initializer!.getText(source), environment);
}
/** The one `<input>` or `<textarea>` whose `onFocus` registers `key`. */
function boxTag(key: ShipmentHeaderText): JsxTag {
  const found = jsxTags(PAGE_FILE).filter((tag) => ["input", "textarea"].includes(tag.name) && tag.attr("onFocus") === `noteFocus("${key}")`);
  expect(found.map((tag) => tag.text), `the box whose onFocus is noteFocus("${key}")`).toHaveLength(1);
  return found[0];
}
const oneLine = (text: string | undefined) => text?.replace(/\s+/g, " ");
/** The HeldLine the page draws for box `key`. */
function heldLineTag(key: ShipmentHeaderText): JsxTag {
  const found = jsxTags(PAGE_FILE).filter((tag) => tag.name === "HeldLine" && tag.attr("id") === `heldSentenceId("${key}")`);
  expect(found, `the HeldLine of ${key}`).toHaveLength(1);
  return found[0];
}
/** The `onRestore` the page hands the box's HeldLine, as written. */
const restoreOf = (key: ShipmentHeaderText): string => heldLineTag(key).attr("onRestore")!;

type Shipper = {
  id: string; route: string; comments: string; freightClass: string; freightDescription: string;
  proNumber: string; scacCode: string; packageCount: number | null; deletedAt: string | null; other: string;
  /** The live reversal pointing at this shipment, which freezes its header as a void does. */
  reversedByShipperNumber?: number | null;
};
const STORED: Shipper = {
  id: "shipper-1", route: "R-7", comments: "stored comments", freightClass: "65", freightDescription: "steel parts",
  proNumber: "PRO-1", scacCode: "ABCD", packageCount: null, deletedAt: null, other: "o0",
};
/** What a read and a write of the shipment both answer: the record, and the three things beside it. */
const answerOf = (shipper: Shipper) => ({ shipper, warnings: [], printed: NOTHING_PRINTED, shipToAddress: null });
type Request = { url: string; init?: { method?: string; body?: string }; resolve: (answer: unknown) => void; reject: (error: unknown) => void };

/** Lets every promise the handlers left running settle. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const enterKey = (value: string) => ({ key: "Enter", currentTarget: { value }, preventDefault() {} });

function shipmentPage(stored: Shipper = STORED) {
  const editGuard = makeEditGuard();
  const store = makeHeldStore();
  let shipper: Shipper | null = { ...stored };
  const setShipper = vi.fn((next: Shipper | null | ((cur: Shipper | null) => Shipper | null)) => {
    shipper = typeof next === "function" ? next(shipper) : next;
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
    id: "shipper-1", editGuard, setShipper, setError, api, savedMarks, mutations, writes, recoverySource,
    useCallback: <T>(callback: T) => callback, reReadAfter, drainOtherKeys, mergePrinted,
    ApiError, UnreadableAnswerError, invalidateHistory: vi.fn(),
    setWarnings: vi.fn(), setPrintedOrders: vi.fn(), setShipToAddress: vi.fn(), storedPackageCount: { current: null as number | string | null },
    queue: { current: new Map<string, Promise<unknown>>() }, inFlight: { current: new Map<string, Promise<unknown>>() },
  };
  // The page's own reads and writes, each behind a spy that counts its calls.
  const applyMutation = vi.fn(constant<(thunk: () => Promise<unknown>) => Promise<void>>("applyMutation", environment));
  const load = vi.fn(constant<() => Promise<unknown>>("load", environment));
  const serial = vi.fn(fn<(key: string, send: () => Promise<boolean>) => Promise<boolean>>("serial", environment));
  const patchDraft = vi.fn(fn<(patch: Partial<Shipper>) => void>("patchDraft", environment));
  const patchHeader = vi.fn(fn<(patch: Partial<Shipper>) => Promise<boolean>>("patchHeader", { ...environment, applyMutation, load, serial }));

  /** One render's scope: what the handlers of that render close over. */
  const render = () => {
    const base = {
      editGuard, holds: { store, held: store.get() }, shipper, patchDraft, patchHeader, savedMarks,
      heldBoxes, heldFocus, typeHeld, restoreHeld, shownText, heldSentence, savedUnlessHeld, heldBoxAttributes, heldSentenceId,
      SHIPMENT_HEADER_TEXTS,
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
  function box(key: ShipmentHeaderText) {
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
    box, store, state: () => shipper, setShipper, setError, api, requests, patches, reads, savedMarks,
    patchHeader, applyMutation, load, serial, patchDraft, inFlight: environment.inFlight,
    /** A payload from the server, landed through the page's own `applyMutation`. */
    land: (fresh: Shipper) => applyMutation(async () => answerOf(fresh)),
  };
}
type Page = ReturnType<typeof shipmentPage>;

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

/** The six boxes: the field each PATCHes, its limit, and its sentence, a literal copied from
 *  WORDING-TABLE.md (T20 to T23, T25, T26). Each registers under its own visible label. */
const BOXES: { row: string; key: ShipmentHeaderText; max: number; sentence: string; label: string; tag: "input" | "textarea" }[] = [
  { row: "T20", key: "route", max: 200, sentence: "Route must be at most 200 characters.", label: "Route", tag: "input" },
  { row: "T21", key: "comments", max: 4000, sentence: "Comments must be at most 4,000 characters.", label: "Comments", tag: "textarea" },
  { row: "T22", key: "freightClass", max: 30, sentence: "Freight class must be at most 30 characters.", label: "Freight class", tag: "input" },
  { row: "T23", key: "freightDescription", max: 200, sentence: "Freight description must be at most 200 characters.", label: "Freight description", tag: "input" },
  { row: "T25", key: "proNumber", max: 30, sentence: "Pro number must be at most 30 characters.", label: "Pro number", tag: "input" },
  { row: "T26", key: "scacCode", max: 30, sentence: "SCAC must be at most 30 characters.", label: "SCAC", tag: "input" },
];
const LONG_ROUTE = "R".repeat(201);
const ROUTE_SENTENCE = "Route must be at most 200 characters.";

afterEach(() => { for (const key of ["held-test-a", "held-test-b"]) clearUnsaved(key); });

describe.each(BOXES)("$row: the saved shipment's $label, a text past $max characters", ({ key, max, sentence }) => {
  const tooLong = "x".repeat(max + 1);

  it(`is held under ${JSON.stringify(sentence)}: nothing is sent, the box keeps the text, and the shipment is put back to the stored value`, async () => {
    const page = shipmentPage(); const box = page.box(key);
    box.focus(); box.type(tooLong);
    // While it is typed the text is in the shipment, as every header box's is.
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
    const page = shipmentPage(); const box = page.box(key);
    const atLimit = "x".repeat(max);
    box.focus(); box.type(atLimit); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(page.patchHeader.mock.calls).toEqual([[{ [key]: atLimit }]]);
    expect(page.patches().map((r) => [r.url, r.init?.body])).toEqual([["/api/shippers/shipper-1", JSON.stringify({ [key]: atLimit })]]);
    page.patches()[0].resolve(answerOf({ ...STORED, [key]: atLimit }));
    await settled();
    expect(page.state()?.[key]).toBe(atLimit);
    expect(page.savedMarks.mark.mock.calls).toEqual([[key, atLimit, { decimal: false }]]);
    expect(page.setError.mock.calls).toEqual([[null]]);
  });

  it("the text is measured as typed: spaces count, as the server's schema counts them", async () => {
    const page = shipmentPage(); const box = page.box(key);
    const padded = `${"x".repeat(max)} `;
    box.focus(); box.type(padded); box.blur();
    await settled();
    nothingSent(page);
    expect(box.held()).toBe(padded);
    expect(box.sentence()).toBe(sentence);
  });

  it("registers with the guard under its own field: a text typed into it survives a payload that lands beside the keystrokes", async () => {
    const page = shipmentPage(); const box = page.box(key);
    box.focus(); box.type("typed");
    await page.land({ ...STORED, other: "o1" });
    // The payload landed everywhere but under the cursor.
    expect(page.state()).toEqual({ ...STORED, [key]: "typed", other: "o1" });
    expect(box.shown()).toBe("typed");
  });

  it("typed back to the stored value it is released and nothing is sent; Restore does the same", async () => {
    const page = shipmentPage(); const box = page.box(key);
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
  /** A page whose Route box already holds a text too long, the cursor elsewhere, with the two
   *  record spies cleared: what the cases below count is what happens after the hold. */
  function heldRoute(stored: Shipper = STORED) {
    const page = shipmentPage(stored); const route = page.box("route");
    route.focus(); route.type(LONG_ROUTE); route.blur();
    expect(route.held()).toBe(LONG_ROUTE);
    for (const spy of [page.setShipper, page.patchDraft]) spy.mockClear();
    return { page, route };
  }

  it("a second refusal keeps it held with the text now in the box, and writes nothing into the shipment", async () => {
    const { page, route } = heldRoute();
    const longer = `${LONG_ROUTE}-more`;
    route.focus(); route.type(longer);
    // Typing into a held box writes the overlay, never the shipment.
    expect(page.patchDraft).not.toHaveBeenCalled();
    expect(page.state()).toEqual(STORED);
    route.blur();
    await settled();
    expect(route.held()).toBe(longer);
    expect(route.sentence()).toBe(ROUTE_SENTENCE);
    expect(route.shown()).toBe(longer);
    // Not one write of the shipment across the whole second visit: not the typed text, and not a
    // second put-back either (the commit's at-focus argument is not what decides it).
    expect(page.setShipper).not.toHaveBeenCalled();
    expect(page.state()).toEqual(STORED);
    nothingSent(page);
  });

  it("tabbing through it sends nothing, keeps the text and its mark, and changes nothing at all", async () => {
    const { page, route } = heldRoute();
    const before = page.store.get();
    route.focus(); route.blur();
    await settled();
    expect(page.store.get()).toBe(before);
    expect(route.shown()).toBe(LONG_ROUTE);
    expect(page.setShipper).not.toHaveBeenCalled();
    nothingSent(page);
    // And Enter over the unchanged text is the same.
    route.focus(); route.enter();
    await settled();
    expect(page.store.get()).toBe(before);
    nothingSent(page);
  });

  it("a payload that lands while the cursor is in it lands whole: the shipment takes the new stored value and the box keeps its text", async () => {
    const { page, route } = heldRoute();
    route.focus(); route.type(`${LONG_ROUTE}!`);
    await page.land({ ...STORED, route: "R-8", other: "o1" });
    expect(page.state()).toEqual({ ...STORED, route: "R-8", other: "o1" });
    expect(route.shown()).toBe(`${LONG_ROUTE}!`);
    // A second payload still lands whole: the guard learned the first one's value.
    await page.land({ ...STORED, route: "R-9", other: "o2" });
    expect(page.state()).toEqual({ ...STORED, route: "R-9", other: "o2" });
    expect(route.shown()).toBe(`${LONG_ROUTE}!`);
    route.blur();
    await settled();
    expect(route.held()).toBe(`${LONG_ROUTE}!`);
    expect(page.state()?.route).toBe("R-9");
    expect(page.patchHeader).not.toHaveBeenCalled();
  });

  it("a payload that lands while the cursor is elsewhere takes the shipment and leaves the held text", async () => {
    const { page, route } = heldRoute();
    await page.land({ ...STORED, route: "R-8", other: "o1" });
    expect(page.state()).toEqual({ ...STORED, route: "R-8", other: "o1" });
    expect(route.shown()).toBe(LONG_ROUTE);
    expect(route.sentence()).toBe(ROUTE_SENTENCE);
  });

  it("a sibling box's save lands under it: the sibling is stored, and the held text is still in its box", async () => {
    const { page, route } = heldRoute();
    const pro = page.box("proNumber");
    pro.focus(); pro.type("PRO-2"); pro.blur();
    await settled();
    expect(page.patches().map((r) => r.init?.body)).toEqual([JSON.stringify({ proNumber: "PRO-2" })]);
    page.patches()[0].resolve(answerOf({ ...STORED, proNumber: "PRO-2" }));
    await settled();
    expect(page.state()).toEqual({ ...STORED, proNumber: "PRO-2" });
    expect(route.shown()).toBe(LONG_ROUTE);
    expect(pro.held()).toBeUndefined();
  });

  it("typed back to the stored value and Enter pressed, it is released; leaving the box then sends nothing", async () => {
    const { page, route } = heldRoute();
    route.focus(); route.type("R-7"); route.enter();
    expect(route.held()).toBeUndefined();
    route.blur();
    await settled();
    nothingSent(page);
    expect(page.setShipper).not.toHaveBeenCalled();
    expect(page.state()).toEqual(STORED);
  });

  it("the stored value it is compared with is the one the shipment holds now, after a payload changed it", async () => {
    const { page, route } = heldRoute();
    route.focus();
    await page.land({ ...STORED, route: "R-8" });
    // The value stored NOW, typed back: released, nothing sent.
    route.type("R-8"); route.blur();
    await settled();
    expect(route.held()).toBeUndefined();
    expect(page.patchHeader).not.toHaveBeenCalled();
  });

  it("a text that reads as an OLDER stored value is a change: it is released and saved once, by a blur and by Enter alike", async () => {
    for (const commit of ["blur", "enter"] as const) {
      const { page, route } = heldRoute();
      route.focus();
      await page.land({ ...STORED, route: "R-8" });
      page.applyMutation.mockClear();
      // "R-7" was the stored value when the box took the cursor; the shipment holds "R-8" now.
      route.type("R-7"); route[commit]();
      await settled();
      expect(route.held()).toBeUndefined();
      expect(page.patchHeader.mock.calls).toEqual([[{ route: "R-7" }]]);
      expect(page.patches().map((r) => r.init?.body)).toEqual([JSON.stringify({ route: "R-7" })]);
    }
  });

  it("shortened to a text that fits, it is released and saved once through the page's own patchHeader", async () => {
    const { page, route } = heldRoute();
    route.focus(); route.type("R-8"); route.blur();
    // Released and handed to the save in the blur's own run; the queue sends it a tick later.
    expect(route.held()).toBeUndefined();
    expect(page.patchHeader.mock.calls).toEqual([[{ route: "R-8" }]]);
    await settled();
    expect(page.serial).toHaveBeenCalledOnce();
    expect(page.applyMutation).toHaveBeenCalledOnce();
    expect(page.patches().map((r) => [r.url, r.init?.method, r.init?.body]))
      .toEqual([["/api/shippers/shipper-1", "PATCH", JSON.stringify({ route: "R-8" })]]);
    // The save's own optimistic write shows the text while the request is out.
    expect(route.shown()).toBe("R-8");
    page.patches()[0].resolve(answerOf({ ...STORED, route: "R-8" }));
    await settled();
    expect(page.state()).toEqual({ ...STORED, route: "R-8" });
    expect(page.savedMarks.mark.mock.calls).toEqual([["route", "R-8", { decimal: false }]]);
    expect(page.setError.mock.calls).toEqual([[null]]);
  });

  it("shortened and saved by Enter, with the cursor kept: typing on while the save is out survives its answer, and the blur saves once more", async () => {
    const { page, route } = heldRoute();
    route.focus(); route.type("R-8"); route.enter();
    expect(route.held()).toBeUndefined();
    expect(page.patchHeader.mock.calls).toEqual([[{ route: "R-8" }]]);
    await settled();
    route.type("R-8b");
    page.patches()[0].resolve(answerOf({ ...STORED, route: "R-8", other: "o1" }));
    await settled();
    // The answer landed everywhere but under the cursor.
    expect(page.state()).toEqual({ ...STORED, route: "R-8b", other: "o1" });
    route.blur();
    expect(page.patchHeader.mock.calls).toEqual([[{ route: "R-8" }], [{ route: "R-8b" }]]);
  });

  it("an emptied box is a text that fits: released and saved as a blank, as a blank Route always was", async () => {
    const { page, route } = heldRoute();
    route.focus(); route.type("");
    expect(route.shown()).toBe("");
    route.blur();
    expect(route.held()).toBeUndefined();
    expect(page.patchHeader.mock.calls).toEqual([[{ route: "" }]]);
  });
});

describe("Restore", () => {
  function heldRoute() {
    const page = shipmentPage(); const route = page.box("route");
    route.focus(); route.type(LONG_ROUTE); route.blur();
    for (const spy of [page.setShipper, page.patchDraft]) spy.mockClear();
    return { page, route };
  }

  it("puts the stored value back in the box and sends nothing", async () => {
    const { page, route } = heldRoute();
    route.restore();
    await settled();
    expect(route.held()).toBeUndefined();
    expect(page.store.get().size).toBe(0);
    expect(route.shown()).toBe("R-7");
    expect(page.setShipper).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("takes only its own box's text", () => {
    const { page, route } = heldRoute();
    const comments = page.box("comments");
    comments.focus(); comments.type("c".repeat(4001)); comments.blur();
    route.restore();
    expect(route.held()).toBeUndefined();
    expect(comments.sentence()).toBe("Comments must be at most 4,000 characters.");
    expect(route.sentence()).toBeNull();
  });

  it("with the cursor in the box (its pointer-down keeps it there), leaving the box afterwards sends nothing", async () => {
    const { page, route } = heldRoute();
    route.focus(); route.type(`${LONG_ROUTE}!`);
    route.restore();
    expect(route.shown()).toBe("R-7");
    route.blur();
    await settled();
    nothingSent(page);
    expect(page.state()).toEqual(STORED);
    // And Enter there is nothing either.
    route.focus(); route.enter();
    await settled();
    nothingSent(page);
  });

  it("with the cursor in the box, typing on goes to the shipment again: a payload beside it keeps the keystrokes, and the blur saves once", async () => {
    const { page, route } = heldRoute();
    route.focus();
    route.restore();
    route.type("R-8");
    expect(page.state()?.route).toBe("R-8");
    await page.land({ ...STORED, other: "o1" });
    expect(page.state()).toEqual({ ...STORED, route: "R-8", other: "o1" });
    page.applyMutation.mockClear();
    route.blur();
    await settled();
    expect(page.patchHeader.mock.calls).toEqual([[{ route: "R-8" }]]);
    expect(page.applyMutation).toHaveBeenCalledOnce();
  });
});

describe("a refused Enter (the single-line boxes; Comments takes no Enter)", () => {
  it("holds the text with the cursor still in the box; typing on writes the overlay, and Enter tries the text again", async () => {
    const page = shipmentPage(); const route = page.box("route");
    route.focus(); route.type(LONG_ROUTE); route.enter();
    expect(route.held()).toBe(LONG_ROUTE);
    expect(page.state()).toEqual(STORED);
    page.setShipper.mockClear();
    route.type(`${LONG_ROUTE}!`);
    expect(page.setShipper).not.toHaveBeenCalled();
    expect(route.shown()).toBe(`${LONG_ROUTE}!`);
    route.enter();
    expect(route.held()).toBe(`${LONG_ROUTE}!`);
    route.blur();
    await settled();
    expect(route.held()).toBe(`${LONG_ROUTE}!`);
    expect(page.setShipper).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("then shortened and Enter pressed: one save of the short text, and the blur after it sends nothing more", async () => {
    const page = shipmentPage(); const route = page.box("route");
    route.focus(); route.type(LONG_ROUTE); route.enter();
    route.type("R-8"); route.enter();
    expect(route.held()).toBeUndefined();
    expect(page.patchHeader.mock.calls).toEqual([[{ route: "R-8" }]]);
    await settled();
    page.patches()[0].resolve(answerOf({ ...STORED, route: "R-8" }));
    await settled();
    route.blur();
    await settled();
    expect(page.patchHeader).toHaveBeenCalledOnce();
    expect(page.state()).toEqual({ ...STORED, route: "R-8" });
  });

  it("then typed on, still too long, and the box left: held with the text now in it, and nothing sent", async () => {
    const page = shipmentPage(); const scac = page.box("scacCode");
    scac.focus(); scac.type("S".repeat(31)); scac.enter();
    scac.type("S".repeat(40)); scac.blur();
    await settled();
    expect(scac.held()).toBe("S".repeat(40));
    expect(scac.sentence()).toBe("SCAC must be at most 30 characters.");
    expect(page.state()).toEqual(STORED);
    nothingSent(page);
  });

  it("a payload that lands under the held text after it still lands whole", async () => {
    const page = shipmentPage(); const route = page.box("route");
    route.focus(); route.type(LONG_ROUTE); route.enter();
    await page.land({ ...STORED, route: "R-8", other: "o1" });
    expect(page.state()).toEqual({ ...STORED, route: "R-8", other: "o1" });
    expect(route.shown()).toBe(LONG_ROUTE);
  });

  it("over a save still out: when that save then fails, its rollback read lands in the shipment under the held text", async () => {
    // Enter saves "R-8" and the request is still out. A text too long is typed and Enter is
    // refused: the shipment is put back to "R-8", the newest value the box was given. The save
    // then fails and the rollback read brings "R-7". The shipment must end at "R-7": were the
    // refused Enter to leave the guard on the session it opened for the commit, the put-back "R-8"
    // would read as typed text and be kept over the read.
    const page = shipmentPage(); const route = page.box("route");
    route.focus(); route.type("R-8"); route.enter();
    await settled();
    expect(page.patches()).toHaveLength(1);
    route.type(LONG_ROUTE); route.enter();
    expect(route.held()).toBe(LONG_ROUTE);
    expect(page.state()?.route).toBe("R-8");
    page.patches()[0].reject(new ApiError("Shipment is voided", 409));
    await settled();
    expect(page.reads()).toHaveLength(1);
    page.reads()[0].resolve(answerOf(STORED));
    await settled();
    expect(page.state()?.route).toBe("R-7");
    expect(page.setError.mock.calls).toEqual([["Shipment is voided"]]);
    // The refusal was the save's own; the held text is still in its box.
    expect(route.shown()).toBe(LONG_ROUTE);
  });
});

describe("every other refusal of these boxes is patchHeader's, as before", () => {
  it("a text that fits and the server refuses: sent, rolled back by the save's own read, and said in the banner; nothing is held", async () => {
    const page = shipmentPage(); const route = page.box("route");
    route.focus(); route.type("R-8"); route.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
    page.patches()[0].reject(new ApiError("This shipment has been reversed", 409));
    await settled();
    expect(page.load).toHaveBeenCalledOnce();
    page.reads()[0].resolve(answerOf(STORED));
    await settled();
    expect(page.setError.mock.calls).toEqual([["This shipment has been reversed"]]);
    expect(route.held()).toBeUndefined();
    expect(page.store.get().size).toBe(0);
    expect(page.state()).toEqual(STORED);
    expect(route.shown()).toBe("R-7");
    expect(page.savedMarks.mark).not.toHaveBeenCalled();
  });

  it("a box the operator did not change sends nothing and is never held, whatever it stores", async () => {
    // A stored value past the limit (older data) is never refused: the box was not touched.
    const page = shipmentPage({ ...STORED, route: LONG_ROUTE }); const route = page.box("route");
    route.focus(); route.blur();
    route.focus(); route.enter();
    await settled();
    expect(route.held()).toBeUndefined();
    nothingSent(page);
  });

  it("patchHeader, its catch and its rollback read are the page's own, as they were: the hold calls it and adds nothing to it", () => {
    const source = parse(PAGE);
    const text = all(source, ts.isFunctionDeclaration).find((f) => f.name?.text === "patchHeader")!.getText(source);
    expect(text).not.toMatch(/held|Held|holds/);
    expect(text).toContain("await drainOtherKeys(inFlight.current, key);\n        await load().catch(() => {});\n        setError((e as Error).message);");
    // The six boxes reach it through the hold's `save` and nowhere else.
    expect(readFileSync(join(SRC, PAGE), "utf8")).toContain("save: (key, text) => void patchHeader({ [key]: text }),");
  });
});

describe("a box that is read-only", () => {
  it.each(BOXES)("$label: is read-only whenever the page's edit gate is closed, so a voided, frozen or view-only shipment cannot type a text into it", ({ key }) => {
    expect(boxTag(key).attr("readOnly")).toBe("!editGate.allowed");
    expect(boxTag(key).attr("title")).toBe("editGate.title");
  });

  it.each(BOXES)("$label: its Restore takes no gate, so a text held before the page became read-only can still be restored", ({ key }) => {
    const source = parse(PAGE);
    const line = all(source, ts.isJsxSelfClosingElement).find((el) => el.tagName.getText(source) === "HeldLine"
      && el.getText(source).includes(`heldSentenceId("${key}")`))!;
    const names = line.attributes.properties.map((p) => (ts.isJsxAttribute(p) ? p.name.getText(source) : "spread"));
    expect(names).toEqual(["id", "label", "sentence", "onRestore"]);
    expect(line.getText(source)).not.toMatch(/editGate|disabled|voided/);
    // And nothing the line is drawn inside is conditional on a gate: its parent is the box's <div>.
    expect(ts.isJsxElement(line.parent) && line.parent.openingElement.tagName.getText(source)).toBe("div");
  });

  it("held, then the shipment is voided elsewhere and that payload lands: the text and its sentence stay, leaving the box sends nothing, and Restore still clears it", async () => {
    const page = shipmentPage(); const route = page.box("route");
    route.focus(); route.type(LONG_ROUTE); route.blur();
    await page.land({ ...STORED, deletedAt: "2026-11-28T00:00:00.000Z" });
    expect(page.state()?.deletedAt).not.toBeNull();
    expect(route.shown()).toBe(LONG_ROUTE);
    expect(route.sentence()).toBe(ROUTE_SENTENCE);
    page.applyMutation.mockClear();
    // A read-only box cannot be typed into; a visit to it commits the text it shows, still too long.
    route.focus(); route.blur();
    route.focus(); route.enter();
    await settled();
    expect(route.held()).toBe(LONG_ROUTE);
    nothingSent(page);
    route.restore();
    expect(route.held()).toBeUndefined();
    expect(route.shown()).toBe("R-7");
    nothingSent(page);
  });
});

describe("what else on the page reads these fields while a box is held", () => {
  it("nothing but the six boxes and their Saved marks reads the shown text, and no Saved mark is drawn for Comments", () => {
    const text = readFileSync(join(SRC, PAGE), "utf8");
    // Six `value`s, and five Saved marks: the Comments textarea never had one.
    expect(text.match(/\bboxShows\("/g)).toHaveLength(11);
    expect(jsxTags(PAGE_FILE).filter((tag) => tag.name === "SavedMark" && tag.attr("show")?.includes('"comments"'))).toEqual([]);
  });

  it("no box reads Saved and Not saved together: a held box reads no Saved, over a value saved earlier in the visit or typed back to it", async () => {
    const page = shipmentPage(); const route = page.box("route");
    route.focus(); route.type("R-8"); route.blur();
    await settled();
    page.patches()[0].resolve(answerOf({ ...STORED, route: "R-8" }));
    await settled();
    const marks = jsxTags(PAGE_FILE).filter((tag) => tag.name === "SavedMark" && tag.attr("label") === "Route");
    expect(marks).toHaveLength(1);
    expect(marks[0].attr("show")).toBe('savedUnlessHeld(holds.held, "route", savedMarks.shows("route", boxShows("route")))');
    // Read through the page's own expression, over a render's scope.
    const shows = () => {
      const scope = { held: page.store.get(), shipper: page.state()! };
      const boxShows = (key: ShipmentHeaderText) => shownText(scope.held, key, scope.shipper[key]);
      return run<boolean>(marks[0].attr("show")!, { savedMarks: page.savedMarks, boxShows, savedUnlessHeld, holds: { held: scope.held } });
    };
    // Saved while the box shows the saved text.
    expect(shows()).toBe(true);
    // Held over that saved value: the shipment still holds it, the box shows the long text. No Saved.
    route.focus(); route.type(LONG_ROUTE); route.blur();
    expect(page.state()?.route).toBe("R-8");
    expect(route.sentence()).not.toBeNull();
    expect(shows()).toBe(false);
    // Still held, and typed to a text the page's record of landed saves would call Saved: the
    // record alone says yes, and the box, which is held until its commit, still reads no Saved.
    route.focus(); route.type("R-8");
    expect(route.shown()).toBe("R-8");
    expect(page.savedMarks.shows("route", route.shown())).toBe(true);
    expect(route.sentence()).not.toBeNull();
    expect(shows()).toBe(false);
    // Released by the blur (the text is the stored value): not held, and Saved again.
    route.blur();
    expect(route.sentence()).toBeNull();
    expect(shows()).toBe(true);
    // And Restore from a hold does the same.
    route.focus(); route.type(LONG_ROUTE); route.blur();
    expect(shows()).toBe(false);
    route.restore();
    expect(shows()).toBe(true);
  });

  it.each(["freightClass", "freightDescription", "proNumber", "scacCode"] as const)("%s: its Saved mark is gated the same way", (key) => {
    const marks = jsxTags(PAGE_FILE).filter((tag) => tag.name === "SavedMark" && tag.attr("show")?.includes(`"${key}"`));
    expect(marks.map((tag) => tag.attr("show"))).toEqual([`savedUnlessHeld(holds.held, "${key}", savedMarks.shows("${key}", boxShows("${key}")))`]);
  });

  it("Freight amount and Package count are not held: each keeps its own commit, its own Saved mark and its registration with the guard", () => {
    for (const [key, commit] of [["freightAmount", "commitFreightAmount"], ["packageCount", "commitPackageCount"]] as const) {
      const found = jsxTags(PAGE_FILE).filter((tag) => tag.name === "input" && tag.attr("onFocus") === `editGuard.onFocusField("${key}")`);
      expect(found).toHaveLength(1);
      expect(found[0].attr("onBlur")).toBe(`(e) => editGuard.onBlurSave(e, ${commit})`);
      expect(found[0].attr("onKeyDown")).toBe(`(e) => editGuard.onEnterCommit(e, ${commit})`);
      expect(found[0].attr("onChange")).toBe(`(e) => patchDraft({ ${key}: e.target.value })`);
      expect(found[0].text).not.toContain("heldBoxAttributes");
    }
    expect(jsxTags(PAGE_FILE).filter((tag) => tag.name === "HeldLine")).toHaveLength(6);
    expect(Object.keys(SHIPMENT_HEADER_TEXTS)).toEqual(BOXES.map((box) => box.key));
  });
});

describe("the six boxes in the page's source", () => {
  it.each(BOXES)("$label: types through the hold first, commits by its key on blur (and on Enter, a single-line box), and shows the held text over the shipment", ({ key, tag: name }) => {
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
    const source = parse(PAGE);
    const lines = all(source, ts.isJsxSelfClosingElement).filter((el) => el.tagName.getText(source) === "HeldLine"
      && el.getText(source).includes(`heldSentenceId("${key}")`));
    expect(lines).toHaveLength(1);
    const text = lines[0].getText(source).replace(/\s+/g, " ");
    expect(text).toBe(`<HeldLine id={heldSentenceId("${key}")} label={SHIPMENT_HEADER_TEXTS.${key}.label} sentence={heldSentence(holds.held, "${key}", SHIPMENT_HEADER_TEXTS.${key}.box)} onRestore={() => restoreHeld(holds.store, "${key}")} />`);
    // One name does for both on this page: the box's accessible name is the name it registers under.
    expect(text).not.toContain("boxName");
    expect(SHIPMENT_HEADER_TEXTS[key].label).toBe(label);
    // The visible label, the box's own accessible name and the sentence's subject are one word.
    expect(SHIPMENT_HEADER_TEXTS[key].box.label).toBe(label);
    if (boxTag(key).name === "input") expect(boxTag(key).attr("aria-label")).toBe(label);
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

  it("the <div> around a box and its line is the grid's item now, and carries the span the box's <label> carried", () => {
    const source = parse(PAGE);
    const wrapperOf = (key: ShipmentHeaderText) => {
      const line = all(source, ts.isJsxSelfClosingElement).find((el) => el.tagName.getText(source) === "HeldLine"
        && el.getText(source).includes(`heldSentenceId("${key}")`))!;
      const div = (line.parent as ts.JsxElement).openingElement;
      const label = (line.parent as ts.JsxElement).children.find(ts.isJsxElement)!.openingElement;
      return [div.getText(source), label.getText(source)];
    };
    expect(wrapperOf("comments")).toEqual(['<div className="col-span-2 md:col-span-3">', '<label className="block">']);
    expect(wrapperOf("freightDescription")).toEqual(['<div className="col-span-2">', '<label className="block">']);
    for (const key of ["route", "freightClass", "proNumber", "scacCode"] as const) {
      expect(wrapperOf(key)).toEqual(["<div>", '<label className="block">']);
    }
  });

  it("the page states no limit and no sentence of its own: each comes from the box", () => {
    const text = readFileSync(join(SRC, PAGE), "utf8");
    expect(text).not.toMatch(/must be at most/);
    expect(text).toContain("box: (key) => SHIPMENT_HEADER_TEXTS[key].box,");
    expect(SHIPMENT_HEADER_TEXTS.route.box).toEqual({ label: "Route", max: 200 });
    expect(SHIPMENT_HEADER_TEXTS.comments.box).toEqual({ label: "Comments", max: 4000 });
    expect(SHIPMENT_HEADER_TEXTS.freightClass.box).toEqual({ label: "Freight class", max: 30 });
    expect(SHIPMENT_HEADER_TEXTS.freightDescription.box).toEqual({ label: "Freight description", max: 200 });
    expect(SHIPMENT_HEADER_TEXTS.proNumber.box).toEqual({ label: "Pro number", max: 30 });
    expect(SHIPMENT_HEADER_TEXTS.scacCode.box).toEqual({ label: "SCAC", max: 30 });
  });

  it("the server's update schema reads each limit from the same box, states none of its own, and trims none of the six", () => {
    const text = readFileSync(join(SRC, "server/shippers.ts"), "utf8");
    expect(text).toContain("route: z.string().max(SHIPMENT_ROUTE.max).optional(),");
    expect(text).toContain("comments: z.string().max(SHIPMENT_COMMENTS.max).optional(),");
    expect(text).toContain("freightClass: z.string().max(SHIPMENT_FREIGHT_CLASS.max).optional(),");
    expect(text).toContain("freightDescription: z.string().max(SHIPMENT_FREIGHT_DESCRIPTION.max).optional(),");
    expect(text).toContain("proNumber: z.string().max(SHIPMENT_PRO_NUMBER.max).optional(),");
    expect(text).toContain("scacCode: z.string().max(SHIPMENT_SCAC.max).optional(),");
    expect(text).not.toMatch(/(?:route|comments|freightClass|freightDescription|proNumber|scacCode): z\.string\(\)\.(?:trim\(\)|max\(\d)/);
    for (const { box } of Object.values(SHIPMENT_HEADER_TEXTS)) expect("trim" in box).toBe(false);
  });
});

describe("a held box is unsaved work: the tab badge and every print on the page", () => {
  const NEW_TITLE = "Save the changes first, or restore a value marked Not saved — a print archives what the server holds";
  const open = { allowed: true, disabled: false, title: undefined };

  it("the title is the approved sentence, stated once, in the gates leaf; the old one is gone from the page", () => {
    expect(SHIPMENT_PRINT_UNSAVED_TITLE).toBe(NEW_TITLE);
    const pageText = readFileSync(join(SRC, PAGE), "utf8");
    const panelText = readFileSync(join(SRC, PANEL), "utf8");
    for (const text of [pageText, panelText]) {
      expect(text).not.toContain("a print archives what the server holds");
      expect(text).not.toContain("Save the grid changes first");
    }
    expect(readFileSync(join(SRC, "lib/shipment-gates.ts"), "utf8").split(NEW_TITLE)).toHaveLength(2);
    // The page reads the whole registry, with no exclusion list, and builds its one print gate from it.
    expect(pageText).toContain("const unsavedGrids = useUnsavedPresent();");
    expect(pageText).toContain("? { allowed: false, disabled: true, title: SHIPMENT_PRINT_UNSAVED_TITLE }");
  });

  /** The page's own `printGate`, over the real registry: `useUnsavedPresent()` with no list is
   *  "anything registered" (use-unsaved-section.ts), which is `unsavedCount() > 0` here. */
  const printGate = (voided = false) => constant<{ allowed: boolean; disabled: boolean; title: string | undefined }>("printGate", {
    voided, unsavedGrids: unsavedCount() > 0, docsGate: open, SHIPMENT_PRINT_UNSAVED_TITLE,
  });

  /** Every JSX attribute of `file` whose expression reads `printGate`, as `[tag, attribute,
   *  expression]`: derived by parsing, so a control added to the gate, or one taken off it, shows.
   *  An attribute that holds elements of its own (the tabs' `panels`, the header's `actions`) is
   *  not a control's; the attributes of the elements inside it are found in their own right. */
  function printGateAttributes(file: string): [string, string, string][] {
    const source = parse(file);
    const holdsElements = (node: ts.Node) =>
      all(node, (n): n is ts.JsxOpeningLikeElement => ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)).length > 0;
    return all(source, ts.isJsxAttribute)
      .filter((attribute) => attribute.initializer !== undefined && !holdsElements(attribute.initializer)
        && /\bprintGate\b/.test(attribute.initializer.getText(source)))
      .map((attribute) => {
        const value = attribute.initializer!;
        const expression = ts.isJsxExpression(value) ? value.expression!.getText(source) : value.getText(source);
        return [attribute.parent.parent.tagName.getText(source), attribute.name.getText(source), expression];
      });
  }
  /** The controls of both files that read the gate: the ticket, the certifications box and its
   *  label, the bill of lading; and each order panel's own ticket, its box and its label. */
  const PAGE_CONTROLS: [string, string, string][] = [
    ["button", "disabled", "!printGate.allowed || printing"],
    ["button", "title", "printGate.title"],
    ["label", "title", "certsGate.title ?? printGate.title"],
    ["input", "disabled", "!certsGate.allowed || !printGate.allowed"],
    ["button", "disabled", "!printGate.allowed || printing"],
    ["button", "title", "printGate.title"],
    // The gate itself, handed to every order panel.
    ["ShipmentOrderPanel", "printGate", "printGate"],
  ];
  const PANEL_CONTROLS: [string, string, string][] = [
    ["button", "disabled", "!printGate.allowed || printing"],
    ["button", "title", "printGate.title"],
    ["label", "title", "certsGate.title ?? printGate.title"],
    ["input", "disabled", "!certsGate.allowed || !printGate.allowed"],
  ];

  it("the controls that read the gate are the seven print controls, and each reads the one gate", () => {
    expect(printGateAttributes(PAGE)).toEqual(PAGE_CONTROLS);
    expect(printGateAttributes(PANEL)).toEqual(PANEL_CONTROLS);
    // The four buttons and boxes of the page, by what each prints.
    const text = readFileSync(join(SRC, PAGE), "utf8");
    expect(text).toContain('{printing ? "Printing…" : "Print shipping ticket"}');
    expect(text).toContain('{printing ? "Printing…" : "Print BOL"}');
    expect(text).toContain("Also print certifications");
    const panel = readFileSync(join(SRC, PANEL), "utf8");
    expect(panel).toContain(`{printing ? "Printing…" : "Print this order's ticket"}`);
    expect(panel).toContain("Also print certification");
  });

  /** Each control's attribute, run as written over `gate`, with nothing printing and certs.view held. */
  const controlsUnder = (gate: object) => [...printGateAttributes(PAGE), ...printGateAttributes(PANEL)]
    .filter(([, attribute]) => attribute !== "printGate")
    .map(([tag, attribute, expression]) => [tag, attribute, run<unknown>(expression, { printGate: gate, printing: false, certsGate: open })]);

  /** The registration, applied by hand. Nothing in node runs a component's effects, so the one
   *  line of `useUnsavedSection`'s effect (mark while dirty, else clear) is retyped here and fed
   *  what the PAGE hands each box's HeldLine in this render: the name to register under, and
   *  whether it is held (a HeldLine is held exactly while it has a sentence, which is what
   *  `HeldMark` is handed: tests/held-mark.test.tsx). The real effect joining a held box to a
   *  closed print is the `shipment-decimal-entry` flow's to show. */
  const applyRegistrations = (page: Page) => {
    for (const { key } of BOXES) {
      const box = page.box(key);
      if (box.sentence() !== null) markUnsaved(`held-test-${key}`, box.registersAs());
      else clearUnsaved(`held-test-${key}`);
    }
  };
  afterEach(() => { for (const { key } of BOXES) clearUnsaved(`held-test-${key}`); });

  it.each(BOXES)("$label held, through the page's handlers, with its registration applied by hand: every print control closes under the new title, Header & freight badges, and all open again once restored", ({ key, label, max }) => {
    const page = shipmentPage(); const box = page.box(key);
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    expect(printGate()).toBe(open);
    expect(controlsUnder(printGate()).map(([, , value]) => value)).toEqual([false, undefined, undefined, false, false, undefined, false, undefined, undefined, false]);

    box.focus(); box.type("x".repeat(max + 1)); box.blur();
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([label]);
    expect(printGate()).toEqual({ allowed: false, disabled: true, title: NEW_TITLE });
    // Ten attributes over seven controls: every `disabled` is true and every `title` is the sentence.
    const closed = controlsUnder(printGate());
    expect(closed).toHaveLength(10);
    for (const [tag, attribute, value] of closed) {
      expect(value, `${tag} ${attribute}`).toBe(attribute === "disabled" ? true : NEW_TITLE);
    }
    expect(tabsWithUnsaved(shipmentTabs(), unsavedLabels())).toEqual(new Set(["header"]));
    // Remove order asks about its own order's three grids alone: a held header box is not among them.
    expect(unsavedPresentInScope(shipmentOrderScope("shipper-order-1"))).toBe(false);

    // Typing in the held box, and a text that would fit, change nothing until the commit.
    box.focus(); box.type("ok");
    applyRegistrations(page);
    expect(printGate().title).toBe(NEW_TITLE);

    box.restore();
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    expect(printGate()).toBe(open);
    for (const [tag, attribute, value] of controlsUnder(printGate())) {
      expect(value, `${tag} ${attribute}`).toBe(attribute === "disabled" ? false : undefined);
    }
    expect(tabsWithUnsaved(shipmentTabs(), unsavedLabels())).toEqual(new Set());
  });

  it("a box CAN become held on a shipment that is already read-only: a payload that freezes it lands under a box with typed text, and leaving the box holds it; nothing is sent, the shipment is put back, and Restore opens the prints again", async () => {
    // The review's sequence, on this page. A Route too long is typed: into the shipment, as every
    // keystroke is. A payload that freezes the shipment (it was reversed elsewhere) lands under
    // the cursor, and the guard keeps the field being typed in: the shipment is frozen, the box
    // is read-only now, and it still shows the typed text. The box is then left.
    const page = shipmentPage(); const route = page.box("route");
    route.focus(); route.type(LONG_ROUTE);
    const reversed = { ...STORED, reversedByShipperNumber: 77 };
    await page.land(reversed);
    expect(page.state()).toEqual({ ...reversed, route: LONG_ROUTE });
    expect(route.held()).toBeUndefined();
    page.applyMutation.mockClear();
    route.blur();
    await settled();
    expect(route.held()).toBe(LONG_ROUTE);
    expect(route.sentence()).toBe(ROUTE_SENTENCE);
    expect(route.shown()).toBe(LONG_ROUTE);
    // The shipment is back at the stored Route, and is still the frozen one the payload brought.
    expect(page.state()).toEqual(reversed);
    nothingSent(page);
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual(["Route"]);
    expect(printGate()).toEqual({ allowed: false, disabled: true, title: NEW_TITLE });
    // Restore, which takes no gate, clears it and opens the prints it closed (a reversed shipment
    // still prints).
    route.restore();
    applyRegistrations(page);
    expect(route.held()).toBeUndefined();
    expect(route.shown()).toBe("R-7");
    expect(unsavedLabels()).toEqual([]);
    expect(printGate()).toBe(open);
    expect(page.state()).toEqual(reversed);
    nothingSent(page);
  });

  describe("a click straight from the box, before the prints have closed: both print handlers ask the hold store itself", () => {
    /** The page's `printRefusedAtClick`, `printTicket` and `printBol`, lifted, over the page's own
     *  hold store and the unsaved answer of the render the click's handler belongs to. `printDoc`,
     *  which opens the tab and sends the request, is a spy. */
    function prints(page: Page, unsavedGrids = false) {
      const setPrintError = vi.fn<(message: string | null) => void>();
      const printDoc = vi.fn(async (query: string, label: string) => { void query; void label; });
      const base = {
        useCallback: <T>(callback: T) => callback, anyHeld, holds: { store: page.store }, unsavedGrids,
        setPrintError, SHIPMENT_PRINT_UNSAVED_TITLE, printDoc,
      };
      const scope = { ...base, printRefusedAtClick: constant<() => boolean>("printRefusedAtClick", base) };
      return {
        printTicket: constant<(orderId: string | undefined, certWanted: boolean) => Promise<void>>("printTicket", scope),
        printBol: constant<() => Promise<void>>("printBol", scope),
        setPrintError, printDoc,
      };
    }

    it("every print control calls one of the two handlers, and nothing else reaches the sender", () => {
      const text = readFileSync(join(SRC, PAGE), "utf8");
      // The sender is called twice in the whole file: once by each handler, each behind the refusal.
      expect(text.match(/\bprintDoc\(/g)).toHaveLength(2);
      expect(text).toContain("if (printRefusedAtClick()) return Promise.resolve();");
      expect(text).toContain('const printBol = useCallback(() => (printRefusedAtClick() ? Promise.resolve() : printDoc("doc=bol", "bill of lading")), [printDoc, printRefusedAtClick]);');
      expect(text).toContain("if (!anyHeld(holds.store.get()) && !unsavedGrids) return false;");
      const buttons = jsxTags(PAGE_FILE).filter((tag) => tag.name === "button" && tag.attr("title") === "printGate.title");
      expect(buttons.map((tag) => tag.attr("onClick"))).toEqual([
        "() => void printTicket(undefined, withCerts && certsGate.allowed)", "() => void printBol()",
      ]);
      // Each order panel's own ticket is the page's `printTicket` too.
      const panels = jsxTags(PAGE_FILE).filter((tag) => tag.name === "ShipmentOrderPanel");
      expect(panels.map((tag) => tag.attr("onPrintTicket"))).toEqual(["(certWanted) => void printTicket(so.orderId, certWanted)"]);
      const panelButtons = jsxTags(`src/${PANEL}`).filter((tag) => tag.name === "button" && tag.attr("title") === "printGate.title");
      expect(panelButtons.map((tag) => tag.attr("onClick"))).toEqual(["() => onPrintTicket(withCert && certsGate.allowed)"]);
    });

    it("a Route typed too long and a print pressed with no Tab: the press's blur holds the text, and the click, whose render still reads nothing unsaved, is refused in the prints' own sentence with nothing sent", async () => {
      const page = shipmentPage(); const route = page.box("route");
      route.focus(); route.type(LONG_ROUTE);
      // Pointer-down on the button takes the cursor out of the box: its blur commits, and holds.
      route.blur();
      expect(route.held()).toBe(LONG_ROUTE);
      // The click. No registration has been applied: the registry, and so the render's gate, are
      // as they were before the blur.
      expect(unsavedLabels()).toEqual([]);
      expect(printGate()).toBe(open);
      const p = prints(page);
      await p.printTicket(undefined, false);
      await p.printTicket("order-1", true);
      await p.printBol();
      expect(p.setPrintError.mock.calls).toEqual([[NEW_TITLE], [NEW_TITLE], [NEW_TITLE]]);
      expect(p.printDoc).not.toHaveBeenCalled();
      nothingSent(page);
    });

    it("the render's own unsaved answer refuses them the same way, with no box held (an unsaved grid)", async () => {
      const p = prints(shipmentPage(), true);
      await p.printTicket(undefined, true);
      await p.printBol();
      expect(p.setPrintError.mock.calls).toEqual([[NEW_TITLE], [NEW_TITLE]]);
      expect(p.printDoc).not.toHaveBeenCalled();
    });

    it("nothing held and nothing unsaved: each print goes on as it always did; and so it does once a held box is restored", async () => {
      const page = shipmentPage();
      const p = prints(page);
      await p.printTicket(undefined, false);
      await p.printTicket("order-1", true);
      await p.printBol();
      expect(p.printDoc.mock.calls).toEqual([["doc=ticket", "ticket"], ["doc=ticket&order=order-1&cert=1", "ticket"], ["doc=bol", "bill of lading"]]);
      expect(p.setPrintError).not.toHaveBeenCalled();

      const scac = page.box("scacCode");
      scac.focus(); scac.type("S".repeat(31)); scac.blur();
      const refused = prints(page);
      await refused.printBol();
      expect(refused.printDoc).not.toHaveBeenCalled();
      scac.restore();
      const again = prints(page);
      await again.printBol();
      expect(again.printDoc.mock.calls).toEqual([["doc=bol", "bill of lading"]]);
    });
  });

  it("an unsaved grid closes the same prints under the same title, and badges its own tab", () => {
    markUnsaved("held-test-a", "Containers", shipmentOrderScope("shipper-order-1"));
    expect(printGate()).toEqual({ allowed: false, disabled: true, title: NEW_TITLE });
    expect(tabsWithUnsaved(shipmentTabs(), unsavedLabels())).toEqual(new Set(["orders"]));
    markUnsaved("held-test-b", "Pro number");
    expect(tabsWithUnsaved(shipmentTabs(), unsavedLabels())).toEqual(new Set(["orders", "header"]));
  });

  it("a voided shipment's prints keep their own title, held box or not", () => {
    markUnsaved("held-test-a", "Route");
    expect(printGate(true)).toEqual({ allowed: false, disabled: true, title: "Shipment is voided — stored prints stay available" });
  });

  it("typing, and a save in flight, register nothing: only a held box does (registrations applied by hand)", async () => {
    const page = shipmentPage(); const route = page.box("route");
    route.focus(); route.type("R-8");
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    route.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    expect(printGate()).toBe(open);
  });

  it("Header & freight lists the six labels the boxes register under, and nothing else gained a label", () => {
    const tabs = shipmentTabs();
    expect(tabs.find((tab) => tab.key === "header")!.sections).toEqual(Object.values(SHIPMENT_HEADER_TEXTS).map((text) => text.label));
    expect(tabs.find((tab) => tab.key === "header")!.sections).toEqual(BOXES.map((box) => box.label));
    expect(tabs.find((tab) => tab.key === "orders")!.sections).toEqual(["Lines", "Containers", "Serials"]);
    expect(tabs.filter((tab) => !["orders", "header"].includes(tab.key)).map((tab) => tab.sections)).toEqual([[], []]);
  });
});
