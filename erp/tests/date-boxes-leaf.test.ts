// src/lib/date-boxes.ts: what a self-saving date box does that a text box does not (the owner's two
// answers on the date boxes, 2026-11-29, and the lane's two beside them; WORDING.md, "Two more
// answers on the date boxes").
//
//   - A half-typed or impossible date reads as "" and the browser says so (`validity.badInput`). At
//     a commit it is not a change: the page's commit is told, and the parts the box still draws are
//     dropped.
//   - A blur that leaves the cursor in the box (the window losing focus: the box is still the
//     document's active element) while the date is half-typed commits nothing and changes nothing,
//     and the focus that brings the cursor back takes no new guard session.
//   - A focus event on a box that already has the cursor is not a new visit. The app fires one
//     when the box's value is set while it is focused (measured under Playwright's `fill`,
//     docs/execution/2026-11-29-date-boxes/probe.md): taken for a new visit it made the new value
//     the date the box was given, and leaving sent nothing.
//   - A Saved mark is not drawn over an empty box that has the cursor: the box may be half-typed,
//     and the page cannot see that.
//
// The wiring runs over the REAL edit guard. The input is a stand-in that behaves as the suite's
// Chromium did on a bare page (docs/execution/2026-11-29-date-boxes/task-1-report.md): a write of
// its value redraws its parts, so `badInput` goes false. No browser runs here.
import { describe, expect, it, vi } from "vitest";
import { makeEditGuard } from "../src/lib/use-edit-guard";
import { blurKeepsTheEdit, clearHalfTyped, dateBoxes, dateFocus, dateSavedShows, halfTyped, makeDateEdits } from "../src/lib/date-boxes";

/** A date input as the leaf reads it. `halfType()` is a key that leaves the date incomplete. */
function standIn(initial: string) {
  let value = initial; let bad = false;
  const input = {
    get value() { return value; },
    set value(next: string) { value = next; bad = false; },
    validity: { get badInput() { return bad; } },
  };
  return { input, halfType: () => { value = ""; bad = true; } };
}
const enterKey = (input: object, key = "Enter") => ({ key, currentTarget: input, preventDefault: vi.fn() });

describe("what a date input reports", () => {
  it("halfTyped is the browser's badInput, and an emptied box is not half-typed", () => {
    const box = standIn("2026-01-31");
    expect(halfTyped(box.input)).toBe(false);
    box.halfType();
    expect(box.input.value).toBe("");
    expect(halfTyped(box.input)).toBe(true);
    box.input.value = "";
    expect(halfTyped(box.input)).toBe(false);
  });

  it("clearHalfTyped writes the box empty, which drops the parts it still draws", () => {
    const box = standIn("2026-01-31");
    box.halfType();
    clearHalfTyped(box.input);
    expect(box.input.value).toBe("");
    expect(halfTyped(box.input)).toBe(false);
  });

  it("a blur keeps the edit only while the box is still the active element AND half-typed", () => {
    const box = standIn("2026-01-31");
    const elsewhere = {};
    expect(blurKeepsTheEdit(box.input, box.input)).toBe(false); // a whole date: commits, as a text box does
    box.halfType();
    expect(blurKeepsTheEdit(box.input, box.input)).toBe(true);
    expect(blurKeepsTheEdit(box.input, elsewhere)).toBe(false); // a real leave
    expect(blurKeepsTheEdit(box.input, null)).toBe(false);
    box.input.value = "";
    expect(blurKeepsTheEdit(box.input, box.input)).toBe(false); // emptied whole: commits
  });
});

describe("the Saved mark of a date box", () => {
  it("shows what the page's record says, but never over an empty box that has the cursor", () => {
    expect(dateSavedShows(true, "2026-01-31", false)).toBe(true);
    expect(dateSavedShows(true, "2026-01-31", true)).toBe(true);
    expect(dateSavedShows(true, "", false)).toBe(true); // a date cleared and saved, the box left
    expect(dateSavedShows(true, "", true)).toBe(false); // it may be half-typed
    expect(dateSavedShows(false, "", false)).toBe(false);
    expect(dateSavedShows(false, "2026-01-31", true)).toBe(false);
  });
});

describe("the record of which date box has the cursor", () => {
  it("a second focus on the box that has the cursor is the same visit; after a leave the next focus is a new one", () => {
    const edits = makeDateEdits();
    const box = standIn("2026-01-31");
    expect(edits.sameVisit("a")).toBe(false); // the cursor arrives
    expect(edits.sameVisit("a")).toBe(true); // a focus fired on the box that already has it
    expect(edits.sameVisit("a")).toBe(true);
    expect(edits.passOver("a", box.input, {})).toBe(false); // a leave
    expect(edits.sameVisit("a")).toBe(false);
  });

  it("another box's focus is a new visit, and the cursor is then in that box", () => {
    const edits = makeDateEdits();
    expect(edits.sameVisit("a")).toBe(false);
    expect(edits.sameVisit("b")).toBe(false);
    expect(edits.sameVisit("b")).toBe(true);
    expect(edits.sameVisit("a")).toBe(false);
  });

  it("the cursor coming back after a passed-over blur is the same visit", () => {
    const edits = makeDateEdits();
    const box = standIn("2026-01-31");
    expect(edits.sameVisit("a")).toBe(false);
    box.halfType();
    expect(edits.passOver("a", box.input, box.input)).toBe(true);
    expect(edits.sameVisit("a")).toBe(true);
  });

  it("a blur that is a leave ends the visit, an earlier passed-over one included", () => {
    const edits = makeDateEdits();
    const box = standIn("2026-01-31");
    expect(edits.sameVisit("a")).toBe(false);
    box.halfType();
    expect(edits.passOver("a", box.input, box.input)).toBe(true);
    expect(edits.passOver("a", box.input, {})).toBe(false);
    expect(edits.sameVisit("a")).toBe(false);
  });

  it("a leave of another box does not end this record of the box that has the cursor", () => {
    const edits = makeDateEdits();
    const other = standIn("2026-01-31");
    // The new box's focus reported before the old box's blur, an order no ordinary browser uses.
    // This holds the leaf's own record and nothing more: on a guard page the old box's late blur
    // would still end the guard's live session, which by then is the new box's. Nothing here, or
    // in any suite, drives that order through `dateBoxes` and the guard.
    expect(edits.sameVisit("a")).toBe(false);
    expect(edits.sameVisit("b")).toBe(false);
    expect(edits.passOver("a", other.input, {})).toBe(false);
    expect(edits.sameVisit("b")).toBe(true);
  });

  it("a box that is no longer drawn no longer has the cursor: its next focus is a new visit", () => {
    const edits = makeDateEdits();
    expect(edits.sameVisit("a")).toBe(false);
    edits.retain(["a", "b"]);
    expect(edits.sameVisit("a")).toBe(true);
    edits.retain(["b"]); // the row left the list with the cursor in it: no blur fires for it
    expect(edits.sameVisit("a")).toBe(false);
  });
});

/** One date box wired over the real guard, its record a plain object the commit writes. */
function wired(stored: string) {
  const guard = makeEditGuard();
  const edits = makeDateEdits();
  const box = standIn(stored);
  const body = {};
  let active: unknown = body;
  const record = { date: stored };
  const commit = vi.fn((_key: "date", value: string, atFocus: string, half: boolean): void | false => {
    if (half || value === "") { record.date = atFocus; return false; }
    record.date = value;
  });
  const entered = vi.fn(); const left = vi.fn();
  const focus = dateFocus<"date">({ guard, edits, entered });
  const boxes = dateBoxes<"date">({ guard, edits, active: () => active, commit, left });
  /** What React does after a handler: writes the record's value into a box that reports another. */
  const draw = () => { if (box.input.value !== record.date) box.input.value = record.date; };
  return {
    box, record, commit, entered, left, guard,
    focus: () => { active = box.input; focus("date")({ target: box.input } as never); },
    type: (text: string) => { box.input.value = text; record.date = text; },
    halfType: () => { box.halfType(); record.date = ""; },
    /** A blur. `kept`: the box is still the active element (the window lost focus). */
    blur: (kept = false) => { if (!kept) active = body; boxes.onBlur({ target: box.input } as never, "date"); draw(); },
    enter: (key = "Enter") => { const e = enterKey(box.input, key); boxes.onEnter(e as never, "date"); draw(); return e; },
  };
}

describe("dateBoxes over the edit guard", () => {
  it("a whole date typed and left is committed once, and told it is not half-typed", () => {
    const page = wired("2026-01-31");
    page.focus(); page.type("2026-02-15"); page.blur();
    expect(page.commit.mock.calls).toEqual([["date", "2026-02-15", "2026-01-31", false]]);
    expect(page.entered.mock.calls).toEqual([["date", "2026-01-31"]]);
    expect(page.left.mock.calls).toEqual([["date"]]);
  });

  it("a half-typed date left is handed to the commit as half-typed, and the box's parts are dropped", () => {
    const page = wired("2026-01-31");
    page.focus(); page.halfType(); page.blur();
    expect(page.commit.mock.calls).toEqual([["date", "", "2026-01-31", true]]);
    expect(page.record.date).toBe("2026-01-31");
    expect(page.box.input.value).toBe("2026-01-31");
    expect(halfTyped(page.box.input)).toBe(false);
  });

  it("a half-typed date over a box that was given none: no commit, and the parts are dropped all the same", () => {
    const page = wired("");
    page.focus(); page.halfType(); page.blur();
    expect(page.commit).not.toHaveBeenCalled();
    expect(halfTyped(page.box.input)).toBe(false);
    expect(page.box.input.value).toBe("");
    // And on Enter, the cursor kept.
    page.focus(); page.halfType(); page.enter();
    expect(page.commit).not.toHaveBeenCalled();
    expect(halfTyped(page.box.input)).toBe(false);
  });

  it("an emptied box is committed as empty and not half-typed", () => {
    const page = wired("2026-01-31");
    page.focus(); page.type(""); page.blur();
    expect(page.commit.mock.calls).toEqual([["date", "", "2026-01-31", false]]);
  });

  it("Enter commits as the blur does, claims the key, and any other key does nothing", () => {
    const page = wired("2026-01-31");
    page.focus(); page.type("2026-02-15");
    expect(page.enter("Tab").preventDefault).not.toHaveBeenCalled();
    expect(page.commit).not.toHaveBeenCalled();
    expect(page.enter().preventDefault).toHaveBeenCalled();
    expect(page.commit.mock.calls).toEqual([["date", "2026-02-15", "2026-01-31", false]]);
    page.blur();
    expect(page.commit).toHaveBeenCalledOnce();
    expect(page.left).toHaveBeenCalledOnce();
  });

  it("a key other than Enter on a half-typed box drops nothing: the edit goes on", () => {
    const page = wired("");
    page.focus(); page.halfType(); page.enter("5");
    expect(halfTyped(page.box.input)).toBe(true);
  });

  it("a half-typed Enter is refused by the commit's false, so the session is kept and leaving sends nothing more", () => {
    const page = wired("2026-01-31");
    page.focus(); page.halfType(); page.enter();
    expect(page.commit.mock.calls).toEqual([["date", "", "2026-01-31", true]]);
    expect(page.box.input.value).toBe("2026-01-31");
    page.blur();
    expect(page.commit).toHaveBeenCalledOnce();
  });

  it("a blur that leaves the cursor in a half-typed box commits nothing, changes nothing and tells no one", () => {
    const page = wired("2026-01-31");
    page.focus(); page.halfType(); page.blur(true);
    expect(page.commit).not.toHaveBeenCalled();
    expect(page.left).not.toHaveBeenCalled();
    expect(page.record.date).toBe("");
    expect(page.box.input.value).toBe("");
    expect(halfTyped(page.box.input)).toBe(true);
  });

  it("the cursor coming back takes no new session: the edit goes on, and what is put back later is the date from before it", () => {
    const page = wired("2026-01-31");
    page.focus(); page.halfType(); page.blur(true);
    page.focus();
    expect(page.entered).toHaveBeenCalledOnce(); // the first focus alone
    // The edit finished: one commit, against the date the box was first entered with.
    page.type("2026-02-15"); page.blur();
    expect(page.commit.mock.calls).toEqual([["date", "2026-02-15", "2026-01-31", false]]);
    expect(page.left).toHaveBeenCalledOnce();
  });

  it("left half-typed after the cursor came back, it goes back to the date from before the edit, never to the empty box the refocus saw", () => {
    const page = wired("2026-01-31");
    page.focus(); page.halfType(); page.blur(true);
    page.focus(); page.blur();
    expect(page.commit.mock.calls).toEqual([["date", "", "2026-01-31", true]]);
    expect(page.record.date).toBe("2026-01-31");
  });

  it("a payload landing while the blur is passed over still finds the box's session: the typed state is kept", () => {
    const page = wired("2026-01-31");
    page.focus(); page.halfType(); page.blur(true);
    const landed = page.guard.applyPayload({ date: "2026-01-20", other: "o1" })({ date: "", other: "o0" });
    expect(landed).toEqual({ date: "", other: "o1" });
  });

  it("a blur that leaves the cursor in the box over a WHOLE date, or an emptied box, commits as built", () => {
    const whole = wired("2026-01-31");
    whole.focus(); whole.type("2026-02-15"); whole.blur(true);
    expect(whole.commit.mock.calls).toEqual([["date", "2026-02-15", "2026-01-31", false]]);
    expect(whole.left).toHaveBeenCalledOnce();
    const emptied = wired("2026-01-31");
    emptied.focus(); emptied.type(""); emptied.blur(true);
    expect(emptied.commit.mock.calls).toEqual([["date", "", "2026-01-31", false]]);
  });

  it("dateFocus is built from the half of the wiring that reaches no save, and dateBoxes offers no focus of its own", () => {
    expect(Object.keys(dateBoxes<"date">({ guard: makeEditGuard(), edits: makeDateEdits(), active: () => null, commit: () => {} })).sort()).toEqual(["onBlur", "onEnter"]);
    const guard = makeEditGuard(); const edits = makeDateEdits();
    const box = standIn("2026-01-31");
    const entered = vi.fn();
    const focus = dateFocus<"date">({ guard, edits, entered })("date");
    focus({ target: box.input } as never);
    expect(entered.mock.calls).toEqual([["date", "2026-01-31"]]);
    // The guard holds the session: a payload beside a typed date keeps the typed date.
    expect(guard.applyPayload({ date: "2026-01-20" })({ date: "2026-02-15" })).toEqual({ date: "2026-02-15" });
    // After a passed-over blur, the cursor coming back is not a new visit.
    box.halfType();
    expect(edits.passOver("date", box.input, box.input)).toBe(true);
    focus({ target: box.input } as never);
    expect(entered).toHaveBeenCalledOnce();
  });

  it("a second focus on the box that has the cursor, carrying a value set meanwhile, registers nothing: the commit runs against the date from before", () => {
    const page = wired("2026-01-31");
    page.focus();
    // The value is set on the focused box, and the browser fires its focus again before the change.
    page.box.input.value = "2026-02-15";
    page.focus();
    page.type("2026-02-15");
    expect(page.entered.mock.calls).toEqual([["date", "2026-01-31"]]);
    page.blur();
    expect(page.commit.mock.calls).toEqual([["date", "2026-02-15", "2026-01-31", false]]);
    // The next focus, after the leave, is a new visit.
    page.focus();
    expect(page.entered.mock.calls).toEqual([["date", "2026-01-31"], ["date", "2026-02-15"]]);
  });

  it("a real leave after a passed-over blur with no focus between commits, and ends the record", () => {
    const page = wired("2026-01-31");
    page.focus(); page.halfType(); page.blur(true);
    page.blur();
    expect(page.commit.mock.calls).toEqual([["date", "", "2026-01-31", true]]);
    // The next focus is a new visit.
    page.focus();
    expect(page.entered).toHaveBeenCalledTimes(2);
  });
});
