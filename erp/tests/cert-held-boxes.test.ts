// Ruling 17, PR 7a, Task 3 (WORDING-TABLE.md rows T41 and T42): the certification page's
// Certification text and Internal notes KEEP a text that is too long. Nothing is sent, the text
// stays in its box marked Not saved, the certification the page holds goes on holding the stored
// value, and Print certificate waits under one title.
//
// It is the order hub's mechanism, unchanged (tests/order-hub-held-boxes.test.ts and
// tests/shipment-held-boxes.test.ts are the same method on those pages). What runs here is the
// page's own code. Each box's `onFocus`, `onChange`, `onBlur` and `value` are read from the page's
// JSX and run as written; `heldNotes`, `notesHold`, `noteFocus`, `onBlurSave`, `boxShows`,
// `patchDraft`, `patchNotes`, `serial`, `applyMutation`, `load` and `printGate` are lifted from the
// page's source (tests/helpers/source-lift.ts says why); and under them run the real edit guard,
// the real hold (src/lib/held-boxes.ts over src/lib/held-texts.ts), the real mutation gate, write
// registry and drain. Only the network is a stand-in: `api` answers a promise the case settles by
// hand, so a payload lands exactly where the case says.
//
// A "render" here is the scope the handlers close over, rebuilt before every event from the state
// as it then stands: the certification, and the overlay's snapshot. That is what React hands a
// handler.
//
// What it does not prove. No browser runs and nothing is drawn: the mark, Restore and the sentence
// are tests/held-mark.test.tsx, and what the screen does with them is the `cert-results-print`
// flow's step. React's update queue is not run either: a state setter here applies at once. The
// server's half, that `updateCert` holds the same two limits and measures a text as sent, is
// tests/certs.test.ts ("holds each notes text to the limit its box states").
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { all, run } from "./helpers/source-lift";
import { jsxTags, type JsxTag } from "./helpers/jsx-source";
import { makeEditGuard } from "../src/lib/use-edit-guard";
import { heldBoxAttributes, heldBoxes, heldFocus, heldSentenceId, makeHeldStore, restoreHeld, typeHeld } from "../src/lib/held-boxes";
import { anyHeld, heldSentence, shownText } from "../src/lib/held-texts";
import { CERT_NOTES_TEXTS, type CertNotesText } from "../src/lib/part-boxes";
import { CERT_PRINT_UNSAVED_TITLE, certTabs } from "../src/lib/cert-tabs";
import { makeMutationGate } from "../src/lib/use-latest";
import { drainOtherKeys, makeWriteSignals, reReadAfter } from "../src/lib/drain-queue";
import { ApiError, UnreadableAnswerError } from "../src/lib/fetcher";
import { clearUnsaved, markUnsaved, unsavedCount, unsavedLabels } from "../src/lib/unsaved-guard";
import { tabsWithUnsaved } from "../src/lib/record-tabs";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const PAGE = "app/certs/[id]/CertDetail.tsx";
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
/** The one `<textarea>` whose `onFocus` registers `key`. */
function boxTag(key: CertNotesText): JsxTag {
  const found = jsxTags(PAGE_FILE).filter((tag) => ["input", "textarea"].includes(tag.name) && tag.attr("onFocus") === `noteFocus("${key}")`);
  expect(found.map((tag) => tag.text), `the box whose onFocus is noteFocus("${key}")`).toHaveLength(1);
  return found[0];
}
const oneLine = (text: string | undefined) => text?.replace(/\s+/g, " ");
/** The HeldLine the page draws for box `key`. */
function heldLineTag(key: CertNotesText): JsxTag {
  const found = jsxTags(PAGE_FILE).filter((tag) => tag.name === "HeldLine" && tag.attr("id") === `heldSentenceId("${key}")`);
  expect(found, `the HeldLine of ${key}`).toHaveLength(1);
  return found[0];
}
/** The `onRestore` the page hands the box's HeldLine, as written. */
const restoreOf = (key: CertNotesText): string => heldLineTag(key).attr("onRestore")!;

type Cert = { id: string; freeform: string; internalNotes: string; deletedAt: string | null; printedAt: string | null; other: string };
const STORED: Cert = {
  id: "cert-1", freeform: "stored wording", internalNotes: "stored note", deletedAt: null, printedAt: null, other: "o0",
};
type Request = { url: string; init?: { method?: string; body?: string }; resolve: (answer: unknown) => void; reject: (error: unknown) => void };

/** Lets every promise the handlers left running settle. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function certPage(stored: Cert = STORED) {
  const editGuard = makeEditGuard();
  const store = makeHeldStore();
  let cert: Cert | null = { ...stored };
  const setCert = vi.fn((next: Cert | null | ((cur: Cert | null) => Cert | null)) => {
    cert = typeof next === "function" ? next(cert) : next;
  });
  const setError = vi.fn();
  const requests: Request[] = [];
  const api = vi.fn((url: string, init?: Request["init"]) =>
    new Promise((resolve, reject) => { requests.push({ url, init, resolve, reject }); }));
  const mutations = makeMutationGate();
  const writes = makeWriteSignals();
  const environment = {
    id: "cert-1", editGuard, setCert, setError, api, mutations, writes,
    useCallback: <T>(callback: T) => callback, reReadAfter, drainOtherKeys,
    UnreadableAnswerError, invalidateHistory: vi.fn(),
    queue: { current: new Map<string, Promise<unknown>>() }, inFlight: { current: new Map<string, Promise<unknown>>() },
  };
  // The page's own reads and writes, each behind a spy that counts its calls.
  const applyMutation = vi.fn(constant<(thunk: () => Promise<unknown>) => Promise<void>>("applyMutation", environment));
  const load = vi.fn(constant<() => Promise<unknown>>("load", environment));
  const serial = vi.fn(constant<(key: string, send: () => Promise<void>) => Promise<void>>("serial", environment));
  const patchDraft = vi.fn(fn<(patch: Partial<Cert>) => void>("patchDraft", environment));
  const patchNotes = vi.fn(fn<(patch: Partial<Cert>) => Promise<void>>("patchNotes", { ...environment, applyMutation, load, serial }));

  /** One render's scope: what the handlers of that render close over. */
  const render = () => {
    const base = {
      editGuard, holds: { store, held: store.get() }, cert, patchDraft, patchNotes,
      heldBoxes, heldFocus, typeHeld, restoreHeld, shownText, heldSentence, heldBoxAttributes, heldSentenceId,
      CERT_NOTES_TEXTS,
    };
    const wiring = { ...base, heldNotes: constant<object>("heldNotes", base) };
    const withHold = { ...wiring, notesHold: constant<() => object>("notesHold", wiring) };
    return {
      ...withHold,
      noteFocus: constant("noteFocus", withHold),
      onBlurSave: fn("onBlurSave", withHold),
      boxShows: constant("boxShows", withHold),
    };
  };
  function box(key: CertNotesText) {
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
    box, store, state: () => cert, setCert, setError, api, requests, patches, reads,
    patchNotes, applyMutation, load, serial, patchDraft, inFlight: environment.inFlight,
    /** A payload from the server, landed through the page's own `applyMutation`: every write of
     *  this page answers the whole certification. */
    land: (fresh: Cert) => applyMutation(async () => fresh),
  };
}
type Page = ReturnType<typeof certPage>;

/** Nothing of a save ran: no call of it, no queue entry, no registered write, no request, no
 *  request-settled signal, no rollback read and no banner line. */
function nothingSent(page: Page) {
  expect(page.patchNotes).not.toHaveBeenCalled();
  expect(page.serial).not.toHaveBeenCalled();
  expect(page.applyMutation).not.toHaveBeenCalled();
  expect(page.api).not.toHaveBeenCalled();
  expect(page.inFlight.current.size).toBe(0);
  expect(page.load).not.toHaveBeenCalled();
  expect(page.setError).not.toHaveBeenCalled();
}

/** The two boxes: the field each PATCHes, its limit, and its sentence, a literal copied from
 *  WORDING-TABLE.md (T41, T42). Each registers under its own label. */
const BOXES: { row: string; key: CertNotesText; max: number; sentence: string; label: string; hint: string }[] = [
  { row: "T41", key: "freeform", max: 4000, sentence: "Certification text must be at most 4,000 characters.", label: "Certification text", hint: "(prints on the certification)" },
  { row: "T42", key: "internalNotes", max: 4000, sentence: "Internal notes must be at most 4,000 characters.", label: "Internal notes", hint: "(never print)" },
];
const LONG_NOTE = "N".repeat(4001);
const NOTE_SENTENCE = "Internal notes must be at most 4,000 characters.";

afterEach(() => { for (const key of ["held-test-a", "held-test-b"]) clearUnsaved(key); });

describe.each(BOXES)("$row: the certification's $label, a text past $max characters", ({ key, max, sentence }) => {
  const tooLong = "x".repeat(max + 1);

  it(`is held under ${JSON.stringify(sentence)}: nothing is sent, the box keeps the text, and the certification is put back to the stored value`, async () => {
    const page = certPage(); const box = page.box(key);
    box.focus(); box.type(tooLong);
    // While it is typed the text is in the certification, as it always was.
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

  it("a text exactly at the limit is saved as before, through patchNotes once, and is not held", async () => {
    const page = certPage(); const box = page.box(key);
    const atLimit = "x".repeat(max);
    box.focus(); box.type(atLimit); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(page.patchNotes.mock.calls).toEqual([[{ [key]: atLimit }]]);
    expect(page.patches().map((r) => [r.url, r.init?.body])).toEqual([["/api/certs/cert-1", JSON.stringify({ [key]: atLimit })]]);
    page.patches()[0].resolve({ ...STORED, [key]: atLimit });
    await settled();
    expect(page.state()?.[key]).toBe(atLimit);
    expect(page.setError.mock.calls).toEqual([[null]]);
  });

  it("the text is measured as typed: spaces count, as the server's schema counts them", async () => {
    const page = certPage(); const box = page.box(key);
    const padded = `${"x".repeat(max)} `;
    box.focus(); box.type(padded); box.blur();
    await settled();
    nothingSent(page);
    expect(box.held()).toBe(padded);
    expect(box.sentence()).toBe(sentence);
  });

  it("registers with the guard under its own field: a text typed into it survives a payload that lands beside the keystrokes", async () => {
    const page = certPage(); const box = page.box(key);
    box.focus(); box.type("typed");
    await page.land({ ...STORED, other: "o1" });
    // The payload landed everywhere but under the cursor.
    expect(page.state()).toEqual({ ...STORED, [key]: "typed", other: "o1" });
    expect(box.shown()).toBe("typed");
  });

  it("typed back to the stored value it is released and nothing is sent; Restore does the same", async () => {
    const page = certPage(); const box = page.box(key);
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
  /** A page whose Internal notes box already holds a text too long, the cursor elsewhere, with the
   *  two record spies cleared: what the cases below count is what happens after the hold. */
  function heldNote(stored: Cert = STORED) {
    const page = certPage(stored); const note = page.box("internalNotes");
    note.focus(); note.type(LONG_NOTE); note.blur();
    expect(note.held()).toBe(LONG_NOTE);
    for (const spy of [page.setCert, page.patchDraft]) spy.mockClear();
    return { page, note };
  }

  it("a second refusal keeps it held with the text now in the box, and writes nothing into the certification", async () => {
    const { page, note } = heldNote();
    const longer = `${LONG_NOTE}-more`;
    note.focus(); note.type(longer);
    // Typing into a held box writes the overlay, never the certification.
    expect(page.patchDraft).not.toHaveBeenCalled();
    expect(page.state()).toEqual(STORED);
    note.blur();
    await settled();
    expect(note.held()).toBe(longer);
    expect(note.sentence()).toBe(NOTE_SENTENCE);
    expect(note.shown()).toBe(longer);
    // Not one write of the certification across the whole second visit: not the typed text, and
    // not a second put-back either (the commit's at-focus argument is not what decides it).
    expect(page.setCert).not.toHaveBeenCalled();
    expect(page.state()).toEqual(STORED);
    nothingSent(page);
  });

  it("tabbing through it sends nothing, keeps the text and its mark, and changes nothing at all", async () => {
    const { page, note } = heldNote();
    const before = page.store.get();
    note.focus(); note.blur();
    await settled();
    expect(page.store.get()).toBe(before);
    expect(note.shown()).toBe(LONG_NOTE);
    expect(page.setCert).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("a payload that lands while the cursor is in it lands whole: the certification takes the new stored value and the box keeps its text", async () => {
    const { page, note } = heldNote();
    note.focus(); note.type(`${LONG_NOTE}!`);
    await page.land({ ...STORED, internalNotes: "note 2", other: "o1" });
    expect(page.state()).toEqual({ ...STORED, internalNotes: "note 2", other: "o1" });
    expect(note.shown()).toBe(`${LONG_NOTE}!`);
    // A second payload still lands whole: the guard learned the first one's value.
    await page.land({ ...STORED, internalNotes: "note 3", other: "o2" });
    expect(page.state()).toEqual({ ...STORED, internalNotes: "note 3", other: "o2" });
    expect(note.shown()).toBe(`${LONG_NOTE}!`);
    note.blur();
    await settled();
    expect(note.held()).toBe(`${LONG_NOTE}!`);
    expect(page.state()?.internalNotes).toBe("note 3");
    expect(page.patchNotes).not.toHaveBeenCalled();
  });

  it("a payload that lands while the cursor is elsewhere takes the certification and leaves the held text", async () => {
    const { page, note } = heldNote();
    await page.land({ ...STORED, internalNotes: "note 2", other: "o1" });
    expect(page.state()).toEqual({ ...STORED, internalNotes: "note 2", other: "o1" });
    expect(note.shown()).toBe(LONG_NOTE);
    expect(note.sentence()).toBe(NOTE_SENTENCE);
  });

  it("the sibling box's save lands under it: the sibling is stored, and the held text is still in its box", async () => {
    const { page, note } = heldNote();
    const wording = page.box("freeform");
    wording.focus(); wording.type("new wording"); wording.blur();
    await settled();
    expect(page.patches().map((r) => r.init?.body)).toEqual([JSON.stringify({ freeform: "new wording" })]);
    page.patches()[0].resolve({ ...STORED, freeform: "new wording" });
    await settled();
    expect(page.state()).toEqual({ ...STORED, freeform: "new wording" });
    expect(note.shown()).toBe(LONG_NOTE);
    expect(wording.held()).toBeUndefined();
  });

  it("the stored value it is compared with is the one the certification holds now, after a payload changed it", async () => {
    const { page, note } = heldNote();
    note.focus();
    await page.land({ ...STORED, internalNotes: "note 2" });
    // The value stored NOW, typed back: released, nothing sent.
    note.type("note 2"); note.blur();
    await settled();
    expect(note.held()).toBeUndefined();
    expect(page.patchNotes).not.toHaveBeenCalled();
  });

  it("a text that reads as an OLDER stored value is a change: it is released and saved once", async () => {
    const { page, note } = heldNote();
    note.focus();
    await page.land({ ...STORED, internalNotes: "note 2" });
    page.applyMutation.mockClear();
    // "stored note" was the stored value when the box took the cursor; the certification holds "note 2" now.
    note.type("stored note"); note.blur();
    await settled();
    expect(note.held()).toBeUndefined();
    expect(page.patchNotes.mock.calls).toEqual([[{ internalNotes: "stored note" }]]);
    expect(page.patches().map((r) => r.init?.body)).toEqual([JSON.stringify({ internalNotes: "stored note" })]);
  });

  it("shortened to a text that fits, it is released and saved once through the page's own patchNotes", async () => {
    const { page, note } = heldNote();
    note.focus(); note.type("a note that fits"); note.blur();
    // Released and handed to the save in the blur's own run; the queue sends it a tick later.
    expect(note.held()).toBeUndefined();
    expect(page.patchNotes.mock.calls).toEqual([[{ internalNotes: "a note that fits" }]]);
    await settled();
    expect(page.serial).toHaveBeenCalledOnce();
    expect(page.applyMutation).toHaveBeenCalledOnce();
    expect(page.patches().map((r) => [r.url, r.init?.method, r.init?.body]))
      .toEqual([["/api/certs/cert-1", "PATCH", JSON.stringify({ internalNotes: "a note that fits" })]]);
    // The save's own optimistic write shows the text while the request is out.
    expect(note.shown()).toBe("a note that fits");
    page.patches()[0].resolve({ ...STORED, internalNotes: "a note that fits" });
    await settled();
    expect(page.state()).toEqual({ ...STORED, internalNotes: "a note that fits" });
    expect(page.setError.mock.calls).toEqual([[null]]);
  });

  it("an emptied box is a text that fits: released and saved as a blank, as a blank note always was", async () => {
    const { page, note } = heldNote();
    note.focus(); note.type("");
    expect(note.shown()).toBe("");
    note.blur();
    expect(note.held()).toBeUndefined();
    expect(page.patchNotes.mock.calls).toEqual([[{ internalNotes: "" }]]);
  });
});

describe("Restore", () => {
  function heldNote() {
    const page = certPage(); const note = page.box("internalNotes");
    note.focus(); note.type(LONG_NOTE); note.blur();
    for (const spy of [page.setCert, page.patchDraft]) spy.mockClear();
    return { page, note };
  }

  it("puts the stored value back in the box and sends nothing", async () => {
    const { page, note } = heldNote();
    note.restore();
    await settled();
    expect(note.held()).toBeUndefined();
    expect(page.store.get().size).toBe(0);
    expect(note.shown()).toBe("stored note");
    expect(page.setCert).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("takes only its own box's text", () => {
    const { page, note } = heldNote();
    const wording = page.box("freeform");
    wording.focus(); wording.type("w".repeat(4001)); wording.blur();
    note.restore();
    expect(note.held()).toBeUndefined();
    expect(wording.sentence()).toBe("Certification text must be at most 4,000 characters.");
    expect(note.sentence()).toBeNull();
  });

  it("with the cursor in the box (its pointer-down keeps it there), leaving the box afterwards sends nothing", async () => {
    const { page, note } = heldNote();
    note.focus(); note.type(`${LONG_NOTE}!`);
    note.restore();
    expect(note.shown()).toBe("stored note");
    note.blur();
    await settled();
    nothingSent(page);
    expect(page.state()).toEqual(STORED);
  });

  it("with the cursor in the box, typing on goes to the certification again: a payload beside it keeps the keystrokes, and the blur saves once", async () => {
    const { page, note } = heldNote();
    note.focus();
    note.restore();
    note.type("note 2");
    expect(page.state()?.internalNotes).toBe("note 2");
    await page.land({ ...STORED, other: "o1" });
    expect(page.state()).toEqual({ ...STORED, internalNotes: "note 2", other: "o1" });
    page.applyMutation.mockClear();
    note.blur();
    await settled();
    expect(page.patchNotes.mock.calls).toEqual([[{ internalNotes: "note 2" }]]);
    expect(page.applyMutation).toHaveBeenCalledOnce();
  });
});

describe("every other refusal of these boxes is patchNotes's, as before", () => {
  it("a text that fits and the server refuses: sent, rolled back by the save's own read, and said in the banner; nothing is held", async () => {
    const page = certPage(); const note = page.box("internalNotes");
    note.focus(); note.type("note 2"); note.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
    page.patches()[0].reject(new ApiError("Certification not found", 404));
    await settled();
    expect(page.load).toHaveBeenCalledOnce();
    page.reads()[0].resolve(STORED);
    await settled();
    expect(page.setError.mock.calls).toEqual([["Certification not found"]]);
    expect(note.held()).toBeUndefined();
    expect(page.store.get().size).toBe(0);
    expect(page.state()).toEqual(STORED);
    expect(note.shown()).toBe("stored note");
  });

  it("a box the operator did not change sends nothing and is never held, whatever it stores", async () => {
    // A stored value past the limit (older data) is never refused: the box was not touched.
    const page = certPage({ ...STORED, internalNotes: LONG_NOTE }); const note = page.box("internalNotes");
    note.focus(); note.blur();
    await settled();
    expect(note.held()).toBeUndefined();
    nothingSent(page);
  });

  it("patchNotes, its catch and its rollback read are the page's own, as they were: the hold calls it and adds nothing to it", () => {
    const source = parse();
    const text = all(source, ts.isFunctionDeclaration).find((f) => f.name?.text === "patchNotes")!.getText(source);
    expect(text).not.toMatch(/held|Held|holds/);
    expect(text).toContain("await drainOtherKeys(inFlight.current, key);\n        await load().catch(() => {});\n        setError((e as Error).message);");
    // The two boxes reach it through the hold's `save` and nowhere else.
    expect(readFileSync(join(SRC, PAGE), "utf8")).toContain("save: (key, text) => void patchNotes({ [key]: text }),");
    expect(readFileSync(join(SRC, PAGE), "utf8").match(/\bpatchNotes\(/g)).toHaveLength(2); // its declaration, and the hold's save
  });
});

describe("a box that is read-only", () => {
  it.each(BOXES)("$label: is read-only whenever the page's notes gate is closed, so a voided or view-only certification cannot type a text into it", ({ key }) => {
    expect(boxTag(key).attr("readOnly")).toBe("!notesGate.allowed");
    expect(boxTag(key).attr("title")).toBe("notesGate.title");
  });

  it.each(BOXES)("$label: its Restore takes no gate, so a text held before the page became read-only can still be restored", ({ key }) => {
    const source = parse();
    const line = all(source, ts.isJsxSelfClosingElement).find((el) => el.tagName.getText(source) === "HeldLine"
      && el.getText(source).includes(`heldSentenceId("${key}")`))!;
    const names = line.attributes.properties.map((p) => (ts.isJsxAttribute(p) ? p.name.getText(source) : "spread"));
    expect(names).toEqual(["id", "label", "sentence", "onRestore"]);
    expect(line.getText(source)).not.toMatch(/notesGate|disabled|voided/);
    // And nothing the line is drawn inside is conditional on a gate: its parent is the box's <div>.
    expect(ts.isJsxElement(line.parent) && line.parent.openingElement.tagName.getText(source)).toBe("div");
  });

  it("held, then the certification is voided (Void asks nothing about unsaved work) and that payload lands: the text and its sentence stay, leaving the box sends nothing, and Restore still clears it", async () => {
    const page = certPage(); const note = page.box("internalNotes");
    note.focus(); note.type(LONG_NOTE); note.blur();
    await page.land({ ...STORED, deletedAt: "2026-11-28T00:00:00.000Z" });
    expect(page.state()?.deletedAt).not.toBeNull();
    expect(note.shown()).toBe(LONG_NOTE);
    expect(note.sentence()).toBe(NOTE_SENTENCE);
    page.applyMutation.mockClear();
    // A read-only box cannot be typed into; a visit to it commits the text it shows, still too long.
    note.focus(); note.blur();
    await settled();
    expect(note.held()).toBe(LONG_NOTE);
    nothingSent(page);
    note.restore();
    expect(note.held()).toBeUndefined();
    expect(note.shown()).toBe("stored note");
    nothingSent(page);
  });
});

describe("the two boxes in the page's source", () => {
  it.each(BOXES)("$label: is a textarea that types through the hold first, commits by its key on blur, takes no Enter, and shows the held text over the certification", ({ key }) => {
    const tag = boxTag(key);
    expect(tag.name).toBe("textarea");
    expect(tag.attr("value")).toBe(`boxShows("${key}")`);
    expect(oneLine(tag.attr("onChange"))).toBe(`(e) => { if (!typeHeld(holds.store, "${key}", e.target.value)) patchDraft({ ${key}: e.target.value }); }`);
    expect(tag.attr("onBlur")).toBe(`(e) => onBlurSave(e, "${key}")`);
    // A textarea takes no Enter commit: Enter is a new line.
    expect(tag.attr("onKeyDown")).toBeUndefined();
    // aria-invalid and aria-describedby, while held, through the one helper.
    expect(tag.text).toContain(`{...heldBoxAttributes(holds.held, "${key}")}`);
  });

  it.each(BOXES)("$label: its mark, Restore and sentence are one HeldLine after its <label>, under the box's own label", ({ key, label, hint }) => {
    const source = parse();
    const lines = all(source, ts.isJsxSelfClosingElement).filter((el) => el.tagName.getText(source) === "HeldLine"
      && el.getText(source).includes(`heldSentenceId("${key}")`));
    expect(lines).toHaveLength(1);
    const text = lines[0].getText(source).replace(/\s+/g, " ");
    expect(text).toBe(`<HeldLine id={heldSentenceId("${key}")} label={CERT_NOTES_TEXTS.${key}.label} sentence={heldSentence(holds.held, "${key}", CERT_NOTES_TEXTS.${key}.box)} onRestore={() => restoreHeld(holds.store, "${key}")} />`);
    // The mark and Restore are named for the label alone (`Internal notes not saved`), not for the
    // hint the <label> also holds: no `boxName` is passed.
    expect(text).not.toContain("boxName");
    expect(CERT_NOTES_TEXTS[key].label).toBe(label);
    // The name it registers under and the sentence's subject are one word.
    expect(CERT_NOTES_TEXTS[key].box.label).toBe(label);
    // It is a child of a <div>, and the element before it is the <label> that holds the box: a
    // Restore button inside that label would join the box's name and be pressed with the label.
    const parent = lines[0].parent;
    expect(ts.isJsxElement(parent) && parent.openingElement.getText(source)).toBe("<div>");
    const siblings = (parent as ts.JsxElement).children.filter((child) => ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child));
    expect(siblings).toHaveLength(2);
    expect(ts.isJsxElement(siblings[0]) && siblings[0].openingElement.getText(source)).toBe('<label className="block">');
    expect(siblings[0].getText(source)).toContain(`noteFocus("${key}")`);
    // The label still reads the owner's words, the hint in its own span.
    expect(siblings[0].getText(source).replace(/\s+/g, " ")).toContain(`<span>${label} <span className="text-xs text-ink-500">${hint}</span></span>`);
    expect(siblings[1]).toBe(lines[0]);
  });

  it("nothing but the two boxes reads the shown text, and the page draws two HeldLines", () => {
    const text = readFileSync(join(SRC, PAGE), "utf8");
    expect(text.match(/\bboxShows\("/g)).toHaveLength(2);
    expect(jsxTags(PAGE_FILE).filter((tag) => tag.name === "HeldLine")).toHaveLength(2);
    expect(Object.keys(CERT_NOTES_TEXTS)).toEqual(BOXES.map((box) => box.key));
    // This page draws no Saved mark, so none can sit beside Not saved.
    expect(jsxTags(PAGE_FILE).filter((tag) => tag.name === "SavedMark")).toEqual([]);
  });

  it("the page states no limit and no sentence of its own: each comes from the box", () => {
    const text = readFileSync(join(SRC, PAGE), "utf8");
    expect(text).not.toMatch(/must be at most/);
    expect(text).toContain("box: (key) => CERT_NOTES_TEXTS[key].box,");
    expect(CERT_NOTES_TEXTS.freeform.box).toEqual({ label: "Certification text", max: 4000 });
    expect(CERT_NOTES_TEXTS.internalNotes.box).toEqual({ label: "Internal notes", max: 4000 });
  });

  it("the server's update schema reads each limit from the same box, states none of its own, and trims neither", () => {
    const text = readFileSync(join(SRC, "server/certs.ts"), "utf8");
    expect(text).toContain("freeform: z.string().max(CERT_FREEFORM.max).optional(),");
    expect(text).toContain("internalNotes: z.string().max(CERT_INTERNAL_NOTES.max).optional(),");
    expect(text).not.toMatch(/(?:freeform|internalNotes): z\.string\(\)\.(?:trim\(\)|max\(\d)/);
    for (const { box } of Object.values(CERT_NOTES_TEXTS)) expect("trim" in box).toBe(false);
  });
});

describe("a held box is unsaved work: the tab badge and Print certificate", () => {
  const NEW_TITLE = "Save the changes first, or restore a value marked Not saved — a print archives what the server holds, not what is on screen";
  const VOIDED_TITLE = "Certification is voided — no new documents can be produced for it";
  const open = { allowed: true, disabled: false, title: undefined };

  it("the title is the approved sentence, stated once, in the page's leaf; the old one is gone from the page", () => {
    expect(CERT_PRINT_UNSAVED_TITLE).toBe(NEW_TITLE);
    const pageText = readFileSync(join(SRC, PAGE), "utf8");
    expect(pageText).not.toContain("a print archives what the server holds");
    expect(pageText).not.toContain("Save the readings first");
    expect(readFileSync(join(SRC, "lib/cert-tabs.ts"), "utf8").split(NEW_TITLE)).toHaveLength(2);
    // The page reads the whole registry, with no exclusion list.
    expect(pageText).toContain("const unsavedReadings = useUnsavedPresent();");
  });

  /** Every JSX attribute of the page whose expression reads `unsavedReadings`, as `[tag,
   *  attribute, expression]`: derived by parsing, so a control added to the answer, or one taken
   *  off it, shows. An attribute that holds elements of its own (the header's `actions`) is not a
   *  control's; the attributes of the elements inside it are found in their own right. */
  function unsavedAttributes(): [string, string, string][] {
    const source = parse();
    const holdsElements = (node: ts.Node) =>
      all(node, (n): n is ts.JsxOpeningLikeElement => ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)).length > 0;
    return all(source, ts.isJsxAttribute)
      .filter((attribute) => attribute.initializer !== undefined && !holdsElements(attribute.initializer)
        && /\bunsavedReadings\b/.test(attribute.initializer.getText(source)))
      .map((attribute) => {
        const value = attribute.initializer!;
        const expression = ts.isJsxExpression(value) ? value.expression!.getText(source) : value.getText(source);
        return [attribute.parent.parent.tagName.getText(source), attribute.name.getText(source), expression.replace(/\s+/g, " ")];
      });
  }

  it("the one control that reads the unsaved answer is Print certificate, by its disabled state and its title", () => {
    expect(unsavedAttributes()).toEqual([
      ["button", "disabled", "printGate.disabled || printing || unsavedReadings"],
      ["button", "title", 'printing ? "A print is already in progress — wait for it to finish" : unsavedReadings ? CERT_PRINT_UNSAVED_TITLE : printGate.title'],
    ]);
    const button = jsxTags(PAGE_FILE).filter((tag) => tag.name === "button" && tag.attr("onClick") === "() => void printCertAction()");
    expect(button).toHaveLength(1);
    expect(button[0].attr("disabled")).toBe("printGate.disabled || printing || unsavedReadings");
    expect(readFileSync(join(SRC, PAGE), "utf8")).toContain('{printing ? "Printing…" : "Print certificate"}');
  });

  /** Print certificate's two attributes, run as written over the page's own `printGate` and the
   *  real registry: `useUnsavedPresent()` with no list is "anything registered"
   *  (use-unsaved-section.ts), which is `unsavedCount() > 0` here. */
  const printButton = ({ voided = false, printing = false } = {}) => {
    const printGate = constant<{ allowed: boolean; disabled: boolean; title: string | undefined }>("printGate", {
      voided, gate: () => open, perms: [],
    });
    const scope = { printGate, printing, unsavedReadings: unsavedCount() > 0, CERT_PRINT_UNSAVED_TITLE };
    const [disabled, title] = unsavedAttributes().map(([, , expression]) => run<unknown>(expression, scope));
    return { disabled, title };
  };

  /** The registration, applied by hand. Nothing in node runs a component's effects, so the one
   *  line of `useUnsavedSection`'s effect (mark while dirty, else clear) is retyped here and fed
   *  what the PAGE hands each box's HeldLine in this render: the name to register under, and
   *  whether it is held (a HeldLine is held exactly while it has a sentence, which is what
   *  `HeldMark` is handed: tests/held-mark.test.tsx). The real effect joining a held box to a
   *  closed print is the `cert-results-print` flow's to show. */
  const applyRegistrations = (page: Page) => {
    for (const { key } of BOXES) {
      const box = page.box(key);
      if (box.sentence() !== null) markUnsaved(`held-test-${key}`, box.registersAs());
      else clearUnsaved(`held-test-${key}`);
    }
  };
  afterEach(() => { for (const { key } of BOXES) clearUnsaved(`held-test-${key}`); });

  it.each(BOXES)("$label held, through the page's handlers, with its registration applied by hand: Print certificate closes under the new title, Wording & signature badges, and both open again once restored", ({ key, label, max }) => {
    const page = certPage(); const box = page.box(key);
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    expect(printButton()).toEqual({ disabled: false, title: undefined });

    box.focus(); box.type("x".repeat(max + 1)); box.blur();
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([label]);
    expect(printButton()).toEqual({ disabled: true, title: NEW_TITLE });
    expect(tabsWithUnsaved(certTabs(), unsavedLabels())).toEqual(new Set(["wording"]));

    // Typing in the held box, and a text that would fit, change nothing until the commit.
    box.focus(); box.type("ok");
    applyRegistrations(page);
    expect(printButton()).toEqual({ disabled: true, title: NEW_TITLE });

    box.restore();
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    expect(printButton()).toEqual({ disabled: false, title: undefined });
    expect(tabsWithUnsaved(certTabs(), unsavedLabels())).toEqual(new Set());
  });

  it("unsaved readings close Print certificate under the same title, and badge their own tab", () => {
    markUnsaved("held-test-a", "Cert results");
    expect(printButton()).toEqual({ disabled: true, title: NEW_TITLE });
    expect(tabsWithUnsaved(certTabs(), unsavedLabels())).toEqual(new Set(["results"]));
    markUnsaved("held-test-b", "Internal notes");
    expect(tabsWithUnsaved(certTabs(), unsavedLabels())).toEqual(new Set(["results", "wording"]));
  });

  it("the other refusal titles are as they were: a print in progress, and a voided certification with nothing unsaved", () => {
    expect(printButton({ printing: true })).toEqual({ disabled: true, title: "A print is already in progress — wait for it to finish" });
    expect(printButton({ voided: true })).toEqual({ disabled: true, title: VOIDED_TITLE });
    // As before this task, the unsaved title answers ahead of the voided one: a certification
    // voided with a note still marked Not saved reads the unsaved title until the note is restored.
    markUnsaved("held-test-a", "Internal notes");
    expect(printButton({ voided: true })).toEqual({ disabled: true, title: NEW_TITLE });
    clearUnsaved("held-test-a");
    expect(printButton({ voided: true })).toEqual({ disabled: true, title: VOIDED_TITLE });
  });

  it("a box CAN become held on a certification that is already read-only: a voiding payload lands under a box with typed text, and leaving the box holds it; nothing is sent, the certification is put back, and Restore clears it", async () => {
    // The review's sequence, on this page. A note too long is typed: into the certification, as
    // every keystroke is. A payload that voids the certification lands under the cursor, and the
    // guard keeps the field being typed in: the certification is voided, the box is read-only
    // now, and it still shows the typed text. The box is then left.
    const page = certPage(); const note = page.box("internalNotes");
    note.focus(); note.type(LONG_NOTE);
    const voided = { ...STORED, deletedAt: "2026-11-28T00:00:00.000Z" };
    await page.land(voided);
    expect(page.state()).toEqual({ ...voided, internalNotes: LONG_NOTE });
    expect(note.held()).toBeUndefined();
    page.applyMutation.mockClear();
    note.blur();
    await settled();
    expect(note.held()).toBe(LONG_NOTE);
    expect(note.sentence()).toBe(NOTE_SENTENCE);
    expect(note.shown()).toBe(LONG_NOTE);
    // The certification is back at the stored note, and is still the voided one the payload brought.
    expect(page.state()).toEqual(voided);
    nothingSent(page);
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual(["Internal notes"]);
    expect(printButton({ voided: true })).toEqual({ disabled: true, title: NEW_TITLE });
    // Restore, which takes no gate, clears it. The print it closed stays closed by the void alone,
    // and says so again.
    note.restore();
    applyRegistrations(page);
    expect(note.held()).toBeUndefined();
    expect(note.shown()).toBe("stored note");
    expect(unsavedLabels()).toEqual([]);
    expect(printButton({ voided: true })).toEqual({ disabled: true, title: VOIDED_TITLE });
    expect(page.state()).toEqual(voided);
    nothingSent(page);
  });

  describe("a click straight from the box, before the button has closed: the print asks the hold store itself", () => {
    /** The page's `printCertAction`, lifted, over the page's own hold store and the unsaved answer
     *  of the render the click's handler belongs to. Its request is a spy that answers a refusal
     *  of its own, so a print that is let through ends there. */
    function printAction(page: Page, unsavedReadings = false) {
      const setPrintError = vi.fn<(message: string | null) => void>();
      const setPrinting = vi.fn<(printing: boolean) => void>();
      const trackedFetch = vi.fn(async (url: string, init?: { method?: string }) => {
        void url; void init;
        return new Response(JSON.stringify({ error: "answered by the test" }), { status: 400 });
      });
      const print = constant<() => Promise<void>>("printCertAction", {
        useCallback: <T>(callback: T) => callback, anyHeld, holds: { store: page.store }, unsavedReadings,
        CERT_PRINT_UNSAVED_TITLE, setPrintError, setPrinting, trackedFetch, id: "cert-1",
        invalidateHistory: vi.fn(), setDocsRefresh: vi.fn(), load: page.load, window: {}, URL, setTimeout,
      });
      return { print, setPrintError, setPrinting, trackedFetch };
    }

    it("the refusal is the callback's first two statements, the question then the return, and the button still calls the callback", () => {
      const source = parse();
      const declared = all(source, ts.isVariableDeclaration).find((d) => ts.isIdentifier(d.name) && d.name.text === "printCertAction")!;
      const callback = (declared.initializer as ts.CallExpression).arguments[0] as ts.ArrowFunction;
      const statements = (callback.body as ts.Block).statements;
      expect(statements[0].getText(source)).toBe("const unsavedAtClick = anyHeld(holds.store.get()) || unsavedReadings;");
      expect(statements[1].getText(source)).toBe("if (unsavedAtClick) { setPrintError(CERT_PRINT_UNSAVED_TITLE); return; }");
      expect(jsxTags(PAGE_FILE).filter((tag) => tag.name === "button" && tag.attr("onClick") === "() => void printCertAction()")).toHaveLength(1);
    });

    it("a note typed too long and Print certificate pressed with no Tab: the press's blur holds the text, and the click, whose render still reads nothing unsaved, is refused in the button's own sentence with nothing sent", async () => {
      const page = certPage(); const note = page.box("internalNotes");
      note.focus(); note.type(LONG_NOTE);
      // Pointer-down on the button takes the cursor out of the box: its blur commits, and holds.
      note.blur();
      expect(note.held()).toBe(LONG_NOTE);
      // The click. No registration has been applied: the registry, and so the button, are as they
      // were before the blur.
      expect(unsavedLabels()).toEqual([]);
      expect(printButton()).toEqual({ disabled: false, title: undefined });
      const p = printAction(page);
      await p.print();
      expect(p.setPrintError.mock.calls).toEqual([[NEW_TITLE]]);
      expect(p.setPrinting).not.toHaveBeenCalled();
      expect(p.trackedFetch).not.toHaveBeenCalled();
      nothingSent(page);
    });

    it("the render's own unsaved answer refuses it the same way, with no box held (unsaved readings)", async () => {
      const p = printAction(certPage(), true);
      await p.print();
      expect(p.setPrintError.mock.calls).toEqual([[NEW_TITLE]]);
      expect(p.trackedFetch).not.toHaveBeenCalled();
    });

    it("nothing held and nothing unsaved: the print goes on as it always did; and so it does once a held note is restored", async () => {
      const page = certPage();
      const p = printAction(page);
      await p.print();
      expect(p.trackedFetch.mock.calls).toEqual([["/api/certs/cert-1/print", { method: "POST" }]]);
      // The print's own refusal, as the test's stand-in answered it: not the unsaved sentence.
      expect(p.setPrintError.mock.calls).toEqual([[null], ["answered by the test"]]);
      expect(p.setPrinting.mock.calls).toEqual([[true], [false]]);

      const note = page.box("internalNotes");
      note.focus(); note.type(LONG_NOTE); note.blur();
      const refused = printAction(page);
      await refused.print();
      expect(refused.trackedFetch).not.toHaveBeenCalled();
      note.restore();
      const again = printAction(page);
      await again.print();
      expect(again.trackedFetch).toHaveBeenCalledOnce();
    });
  });

  it("typing, and a save in flight, register nothing: only a held box does (registrations applied by hand)", async () => {
    const page = certPage(); const note = page.box("internalNotes");
    note.focus(); note.type("note 2");
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    note.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    expect(printButton()).toEqual({ disabled: false, title: undefined });
  });

  it("Wording & signature lists the two labels the boxes register under, and nothing else gained a label", () => {
    const tabs = certTabs();
    expect(tabs.find((tab) => tab.key === "wording")!.sections).toEqual(Object.values(CERT_NOTES_TEXTS).map((text) => text.label));
    expect(tabs.find((tab) => tab.key === "wording")!.sections).toEqual(BOXES.map((box) => box.label));
    expect(tabs.find((tab) => tab.key === "results")!.sections).toEqual(["Cert results"]);
    expect(tabs.find((tab) => tab.key === "documents")!.sections).toEqual([]);
  });
});
