// Ruling 17, PR 6, Task 4 (WORDING-TABLE.md rows T-154 to T-157 and its point 13): the Selected
// surcharge's Position, and its Rate (%) or Amount ($) emptied, are refused by the page in the
// approved sentence before anything is sent, and the box shows the stored figure again.
//
// Each box saves when it is left (or on Enter). No DOM runs here, so each case drives the box's
// OWN handlers: the `onFocus`, `onChange`, `onBlur` and `onKeyDown` expressions are read from the
// page's `<input>` and run (tests/helpers/source-lift.ts says why), over the page's own functions
// lifted from its source (each commit, the page's blur and Enter wrappers, its put-back and the
// production `save`), the real at-focus record, the real whole-row body builder, and a spy at
// every seam the save reaches (`api`, the History invalidation, the Saved mark, the reload). A
// handler is rebuilt from the page's state before each event, as a render rebuilds it. "Nothing
// was sent" is read off the production save and `api`.
//
// What this file does not prove: no browser runs, so that the input repaints from the page's state
// rests on its being controlled by it (the `value` attribute each box is found by). The server's
// own refusals of the same values, unchanged, are in tests/surcharge-position-server.test.ts and
// tests/surcharges.test.ts.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { all, run } from "./helpers/source-lift";
import { enterBox, focusRecord, heldText, leaveBox, noteFocus, trimmedText, withoutSettledDraft } from "../src/lib/focus-record";
import { decimalRefusal } from "../src/lib/decimal-entry";
import { sameSentValue } from "../src/lib/line-field-saves";
import { SURCHARGE_AMOUNT, SURCHARGE_MINIMUM_AMOUNT, SURCHARGE_RATE } from "../src/lib/rate-boxes";
import { buildSurchargeBody, type SurchargeRow } from "../src/lib/surcharge-body";
import {
  FLAT_NEEDS_AMOUNT, PERCENT_NEEDS_RATE, SURCHARGE_NAME_REQUIRED, SURCHARGE_POSITION, emptiedFigureRefusal,
  surchargePositionRefusal,
} from "../src/lib/surcharge-boxes";
import { decimalToPercentText, percentToDecimal } from "../src/lib/surcharge-percent";
import { sentWholeNumberRefusal } from "../src/lib/whole-number-entry";
import { surchargeNameKey } from "../src/lib/admin-holds";
import { isEnterCommit } from "../src/lib/enter-commit";
import { makeHeldStore, typeHeld } from "../src/lib/held-boxes";
import { beforeHeldCommit, commitHeldRecord, noteHeldFocus } from "../src/lib/held-record";
import { shownText } from "../src/lib/held-texts";
import { SURCHARGE_NAME } from "../src/lib/surcharge-boxes";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const PAGE = "app/admin/surcharges/page.tsx";

const POSITION = "Position must be a whole number of at least 0.";
const NEEDS_RATE = "Rate (%): a percent surcharge needs a rate.";
const NEEDS_AMOUNT = "Amount ($): a flat surcharge needs an amount.";

const source = ts.createSourceFile(PAGE, readFileSync(join(SRC, PAGE), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
/** The one function declaration named `name` in the page, run over `environment`. */
function fn<T>(name: string, environment: Record<string, unknown>): T {
  const found = all(source, ts.isFunctionDeclaration).filter((f) => f.name?.text === name);
  expect(found, `the page declares function ${name} once`).toHaveLength(1);
  return run<T>(found[0].getText(source), environment);
}
/** The one `const name = …` in the page, its initializer run over `environment`. */
function constant<T>(name: string, environment: Record<string, unknown>): T {
  const found = all(source, ts.isVariableDeclaration).filter((d) => ts.isIdentifier(d.name) && d.name.text === name && d.initializer);
  expect(found, `the page declares const ${name} once`).toHaveLength(1);
  return run<T>(found[0].initializer!.getText(source), environment);
}
/** The attributes of the one `<tag>` whose `value` attribute is exactly `{value}`, each as its
 *  expression's source (a string attribute as its text). */
function controlOf(tag: "input" | "select", value: string): Record<string, string> {
  const elements = [...all(source, ts.isJsxSelfClosingElement), ...all(source, ts.isJsxOpeningElement)]
    .filter((el) => el.tagName.getText(source) === tag
      && el.attributes.properties.some((p) => ts.isJsxAttribute(p) && p.name.getText(source) === "value"
        && p.initializer?.getText(source) === `{${value}}`));
  expect(elements, `the page's <${tag}> whose value is {${value}}`).toHaveLength(1);
  const out: Record<string, string> = {};
  for (const p of elements[0].attributes.properties) {
    if (!ts.isJsxAttribute(p) || !p.initializer) continue;
    out[p.name.getText(source)] = ts.isJsxExpression(p.initializer)
      ? p.initializer.expression!.getText(source) : (p.initializer as ts.StringLiteral).text;
  }
  return out;
}
/** Lets every promise a commit left running settle. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const enterKey = (value: string) => ({ key: "Enter", currentTarget: { value }, preventDefault() {} });

const BOX_VALUES = {
  position: "draftValue(`${current.id}.position`, String(current.position))",
  rate: "draftValue(`${current.id}.rate`, decimalToPercentText(current.rate))",
  amount: "draftValue(`${current.id}.amount`, moneyText(current.amount))",
  minimumAmount: "draftValue(`${current.id}.minimumAmount`, moneyText(current.minimumAmount))",
  // The Name box draws its held text over its draft (ruling 17, PR 7c: the hold, whose own cases
  // are tests/surcharge-held-boxes.test.tsx). Nothing is held in this file's cases.
  name: "shownText(holds.held, surchargeNameKey(current.id), draftValue(`${current.id}.name`, current.name))",
} as const;
type BoxName = keyof typeof BOX_VALUES;
type Events = { focus(): void; type(text: string): void; blur(): void; enter(): void; shown(): string };
type Updater<T> = T | ((cur: T) => T);

const row = (over: Partial<SurchargeRow>): SurchargeRow => ({
  id: "s1", name: "Energy", kind: "PERCENT", rate: 0.04, amount: null, minimumAmount: null,
  glAccountId: null, glAccountName: null, needsGlAccount: true, scope: "ALL", position: 2, active: true,
  stepCodeIds: [], ...over,
});
const PERCENT_ROW = row({});
const FLAT_ROW = row({ id: "s2", name: "Expedite", kind: "FLAT", rate: null, amount: 75, position: 5 });

/** The Surcharges page over a server that holds `stored`. A PUT is answered by `answer` (the
 *  default stores the body, as the route does); the page's reload then reads what is stored. */
function surchargesPage(stored: SurchargeRow[] = [PERCENT_ROW, FLAT_ROW], answer?: (body: Record<string, unknown>) => Promise<unknown>) {
  let server = stored.map((r) => ({ ...r }));
  let rows = server.map((r) => ({ ...r }));
  let textDrafts: Record<string, string> = {};
  let kindDraft: Record<string, string> = {};
  const rowsRef = { current: rows };
  const setTextDrafts = vi.fn((next: Updater<Record<string, string>>) => { textDrafts = typeof next === "function" ? next(textDrafts) : next; });
  const setKindDraft = vi.fn((next: Updater<Record<string, string>>) => { kindDraft = typeof next === "function" ? next(kindDraft) : next; });
  const setError = vi.fn(); const setBlocked = vi.fn();
  const invalidateHistory = vi.fn(); const savedMarks = { mark: vi.fn() };
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  const api = vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    const body = JSON.parse(init?.body ?? "{}") as Record<string, unknown>;
    if (answer) return answer(body);
    const id = url.split("/").at(-1);
    server = server.map((r) => (r.id === id
      ? { ...r, ...body, rate: num(body.rate), amount: num(body.amount), minimumAmount: num(body.minimumAmount) } as SurchargeRow : r));
    return {};
  });
  /** The rows a reload brings: the page's state and its save-time ref, as `load` lands them. */
  const adopt = (next: SurchargeRow[]) => { rows = next.map((r) => ({ ...r })); rowsRef.current = rows; };
  const load = vi.fn(async () => { adopt(server); });
  const focus = { current: focusRecord() };
  const store = makeHeldStore();
  const saveQueue = { current: Promise.resolve() };
  const moneyText = fn<(value: number | null) => string>("moneyText", {});
  const seams = {
    setTextDrafts, setKindDraft, setError, setBlocked, invalidateHistory, savedMarks, api, load, focus, saveQueue, rowsRef,
    buildBody: buildSurchargeBody, moneyText, decimalToPercentText, percentToDecimal, decimalRefusal,
    SURCHARGE_RATE, SURCHARGE_AMOUNT, SURCHARGE_MINIMUM_AMOUNT, SURCHARGE_NAME_REQUIRED,
    surchargePositionRefusal, emptiedFigureRefusal,
    noteFocus, leaveBox, enterBox, heldText, withoutSettledDraft, sameSentValue, trimmedText,
    // The Name box's hold, as the page imports it: the real pieces over an overlay of this page's.
    shownText, surchargeNameKey, typeHeld, noteHeldFocus, beforeHeldCommit, commitHeldRecord, isEnterCommit, SURCHARGE_NAME,
  };
  // The page's own save, behind a spy that counts its calls. It reads refs only, never a render.
  const save = vi.fn(fn<(id: string, patch: object) => Promise<boolean>>("save", seams));
  const saveBox = fn("saveBox", seams);
  /** The page's functions as one render builds them, over the state as it stands now. */
  function render(id: string) {
    const state = { ...seams, rows, textDrafts, kindDraft, save, saveBox, holds: { store, held: store.get() } };
    const clearDraft = constant("clearDraft", state);
    const dropSettledDraft = constant("dropSettledDraft", state);
    const putBack = fn("putBack", { ...state, clearDraft });
    const kindValue = fn<(r: SurchargeRow) => string>("kindValue", state);
    const draftValue = fn("draftValue", state);
    const wrappers = { ...state, clearDraft, dropSettledDraft, putBack, kindValue, draftValue };
    const commitName = fn("commitName", wrappers);
    const nameBox = constant("nameBox", wrappers);
    return {
      ...wrappers,
      current: rows.find((r) => r.id === id)!,
      commitName, nameBox,
      beforeName: constant("beforeName", { ...wrappers, nameBox }),
      commitHeldName: fn("commitHeldName", { ...wrappers, nameBox, commitName }),
      commitPosition: fn("commitPosition", wrappers),
      commitSurchargeBox: fn("commitSurchargeBox", wrappers),
      leaveSave: fn("leaveSave", wrappers),
      enterSave: fn("enterSave", wrappers),
      setKindLocal: fn("setKindLocal", wrappers),
    };
  }
  function box(id: string, name: BoxName): Events {
    const attrs = controlOf("input", BOX_VALUES[name]);
    const handler = <E>(attr: string) => run<(e: E) => void>(attrs[attr], render(id));
    const shown = () => run<string>(attrs.value, render(id));
    return {
      focus: () => handler("onFocus")({ target: { value: shown() } }),
      type: (text) => handler("onChange")({ target: { value: text } }),
      blur: () => handler("onBlur")({ target: { value: shown() } }),
      enter: () => handler("onKeyDown")(enterKey(shown())),
      shown,
    };
  }
  /** The Kind select's own change handler, and the kind the card then draws a figure box for. */
  const kind = {
    choose: (id: string, value: "PERCENT" | "FLAT") =>
      run<(e: unknown) => void>(controlOf("select", "kindValue(current)").onChange, render(id))({ target: { value } }),
    shown: (id: string) => { const r = render(id); return r.kindValue(r.current); },
  };
  return {
    box, kind, save, api, load, adopt, setError, savedMarks, invalidateHistory, setBlocked,
    drafts: () => ({ text: textDrafts, kind: kindDraft }),
    server: () => server,
  };
}

function nothingSent(page: ReturnType<typeof surchargesPage>) {
  expect(page.save).not.toHaveBeenCalled();
  expect(page.api).not.toHaveBeenCalled();
  expect(page.invalidateHistory).not.toHaveBeenCalled();
  expect(page.savedMarks.mark).not.toHaveBeenCalled();
}
const putBodies = (page: ReturnType<typeof surchargesPage>) =>
  page.api.mock.calls.map(([url, init]) => [url, init?.method, JSON.parse(init?.body ?? "null")]);

// ---------------------------------------------------------------------------------------------

describe("T-156, T-157: the Selected surcharge's Position", () => {
  it.each([
    ["blank", ""],
    ["spaces alone", "   "],
    ["not a number", "abc"],
    ["a fraction", "1.5"],
    ["a fraction below one", "0.5"],
    ["a negative", "-1"],
    ["a negative fraction", "-0.5"],
    ["an infinity", "Infinity"],
    ["a figure past a safe integer", "9007199254740992"],
    ["a figure past what a number holds", "1e400"],
  ])(`%s (%j): ${JSON.stringify(POSITION)} in the page's banner, nothing sent, the box back`, async (_what, typed) => {
    const page = surchargesPage(); const box = page.box("s1", "position");
    box.focus(); box.type(typed);
    expect(box.shown()).toBe(typed);
    box.blur();
    await settled();
    expect(page.setError.mock.calls).toEqual([[POSITION]]);
    nothingSent(page);
    // The box drops its typed text and shows the stored figure again.
    expect(box.shown()).toBe("2");
    expect(page.drafts().text).toEqual({});
    expect(page.server()).toEqual([PERCENT_ROW, FLAT_ROW]);
  });

  it("a refusal reads the rows again, as this box's refusal always did, and writes nothing", async () => {
    const page = surchargesPage(); const box = page.box("s1", "position");
    box.focus(); box.type("1.5"); box.blur();
    await settled();
    expect(page.load).toHaveBeenCalledTimes(1);
    nothingSent(page);
  });

  it.each([["0", 0], ["3", 3]])("%j is sent: one PUT of the whole row with position %d, the Saved mark, the box showing it", async (typed, position) => {
    const page = surchargesPage(); const box = page.box("s1", "position");
    box.focus(); box.type(typed); box.blur();
    await settled();
    expect(putBodies(page)).toEqual([["/api/admin/surcharges/s1", "PUT", {
      name: "Energy", kind: "PERCENT", rate: 0.04, amount: null, minimumAmount: null, glAccountId: null,
      scope: "ALL", position, active: true,
    }]]);
    expect(page.setError.mock.calls).toEqual([[null]]);
    expect(page.savedMarks.mark.mock.calls).toEqual([["s1.position", typed, { decimal: false }]]);
    expect(box.shown()).toBe(typed);
  });

  // The page keeps its own reading of the text (the plan's global constraint): `Number()` of it,
  // trimmed. What is judged is that number, never a second reading of the text.
  it.each([["1e2", 100], [" 7 ", 7], ["07", 7], ["0x10", 16], ["3.0", 3], ["-0", 0], ["9007199254740991", 9007199254740991]])(
    "the page reads a number as it did: %j sends %d", async (typed, position) => {
      const page = surchargesPage(); const box = page.box("s1", "position");
      box.focus(); box.type(typed); box.blur();
      await settled();
      expect(putBodies(page).map(([, , body]) => body.position)).toEqual([position]);
      expect(page.setError.mock.calls).toEqual([[null]]);
    });

  it("Enter is refused as the blur is, and leaving the box after it sends and says nothing more", async () => {
    const page = surchargesPage(); const box = page.box("s1", "position");
    box.focus(); box.type("-1"); box.enter();
    expect(page.setError.mock.calls).toEqual([[POSITION]]);
    expect(box.shown()).toBe("2");
    box.blur();
    await settled();
    expect(page.setError.mock.calls).toEqual([[POSITION]]);
    nothingSent(page);
  });

  it("refused while a save of the box is out, the box goes back to the text that save sent", async () => {
    let land!: () => void;
    const page = surchargesPage(undefined, () => new Promise((resolve) => { land = () => resolve({}); }));
    const box = page.box("s1", "position");
    box.focus(); box.type("4"); box.enter();
    await settled();
    expect(page.api).toHaveBeenCalledTimes(1);
    box.type("1.5"); box.blur();
    expect(page.setError.mock.calls).toEqual([[POSITION]]);
    // The row may still hold the figure from before the save that is out.
    expect(box.shown()).toBe("4");
    expect(page.api).toHaveBeenCalledTimes(1);
    land();
    await settled();
  });

  it("the other row's Position is its own box", async () => {
    const page = surchargesPage(); const box = page.box("s2", "position");
    box.focus(); box.type("abc"); box.blur();
    await settled();
    expect(page.setError.mock.calls).toEqual([[POSITION]]);
    expect(box.shown()).toBe("5");
    nothingSent(page);
  });
});

// ---------------------------------------------------------------------------------------------

describe("T-154: Rate (%) emptied on a Percent surcharge", () => {
  it.each([["", "emptied"], ["   ", "left holding spaces alone"]])(
    `%j (%s): ${JSON.stringify(NEEDS_RATE)} in the page's banner, nothing sent, the box back`, async (typed) => {
      const page = surchargesPage(); const box = page.box("s1", "rate");
      expect(page.kind.shown("s1")).toBe("PERCENT");
      expect(box.shown()).toBe("4");
      box.focus(); box.type(typed); box.blur();
      await settled();
      expect(page.setError.mock.calls).toEqual([[NEEDS_RATE]]);
      nothingSent(page);
      expect(page.load).not.toHaveBeenCalled();
      expect(box.shown()).toBe("4");
      expect(page.drafts()).toEqual({ text: {}, kind: {} });
      expect(page.server()).toEqual([PERCENT_ROW, FLAT_ROW]);
    });

  it("Enter is refused as the blur is, and leaving the box after it sends and says nothing more", async () => {
    const page = surchargesPage(); const box = page.box("s1", "rate");
    box.focus(); box.type(""); box.enter();
    expect(page.setError.mock.calls).toEqual([[NEEDS_RATE]]);
    expect(box.shown()).toBe("4");
    box.blur();
    await settled();
    expect(page.setError.mock.calls).toEqual([[NEEDS_RATE]]);
    nothingSent(page);
  });

  it("a figure the box refuses answers the decimal sentence first, unchanged", async () => {
    const page = surchargesPage(); const box = page.box("s1", "rate");
    box.focus(); box.type("4%"); box.blur();
    await settled();
    expect(page.setError.mock.calls).toEqual([["Rate (%): enter a number without % or commas, such as 7.25."]]);
    nothingSent(page);
    expect(box.shown()).toBe("4");
  });

  it("a rate is still saved: 0 is a figure, and one PUT carries the kind and the fraction", async () => {
    const page = surchargesPage(); const box = page.box("s1", "rate");
    box.focus(); box.type("0"); box.blur();
    await settled();
    expect(putBodies(page).map(([, , body]) => [body.kind, body.rate, body.amount])).toEqual([["PERCENT", "0", null]]);
    expect(page.setError.mock.calls).toEqual([[null]]);
    expect(page.savedMarks.mark.mock.calls).toEqual([["s1.rate", "0", { decimal: true }]]);
  });
});

describe("T-155: Amount ($) emptied on a Flat surcharge", () => {
  it.each([["", "emptied"], ["  ", "left holding spaces alone"]])(
    `%j (%s): ${JSON.stringify(NEEDS_AMOUNT)} in the page's banner, nothing sent, the box back`, async (typed) => {
      const page = surchargesPage(); const box = page.box("s2", "amount");
      expect(page.kind.shown("s2")).toBe("FLAT");
      expect(box.shown()).toBe("75.00");
      box.focus(); box.type(typed); box.blur();
      await settled();
      expect(page.setError.mock.calls).toEqual([[NEEDS_AMOUNT]]);
      nothingSent(page);
      expect(page.load).not.toHaveBeenCalled();
      expect(box.shown()).toBe("75.00");
      expect(page.drafts()).toEqual({ text: {}, kind: {} });
      expect(page.server()).toEqual([PERCENT_ROW, FLAT_ROW]);
    });

  it("Enter is refused as the blur is, and leaving the box after it sends and says nothing more", async () => {
    const page = surchargesPage(); const box = page.box("s2", "amount");
    box.focus(); box.type(""); box.enter();
    expect(page.setError.mock.calls).toEqual([[NEEDS_AMOUNT]]);
    expect(box.shown()).toBe("75.00");
    box.blur();
    await settled();
    expect(page.setError.mock.calls).toEqual([[NEEDS_AMOUNT]]);
    nothingSent(page);
  });

  it("a figure the box refuses answers the decimal sentence first, unchanged", async () => {
    const page = surchargesPage(); const box = page.box("s2", "amount");
    box.focus(); box.type("1.234"); box.blur();
    await settled();
    expect(page.setError.mock.calls).toEqual([["Amount ($): use at most 2 digits after the point."]]);
    nothingSent(page);
  });

  it("an amount is still saved, as typed", async () => {
    const page = surchargesPage(); const box = page.box("s2", "amount");
    box.focus(); box.type("80"); box.blur();
    await settled();
    expect(putBodies(page).map(([, , body]) => [body.kind, body.rate, body.amount])).toEqual([["FLAT", null, "80"]]);
    expect(page.setError.mock.calls).toEqual([[null]]);
  });
});

// ---------------------------------------------------------------------------------------------
// Every other control of the card that could reach the server's two sentences (the plan: "every
// control that can raise one of these server sentences is traced").

describe("the trace: the Kind select, and the other boxes while a Kind change stands", () => {
  it("a Kind change sends nothing by itself: it only changes which figure box the card draws", async () => {
    const page = surchargesPage();
    page.kind.choose("s2", "PERCENT");
    await settled();
    expect(page.kind.shown("s2")).toBe("PERCENT");
    expect(page.drafts().kind).toEqual({ s2: "PERCENT" });
    nothingSent(page);
    expect(page.setError).not.toHaveBeenCalled();
  });

  it("the figure box a Kind change opens is empty; entering and leaving it, or typing and erasing, sends and says nothing", async () => {
    const page = surchargesPage();
    page.kind.choose("s2", "PERCENT");
    const box = page.box("s2", "rate");
    expect(box.shown()).toBe("");
    box.focus(); box.blur();
    box.focus(); box.type("5"); box.type(""); box.blur();
    box.focus(); box.type("  "); box.blur();
    await settled();
    nothingSent(page);
    expect(page.setError).not.toHaveBeenCalled();
    // The Kind change still stands: nothing refused it and nothing saved it.
    expect(page.kind.shown("s2")).toBe("PERCENT");
  });

  it("another box saved while a Kind change stands sends the STORED kind and figure, so the server has nothing to refuse", async () => {
    const page = surchargesPage();
    page.kind.choose("s2", "PERCENT");
    const position = page.box("s2", "position");
    position.focus(); position.type("9"); position.blur();
    const minimum = page.box("s2", "minimumAmount");
    minimum.focus(); minimum.type("1"); minimum.blur();
    const name = page.box("s2", "name");
    name.focus(); name.type("Rush"); name.blur();
    await settled();
    expect(putBodies(page).map(([, , body]) => [body.kind, body.rate, body.amount])).toEqual([
      ["FLAT", null, 75], ["FLAT", null, 75], ["FLAT", null, 75],
    ]);
    expect(page.setError.mock.calls.every(([message]) => message === null)).toBe(true);
  });

  it("under a Kind change, a rate sent by Enter and then emptied before it lands is refused for the kind the card shows", async () => {
    // The server's answer stores the body, as the route does, once the test lets it land.
    let land!: () => void;
    const held = new Promise<void>((resolve) => { land = resolve; });
    let stored: SurchargeRow[] = [];
    const page = surchargesPage(undefined, async (body) => {
      await held;
      stored = [PERCENT_ROW, { ...FLAT_ROW, ...body, rate: Number(body.rate), amount: null } as SurchargeRow];
      return {};
    });
    page.load.mockImplementation(async () => { if (stored.length) page.adopt(stored); });
    page.kind.choose("s2", "PERCENT");
    const box = page.box("s2", "rate");
    box.focus(); box.type("5"); box.enter();
    await settled();
    expect(putBodies(page).map(([, , body]) => [body.kind, body.rate, body.amount])).toEqual([["PERCENT", "0.05", null]]);
    box.type(""); box.blur();
    // Judged by the kind the card showed when the box was left (the unsaved Kind change), though
    // the row still stores a Flat surcharge.
    expect(page.setError.mock.calls).toEqual([[NEEDS_RATE]]);
    expect(page.api).toHaveBeenCalledTimes(1);
    // As every refusal of this box does, it drops the unsaved Kind change with the typed text: the
    // box's text is put back to what the save in flight sent, and until that save lands the card
    // draws the stored kind's box again.
    expect(page.drafts()).toEqual({ text: { "s2.rate": "5" }, kind: {} });
    expect(page.kind.shown("s2")).toBe("FLAT");
    land();
    await settled();
    // The save lands: the card shows the Percent surcharge it stored, and the banner is cleared by
    // that save's success, as this page clears it after any landed save.
    expect(page.kind.shown("s2")).toBe("PERCENT");
    expect(box.shown()).toBe("5");
    expect(page.setError.mock.calls).toEqual([[NEEDS_RATE], [null]]);
    expect(page.api).toHaveBeenCalledTimes(1);
  });

  it("an emptied Minimum amount ($) is no refusal: it clears the figure", async () => {
    const page = surchargesPage([row({ minimumAmount: 10 }), FLAT_ROW]); const box = page.box("s1", "minimumAmount");
    box.focus(); box.type(""); box.blur();
    await settled();
    expect(putBodies(page).map(([, , body]) => [body.kind, body.rate, body.minimumAmount])).toEqual([["PERCENT", 0.04, null]]);
    expect(page.setError.mock.calls).toEqual([[null]]);
  });

  it("the server's own refusal still shows as the server words it, the box back, when the page passes what the server refuses", async () => {
    // A request the page could not judge (another session's change, say): today's path, unchanged.
    const page = surchargesPage(undefined, async () => { throw new Error("rate: A percent surcharge needs a rate"); });
    const box = page.box("s1", "rate");
    box.focus(); box.type("5"); box.blur();
    await settled();
    expect(page.setError.mock.calls).toEqual([["rate: A percent surcharge needs a rate"]]);
    expect(box.shown()).toBe("4");
    expect(page.savedMarks.mark).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------

describe("the leaves", () => {
  it("Position is stated once: its label, a floor of 0 and no ceiling", () => {
    expect(SURCHARGE_POSITION).toEqual({ label: "Position", min: 0 });
  });

  it("surchargePositionRefusal: the one sentence for blank, not a number, a fraction, a negative, past a safe integer", () => {
    for (const [typed, sent] of [["", 0], ["  ", 0], ["abc", Number.NaN], ["1.5", 1.5], ["-1", -1],
      ["Infinity", Number.POSITIVE_INFINITY], ["9007199254740992", 9007199254740992]] as const) {
      expect(surchargePositionRefusal(typed, sent), typed).toBe(POSITION);
    }
    for (const [typed, sent] of [["0", 0], ["3", 3], ["1e2", 100], ["9007199254740991", Number.MAX_SAFE_INTEGER]] as const) {
      expect(surchargePositionRefusal(typed, sent), typed).toBeNull();
    }
  });

  it("sentWholeNumberRefusal judges the number it is handed, never the text, and takes a row's place", () => {
    const box = { label: "Rank", min: 1, max: 9 };
    expect(sentWholeNumberRefusal(box, "1e0", 1)).toBeNull();
    expect(sentWholeNumberRefusal(box, "9", 9)).toBeNull();
    expect(sentWholeNumberRefusal(box, "10", 10)).toBe("Rank must be a whole number from 1 to 9.");
    expect(sentWholeNumberRefusal(box, "0", 0)).toBe("Rank must be a whole number from 1 to 9.");
    expect(sentWholeNumberRefusal(box, "5", "5")).toBe("Rank must be a whole number from 1 to 9.");
    expect(sentWholeNumberRefusal(box, "", 5)).toBe("Rank must be a whole number from 1 to 9.");
    expect(sentWholeNumberRefusal(box, "0", 0, "Row 2")).toBe("Row 2: Rank must be a whole number from 1 to 9.");
  });

  it("emptiedFigureRefusal: the kind's own figure sent as none, and nothing else", () => {
    expect(emptiedFigureRefusal({ kind: "PERCENT", rate: null })).toBe(NEEDS_RATE);
    expect(emptiedFigureRefusal({ kind: "FLAT", amount: null })).toBe(NEEDS_AMOUNT);
    // The sentences are the Add form's own constants (T-151, T-152), never typed again.
    expect(PERCENT_NEEDS_RATE).toBe(NEEDS_RATE);
    expect(FLAT_NEEDS_AMOUNT).toBe(NEEDS_AMOUNT);
    // A figure, zero included, is no refusal.
    expect(emptiedFigureRefusal({ kind: "PERCENT", rate: "0" })).toBeNull();
    expect(emptiedFigureRefusal({ kind: "FLAT", amount: "0" })).toBeNull();
    // The other kind's figure sent as none is what the whole-row body sends anyway.
    expect(emptiedFigureRefusal({ kind: "PERCENT", amount: null })).toBeNull();
    expect(emptiedFigureRefusal({ kind: "FLAT", rate: null })).toBeNull();
    // A patch that names no kind (Minimum amount, Position, Name) sends the stored kind and figure.
    const patch = (sent: object) => emptiedFigureRefusal(sent as Parameters<typeof emptiedFigureRefusal>[0]);
    expect(patch({ minimumAmount: null })).toBeNull();
    expect(patch({ rate: null })).toBeNull();
    expect(patch({ position: 3 })).toBeNull();
  });
});

describe("the sentences are stated once", () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
  const page = readFileSync(join(SRC, PAGE), "utf8");

  it("`Position must be a number` is gone from src (the table's point 13)", () => {
    const holders = files(SRC).filter((file) => readFileSync(file, "utf8").includes("Position must be a number"));
    expect(holders).toEqual([]);
  });

  it("the page types none of the three sentences: each is the leaf's", () => {
    for (const words of ["must be a whole number", "needs a rate", "needs an amount"]) expect(page.includes(words), words).toBe(false);
  });

  it("each of the three boxes is named by its leaf's label, which is the label the sentence opens with", () => {
    expect(controlOf("input", BOX_VALUES.position)["aria-label"]).toBe("SURCHARGE_POSITION.label");
    expect(SURCHARGE_POSITION.label).toBe("Position");
    expect(controlOf("input", BOX_VALUES.rate)["aria-label"]).toBe("SURCHARGE_RATE.label");
    expect(controlOf("input", BOX_VALUES.amount)["aria-label"]).toBe("SURCHARGE_AMOUNT.label");
    expect(SURCHARGE_RATE.label).toBe("Rate (%)");
    expect(SURCHARGE_AMOUNT.label).toBe("Amount ($)");
  });
});
