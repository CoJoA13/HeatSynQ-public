// Ruling 17, PR 7b, Task 3 (WORDING-TABLE.md rows T-117 and T-119; the owner's answer 2 of
// 2026-11-29): a saved inspection row's Sample qty and Location KEEP a text that is too long.
// Nothing is sent, the text stays in its cell marked Not saved, and the row the section holds goes
// on holding the stored value.
//
// This section has NO edit guard. A cell commits through the at-focus record
// (src/lib/focus-record.ts), and typing writes the section's `rows` array, which every landing
// replaces whole. So what runs here is the section's own code over the REAL focus record, the
// real hold (src/lib/held-boxes.ts's `typeHeld`, `commitHeld`, `restoreHeld` and prunes over
// src/lib/held-texts.ts) and the real save scope: each cell's `onFocus`, `onChange`, `onBlur`,
// `onKeyDown` and `value` are read from the section's JSX and run as written, and `load`,
// `setRowField`, `saveRow`, `saveBox`, `storedText`, `noteText`, `beforeTextCommit`, `restoreText`,
// `commitText`, `commitBox`, `blurSave`, `enterSave`, `removeRow` and `textShows` are lifted from
// its source (tests/helpers/source-lift.ts says why). Only the network is a stand-in: `api`
// answers a promise the case settles by hand.
//
// A "render" here is the scope the handlers close over, rebuilt before every event from the state
// as it then stands: the rows, and the overlay's snapshot. That is what React hands a handler.
//
// What it does not prove. No browser runs and nothing is drawn: the mark, Restore and the sentence
// are tests/held-mark.test.tsx. React's update queue is not run: a state setter here applies at
// once. The server's own limits are tests/part-text-server.test.ts. The row's Min and Max, which
// are figures and go back to what they held at focus, are tests/blank-self-saving-boxes.test.ts
// and tests/part-boxes-screens.test.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { all, run } from "./helpers/source-lift";
import { jsxTags, mentions, type JsxTag } from "./helpers/jsx-source";
import {
  commitHeld, heldBoxAttributes, heldSentenceId, makeHeldStore, pruneHeldUnder, pruneHeldWhere, restoreHeld, typeHeld,
} from "../src/lib/held-boxes";
import { anyHeldUnder, heldSentence, holding, isHeld, released, savedUnlessHeld, shownText, typedBack } from "../src/lib/held-texts";
import {
  INSPECTIONS_HELD, INSPECTION_TEXTS, inspectionBoxLabel, inspectionBoxName, inspectionKey, inspectionRowHeld, inspectionRowName,
  isInspectionText, ofSurvivingInspections, type InspectionText,
} from "../src/lib/inspection-holds";
import { enterBox, focusRecord, leaveBox, noteFocus } from "../src/lib/focus-record";
import { isEnterCommit } from "../src/lib/enter-commit";
import { decimalRefusal } from "../src/lib/decimal-entry";
import { INSPECTION_LOCATION, INSPECTION_MAX, INSPECTION_MIN, INSPECTION_SAMPLE_QTY, savedInspectionPairRefusal } from "../src/lib/part-boxes";
import { partTabs } from "../src/lib/part-tabs";
import { tabsWithUnsaved } from "../src/lib/record-tabs";
import { makeSaveScope } from "../src/lib/save-scope";
import { ApiError } from "../src/lib/fetcher";
import { recordSaved, savedShows, type SavedRecord } from "../src/lib/saved-mark";
import { clearUnsaved, markUnsaved, unsavedLabels } from "../src/lib/unsaved-guard";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const SECTION = "app/parts/[id]/InspectionsSection.tsx";
const SECTION_FILE = `src/${SECTION}`;
const PAGE = "app/parts/[id]/page.tsx";
const PAGE_FILE = `src/${PAGE}`;

let parsedSection: ts.SourceFile | undefined;
function parse(): ts.SourceFile {
  parsedSection ??= ts.createSourceFile(SECTION, readFileSync(join(SRC, SECTION), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  return parsedSection;
}
/** The one function declaration named `name` in the section's file, run over `environment`. */
function fn<T>(name: string, environment: Record<string, unknown>): T {
  const source = parse();
  const found = all(source, ts.isFunctionDeclaration).filter((f) => f.name?.text === name);
  expect(found, `the section declares function ${name} once`).toHaveLength(1);
  return run<T>(found[0].getText(source), environment);
}
/** The one `const name = …` in the section's file, its initializer run over `environment`. */
function constant<T>(name: string, environment: Record<string, unknown>): T {
  const source = parse();
  const found = all(source, ts.isVariableDeclaration).filter((d) => ts.isIdentifier(d.name) && d.name.text === name && d.initializer);
  expect(found, `the section declares const ${name} once`).toHaveLength(1);
  return run<T>(found[0].initializer!.getText(source), environment);
}
const oneLine = (text: string | undefined) => text?.replace(/\s+/g, " ");

/** The one `<input>` whose `onFocus` registers `field` of a saved row through the hold. */
function cellTag(field: InspectionText): JsxTag {
  const found = jsxTags(SECTION_FILE).filter((tag) => tag.name === "input" && tag.attr("onFocus") === `noteText(r.id, "${field}")`);
  expect(found.map((tag) => tag.text), `the cell whose onFocus is noteText(r.id, "${field}")`).toHaveLength(1);
  return found[0];
}
/** The one HeldLine the section draws, for whichever cell `textLine(r, field)` is asked about. */
function heldLineTag(): JsxTag {
  const found = jsxTags(SECTION_FILE).filter((tag) => tag.name === "HeldLine");
  expect(found, "the section's one HeldLine").toHaveLength(1);
  return found[0];
}

type InspRow = {
  id: string; inspectionCodeId: string; inspectionCodeName: string; scaleId: string | null; scaleName: string | null;
  min: number | string | null; max: number | string | null; sampleQty: string; location: string; sort: number;
};
const CODES = [{ id: "c1", name: "Hardness", active: true }, { id: "c2", name: "Case Depth", active: true }];
const ROWS: InspRow[] = [
  { id: "r1", inspectionCodeId: "c1", inspectionCodeName: "Hardness", scaleId: null, scaleName: null, min: 40, max: 50, sampleQty: "8", location: "hub", sort: 0 },
  { id: "r2", inspectionCodeId: "c2", inspectionCodeName: "Case Depth", scaleId: null, scaleName: null, min: null, max: null, sampleQty: "100%", location: "tooth", sort: 1 },
];
type Request = { url: string; init?: { method?: string; body?: string }; resolve: (answer: unknown) => void; reject: (error: unknown) => void };

/** Lets every promise the handlers left running settle. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const key = (name: string, value: string) => ({ key: name, currentTarget: { value }, preventDefault() {} });
const x = (n: number) => "x".repeat(n);
const copy = (rows: InspRow[]) => rows.map((row) => ({ ...row }));

function inspections(initial: InspRow[] = ROWS) {
  const store = makeHeldStore();
  let rows = copy(initial);
  const setRows = vi.fn((next: InspRow[] | ((cur: InspRow[]) => InspRow[])) => { rows = typeof next === "function" ? next(rows) : next; });
  const onError = vi.fn();
  const requests: Request[] = [];
  const api = vi.fn((url: string, init?: Request["init"]) =>
    new Promise((resolve, reject) => { requests.push({ url, init, resolve, reject }); }));
  let saved: SavedRecord = {};
  const savedMarks = {
    mark: vi.fn((k: string, value: string, options?: { decimal?: boolean }) => { saved = recordSaved(saved, k, value, options?.decimal ?? false); }),
    shows: (k: string, text: string) => savedShows(saved, k, text),
  };
  const scope = makeSaveScope();
  const saveScope = { begin: vi.fn(scope.begin), reload: vi.fn(scope.reload) };
  const focus = { current: focusRecord() };
  let codes = CODES;
  const base = {
    partId: "part-1", api, saveScope, setRows, setRowsReady: vi.fn(), setRowsFailed: vi.fn(), onError, invalidateHistory: vi.fn(), focus, savedMarks,
    useCallback: <T>(callback: T) => callback, removing: { current: false }, setRemovingState: vi.fn(),
    // The real leaves, as the section imports them.
    noteFocus, leaveBox, enterBox, isEnterCommit, commitHeld, typeHeld, restoreHeld, pruneHeldUnder, pruneHeldWhere,
    isHeld, released, typedBack, shownText, heldSentence, savedUnlessHeld, heldBoxAttributes, heldSentenceId,
    INSPECTION_TEXTS, inspectionKey, inspectionRowHeld, inspectionRowName, inspectionBoxLabel, inspectionBoxName,
    isInspectionText, ofSurvivingInspections, decimalRefusal, INSPECTION_MIN, INSPECTION_MAX, savedInspectionPairRefusal,
    holds: { store },
  };
  // The section's own read and writes, each behind a spy that counts its calls. None closes over
  // the render's `rows`: each writes through the rows' functional setter.
  const load = vi.fn(constant<() => Promise<void>>("load", base));
  const boxKey = constant<(id: string, field: string) => string>("boxKey", base);
  const setRowField = vi.fn(fn<(id: string, field: string, value: string) => void>("setRowField", base));
  const saveRow = vi.fn(fn<(id: string, patch: object) => Promise<boolean>>("saveRow", { ...base, load }));
  const saveBox = vi.fn(fn<(id: string, field: string, value: string, sent: string | null) => Promise<string | false>>("saveBox", { ...base, boxKey, saveRow }));
  const removeRow = fn<(id: string) => Promise<void>>("removeRow", { ...base, load });

  /** One render's scope: what the handlers of that render close over. */
  const render = () => {
    const r0 = { ...base, rows, codes, holds: { store, held: store.get() }, boxKey, setRowField, saveRow, saveBox, load };
    const r1 = { ...r0, storedText: constant("storedText", r0) };
    const r2 = {
      ...r1,
      commitInspectionLimit: fn("commitInspectionLimit", r1),
      commitText: fn("commitText", r1),
      beforeTextCommit: fn("beforeTextCommit", r1),
    };
    const r3 = { ...r2, commitBox: fn("commitBox", r2) };
    return {
      ...r3,
      noteText: constant("noteText", r3),
      restoreText: fn("restoreText", r3),
      blurSave: fn("blurSave", r3),
      enterSave: fn("enterSave", r3),
      textShows: constant("textShows", r3),
    };
  };
  function cell(id: string, field: InspectionText) {
    const tag = cellTag(field);
    const attr = (name: string): string => {
      const text = tag.attr(name);
      expect(text, `${field}: an ${name}`).toBeDefined();
      return text!;
    };
    const line = heldLineTag();
    const row = () => rows.find((r) => r.id === id)!;
    const at = () => ({ ...render(), r: row() });
    /** The scope `textLine` builds for its HeldLine: the key, the row's name and the field. */
    const lineScope = () => ({ ...at(), field, key: inspectionKey(id, field), row: inspectionRowName(row(), codes) });
    const shown = () => run<string>(attr("value"), at());
    return {
      shown,
      focus: () => run<(e: unknown) => void>(attr("onFocus"), at())({ target: { value: shown() } }),
      type: (text: string) => run<(e: unknown) => void>(attr("onChange"), at())({ target: { value: text } }),
      blur: () => run<(e: unknown) => void>(attr("onBlur"), at())({ target: { value: shown() } }),
      enter: () => run<(e: unknown) => void>(attr("onKeyDown"), at())(key("Enter", shown())),
      press: (name: string) => run<(e: unknown) => void>(attr("onKeyDown"), at())(key(name, shown())),
      restore: () => run<() => void>(line.attr("onRestore")!, lineScope())(),
      /** The held text, or undefined for a cell that is not held. */
      held: () => store.get().get(inspectionKey(id, field)),
      /** What the section hands the cell's HeldLine in this render: its own expressions. */
      sentence: () => run<string | null>(line.attr("sentence")!, lineScope()),
      registersAs: () => run<string>(line.attr("label")!, lineScope()),
      boxName: () => run<string>(line.attr("boxName")!, lineScope()),
      /** The row's field in `rows`: the stored value, for as long as the cell is held. */
      stored: () => row()?.[field],
      /** The focus record's text for the cell. */
      noted: () => focus.current.at[`${id}.${field}`],
    };
  }
  const patches = () => requests.filter((r) => r.init?.method === "PATCH");
  const gets = () => requests.filter((r) => r.init === undefined);
  return {
    cell, store, rows: () => rows, setRows, onError, api, requests, patches, gets, savedMarks, saveScope, focus,
    load, setRowField, saveRow, saveBox, removeRow,
    setCodes: (next: typeof CODES) => { codes = next; },
    /** Answers the newest read of the rows. */
    answerRead: async (fresh: InspRow[]) => {
      gets().at(-1)!.resolve(fresh);
      await settled();
    },
  };
}
type Section = ReturnType<typeof inspections>;

/** Nothing of a save ran: no call of either save, no request, no registered save, no reload, no
 *  message and no Saved mark. */
function nothingSent(page: Section) {
  expect(page.saveBox).not.toHaveBeenCalled();
  expect(page.saveRow).not.toHaveBeenCalled();
  expect(page.api).not.toHaveBeenCalled();
  expect(page.saveScope.begin).not.toHaveBeenCalled();
  expect(page.load).not.toHaveBeenCalled();
  expect(page.onError).not.toHaveBeenCalled();
  expect(page.savedMarks.mark).not.toHaveBeenCalled();
}

/** The two cells: the field each PATCHes, its limit, and literals copied from WORDING-TABLE.md
 *  for the row whose code is Hardness: its sentence, the name it registers under (the owner's
 *  answer 2) and the name its mark and Restore carry. */
type Row = {
  row: string; field: InspectionText; max: number; sentence: string; label: string; name: string;
  tooLong: string; atLimit: string; fits: string;
};
const CELLS: Row[] = [
  { row: "T-117", field: "sampleQty", max: 60, sentence: "Hardness: Sample qty must be at most 60 characters.", label: "Hardness: Sample qty", name: "Hardness Sample quantity", tooLong: x(61), atLimit: x(60), fits: "3 per basket" },
  { row: "T-119", field: "location", max: 200, sentence: "Hardness: Location must be at most 200 characters.", label: "Hardness: Location", name: "Hardness Location", tooLong: x(201), atLimit: x(200), fits: "flange" },
];
const patch = (id: string, body: object) => [`/api/parts/part-1/inspections/${id}`, "PATCH", JSON.stringify(body)];
const sent = (page: Section) => page.patches().map((r) => [r.url, r.init?.method, r.init?.body]);

describe.each(CELLS)("$row: a saved inspection row's $field, a text past $max characters", ({ field, sentence, tooLong, atLimit, max }) => {
  it(`is held under ${JSON.stringify(sentence)}: nothing is sent, the cell keeps the text, and the row is put back to the stored value`, async () => {
    const page = inspections(); const cell = page.cell("r1", field);
    cell.focus(); cell.type(tooLong);
    // While it is typed the text is in the row: there is no overlay for a cell that is not held.
    expect(cell.stored()).toBe(tooLong);
    cell.blur();
    await settled();
    nothingSent(page);
    expect(cell.held()).toBe(tooLong);
    expect([...page.store.get()]).toEqual([[`inspections:r1:${field}`, tooLong]]);
    expect(cell.sentence()).toBe(sentence);
    expect(cell.shown()).toBe(tooLong);
    // The stored value is not in `rows` when the commit runs (the typing overwrote it): it comes
    // back from the focus record, and the whole list is as it was read.
    expect(page.rows()).toEqual(ROWS);
  });

  it("a text exactly at the limit is saved as before, through saveRow, and is not held", async () => {
    const page = inspections(); const cell = page.cell("r1", field);
    cell.focus(); cell.type(atLimit); cell.blur();
    await settled();
    expect(cell.held()).toBeUndefined();
    expect(cell.sentence()).toBeNull();
    expect(page.saveBox.mock.calls).toEqual([["r1", field, atLimit, atLimit]]);
    expect(page.saveRow.mock.calls).toEqual([["r1", { [field]: atLimit }]]);
    expect(sent(page)).toEqual([patch("r1", { [field]: atLimit })]);
    expect(page.saveScope.begin).toHaveBeenCalledOnce();
    page.patches()[0].resolve({ ok: true });
    await settled();
    expect(cell.stored()).toBe(atLimit);
    expect(page.savedMarks.mark.mock.calls).toEqual([[`r1.${field}`, atLimit, { decimal: false }]]);
    expect(page.onError.mock.calls).toEqual([[null]]);
    expect(page.load).not.toHaveBeenCalled();
  });

  it("the text is measured as typed, as the section sends it: spaces count, as the server's schema counts them", async () => {
    const page = inspections(); const cell = page.cell("r1", field);
    const padded = `${x(max)} `;
    cell.focus(); cell.type(padded); cell.blur();
    await settled();
    nothingSent(page);
    expect(cell.held()).toBe(padded);
    // And a text inside the limit keeps its spaces when it is sent.
    const other = inspections(); const spaced = other.cell("r1", field);
    spaced.focus(); spaced.type(` ${x(max - 2)} `); spaced.blur();
    await settled();
    expect(sent(other)).toEqual([patch("r1", { [field]: ` ${x(max - 2)} ` })]);
  });
});

describe.each(CELLS)("$row: $field held, visited again", ({ field, sentence, tooLong, fits }) => {
  const STORED = ROWS[0][field];
  /** A section whose cell already holds a text too long, the cursor elsewhere, with every spy
   *  cleared: what the cases below count is what happens after the hold. */
  function heldCell(initial: InspRow[] = ROWS) {
    const page = inspections(initial); const cell = page.cell("r1", field);
    cell.focus(); cell.type(tooLong); cell.blur();
    expect(cell.held()).toBe(tooLong);
    for (const spy of [page.setRows, page.setRowField]) spy.mockClear();
    return { page, cell };
  }

  it("when it takes focus the record notes the STORED value, not the held text the cell shows", () => {
    const { cell } = heldCell();
    cell.focus();
    expect(cell.shown()).toBe(tooLong);
    expect(cell.noted()).toBe(STORED);
  });

  it("typing in it writes the overlay, never the rows, and a second refusal keeps it held with the text now in the cell", async () => {
    const { page, cell } = heldCell();
    const longer = `${tooLong}more`;
    cell.focus(); cell.type(longer);
    expect(page.setRowField).not.toHaveBeenCalled();
    expect(page.rows()).toEqual(ROWS);
    expect(cell.shown()).toBe(longer);
    cell.blur();
    await settled();
    expect(cell.held()).toBe(longer);
    expect(cell.sentence()).toBe(sentence);
    // Not one write of the rows across the whole second visit: not the typed text, and not a
    // second put-back either (the store, not the commit's at-focus argument, decides it).
    expect(page.setRows).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("tabbing through it sends nothing, keeps the text and its mark, and changes nothing at all", async () => {
    const { page, cell } = heldCell();
    const before = page.store.get();
    cell.focus(); cell.blur();
    await settled();
    expect(page.store.get()).toBe(before);
    expect(cell.shown()).toBe(tooLong);
    expect(page.setRows).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("typed back to the stored value it is released, and nothing is sent", async () => {
    const { page, cell } = heldCell();
    cell.focus(); cell.type(STORED);
    // Typed, not committed: still held, over a text that would fit.
    expect(cell.held()).toBe(STORED);
    cell.blur();
    await settled();
    expect(cell.held()).toBeUndefined();
    expect(page.store.get().size).toBe(0);
    expect(cell.shown()).toBe(STORED);
    expect(page.setRows).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("shortened to a text that fits, it is released and saved once through saveRow, with the text as the section sends it", async () => {
    const { page, cell } = heldCell();
    cell.focus(); cell.type(fits); cell.blur();
    expect(cell.held()).toBeUndefined();
    expect(page.saveBox.mock.calls).toEqual([["r1", field, fits, fits]]);
    expect(page.saveRow.mock.calls).toEqual([["r1", { [field]: fits }]]);
    expect(sent(page)).toEqual([patch("r1", { [field]: fits })]);
    // The save's own optimistic write shows the text while the request is out.
    expect(cell.shown()).toBe(fits);
    page.patches()[0].resolve({ ok: true });
    await settled();
    expect(page.rows()).toEqual([{ ...ROWS[0], [field]: fits }, ROWS[1]]);
    expect(page.savedMarks.mark.mock.calls).toEqual([[`r1.${field}`, fits, { decimal: false }]]);
    expect(page.onError.mock.calls).toEqual([[null]]);
    // The record learned the saved text: visiting the cell again sends nothing.
    cell.focus(); cell.blur();
    await settled();
    expect(page.saveRow).toHaveBeenCalledOnce();
  });

  it("Restore puts the stored value back in the cell and sends nothing, and leaving the cell after it sends nothing either", async () => {
    const { page, cell } = heldCell();
    // The cursor in the cell, as Restore's pointer-down keeps it.
    cell.focus(); cell.type(`${tooLong}!`);
    cell.restore();
    expect(cell.held()).toBeUndefined();
    expect(page.store.get().size).toBe(0);
    expect(cell.shown()).toBe(STORED);
    cell.blur();
    await settled();
    expect(page.setRows).not.toHaveBeenCalled();
    nothingSent(page);
    expect(page.rows()).toEqual(ROWS);
  });

  it("Restore with the cursor elsewhere, then a visit: nothing is sent", async () => {
    const { page, cell } = heldCell();
    cell.restore();
    expect(cell.shown()).toBe(STORED);
    cell.focus(); cell.blur();
    await settled();
    nothingSent(page);
    expect(page.rows()).toEqual(ROWS);
  });

  it("after Restore with the cursor still in the cell, a NEW text that is too long is held and the row is put back to the stored value, not to the text that was held", async () => {
    const { page, cell } = heldCell();
    cell.focus();
    cell.restore();
    // Not held now: typing goes to the rows again.
    cell.type(`${tooLong}new`);
    expect(cell.stored()).toBe(`${tooLong}new`);
    cell.blur();
    await settled();
    expect(cell.held()).toBe(`${tooLong}new`);
    expect(page.rows()).toEqual(ROWS);
    nothingSent(page);
  });

  it("a reload that lands under it replaces the rows whole: the row takes the new stored value and the cell keeps its text", async () => {
    const { page, cell } = heldCell();
    cell.focus(); cell.type(`${tooLong}!`);
    const fresh = [{ ...ROWS[0], [field]: fits, min: 41 }, ROWS[1]];
    const reading = page.load();
    await settled();
    await page.answerRead(fresh);
    await reading;
    expect(page.rows()).toEqual(fresh);
    expect(cell.shown()).toBe(`${tooLong}!`);
    expect(cell.sentence()).toBe(sentence);
    cell.blur();
    await settled();
    expect(cell.held()).toBe(`${tooLong}!`);
    expect(page.saveRow).not.toHaveBeenCalled();
    // The stored value it is compared with is the one the row holds NOW: typed to it, the cell is
    // released and nothing is sent.
    cell.focus(); cell.type(fits); cell.blur();
    await settled();
    expect(cell.held()).toBeUndefined();
    expect(page.saveRow).not.toHaveBeenCalled();
    expect(page.rows()).toEqual(fresh);
  });

  it("a reload that changes the stored value while the cursor is in the held cell: the OLD stored value typed back is a change, and is saved", async () => {
    const { page, cell } = heldCell();
    cell.focus();
    const fresh = [{ ...ROWS[0], [field]: fits }, ROWS[1]];
    const reading = page.load();
    await settled();
    await page.answerRead(fresh);
    await reading;
    // The record noted the old stored value at focus; the cell is noted again before its commit.
    cell.type(STORED); cell.blur();
    expect(cell.held()).toBeUndefined();
    expect(page.saveRow.mock.calls).toEqual([["r1", { [field]: STORED }]]);
  });

  it("a reload that changes the stored value while the cursor is in the held cell, then Restore: the cell shows the new stored value, and leaving it sends nothing", async () => {
    const { page, cell } = heldCell();
    cell.focus();
    // The record noted the stored value at focus; the landing changes it under the cursor.
    const fresh = [{ ...ROWS[0], [field]: fits }, ROWS[1]];
    const reading = page.load();
    await settled();
    await page.answerRead(fresh);
    await reading;
    expect(cell.noted()).toBe(STORED);
    cell.restore();
    expect(cell.held()).toBeUndefined();
    expect(cell.shown()).toBe(fits);
    // Restore noted the stored value the row holds now, so the record reads the cell as unchanged.
    expect(cell.noted()).toBe(fits);
    cell.blur();
    await settled();
    expect(page.saveBox).not.toHaveBeenCalled();
    expect(page.saveRow).not.toHaveBeenCalled();
    expect(page.patches()).toEqual([]);
    expect(page.rows()).toEqual(fresh);
  });

  it("shortened to a text that fits, and the save FAILS: the section says the server's sentence, its own reload lands whole, the cell shows the server's value, and nothing is held", async () => {
    const { page, cell } = heldCell();
    cell.focus(); cell.type(fits); cell.blur();
    expect(cell.held()).toBeUndefined();
    expect(sent(page)).toEqual([patch("r1", { [field]: fits })]);
    // The save's optimistic write, while the request is out.
    expect(cell.shown()).toBe(fits);
    page.patches()[0].reject(new ApiError("Inspection not found", 404));
    await settled();
    expect(page.onError.mock.calls).toEqual([["Inspection not found"]]);
    // saveRow's own rollback read, which sets the rows wholesale.
    expect(page.load).toHaveBeenCalledOnce();
    await page.answerRead(copy(ROWS));
    expect(page.rows()).toEqual(ROWS);
    expect(cell.shown()).toBe(STORED);
    expect(cell.sentence()).toBeNull();
    expect(page.store.get().size).toBe(0);
    expect(page.savedMarks.mark).not.toHaveBeenCalled();
    // The fitting text is lost, as any failed save's is; the record is back on the stored value,
    // so a visit after it sends nothing.
    cell.focus(); cell.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
  });

  it("another row's refused save reloads the rows whole under it: the held text, its sentence and the stored value all stay", async () => {
    const { page, cell } = heldCell();
    const other = page.cell("r2", "location");
    other.focus(); other.type("changed"); other.blur();
    await settled();
    expect(sent(page)).toEqual([patch("r2", { location: "changed" })]);
    page.patches()[0].reject(new ApiError("Inspection not found", 404));
    await settled();
    // The section's own rollback read (saveRow's catch), which sets the rows wholesale.
    expect(page.load).toHaveBeenCalledOnce();
    await page.answerRead(copy(ROWS));
    expect(page.onError.mock.calls).toEqual([["Inspection not found"]]);
    expect(page.rows()).toEqual(ROWS);
    expect(cell.shown()).toBe(tooLong);
    expect(cell.sentence()).toBe(sentence);
    expect(cell.stored()).toBe(STORED);
    expect(other.held()).toBeUndefined();
    expect(other.shown()).toBe("tooth");
  });

  it("a row that is moved keeps its text: the key is the row's id and the field, not its place", async () => {
    const { page, cell } = heldCell();
    const reading = page.load();
    await settled();
    await page.answerRead([{ ...ROWS[1], sort: 0 }, { ...ROWS[0], sort: 1 }]);
    await reading;
    expect(page.rows().map((r) => r.id)).toEqual(["r2", "r1"]);
    expect(cell.shown()).toBe(tooLong);
    expect(page.cell("r2", field).held()).toBeUndefined();
  });
});

describe("a held cell and Enter", () => {
  it.each(CELLS)("$field: a refused Enter holds the text with the cursor still in the cell and puts the row back; shortened and entered it is saved once, and the blur after it sends nothing more", async ({ field, tooLong, fits, sentence }) => {
    const page = inspections(); const cell = page.cell("r1", field);
    cell.focus(); cell.type(tooLong); cell.enter();
    expect(cell.held()).toBe(tooLong);
    expect(cell.sentence()).toBe(sentence);
    expect(page.rows()).toEqual(ROWS);
    // The record stays on the stored value: the commit answered false, so nothing was followed.
    expect(cell.noted()).toBe(ROWS[0][field]);
    nothingSent(page);
    page.setRows.mockClear();
    // Typing on writes the overlay; Enter over the same text changes nothing.
    cell.type(`${tooLong}!`);
    expect(page.setRows).not.toHaveBeenCalled();
    cell.enter();
    expect(cell.held()).toBe(`${tooLong}!`);
    nothingSent(page);
    cell.type(fits); cell.enter();
    expect(cell.held()).toBeUndefined();
    expect(page.saveRow.mock.calls).toEqual([["r1", { [field]: fits }]]);
    page.patches()[0].resolve({ ok: true });
    await settled();
    cell.blur();
    await settled();
    expect(page.saveRow).toHaveBeenCalledOnce();
    expect(page.rows()[0][field]).toBe(fits);
  });

  it.each(CELLS)("$field: after a refused Enter, leaving the cell sends nothing and keeps the text", async ({ field, tooLong }) => {
    const page = inspections(); const cell = page.cell("r1", field);
    cell.focus(); cell.type(tooLong); cell.enter();
    cell.blur();
    await settled();
    expect(cell.held()).toBe(tooLong);
    expect(page.rows()).toEqual(ROWS);
    nothingSent(page);
  });

  it.each(CELLS)("$field: after a refused Enter, Restore and then leaving the cell send nothing: the record still holds the stored value", async ({ field, tooLong }) => {
    const page = inspections(); const cell = page.cell("r1", field);
    cell.focus(); cell.type(tooLong); cell.enter();
    cell.restore();
    expect(cell.shown()).toBe(ROWS[0][field]);
    cell.blur();
    await settled();
    nothingSent(page);
    expect(page.rows()).toEqual(ROWS);
  });

  it.each(CELLS)("$field: typed back to the stored value and Enter pressed, it is released; leaving the cell then sends nothing", async ({ field, tooLong }) => {
    const page = inspections(); const cell = page.cell("r1", field);
    cell.focus(); cell.type(tooLong); cell.enter();
    cell.type(ROWS[0][field]); cell.enter();
    expect(cell.held()).toBeUndefined();
    cell.blur();
    await settled();
    nothingSent(page);
    expect(page.rows()).toEqual(ROWS);
  });

  it.each(CELLS)("$field: a key that is not Enter commits nothing, and releases nothing while the text reads as the stored value mid-typing", ({ field, tooLong }) => {
    const page = inspections(); const cell = page.cell("r1", field);
    cell.focus(); cell.type(tooLong); cell.blur();
    cell.focus(); cell.type(ROWS[0][field]);
    cell.press("a"); cell.press("Tab");
    expect(cell.held()).toBe(ROWS[0][field]);
    nothingSent(page);
  });

  it("a save that is still out when a too-long text is refused: the row is put back to the text that save sent, which the record holds, and the held text outlives the save's failure", async () => {
    const page = inspections(); const cell = page.cell("r1", "location");
    cell.focus(); cell.type("flange"); cell.enter();
    expect(sent(page)).toEqual([patch("r1", { location: "flange" })]);
    cell.type(x(201)); cell.enter();
    expect(cell.held()).toBe(x(201));
    // Not the value from before the save: the save's own optimistic text.
    expect(cell.stored()).toBe("flange");
    page.patches()[0].reject(new ApiError("Inspection not found", 404));
    await settled();
    await page.answerRead(copy(ROWS));
    expect(page.rows()).toEqual(ROWS);
    expect(cell.shown()).toBe(x(201));
    expect(cell.sentence()).toBe("Hardness: Location must be at most 200 characters.");
    // Typed back to what the server holds, it is released with nothing more sent.
    cell.type("hub"); cell.blur();
    await settled();
    expect(cell.held()).toBeUndefined();
    expect(page.patches()).toHaveLength(1);
  });
});

describe("Restore notes the stored value with the record, so leaving the cell after it sends nothing", () => {
  it("a commit of a held cell between its own save's failure and that save's rollback read, then Restore once the read lands: leaving the cell sends nothing", async () => {
    const page = inspections(); const cell = page.cell("r1", "location");
    cell.focus(); cell.type("flange"); cell.enter();
    expect(sent(page)).toEqual([patch("r1", { location: "flange" })]);
    cell.type(x(201)); cell.enter();
    expect(cell.held()).toBe(x(201));
    page.patches()[0].reject(new ApiError("Inspection not found", 404));
    await settled();
    // The rollback read is out, not landed: the row still holds the failed save's optimistic text.
    expect(page.gets()).toHaveLength(1);
    expect(cell.stored()).toBe("flange");
    // Enter on the held text inside that window notes that text as the stored value.
    cell.enter();
    expect(cell.held()).toBe(x(201));
    expect(cell.noted()).toBe("flange");
    await page.answerRead(copy(ROWS));
    expect(page.rows()).toEqual(ROWS);
    cell.restore();
    expect(cell.shown()).toBe("hub");
    expect(cell.noted()).toBe("hub");
    cell.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
    expect(page.saveRow).toHaveBeenCalledOnce();
    expect(page.rows()).toEqual(ROWS);
  });

  it("Restore while a save of the cell is still out: the record keeps the text that save sent, which is what the row holds, and leaving the cell sends nothing more", async () => {
    const page = inspections(); const cell = page.cell("r1", "location");
    cell.focus(); cell.type("flange"); cell.enter();
    cell.type(x(201)); cell.enter();
    expect(cell.held()).toBe(x(201));
    cell.restore();
    // The record does not take a note while a save of the box is out; it already holds the sent
    // text, and the row holds the same (the save's optimistic write, then the put-back).
    expect(cell.shown()).toBe("flange");
    expect(cell.noted()).toBe("flange");
    cell.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
    page.patches()[0].resolve({ ok: true });
    await settled();
    expect(page.rows()[0].location).toBe("flange");
    expect(page.store.get().size).toBe(0);
  });
});

describe("two cells of one row are two boxes", () => {
  it("both held, and one committed with a text that fits: one PATCH of that one field, and the other stays held with its sentence", async () => {
    const page = inspections();
    const qty = page.cell("r1", "sampleQty"); const location = page.cell("r1", "location");
    qty.focus(); qty.type(x(61)); qty.blur();
    location.focus(); location.type(x(201)); location.blur();
    expect([...page.store.get().keys()]).toEqual(["inspections:r1:sampleQty", "inspections:r1:location"]);
    expect(page.rows()).toEqual(ROWS);
    nothingSent(page);
    location.focus(); location.type("flange"); location.blur();
    await settled();
    expect(sent(page)).toEqual([patch("r1", { location: "flange" })]);
    expect(page.saveRow.mock.calls).toEqual([["r1", { location: "flange" }]]);
    expect(location.held()).toBeUndefined();
    expect(qty.held()).toBe(x(61));
    expect(qty.sentence()).toBe("Hardness: Sample qty must be at most 60 characters.");
    page.patches()[0].resolve({ ok: true });
    await settled();
    // The save wrote its own field and no other: the held cell's row still stores "8".
    expect(page.rows()).toEqual([{ ...ROWS[0], location: "flange" }, ROWS[1]]);
    expect(qty.shown()).toBe(x(61));
    expect(qty.stored()).toBe("8");
    expect([...page.store.get().keys()]).toEqual(["inspections:r1:sampleQty"]);
  });
});

describe("a row that goes takes its held texts, and no one else's", () => {
  /** r1's Location and r2's Sample qty held, beside a held Identity box of the same overlay. */
  function threeHeld() {
    const page = inspections();
    const mine = page.cell("r1", "location"); const theirs = page.cell("r2", "sampleQty");
    mine.focus(); mine.type(x(201)); mine.blur();
    theirs.focus(); theirs.type(x(61)); theirs.blur();
    page.store.set(holding(page.store.get(), "name", x(201)));
    expect([...page.store.get().keys()]).toEqual(["inspections:r1:location", "inspections:r2:sampleQty", "name"]);
    return { page, mine, theirs };
  }

  it("a landing that no longer lists the row drops that row's entries and nothing else", async () => {
    const { page, mine, theirs } = threeHeld();
    const reading = page.load();
    await settled();
    await page.answerRead([copy(ROWS)[1]]);
    await reading;
    expect(mine.held()).toBeUndefined();
    expect(theirs.held()).toBe(x(61));
    expect([...page.store.get().keys()]).toEqual(["inspections:r2:sampleQty", "name"]);
  });

  it("a landing that lists every row is a prune, not a reset: the overlay is the same object", async () => {
    const { page } = threeHeld();
    const before = page.store.get();
    const reading = page.load();
    await settled();
    await page.answerRead(copy(ROWS));
    await reading;
    expect(page.store.get()).toBe(before);
  });

  it("a landing with no rows at all still leaves the Identity box's entry", async () => {
    const { page } = threeHeld();
    const reading = page.load();
    await settled();
    await page.answerRead([]);
    await reading;
    expect([...page.store.get().keys()]).toEqual(["name"]);
  });

  it("a Delete that lands drops its row's entries though the read after it fails, so the row is still drawn", async () => {
    const { page, mine, theirs } = threeHeld();
    const removing = page.removeRow("r1");
    await settled();
    const [del] = page.requests.filter((r) => r.init?.method === "DELETE");
    expect(del.url).toBe("/api/parts/part-1/inspections/r1");
    // Still held while the request is out.
    expect(mine.held()).toBe(x(201));
    del.resolve({ ok: true });
    await settled();
    page.gets().at(-1)!.reject(new ApiError("Service unavailable", 503));
    await removing;
    expect(page.rows().map((r) => r.id)).toEqual(["r1", "r2"]);
    expect(mine.held()).toBeUndefined();
    expect(theirs.held()).toBe(x(61));
    expect([...page.store.get().keys()]).toEqual(["inspections:r2:sampleQty", "name"]);
  });

  it("a Delete the server refuses leaves the row's held text in its cell", async () => {
    const { page, mine } = threeHeld();
    const removing = page.removeRow("r1");
    await settled();
    page.requests.filter((r) => r.init?.method === "DELETE")[0].reject(new ApiError("Inspection not found", 404));
    await removing;
    expect(mine.held()).toBe(x(201));
    expect(page.onError.mock.calls.at(-1)).toEqual(["Inspection not found"]);
  });

  it("rows leave this list by Delete alone: the section has no Show inactive and no Active box, and asks nothing", () => {
    const text = readFileSync(join(SRC, SECTION), "utf8");
    expect(text).not.toMatch(/includeInactive=1`\)|showInactive|Show inactive/);
    expect(jsxTags(SECTION_FILE).filter((tag) => tag.name === "input" && tag.attr("type") === "checkbox")).toEqual([]);
    for (const name of ["askDiscard", "askDiscardNamed", "askConfirm", "confirmDiscard"]) {
      expect(`${name}: ${mentions(SECTION_FILE, name)}`).toBe(`${name}: 0`);
    }
    // The one read of the list names no inactive rows, and the one request that removes a row is DELETE.
    expect(text.match(/api<InspRow\[\]>\(`\/api\/parts\/\$\{partId\}\/inspections`\)/g)).toHaveLength(1);
  });
});

describe("every other refusal of these cells is saveRow's, as before", () => {
  it.each(CELLS)("$field: a text that fits and the server refuses is sent, rolled back by the save's own read, and said in the section; nothing is held", async ({ field, fits }) => {
    const page = inspections(); const cell = page.cell("r1", field);
    cell.focus(); cell.type(fits); cell.blur();
    await settled();
    expect(sent(page)).toEqual([patch("r1", { [field]: fits })]);
    page.patches()[0].reject(new ApiError("Inspection not found", 404));
    await settled();
    expect(page.load).toHaveBeenCalledOnce();
    await page.answerRead(copy(ROWS));
    expect(page.onError.mock.calls).toEqual([["Inspection not found"]]);
    expect(cell.held()).toBeUndefined();
    expect(page.store.get().size).toBe(0);
    expect(page.rows()).toEqual(ROWS);
    expect(page.savedMarks.mark).not.toHaveBeenCalled();
  });

  it.each(CELLS)("$field: a cell the operator did not change sends nothing and is never held, whatever it stores", async ({ field, tooLong }) => {
    // A stored value past the limit (older data) is never refused: the cell was not touched.
    const page = inspections([{ ...ROWS[0], [field]: tooLong }, ROWS[1]]); const cell = page.cell("r1", field);
    cell.focus(); cell.blur();
    await settled();
    expect(cell.held()).toBeUndefined();
    nothingSent(page);
  });

  it("a row's Min is a figure, not a text: refused, it goes back to what it held at focus and is not held", async () => {
    const page = inspections();
    const env = () => {
      const rows = page.rows();
      const r0 = {
        rows, codes: CODES, holds: { store: page.store }, focus: page.focus, onError: page.onError, setRowField: page.setRowField,
        saveBox: page.saveBox, boxKey: (id: string, f: string) => `${id}.${f}`, decimalRefusal, INSPECTION_MIN, INSPECTION_MAX,
        savedInspectionPairRefusal, noteFocus, leaveBox, enterBox, isEnterCommit, isInspectionText, isHeld, inspectionKey,
        typedBack, released, INSPECTION_TEXTS, commitHeld,
      };
      const r1 = { ...r0, storedText: constant("storedText", r0) };
      const r2 = { ...r1, commitInspectionLimit: fn("commitInspectionLimit", r1), commitText: fn("commitText", r1), beforeTextCommit: fn("beforeTextCommit", r1) };
      const r3 = { ...r2, commitBox: fn("commitBox", r2) };
      return { ...r3, blurSave: fn<(e: unknown, id: string, field: string) => void>("blurSave", r3) };
    };
    noteFocus(page.focus.current, "r1.min", "40");
    page.setRowField("r1", "min", "60");
    env().blurSave({ target: { value: "60" } }, "r1", "min");
    await settled();
    expect(page.onError.mock.calls).toEqual([["Hardness: Min cannot be more than Max."]]);
    expect(page.rows()[0].min).toBe("40");
    expect(page.store.get().size).toBe(0);
    expect(page.api).not.toHaveBeenCalled();
  });
});

describe("how a row's cell is named and keyed", () => {
  it.each(CELLS)("$row $field registers as $label and its mark is named for $name", ({ field, label, name, sentence, tooLong }) => {
    const page = inspections(); const cell = page.cell("r1", field);
    expect(cell.sentence()).toBeNull();
    expect(cell.registersAs()).toBe(label);
    expect(cell.boxName()).toBe(name);
    cell.focus(); cell.type(tooLong); cell.blur();
    expect(cell.sentence()).toBe(sentence);
    // The sentence is the registered name and the limit.
    expect(sentence.startsWith(`${label} must be at most `)).toBe(true);
    // Another row's cell of the same field is another key and another name.
    const other = page.cell("r2", field);
    expect(other.held()).toBeUndefined();
    expect(other.registersAs()).toBe(label.replace("Hardness", "Case Depth"));
  });

  it("the row is named by the code it holds now, as the code list names it, and by its own copy of the name while the list has not been read", () => {
    const page = inspections([{ ...ROWS[0], inspectionCodeId: "c2" }, ROWS[1]]); const cell = page.cell("r1", "location");
    cell.focus(); cell.type(x(201)); cell.blur();
    // The Code select saved only the id: the row's own name still reads Hardness.
    expect(page.rows()[0].inspectionCodeName).toBe("Hardness");
    expect(cell.sentence()).toBe("Case Depth: Location must be at most 200 characters.");
    expect(cell.registersAs()).toBe("Case Depth: Location");
    expect(cell.boxName()).toBe("Case Depth Location");
    page.setCodes([]);
    expect(cell.sentence()).toBe("Hardness: Location must be at most 200 characters.");
    expect(cell.registersAs()).toBe("Hardness: Location");
  });

  it("the section's Min and Max refusals name a saved row by the same rule", () => {
    const source = parse();
    const [limit] = all(source, ts.isFunctionDeclaration).filter((f) => f.name?.text === "commitInspectionLimit");
    expect(oneLine(limit.getText(source))).toContain(
      'const codeName = codes.find((c) => c.id === row?.inspectionCodeId)?.name ?? row?.inspectionCodeName ?? "";');
    expect(inspectionRowName({ inspectionCodeId: "c1", inspectionCodeName: "old" }, CODES)).toBe("Hardness");
    expect(inspectionRowName({ inspectionCodeId: "gone", inspectionCodeName: "old" }, CODES)).toBe("old");
  });
});

describe("the two cells in the section's source", () => {
  it.each(CELLS)("$field: shows the held text over the row, types through the hold first, and commits by its row and field on blur and on Enter", ({ field }) => {
    const tag = cellTag(field);
    expect(tag.attr("value")).toBe(`textShows(r, "${field}")`);
    expect(oneLine(tag.attr("onChange"))).toBe(
      `(e) => { if (!typeHeld(holds.store, inspectionKey(r.id, "${field}"), e.target.value)) setRowField(r.id, "${field}", e.target.value); }`);
    expect(tag.attr("onBlur")).toBe(`(e) => blurSave(e, r.id, "${field}")`);
    expect(tag.attr("onKeyDown")).toBe(`(e) => enterSave(e, r.id, "${field}")`);
    expect(tag.attr("readOnly")).toBe("!canEdit.allowed");
    // aria-invalid and aria-describedby, while held, through the one helper.
    expect(tag.text).toContain(`{...heldBoxAttributes(holds.held, inspectionKey(r.id, "${field}"))}`);
  });

  it("the row's Min and Max keep the at-focus record as it was: they are not texts with a limit", () => {
    const figures = jsxTags(SECTION_FILE).filter((tag) => tag.name === "input" && tag.attr("onFocus")?.startsWith("noteBox("));
    expect(figures.map((tag) => [tag.attr("onFocus"), tag.attr("value"), oneLine(tag.attr("onChange"))])).toEqual([
      ['noteBox(r.id, "min")', 'r.min ?? ""', '(e) => setRowField(r.id, "min", e.target.value)'],
      ['noteBox(r.id, "max")', 'r.max ?? ""', '(e) => setRowField(r.id, "max", e.target.value)'],
    ]);
  });

  it("the section draws one HeldLine, by the cell's key: registered under a name that carries its row, worded from the row's code now", () => {
    const tag = heldLineTag();
    expect(oneLine(tag.text)).toBe(
      "<HeldLine id={heldSentenceId(key)} label={inspectionBoxLabel(row, field)} boxName={inspectionBoxName(row, field)} "
      + "sentence={heldSentence(holds.held, key, INSPECTION_TEXTS[field], row)} onRestore={() => restoreText(r.id, field)} />");
    const source = parse();
    const [line] = all(source, ts.isVariableDeclaration).filter((d) => ts.isIdentifier(d.name) && d.name.text === "textLine");
    const text = oneLine(line.initializer!.getText(source))!;
    expect(text).toContain("const key = inspectionKey(r.id, field);");
    expect(text).toContain("const row = inspectionRowName(r, codes);");
    // Restore drops the held text and notes the row's stored value with the record, and nothing
    // more: no save is in its reach.
    const [restore] = all(source, ts.isFunctionDeclaration).filter((f) => f.name?.text === "restoreText");
    expect(oneLine(restore.body!.getText(source))).toBe(
      "{ restoreHeld(holds.store, inspectionKey(id, field)); noteFocus(focus.current, boxKey(id, field), storedText(id, field)); }");
  });

  it.each(CELLS)("$field: the cell names itself, and its mark and Restore are named for that name after the row's", ({ field, name }) => {
    // A column heading does not name an input, and a held cell carries aria-invalid and
    // aria-describedby: the name is the input's own aria-label.
    const label = cellTag(field).attr("aria-label");
    expect(label).toBe(field === "sampleQty" ? "Sample quantity" : "Location");
    expect(name).toBe(`Hardness ${label}`);
    expect(inspectionBoxName("Hardness", field)).toBe(name);
    // The Saved mark beside the cell carries the same name.
    const [mark] = jsxTags(SECTION_FILE).filter((tag) => tag.name === "SavedMark" && tag.attr("show")?.includes(`textShows(r, "${field}")`));
    expect(mark.attr("label")).toBe(label);
  });

  it.each(CELLS)("$field: its mark, Restore and sentence are drawn in its own cell, after its Saved mark, and no <label> holds them", ({ field }) => {
    const source = parse();
    const calls = all(source, ts.isCallExpression).filter((call) => call.expression.getText(source) === "textLine" && call.arguments[1]?.getText(source) === `"${field}"`);
    expect(calls, `textLine(r, "${field}")`).toHaveLength(1);
    expect(calls[0].arguments[0].getText(source)).toBe("r");
    const expression = calls[0].parent;
    const parent = expression.parent;
    expect(ts.isJsxElement(parent) && parent.openingElement.tagName.getText(source)).toBe("td");
    const children = (parent as ts.JsxElement).children.filter((child) => !ts.isJsxText(child) && !(ts.isJsxExpression(child) && !child.expression));
    expect(children.map((child) => (ts.isJsxSelfClosingElement(child) ? child.tagName.getText(source) : "expression"))).toEqual(["input", "SavedMark", "expression"]);
    expect(children[0].getText(source)).toContain(`noteText(r.id, "${field}")`);
    expect(children[2]).toBe(expression);
    expect(jsxTags(SECTION_FILE).filter((tag) => tag.name === "label")).toEqual([]);
  });

  it.each(CELLS)("$field: its Saved mark is drawn through savedUnlessHeld, over the text the cell shows, and never beside Not saved", async ({ field, tooLong, fits }) => {
    const marks = jsxTags(SECTION_FILE).filter((tag) => tag.name === "SavedMark" && tag.attr("show")?.includes(`textShows(r, "${field}")`));
    expect(marks.map((tag) => oneLine(tag.attr("show")))).toEqual([
      `savedUnlessHeld(holds.held, inspectionKey(r.id, "${field}"), savedMarks.shows(\`\${r.id}.${field}\`, textShows(r, "${field}")))`,
    ]);
    const page = inspections(); const cell = page.cell("r1", field);
    cell.focus(); cell.type(fits); cell.blur();
    page.patches()[0].resolve({ ok: true });
    await settled();
    const shows = () => {
      const held = page.store.get(); const r = page.rows()[0];
      const textShows = (row: InspRow, f: InspectionText) => shownText(held, inspectionKey(row.id, f), row[f]);
      return run<boolean>(marks[0].attr("show")!, { savedMarks: page.savedMarks, textShows, savedUnlessHeld, inspectionKey, holds: { held }, r });
    };
    expect(shows()).toBe(true);
    cell.focus(); cell.type(tooLong); cell.blur();
    expect(cell.stored()).toBe(fits);
    expect(shows()).toBe(false);
    // Still held, and typed to the text the record of landed saves would call Saved.
    cell.focus(); cell.type(fits);
    expect(shows()).toBe(false);
    cell.blur();
    expect(shows()).toBe(true);
  });

  it("the section states no limit and no sentence of its own: each comes from the box the server's schema reads", () => {
    const text = readFileSync(join(SRC, SECTION), "utf8");
    expect(text).not.toMatch(/must be at most/);
    expect(INSPECTION_TEXTS).toEqual({ sampleQty: { label: "Sample qty", max: 60 }, location: { label: "Location", max: 200 } });
    expect(INSPECTION_TEXTS.sampleQty).toBe(INSPECTION_SAMPLE_QTY);
    expect(INSPECTION_TEXTS.location).toBe(INSPECTION_LOCATION);
  });

  it("the Add row's two texts are not held: they type into the draft, and Add lists their refusals", () => {
    const adds = jsxTags(SECTION_FILE).filter((tag) => tag.name === "input" && ["Sample qty", "Location"].includes(tag.attr("placeholder") ?? ""));
    expect(adds.map((tag) => [tag.attr("value"), oneLine(tag.attr("onChange")), tag.attr("onBlur")])).toEqual([
      ["draft.sampleQty", "(e) => setDraft({ ...draft, sampleQty: e.target.value })", undefined],
      ["draft.location", "(e) => setDraft({ ...draft, location: e.target.value })", undefined],
    ]);
  });
});

describe("a held cell is unsaved work, and badges its tab through the page", () => {
  const KEY = "held-test-inspection";
  afterEach(() => clearUnsaved(KEY));
  const [tabs] = jsxTags(PAGE_FILE).filter((tag) => tag.name === "RecordTabs");
  const INSPECTION_TABS = run<readonly string[]>(
    all(ts.createSourceFile(PAGE, readFileSync(join(SRC, PAGE), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), ts.isVariableDeclaration)
      .filter((d) => ts.isIdentifier(d.name) && d.name.text === "INSPECTION_TABS")[0].initializer!.getText(), {});
  /** What the page hands `RecordTabs` as `alsoUnsaved` in a render over this overlay. */
  const alsoUnsaved = (page: Section) =>
    run<readonly string[] | undefined>(tabs.attr("alsoUnsaved")!, { anyHeldUnder, holds: { held: page.store.get() }, INSPECTIONS_HELD, INSPECTION_TABS });

  it.each(CELLS)("a held $field badges Specifications & inspections, until it is restored", ({ field, tooLong }) => {
    const page = inspections(); const cell = page.cell("r1", field);
    expect(alsoUnsaved(page)).toBeUndefined();
    cell.focus(); cell.type(tooLong); cell.blur();
    expect(alsoUnsaved(page)).toEqual(["specs"]);
    // Typing in it, and a text that would fit, change nothing until the commit.
    cell.focus(); cell.type("ok");
    expect(alsoUnsaved(page)).toEqual(["specs"]);
    cell.restore();
    expect(alsoUnsaved(page)).toBeUndefined();
  });

  it("the tab it names is the one the page draws the Inspections section on, and a held Identity box does not badge it", () => {
    const source = readFileSync(join(SRC, PAGE), "utf8");
    const specs = source.slice(source.indexOf("specs: ("), source.indexOf("pricing: ("));
    expect(specs).toContain("<InspectionsSection ");
    expect(INSPECTION_TABS).toEqual(["specs"]);
    expect(partTabs().find((tab) => tab.key === "specs")?.label).toBe("Specifications & inspections");
    const page = inspections();
    page.store.set(holding(page.store.get(), "name", x(201)));
    expect(alsoUnsaved(page)).toBeUndefined();
    expect(oneLine(tabs.attr("alsoUnsaved"))).toBe("anyHeldUnder(holds.held, INSPECTIONS_HELD) ? INSPECTION_TABS : undefined");
    expect(jsxTags(PAGE_FILE).filter((tag) => tag.name === "InspectionsSection").map((tag) => tag.attr("holds"))).toEqual(["holds"]);
  });

  it("the cell registers under its row-carrying name, which no tab leaf lists: the registry alone badges nothing, and the leaf holds no row's name", () => {
    const page = inspections(); const cell = page.cell("r1", "sampleQty");
    cell.focus(); cell.type(x(61)); cell.blur();
    // The registration, applied by hand (no component effect runs in node): what the section hands
    // the cell's HeldLine in this render.
    markUnsaved(KEY, cell.registersAs());
    expect(unsavedLabels()).toEqual(["Hardness: Sample qty"]);
    expect(tabsWithUnsaved(partTabs(), unsavedLabels())).toEqual(new Set());
    expect(partTabs().find((tab) => tab.key === "specs")?.sections).toEqual([]);
  });

  it("typing, and a save in flight, hold nothing: only a refused text does", async () => {
    const page = inspections(); const cell = page.cell("r1", "location");
    cell.focus(); cell.type("flange");
    expect(page.store.get().size).toBe(0);
    cell.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
    expect(page.store.get().size).toBe(0);
    expect(alsoUnsaved(page)).toBeUndefined();
  });

  it("the section reads the unsaved registry nowhere and gates nothing on it", () => {
    for (const name of ["useUnsavedPresent", "unsavedPresentInScope", "unsavedPresentExcluding", "useUnsavedSection", "SaveButton", "anyHeld"]) {
      expect(`${name}: ${mentions(SECTION_FILE, name)}`).toBe(`${name}: 0`);
    }
  });
});
