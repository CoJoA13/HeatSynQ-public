// The leaf's own suite: a held box's four steps beside the at-focus record
// (src/lib/held-record.ts; ruling 17, PR 7c), over the REAL record (src/lib/focus-record.ts) and a
// real hold store (src/lib/held-boxes.ts). The page suites drive the same steps through four real
// pages (tests/user-held-boxes.test.tsx and its three siblings); here each step is asked alone, so
// a rule of the leaf goes red at the leaf.
//
// `box()` is one box as a page builds it for a handler: the store, the record, the two keys, the
// `TextBox`, and the stored value "as this render holds it". A case that changes the stored value
// builds the box again, as a render after a landing would.
import { describe, expect, it, vi } from "vitest";
import { enterBox, focusRecord, leaveBox, trimmedText } from "../src/lib/focus-record";
import { makeHeldStore } from "../src/lib/held-boxes";
import {
  beforeHeldCommit, commitHeldRecord, noteHeldFocus, restoreHeldRecord, type HeldRecordBox,
} from "../src/lib/held-record";
import type { TextBox } from "../src/lib/text-entry";

const NAME: TextBox = { label: "Name", max: 10, trim: true };
const TITLE: TextBox = { label: "Title", max: 10 };
const TOO_LONG = "x".repeat(11);
const KEY = "list:r1:name";
const RECORD_KEY = "r1.name";
const enter = { key: "Enter", preventDefault: () => {} };

function fixture(textBox: TextBox = NAME) {
  const store = makeHeldStore();
  const record = focusRecord();
  const box = (stored: string): HeldRecordBox => ({ store, key: KEY, record, recordKey: RECORD_KEY, box: textBox, stored });
  /** The page's three writes, as spies; `save` answers what the page's commit would. */
  const actions = (answer: false | Promise<string | false> = Promise.resolve("saved")) => ({
    putBack: vi.fn(), adopt: vi.fn(), save: vi.fn(() => answer),
  });
  return { store, record, box, actions, held: () => store.get().get(KEY), noted: () => record.at[RECORD_KEY] };
}

describe("noteHeldFocus: the cursor entering the box", () => {
  it("a box that is not held notes the text it shows, as before the hold", () => {
    const f = fixture();
    noteHeldFocus(f.box("Stored"), "Typed draft");
    expect(f.noted()).toBe("Typed draft");
  });
  it("a held box notes its STORED value, never the held text it shows", () => {
    const f = fixture();
    commitHeldRecord(f.box("Stored"), TOO_LONG, f.actions());
    noteHeldFocus(f.box("Stored"), TOO_LONG);
    expect(f.noted()).toBe("Stored");
  });
});

describe("commitHeldRecord: one commit of the box", () => {
  it("a text that is too long is held: false, nothing saved, the page's draft put back on this first refusal", () => {
    const f = fixture();
    const actions = f.actions();
    expect(commitHeldRecord(f.box("Stored"), TOO_LONG, actions)).toBe(false);
    expect(f.held()).toBe(TOO_LONG);
    expect(actions.putBack).toHaveBeenCalledTimes(1);
    expect(actions.save).not.toHaveBeenCalled();
    expect(actions.adopt).not.toHaveBeenCalled();
  });
  it("a held box whose text is still too long is held again with the new text, and its draft is not put back a second time", () => {
    const f = fixture();
    commitHeldRecord(f.box("Stored"), TOO_LONG, f.actions());
    const again = f.actions();
    expect(commitHeldRecord(f.box("Stored"), `${TOO_LONG}y`, again)).toBe(false);
    expect(f.held()).toBe(`${TOO_LONG}y`);
    expect(again.putBack).not.toHaveBeenCalled();
    expect(again.save).not.toHaveBeenCalled();
  });
  it("a box that is not held, with a text that fits, goes to the page's commit unedited: no adopt, and the commit's own answer", () => {
    const f = fixture();
    const answer = Promise.resolve<string | false>("Fits");
    const actions = f.actions(answer);
    expect(commitHeldRecord(f.box("Stored"), "Fits", actions)).toBe(answer);
    expect(actions.save).toHaveBeenCalledTimes(1);
    expect(actions.adopt).not.toHaveBeenCalled();
    expect(actions.putBack).not.toHaveBeenCalled();
    // The page's own refusal (a blank name) is its answer too.
    expect(commitHeldRecord(f.box("Stored"), "  ", f.actions(false))).toBe(false);
    expect(f.held()).toBeUndefined();
  });
  it("a HELD text that now fits is released, made the page's own draft, and THEN saved", () => {
    const f = fixture();
    commitHeldRecord(f.box("Stored"), TOO_LONG, f.actions());
    const order: string[] = [];
    const answer = Promise.resolve<string | false>("Fits");
    const result = commitHeldRecord(f.box("Stored"), "Fits", {
      putBack: () => { order.push("putBack"); },
      adopt: () => { order.push(`adopt, held: ${f.held() !== undefined}`); },
      save: () => { order.push("save"); return answer; },
    });
    expect(result).toBe(answer);
    expect(order).toEqual(["adopt, held: false", "save"]);
    expect(f.held()).toBeUndefined();
  });
  it("a held text that reads as the stored value is released with nothing saved: false, as a commit that sent nothing answers", () => {
    const f = fixture();
    commitHeldRecord(f.box("Stored"), TOO_LONG, f.actions());
    const actions = f.actions();
    expect(commitHeldRecord(f.box("Stored"), " Stored ", actions)).toBe(false);
    expect(f.held()).toBeUndefined();
    expect(actions.save).not.toHaveBeenCalled();
    expect(actions.adopt).not.toHaveBeenCalled();
  });
  it("measures as the box says: a trimmed box takes spaces round a text of the limit, an untrimmed one holds it", () => {
    const trimmed = fixture(NAME);
    expect(commitHeldRecord(trimmed.box(""), ` ${"x".repeat(10)} `, trimmed.actions())).not.toBe(false);
    const asTyped = fixture(TITLE);
    expect(commitHeldRecord(asTyped.box(""), `${"x".repeat(10)} `, asTyped.actions())).toBe(false);
    expect(asTyped.held()).toBe(`${"x".repeat(10)} `);
  });
});

describe("beforeHeldCommit: beside the record's call", () => {
  it("does nothing for a box that is not held: no note, and nothing to do after", () => {
    const f = fixture();
    noteHeldFocus(f.box("Stored"), "Stored");
    const after = beforeHeldCommit(f.box("Newer"), "Typed");
    expect(f.noted()).toBe("Stored");
    after();
    expect(f.store.get().size).toBe(0);
  });
  it("notes a held box again with the stored value the page holds NOW", () => {
    const f = fixture();
    commitHeldRecord(f.box("Stored"), TOO_LONG, f.actions());
    noteHeldFocus(f.box("Stored"), TOO_LONG);
    // A landing changed the stored value with the cursor still in the box.
    beforeHeldCommit(f.box("Newer"), TOO_LONG);
    expect(f.noted()).toBe("Newer");
  });
  it("answers the release of a held box whose text reads as the stored value, to run once the record has", () => {
    const f = fixture();
    commitHeldRecord(f.box("Stored"), TOO_LONG, f.actions());
    const after = beforeHeldCommit(f.box("Stored"), " Stored ");
    // Not yet: the record runs between the two.
    expect(f.held()).toBe(TOO_LONG);
    after();
    expect(f.held()).toBeUndefined();
  });
  it("answers nothing to do for a held box whose text is anything else", () => {
    const f = fixture();
    commitHeldRecord(f.box("Stored"), TOO_LONG, f.actions());
    beforeHeldCommit(f.box("Stored"), "Other")();
    expect(f.held()).toBe(TOO_LONG);
  });
});

describe("restoreHeldRecord", () => {
  it("drops the held text and notes the stored value the page holds now", () => {
    const f = fixture();
    commitHeldRecord(f.box("Stored"), TOO_LONG, f.actions());
    noteHeldFocus(f.box("Stored"), TOO_LONG);
    restoreHeldRecord(f.box("Newer"));
    expect(f.held()).toBeUndefined();
    expect(f.noted()).toBe("Newer");
  });
});

// The steps as a page strings them round the record: `before`, the record's blur or Enter over
// the box's commit, then `after`.
describe("the steps round the real record", () => {
  function page(textBox: TextBox = NAME) {
    const f = fixture(textBox);
    let stored = "Stored";
    const saves: string[] = [];
    const commit = (value: string) => commitHeldRecord(f.box(stored), value, {
      putBack: () => {}, adopt: () => {}, save: () => { saves.push(value); return Promise.resolve<string | false>(value); },
    });
    return {
      ...f, saves,
      land: (next: string) => { stored = next; },
      focus: (shown: string) => noteHeldFocus(f.box(stored), shown),
      leave: (value: string) => {
        const after = beforeHeldCommit(f.box(stored), value);
        const outcome = leaveBox(f.record, RECORD_KEY, value, commit, trimmedText);
        after();
        return outcome;
      },
      enter: (value: string) => {
        const after = beforeHeldCommit(f.box(stored), value);
        enterBox(enter, f.record, RECORD_KEY, value, commit, trimmedText);
        after();
      },
      restore: () => restoreHeldRecord(f.box(stored)),
    };
  }

  it("tabbing through a held box sends nothing and keeps the same overlay", () => {
    const p = page();
    p.focus("Stored");
    p.leave(TOO_LONG);
    const before = p.store.get();
    p.focus(TOO_LONG);
    expect(p.leave(TOO_LONG)).toBe("sent");
    expect(p.store.get()).toBe(before);
    expect(p.saves).toEqual([]);
  });
  it("the stored value typed back is passed over by the record, and released beside it", () => {
    const p = page();
    p.focus("Stored");
    p.enter(TOO_LONG);
    expect(p.leave("Stored")).toBe("unchanged");
    expect(p.held()).toBeUndefined();
    expect(p.saves).toEqual([]);
  });
  it("after a landing under the cursor, the OLD stored value typed is a change: released and saved, not passed over", () => {
    const p = page();
    p.focus("Stored");
    p.enter(TOO_LONG);
    p.land("Newer");
    expect(p.leave("Stored")).toBe("sent");
    expect(p.saves).toEqual(["Stored"]);
    expect(p.held()).toBeUndefined();
  });
  it("Restore after a landing under the cursor, then leaving the box showing the new stored value, sends nothing", () => {
    const p = page();
    p.focus("Stored");
    p.enter(TOO_LONG);
    p.land("Newer");
    p.restore();
    expect(p.leave("Newer")).toBe("unchanged");
    expect(p.saves).toEqual([]);
  });
  it("a held text that now fits is saved once, and the record then holds it as the box's text", async () => {
    const p = page();
    p.focus("Stored");
    p.enter(TOO_LONG);
    p.enter("Fits");
    await Promise.resolve();
    expect(p.saves).toEqual(["Fits"]);
    expect(p.leave("Fits")).not.toBe("sent");
    expect(p.saves).toEqual(["Fits"]);
  });
});
