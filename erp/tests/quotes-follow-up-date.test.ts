// The Quotes list's in-row Follow-up date saves when it is LEFT or on Enter, as the five date
// boxes of the record pages do (the owner's answer 2 of the second two, 2026-11-29; WORDING.md,
// "Two more answers on the date boxes"). Before it, every change sent a PATCH (`null` for an empty
// value, which is what a date input reports for a half-typed date), the list was read again each
// time, and the row's input was disabled while its PATCH was out, which ended a keyboard edit.
//
// What runs here is the page's own code. The row's date input's `value`, `onFocus`, `onChange`,
// `onBlur`, `onKeyDown`, `disabled` and its Saved mark's `show` are read from the page's JSX and
// run as written; the functions they name and `loadList` are lifted from the page's source
// (tests/helpers/source-lift.ts says why); and under them run the real focus record
// (src/lib/focus-record.ts), the real date-box leaf (src/lib/date-boxes.ts), the real row messages
// and the real latest-read gate. Only the network is a stand-in: `api` answers a promise the case
// settles by hand, so a PATCH or a list read lands exactly where the case says.
//
// The box is a stand-in input that behaves as the suite's Chromium did on a bare page
// (docs/execution/2026-11-29-date-boxes/task-1-report.md): a key that leaves the date incomplete
// makes it report "" and `validity.badInput`, and fires a change only when its value was not ""
// already; a write of its value redraws its parts. After every handler it is written the value the
// page shows for its row when the two differ, as React writes a controlled input. `document` is a
// stand-in whose `activeElement` is the box from its focus to a blur that is a leave. `setWhole`
// is a value set on the focused box the way the app's browser reported it under Playwright's `fill`
// (docs/execution/2026-11-29-date-boxes/probe.md, "The first flow run"): the value is set, the
// box's focus fires a SECOND time carrying the new value, and only then the change. That second
// focus is supplied by hand; whether a pick from the calendar fires one on the real page is not
// measured.
//
// The page's one effect over the rows and the drafts (it tells the focus record the date each row
// with no draft lists) is lifted too, and run where React would run it: after a state change of
// either, before the next event. Here that is before and after every handler and after every
// landed read, and only when the rows or the drafts are not the objects it last ran over.
//
// What it does not prove. No browser runs, and the `quotes` flow has not been run here. That
// switching windows blurs the box while it stays the active element is what the code assumes; no
// browser has shown it. React's update queue is not run: a state setter here applies at once.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { all, run } from "./helpers/source-lift";
import { jsxTags, type JsxTag } from "./helpers/jsx-source";
import { enterBox, exactText, focusRecord, heldText, leaveBox, noteFocus, withoutSettledDraft } from "../src/lib/focus-record";
import { isEnterCommit } from "../src/lib/enter-commit";
import { clearHalfTyped, dateSavedShows, halfTyped, makeDateEdits, retainDrafts } from "../src/lib/date-boxes";
import { NO_ROW_MESSAGES, rowMessageText, startingRowAction, withRowMessage, type RowMessages } from "../src/lib/row-messages";
import { makeLatestGate } from "../src/lib/use-latest";
import { recordSaved, savedShows, type SavedRecord } from "../src/lib/saved-mark";

const PAGE = "src/app/quotes/Quotes.tsx";
const path = fileURLToPath(new URL(`../${PAGE}`, import.meta.url));
const text = readFileSync(path, "utf8");
const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

/** The one function declaration named `name` in the page, as its source text. */
function declared(name: string): string {
  const found = all(source, ts.isFunctionDeclaration).filter((f) => f.name?.text === name);
  expect(found, `the page declares function ${name} once`).toHaveLength(1);
  return found[0].getText(source);
}
/** The one `const name = …` in the page, its initializer's source. */
function constantText(name: string): string {
  const found = all(source, ts.isVariableDeclaration).filter((d) => ts.isIdentifier(d.name) && d.name.text === name && d.initializer);
  expect(found, `the page declares const ${name} once`).toHaveLength(1);
  return found[0].initializer!.getText(source);
}
/** The row's date input: the one whose accessible name is the quote's follow-up date. */
function dateInput(): JsxTag {
  const found = jsxTags(PAGE).filter((tag) => tag.name === "input" && tag.attr("type") === "date"
    && (tag.attr("aria-label") ?? "").includes("follow-up date"));
  expect(found.map((tag) => tag.text), "the row's follow-up date input").toHaveLength(1);
  return found[0];
}
/** The page's effect that tells the focus record what the rows list: its callback's source. */
function listedDatesEffect(): string {
  const found = all(source, ts.isCallExpression).filter((call) => ts.isIdentifier(call.expression) && call.expression.text === "useEffect"
    && call.arguments[0]?.getText(source).includes("noteFocus(followUpFocus.current"));
  expect(found, "the effect that notes the listed dates").toHaveLength(1);
  expect(found[0].arguments[1].getText(source)).toBe("[rows, followUpDrafts]");
  return found[0].arguments[0].getText(source);
}
/** The row's Saved mark. */
function savedMark(): JsxTag {
  const found = jsxTags(PAGE).filter((tag) => tag.name === "SavedMark");
  expect(found.map((tag) => tag.text), "the row's Saved mark").toHaveLength(1);
  return found[0];
}

type Row = { id: string; quoteNumber: number; status: "OPEN" | "CLOSED"; followUpDate: string | null; other: string };
const ROWS: Row[] = [
  { id: "q1", quoteNumber: 1001, status: "OPEN", followUpDate: "2026-01-31", other: "a0" },
  { id: "q2", quoteNumber: 1002, status: "OPEN", followUpDate: null, other: "b0" },
];
type Request = { url: string; init?: { method?: string; body?: string }; resolve: (answer: unknown) => void; reject: (error: unknown) => void };

/** Lets every promise the handlers left running settle. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function list(stored: Row[] = ROWS) {
  let rows: Row[] = stored.map((r) => ({ ...r }));
  const setRows = vi.fn((next: Row[] | ((cur: Row[]) => Row[])) => { rows = typeof next === "function" ? next(rows) : next; });
  let drafts: Record<string, string> = {};
  const setFollowUpDrafts = vi.fn((next: Record<string, string> | ((cur: Record<string, string>) => Record<string, string>)) => {
    drafts = typeof next === "function" ? next(drafts) : next;
  });
  let cursor: string | null = null;
  const setFollowUpCursor = vi.fn((next: string | null | ((cur: string | null) => string | null)) => {
    cursor = typeof next === "function" ? next(cursor) : next;
  });
  let messages: RowMessages = NO_ROW_MESSAGES;
  const setFollowUpMessages = vi.fn((next: RowMessages | ((cur: RowMessages) => RowMessages)) => {
    messages = typeof next === "function" ? next(messages) : next;
  });
  const setError = vi.fn();
  let saved: SavedRecord = {};
  const followUpMarks = {
    mark: vi.fn((key: string, value: string) => { saved = recordSaved(saved, key, value, false); }),
    shows: (key: string, shown: string) => savedShows(saved, key, shown),
  };
  const requests: Request[] = [];
  const api = vi.fn((url: string, init?: Request["init"]) =>
    new Promise((resolve, reject) => { requests.push({ url, init, resolve, reject }); }));
  const followUpFocus = { current: focusRecord() };
  const followUpEdits = makeDateEdits();
  // The page's edit gate, which a case may close (no permission to edit quotes).
  const editGate: { disabled: boolean; title: string | undefined } = { disabled: false, title: undefined };
  const followUpQueue = { current: new Map<string, Promise<unknown>>() };
  const body = {};
  const fakeDocument: { activeElement: unknown } = { activeElement: body };
  const loadList = vi.fn(run<() => Promise<void>>(constantText("loadList"), {
    useCallback: <T,>(callback: T) => callback, listLatest: makeLatestGate(), api, query: "followUpDue=1",
    setRows, setError, setLandedFor: vi.fn(), setFollowUpDrafts, setFollowUpCursor, retainDrafts,
    followUpEdits,
  }));
  const loadListRef = { current: loadList };

  /** One render's scope: the page's own functions over the state as it then stands. */
  const render = () => {
    const scope: Record<string, unknown> = {
      rows, setRows, followUpDrafts: drafts, followUpCursor: cursor, followUpMessages: messages,
      setFollowUpDrafts, setFollowUpCursor, setFollowUpMessages, setError, followUpMarks,
      followUpFocus, followUpEdits, followUpQueue, loadListRef, api, document: fakeDocument,
      editGate, isEnterCommit,
      enterBox, exactText, heldText, leaveBox, noteFocus, withoutSettledDraft,
      clearHalfTyped, dateSavedShows, halfTyped, retainDrafts, startingRowAction, withRowMessage,
    };
    // In the order each names the ones before it.
    for (const name of ["followUpClosed", "followUpShown", "typeFollowUp", "clearFollowUpDraft", "dropSettledFollowUp", "putBackFollowUp",
      "serialFollowUp", "bumpFollowUp", "commitFollowUp", "noteFollowUpFocus", "leaveFollowUp", "enterFollowUp"]) {
      scope[name] = run(declared(name), scope);
    }
    return scope;
  };
  const tag = dateInput();
  const attr = (name: string): string => {
    const found = tag.attr(name);
    expect(found, `the follow-up date input: an ${name}`).toBeDefined();
    return found!;
  };
  /** The page's effect, run as React runs it: when the rows or the drafts changed since its last run. */
  let ranOver: { rows: Row[]; drafts: Record<string, string> } | null = null;
  const effects = () => {
    if (ranOver !== null && ranOver.rows === rows && ranOver.drafts === drafts) return;
    ranOver = { rows, drafts };
    run<() => void>(listedDatesEffect(), render())();
  };

  function box(id: string) {
    const row = () => { const r = rows.find((candidate) => candidate.id === id); expect(r, `row ${id} is listed`).toBeDefined(); return r!; };
    const over = () => ({ ...render(), r: row() });
    let value = row().followUpDate ?? ""; let bad = false;
    const input = {
      get value() { return value; },
      set value(next: string) { value = next; bad = false; },
      validity: { get badInput() { return bad; } },
    };
    const shown = () => run<string>(attr("value"), over());
    /** What React does after a render: a controlled box that reports another value than the page
     *  shows for its row is written that value, which redraws its parts. Asked before a blur or a
     *  key too, since a save or a list read may have landed since the last handler. */
    const draw = () => { effects(); if (rows.some((r) => r.id === id) && input.value !== shown()) input.value = shown(); };
    return {
      shown, draw,
      boxValue: () => input.value, halfTyped: () => halfTyped(input),
      focus: () => { draw(); fakeDocument.activeElement = input; run<(e: unknown) => void>(attr("onFocus"), over())({ target: input }); draw(); },
      type: (typed: string) => { input.value = typed; run<(e: unknown) => void>(attr("onChange"), over())({ target: input }); draw(); },
      halfType: () => {
        const changed = value !== "";
        value = ""; bad = true;
        if (changed) run<(e: unknown) => void>(attr("onChange"), over())({ target: input });
        if (input.value !== shown()) input.value = shown();
      },
      /** A value set on the box while it has the cursor, as the app's browser reported it: the value,
       *  then the box's focus fired again carrying it, then the change. */
      setWhole: (typed: string) => {
        input.value = typed;
        run<(e: unknown) => void>(attr("onFocus"), over())({ target: input });
        run<(e: unknown) => void>(attr("onChange"), over())({ target: input });
        draw();
      },
      /** A blur. `kept`: the box is still the document's active element, as when the window loses focus. */
      blur: (kept = false) => { draw(); if (!kept) fakeDocument.activeElement = body; run<(e: unknown) => void>(attr("onBlur"), over())({ target: input }); draw(); },
      refocus: () => { fakeDocument.activeElement = input; run<(e: unknown) => void>(attr("onFocus"), over())({ target: input }); draw(); },
      /** A key in the box. `composing`: the key ends an IME composition, which is not a commit. */
      enter: (key = "Enter", composing = false) => {
        draw();
        run<(e: unknown) => void>(attr("onKeyDown"), over())({ key, currentTarget: input, nativeEvent: { isComposing: composing }, preventDefault() {} });
        draw();
      },
      disabled: () => run<boolean>(attr("disabled"), over()),
      title: () => run<string | undefined>(attr("title"), over()),
      marked: () => run<boolean>(savedMark().attr("show")!, over()),
      message: () => rowMessageText(messages, id),
    };
  }
  const patches = () => requests.filter((r) => r.init?.method === "PATCH");
  const reads = () => requests.filter((r) => r.init === undefined);
  return {
    box, rows: () => rows, drafts: () => drafts, cursor: () => cursor, editGate,
    api, requests, patches, reads, setRows, setError, followUpMarks, loadList,
    bodies: () => patches().map((r) => [r.url, r.init?.body]),
    /** The newest PATCH answered, then the list read that follows it answered with `listed`. */
    land: async (listed: Row[], answer: unknown = {}) => {
      const before = reads().length;
      patches().at(-1)!.resolve(answer);
      await settled();
      expect(reads().length, "a landed save reads the list again").toBe(before + 1);
      reads().at(-1)!.resolve(listed);
      await settled();
      effects();
    },
    /** A list read from elsewhere (a filter, another row's save), landed through the page's own `loadList`. */
    read: async (listed: Row[]) => {
      const done = loadListRef.current();
      reads().at(-1)!.resolve(listed);
      await done;
      effects();
    },
  };
}
const withDate = (id: string, followUpDate: string | null, from: Row[] = ROWS) => from.map((r) => (r.id === id ? { ...r, followUpDate } : r));

describe("a row's Follow-up date: typing", () => {
  it("a change shows in the row's box and sends nothing", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04");
    await settled();
    expect(box.shown()).toBe("2026-03-04");
    expect(page.api).not.toHaveBeenCalled();
    // The list's own rows are not written: the typed date is drawn over the row.
    expect(page.setRows).not.toHaveBeenCalled();
    expect(page.rows()[0].followUpDate).toBe("2026-01-31");
  });

  it("the probe's keys (01/31 stored, month 02, then day 1, then 5): nothing while typing, and one PATCH, of 02/15, when the box is left", async () => {
    const page = list(); const box = page.box("q1");
    box.focus();
    box.halfType(); // 02/31 is no date
    expect(box.shown()).toBe("");
    expect(box.halfTyped()).toBe(true);
    box.type("2026-02-01"); box.type("2026-02-15");
    await settled();
    expect(page.api).not.toHaveBeenCalled();
    box.blur();
    await settled();
    expect(page.bodies()).toEqual([["/api/quotes/q1", JSON.stringify({ followUpDate: "2026-02-15" })]]);
    await page.land(withDate("q1", "2026-02-15"));
    expect(page.patches()).toHaveLength(1);
    expect(box.shown()).toBe("2026-02-15");
  });
});

describe("a row's Follow-up date: a focus event on the box while it already has the cursor", () => {
  it("a value set on the focused box, its focus fired again before the change: leaving sends one PATCH of that date", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.setWhole("2026-03-04");
    await settled();
    expect(page.api).not.toHaveBeenCalled();
    box.blur();
    await settled();
    expect(page.bodies()).toEqual([["/api/quotes/q1", JSON.stringify({ followUpDate: "2026-03-04" })]]);
  });

  it("the same on Enter; and set back to the date the visit began with, nothing is sent", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.setWhole("2026-03-04"); box.enter();
    await settled();
    expect(page.bodies()).toEqual([["/api/quotes/q1", JSON.stringify({ followUpDate: "2026-03-04" })]]);
    const back = list(); const b = back.box("q1");
    b.focus(); b.setWhole("2026-03-04"); b.setWhole("2026-01-31"); b.blur();
    await settled();
    expect(back.api).not.toHaveBeenCalled();
  });

  it("the second focus does not move the cursor's record, and after a leave the next focus is a new visit", async () => {
    const page = list(); const box = page.box("q2");
    box.focus(); box.setWhole("2026-03-04");
    expect(page.cursor()).toBe("q2");
    box.blur();
    await settled();
    expect(page.cursor()).toBeNull();
    await page.land(withDate("q2", "2026-03-04"));
    box.focus(); box.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
  });

  it("a row that left the list with the cursor in it, listed again: its focus is a new visit", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04"); box.enter();
    await settled();
    // The bumped quote leaves the view while the cursor is still in its box: no blur fires for it.
    await page.land(ROWS.filter((r) => r.id !== "q1"));
    expect(page.cursor()).toBeNull();
    await page.read(withDate("q1", "2026-03-04"));
    const again = page.box("q1");
    again.focus();
    expect(page.cursor()).toBe("q1");
  });
});

describe("a row's Follow-up date: the commit", () => {
  it("leaving the box saves the date with one PATCH, then reads the list again; a row the read no longer lists leaves the list", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04"); box.blur();
    await settled();
    expect(page.bodies()).toEqual([["/api/quotes/q1", JSON.stringify({ followUpDate: "2026-03-04" })]]);
    expect(page.reads()).toHaveLength(0);
    // The bumped quote is no longer due: the read that follows the save does not list it.
    await page.land(ROWS.filter((r) => r.id !== "q1"));
    expect(page.rows().map((r) => r.id)).toEqual(["q2"]);
    expect(page.drafts()).toEqual({});
    expect(page.followUpMarks.mark.mock.calls).toEqual([["q1", "2026-03-04"]]);
  });

  it("Enter saves it the same way, the cursor kept, and leaving the box afterwards sends nothing more", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04"); box.enter();
    await settled();
    expect(page.bodies()).toEqual([["/api/quotes/q1", JSON.stringify({ followUpDate: "2026-03-04" })]]);
    await page.land(withDate("q1", "2026-03-04"));
    box.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
  });

  it("any other key commits nothing", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04");
    for (const key of ["Tab", "ArrowUp", "5", " ", "Escape"]) box.enter(key);
    await settled();
    expect(page.api).not.toHaveBeenCalled();
  });

  it("a box left on the date it held when it took the cursor sends nothing, typed away and back included, and its draft is dropped", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.blur();
    box.focus(); box.type("2026-03-04"); box.halfType(); box.type("2026-01-31"); box.blur();
    box.focus(); box.type("2026-03-04"); box.type("2026-01-31"); box.enter(); box.blur();
    await settled();
    expect(page.api).not.toHaveBeenCalled();
    expect(page.drafts()).toEqual({});
  });

  it("a box emptied WHOLE saves none: the follow-up is optional", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("");
    expect(box.halfTyped()).toBe(false);
    box.blur();
    await settled();
    expect(page.bodies()).toEqual([["/api/quotes/q1", JSON.stringify({ followUpDate: null })]]);
  });

  it("a row with no follow-up given a date saves it", async () => {
    const page = list(); const box = page.box("q2");
    expect(box.shown()).toBe("");
    box.focus(); box.type("2026-03-04"); box.blur();
    await settled();
    expect(page.bodies()).toEqual([["/api/quotes/q2", JSON.stringify({ followUpDate: "2026-03-04" })]]);
  });
});

describe("a row's Follow-up date: a half-typed or impossible date is not a change", () => {
  it("left half-typed: nothing is sent, the row is back on the date at focus, and no message shows", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-02-01"); box.halfType();
    expect(box.shown()).toBe("");
    box.blur();
    await settled();
    expect(page.api).not.toHaveBeenCalled();
    expect(box.shown()).toBe("2026-01-31");
    expect(box.boxValue()).toBe("2026-01-31");
    expect(box.halfTyped()).toBe(false);
    expect(box.message()).toBeNull();
    expect(page.setError).not.toHaveBeenCalled();
    expect(page.drafts()).toEqual({});
  });

  it("the same on Enter, the cursor kept, and leaving the box then sends nothing", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.halfType(); box.enter();
    expect(box.shown()).toBe("2026-01-31");
    expect(box.boxValue()).toBe("2026-01-31");
    box.blur();
    await settled();
    expect(page.api).not.toHaveBeenCalled();
  });

  it("half-typed over a row with NO follow-up: nothing is sent, and the parts the box still drew are dropped", async () => {
    const page = list(); const box = page.box("q2");
    box.focus(); box.halfType();
    expect(box.halfTyped()).toBe(true);
    box.blur();
    await settled();
    expect(page.api).not.toHaveBeenCalled();
    expect(box.boxValue()).toBe("");
    expect(box.halfTyped()).toBe(false);
    // And on Enter.
    box.focus(); box.halfType(); box.enter();
    expect(box.halfTyped()).toBe(false);
    expect(page.api).not.toHaveBeenCalled();
  });

  it("an Enter that ends a composition is no commit: a half-typed box keeps what it drew", () => {
    const page = list(); const box = page.box("q2");
    box.focus(); box.halfType();
    box.enter("Enter", true);
    expect(box.halfTyped()).toBe(true);
    box.enter();
    expect(box.halfTyped()).toBe(false);
  });

  it("half-typed while a save of the box is out: the box goes back to the date that save sent, never the row's older one", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04"); box.enter();
    await settled();
    box.halfType(); box.enter();
    expect(box.shown()).toBe("2026-03-04");
    expect(page.patches()).toHaveLength(1);
  });
});

describe("a row's Follow-up date: a blur that is not a leave (the window loses focus while the box keeps the cursor)", () => {
  it("over a half-typed date it commits nothing and changes nothing", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.halfType(); box.blur(true);
    await settled();
    expect(page.api).not.toHaveBeenCalled();
    expect(box.shown()).toBe("");
    expect(box.halfTyped()).toBe(true);
    expect(page.drafts()).toEqual({ q1: "" });
  });

  it("the edit goes on when the cursor comes back: one PATCH of the finished date, and never one of none", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.halfType(); box.blur(true); box.refocus();
    box.type("2026-02-01"); box.type("2026-02-15"); box.blur();
    await settled();
    expect(page.bodies()).toEqual([["/api/quotes/q1", JSON.stringify({ followUpDate: "2026-02-15" })]]);
  });

  it("the cursor coming back takes no new record of the box: left half-typed afterwards it goes back to the date from before the edit", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.halfType(); box.blur(true); box.refocus(); box.blur();
    await settled();
    expect(page.api).not.toHaveBeenCalled();
    expect(box.shown()).toBe("2026-01-31");
    // Had the refocus recorded the empty box as its date at focus, the stored date now showing
    // would read as typed, and leaving the box again would send it.
    box.focus(); box.blur();
    await settled();
    expect(page.api).not.toHaveBeenCalled();
  });

  it("after the cursor comes back the box is still judged against the date from before the edit: Enter on the half-typed date shows that date again, and the box emptied whole and left saves none", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.halfType(); box.blur(true); box.refocus();
    // Had the refocus recorded the empty box as the date at focus, this Enter would find nothing
    // changed and leave the box drawn empty over a stored date.
    box.enter();
    expect(box.shown()).toBe("2026-01-31");
    expect(page.api).not.toHaveBeenCalled();
    // And an emptied box would read as unchanged and never be saved.
    const other = list(); const b = other.box("q1");
    b.focus(); b.halfType(); b.blur(true); b.refocus();
    b.type("2026-02-01"); b.type(""); b.blur();
    await settled();
    expect(other.bodies()).toEqual([["/api/quotes/q1", JSON.stringify({ followUpDate: null })]]);
  });

  it("over a WHOLE date, or a box emptied whole, it commits as built", async () => {
    const whole = list(); const a = whole.box("q1");
    a.focus(); a.type("2026-03-04"); a.blur(true);
    await settled();
    expect(whole.bodies()).toEqual([["/api/quotes/q1", JSON.stringify({ followUpDate: "2026-03-04" })]]);
    const emptied = list(); const b = emptied.box("q1");
    b.focus(); b.type(""); b.blur(true);
    await settled();
    expect(emptied.bodies()).toEqual([["/api/quotes/q1", JSON.stringify({ followUpDate: null })]]);
  });
});

describe("a row's Follow-up date: the save", () => {
  it("the box is not disabled while its own save is out, and carries no saving title", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04"); box.enter();
    await settled();
    expect(page.patches()).toHaveLength(1);
    expect(box.disabled()).toBe(false);
    expect(box.title()).toBeUndefined();
    // The closed-quote lock is as it was: not a state a keyboard edit passes through.
    expect(dateInput().attr("disabled")).toBe("followUpClosed(r)");
    expect(declared("followUpClosed").replace(/\s+/g, " ")).toContain('return editGate.disabled || r.status !== "OPEN";');
    expect(dateInput().attr("title")?.replace(/\s+/g, " ")).toBe('r.status !== "OPEN" ? "This quote is closed — reopen it before editing" : editGate.title');
  });

  it("two quick commits of one row are sent one at a time, in order, and the LATER date is the one stored (#145)", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04"); box.enter();
    box.type("2026-03-09"); box.enter();
    await settled();
    // The second waits behind the first: one PATCH out, never two unordered.
    expect(page.bodies()).toEqual([["/api/quotes/q1", JSON.stringify({ followUpDate: "2026-03-04" })]]);
    expect(box.shown()).toBe("2026-03-09");
    // The first lands and the list is read again, answering the first date: the box goes on showing
    // the date it is waiting to save.
    await page.land(withDate("q1", "2026-03-04"));
    expect(box.shown()).toBe("2026-03-09");
    expect(page.bodies()).toEqual([
      ["/api/quotes/q1", JSON.stringify({ followUpDate: "2026-03-04" })],
      ["/api/quotes/q1", JSON.stringify({ followUpDate: "2026-03-09" })],
    ]);
    await page.land(withDate("q1", "2026-03-09"));
    expect(page.rows()[0].followUpDate).toBe("2026-03-09");
    expect(box.shown()).toBe("2026-03-09");
    expect(page.drafts()).toEqual({});
    expect(page.patches()).toHaveLength(2);
    box.blur();
    await settled();
    expect(page.patches()).toHaveLength(2);
  });

  it("the second of two quick commits is sent even when the first is refused", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04"); box.enter();
    box.type("2026-03-09"); box.enter();
    await settled();
    page.patches()[0].reject(new Error("first refused"));
    await settled();
    page.reads().at(-1)!.resolve(ROWS);
    await settled();
    expect(page.bodies().map(([, sent]) => sent)).toEqual([JSON.stringify({ followUpDate: "2026-03-04" }), JSON.stringify({ followUpDate: "2026-03-09" })]);
  });

  it("a later save of the row that lands takes an earlier save's refusal off the row (Codex on #1087)", async () => {
    // Two commits queued before the first answers: both cleared the row's line when they were
    // queued, so the first's refusal is written AFTER the second's clear. The second's landing
    // must take it off, or the saved date sits over a refusal of a date that is no longer wanted.
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04"); box.enter();
    box.type("2026-03-09"); box.enter();
    await settled();
    page.patches()[0].reject(new Error("first refused"));
    await settled();
    page.reads().at(-1)!.resolve(ROWS);
    await settled();
    expect(box.message()).toBe("first refused");
    await page.land(withDate("q1", "2026-03-09"));
    expect(page.rows()[0].followUpDate).toBe("2026-03-09");
    expect(box.message()).toBeNull();
  });

  it("two rows save independently: one row's save does not hold another's", async () => {
    const page = list(); const a = page.box("q1"); const b = page.box("q2");
    a.focus(); a.type("2026-03-04"); a.blur();
    b.focus(); b.type("2026-03-05"); b.blur();
    await settled();
    expect(page.bodies()).toEqual([
      ["/api/quotes/q1", JSON.stringify({ followUpDate: "2026-03-04" })],
      ["/api/quotes/q2", JSON.stringify({ followUpDate: "2026-03-05" })],
    ]);
  });

  it("a refused save: the list is read again, the row is back on the stored date, and the server's words sit under the row, never in the banner", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04"); box.blur();
    await settled();
    page.patches()[0].reject(new Error("This quote is closed — reopen it before editing"));
    await settled();
    expect(page.reads()).toHaveLength(1);
    page.reads()[0].resolve(ROWS);
    await settled();
    expect(box.shown()).toBe("2026-01-31");
    expect(box.message()).toBe("This quote is closed — reopen it before editing");
    expect(page.setError.mock.calls.filter(([message]) => message !== null)).toEqual([]);
    expect(page.followUpMarks.mark).not.toHaveBeenCalled();
    expect(box.marked()).toBe(false);
    // The next commit of the row starts from a clean line.
    box.focus(); box.type("2026-03-05"); box.blur();
    expect(box.message()).toBeNull();
  });
});

describe("a row's Follow-up date: the list read after a landed save fails", () => {
  it("the row shows the saved date, reads Saved, and the save is not reported refused: the read's failure is the list's own line", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04"); box.blur();
    await settled();
    page.patches()[0].resolve({});
    await settled();
    expect(page.reads()).toHaveLength(1);
    page.reads()[0].reject(new Error("The list could not be read."));
    await settled();
    // The list as last read still holds the row, now with the date the server took.
    expect(page.rows()[0].followUpDate).toBe("2026-03-04");
    expect(page.drafts()).toEqual({});
    expect(box.shown()).toBe("2026-03-04");
    expect(box.marked()).toBe(true);
    expect(box.message()).toBeNull();
    expect(page.setError.mock.calls).toEqual([["The list could not be read."]]);
    // Leaving the box again sends nothing: it shows the date its save sent.
    box.focus(); box.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
  });
});

describe("a row's Follow-up date: a list read that changes the row's date under the cursor (another session's edit)", () => {
  const moved = withDate("q1", "2026-01-20");

  it("an untouched box is judged against the date the read brought: leaving it, or Enter, sends nothing", async () => {
    const page = list(); const box = page.box("q1");
    box.focus();
    await page.read(moved);
    box.draw();
    expect(box.shown()).toBe("2026-01-20");
    box.enter();
    box.blur();
    await settled();
    expect(page.patches()).toHaveLength(0);
  });

  it("a date typed after the read is compared with the read's date: typing the date the box held at focus IS a change, and is sent", async () => {
    const page = list(); const box = page.box("q1");
    box.focus();
    await page.read(moved);
    box.type("2026-01-31"); // the date at focus, which the server no longer holds
    box.blur();
    await settled();
    expect(page.bodies()).toEqual([["/api/quotes/q1", JSON.stringify({ followUpDate: "2026-01-31" })]]);
  });

  it("typing the read's date after the read is drawn changes nothing: nothing is sent and the draft is dropped", async () => {
    const page = list(); const box = page.box("q1");
    box.focus();
    await page.read(moved);
    box.draw();
    box.type("2026-03-04"); box.type("2026-01-20");
    box.blur();
    await settled();
    expect(page.patches()).toHaveLength(0);
    expect(page.drafts()).toEqual({});
    expect(box.shown()).toBe("2026-01-20");
  });

  it("a read landing UNDER a typed date takes no note of it: the date typed back to the one at focus sends nothing, and the box then shows the read's date", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04"); box.type("2026-01-31"); // typed away, and back to the date at focus
    await page.read(moved); // never drawn: the typed date covers it
    expect(box.shown()).toBe("2026-01-31");
    box.blur();
    await settled();
    // Had the read been noted over the draft, the date at focus would read as a change and be
    // sent over a date the operator never saw.
    expect(page.patches()).toHaveLength(0);
    expect(page.drafts()).toEqual({});
    expect(box.shown()).toBe("2026-01-20");
  });

  it("a different date typed before such a read is sent, as it always was", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04");
    await page.read(moved);
    box.blur();
    await settled();
    expect(page.bodies()).toEqual([["/api/quotes/q1", JSON.stringify({ followUpDate: "2026-03-04" })]]);
  });

  it("once a typed date is gone the row is judged against what it lists: after an unchanged leave under a read, the next visit starts from the read's date", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04"); box.type("2026-01-31");
    await page.read(moved);
    box.enter(); // unchanged against the date at focus: nothing sent, the cursor kept, the draft kept
    box.type("2026-01-20"); box.type("2026-01-31");
    box.blur();
    await settled();
    expect(page.patches()).toHaveLength(0);
    box.focus(); box.blur();
    await settled();
    expect(page.patches()).toHaveLength(0);
    expect(box.shown()).toBe("2026-01-20");
  });

  it("a box emptied after a read that brought a date to a row with none saves none", async () => {
    const page = list(); const box = page.box("q2");
    box.focus();
    await page.read(withDate("q2", "2026-01-20"));
    box.draw();
    box.type(""); box.blur();
    await settled();
    expect(page.bodies()).toEqual([["/api/quotes/q2", JSON.stringify({ followUpDate: null })]]);
  });

  it("a row's own save landed, and the read behind it brings a date another session set: with the cursor still in the box, leaving sends nothing", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04"); box.enter();
    await settled();
    await page.land(moved); // the PATCH landed; the list read after it answers the other session's date
    box.draw();
    expect(box.shown()).toBe("2026-01-20");
    box.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
    // And the date the save sent, typed back, is a change against what the row now lists.
    box.focus(); box.type("2026-03-04"); box.blur();
    await settled();
    expect(page.bodies().map(([, sent]) => sent)).toEqual([JSON.stringify({ followUpDate: "2026-03-04" }), JSON.stringify({ followUpDate: "2026-03-04" })]);
  });

  it("a row's own save refused, and the rollback read brings a date another session set: with the cursor still in the box, leaving sends nothing", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04"); box.enter();
    await settled();
    page.patches()[0].reject(new Error("refused"));
    await settled();
    page.reads()[0].resolve(moved);
    await settled();
    box.draw();
    expect(box.shown()).toBe("2026-01-20");
    box.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
  });

  it("while a save of the box is out the read does not move its record: the box is still judged against the date that save sent", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04"); box.enter();
    await settled();
    await page.read(moved); // a read from elsewhere, answered before the save
    expect(box.shown()).toBe("2026-03-04");
    box.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
  });
});

describe("a row's Follow-up date: a box that closes under a typed date", () => {
  it("a list read that closes the quote drops the typed date: the row shows the stored date in its closed box", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04");
    await page.read(ROWS.map((r) => (r.id === "q1" ? { ...r, status: "CLOSED" as const } : r)));
    expect(box.disabled()).toBe(true);
    expect(page.drafts()).toEqual({});
    expect(box.shown()).toBe("2026-01-31");
  });

  it("a typed date is not drawn over a row whose box is closed, whatever closed it", () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04");
    expect(box.shown()).toBe("2026-03-04");
    page.editGate.disabled = true; // the same gate the input's `disabled` reads
    expect(box.disabled()).toBe(true);
    expect(page.drafts()).toEqual({ q1: "2026-03-04" });
    expect(box.shown()).toBe("2026-01-31");
  });

  it("leaving a closed box, or Enter in it, commits nothing and drops what was typed", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04");
    page.editGate.disabled = true;
    box.enter();
    await settled();
    expect(page.api).not.toHaveBeenCalled();
    expect(page.drafts()).toEqual({});
    // Leaving it. The closed box is redrawn the date its row lists, and a read has since brought
    // that row another date than the box was entered with: judged like an open box, the leave would
    // read that as typed and send it. (A state the page reaches only through a closed gate, which it
    // reads once; the case is here to hold the line that turns a closed box's blur away.)
    const other = list(); const b = other.box("q1");
    b.focus(); b.type("2026-03-04");
    other.editGate.disabled = true;
    await other.read(withDate("q1", "2026-01-20"));
    b.blur();
    await settled();
    expect(other.patches()).toHaveLength(0);
    expect(other.drafts()).toEqual({});
    expect(other.cursor()).toBeNull();
  });

  it("the cursor's record goes with a row the read no longer lists, and stays with one it lists", async () => {
    const page = list(); const a = page.box("q1");
    a.focus();
    expect(page.cursor()).toBe("q1");
    await page.read(ROWS);
    expect(page.cursor()).toBe("q1");
    await page.read(ROWS.filter((r) => r.id !== "q1"));
    expect(page.cursor()).toBeNull();
  });
});

describe("a row's Follow-up date: a list read landing while its box has the cursor", () => {
  it("keeps the date being typed, a half-typed one included, and lands everything else", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type("2026-03-04");
    await page.read([{ ...ROWS[0], followUpDate: "2026-01-20", other: "a1" }, { ...ROWS[1], other: "b1" }]);
    expect(box.shown()).toBe("2026-03-04");
    expect(page.rows().map((r) => r.other)).toEqual(["a1", "b1"]);
    box.halfType();
    await page.read(ROWS);
    expect(box.shown()).toBe("");
    expect(box.halfTyped()).toBe(true);
    expect(page.patches()).toHaveLength(0);
  });

  it("a row the read no longer lists takes its draft with it, and other rows' drafts stay", async () => {
    const page = list(); const a = page.box("q1"); const b = page.box("q2");
    a.focus(); a.type("2026-03-04");
    b.focus(); b.type("2026-03-05");
    await page.read(ROWS.filter((r) => r.id !== "q1"));
    expect(page.drafts()).toEqual({ q2: "2026-03-05" });
    // Listed again, the row shows what is stored, not what was typed before it went.
    await page.read(ROWS);
    expect(page.box("q1").shown()).toBe("2026-01-31");
  });
});

describe("a row's Follow-up date: the Saved mark", () => {
  it("shows once the save has landed, and goes when the box holds another date", async () => {
    const page = list(); const box = page.box("q1");
    expect(box.marked()).toBe(false);
    box.focus(); box.type("2026-03-04"); box.blur();
    await settled();
    expect(box.marked()).toBe(false);
    await page.land(withDate("q1", "2026-03-04"));
    expect(box.marked()).toBe(true);
    box.focus(); box.type("2026-03-05");
    expect(box.marked()).toBe(false);
    expect(savedMark().attr("label")).toBe("`Quote ${r.quoteNumber} follow-up date`");
  });

  it("never sits beside a date that was not saved: after none was saved, a date half-typed into the box shows no mark while the cursor is in it", async () => {
    const page = list(); const box = page.box("q1");
    box.focus(); box.type(""); box.blur();
    await settled();
    await page.land(withDate("q1", null));
    expect(box.marked()).toBe(true); // an empty box, left, over a saved none
    box.focus();
    expect(box.marked()).toBe(false);
    box.halfType();
    expect(box.marked()).toBe(false);
    box.blur();
    await settled();
    expect(box.halfTyped()).toBe(false);
    expect(box.marked()).toBe(true);
    expect(page.patches()).toHaveLength(1);
  });
});

describe("the row's box in the page's source", () => {
  it("types into the draft, records its focus, and commits on blur and on Enter", () => {
    const tag = dateInput();
    expect(["value", "onFocus", "onChange", "onBlur", "onKeyDown", "aria-label"].map((name) => tag.attr(name))).toEqual([
      "followUpShown(r)", "(e) => noteFollowUpFocus(e, r)", "(e) => typeFollowUp(r.id, e.target.value)",
      "(e) => leaveFollowUp(e, r)", "(e) => enterFollowUp(e, r)", "`Quote ${r.quoteNumber} follow-up date`",
    ]);
    expect(tag.attr("onChange")).not.toMatch(/bumpFollowUp|api\(/);
  });

  it("nothing of the per-row saving lock is left", () => {
    expect(text).not.toContain("bumpingIds");
    expect(text).not.toContain("Saving…");
  });

  it("the save is reached from the commit alone, and the commit from the box's blur and Enter alone", () => {
    const named = (name: string) => all(source, ts.isIdentifier).filter((node) => node.text === name).length;
    expect(named("bumpFollowUp")).toBe(2); // its declaration, and commitFollowUp
    expect(named("commitFollowUp")).toBe(3); // its declaration, leaveFollowUp and enterFollowUp
    expect(declared("commitFollowUp").replace(/\s+/g, " ")).toContain("if (half) { putBackFollowUp(r.id); return false; }");
  });

  it("the list read prunes the drafts to the open rows it lists", () => {
    expect(constantText("loadList")).toContain('setFollowUpDrafts((cur) => retainDrafts(cur, data.filter((r) => r.status === "OPEN").map((r) => r.id)));');
  });

  it("Enter is asked through isEnterCommit before anything is dropped, as the leaf asks it", () => {
    expect(declared("enterFollowUp").replace(/\s+/g, " ")).toContain("if (!isEnterCommit(e)) return;");
  });
});

describe("retainDrafts", () => {
  it("keeps the drafts of the listed keys, and answers the same object when nothing goes", () => {
    const drafts = { a: "1", b: "2" };
    expect(retainDrafts(drafts, ["a", "b", "c"])).toBe(drafts);
    expect(retainDrafts(drafts, ["b"])).toEqual({ b: "2" });
    expect(retainDrafts(drafts, [])).toEqual({});
  });
});
