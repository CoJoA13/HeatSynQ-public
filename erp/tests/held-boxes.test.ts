// The hold's live half (ruling 17, PR 7a; src/lib/held-boxes.ts): the overlay store and its prunes;
// the applier of a commit's decision, run WITHOUT an edit guard on the shapes that have none (a
// box over a local text, a focus-record row); and the wiring of a held box over the REAL edit
// guard, on shapes the order hub does not have: a box whose schema trims, a box with a check of
// its own that answers first, a box normalised by more than a trim, and a cell of a keyed row. The
// hub's own four boxes, through the page's lifted handlers, are tests/order-hub-held-boxes.test.ts;
// the decisions are tests/held-texts.test.ts.
//
// The page here is a model: a record, a list of rows, one setter each, and a save that is a spy.
// What is real is the guard, the store and `heldBoxes`. A state setter applies at once.
import { describe, expect, it, vi } from "vitest";
import {
  commitHeld, heldBoxAttributes, heldBoxes, heldSentenceId, makeHeldStore, pruneHeld, pruneHeldUnder, pruneHeldWhere,
  restoreHeld, typeHeld, type HeldBoxes,
} from "../src/lib/held-boxes";
import { NONE_HELD, anyHeldUnder, heldKey, heldPrefix, heldSentence, holding, shownText } from "../src/lib/held-texts";
import { enterBox, focusRecord, leaveBox, noteFocus } from "../src/lib/focus-record";
import { makeEditGuard } from "../src/lib/use-edit-guard";
import type { TextBox } from "../src/lib/text-entry";

const enterKey = (value: string, over: Partial<{ key: string; composing: boolean }> = {}) => {
  const event = { key: over.key ?? "Enter", nativeEvent: { isComposing: over.composing ?? false }, currentTarget: { value }, preventDefault: vi.fn() };
  return event;
};

describe("the overlay store", () => {
  it("starts empty, holds what it is set, and tells its listeners of a change of identity alone", () => {
    const store = makeHeldStore();
    expect(store.get()).toBe(NONE_HELD);
    const heard = vi.fn();
    const stop = store.subscribe(heard);
    const one = holding(NONE_HELD, "a", "text");
    store.set(one);
    expect(store.get()).toBe(one);
    expect(heard).toHaveBeenCalledTimes(1);
    // The same overlay again is no change: a tab-through renders nothing.
    store.set(one);
    store.set(holding(one, "a", "text"));
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    store.set(NONE_HELD);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(store.get()).toBe(NONE_HELD);
  });

  it("two stores share nothing: one mount's held text is not another's", () => {
    const a = makeHeldStore(); const b = makeHeldStore();
    a.set(holding(NONE_HELD, "k", "t"));
    expect(b.get().size).toBe(0);
  });
});

describe("the store's prunes: an entry never outlives the box that is drawn for it", () => {
  const seeded = () => {
    const store = makeHeldStore();
    for (const key of [heldKey("users", "u-1", "title"), heldKey("users", "u-10", "title"), heldKey("addresses", "a-1", "street")]) {
      store.set(holding(store.get(), key, "x".repeat(9)));
    }
    return store;
  };

  it("by the keys that survive a payload", () => {
    const store = seeded();
    pruneHeld(store, [heldKey("users", "u-10", "title"), "users:u-99:title"]);
    expect([...store.get().keys()]).toEqual([heldKey("users", "u-10", "title")]);
  });

  it("by a prefix: the user no longer drawn takes its boxes, and only its own", () => {
    const store = seeded();
    expect(anyHeldUnder(store.get(), heldPrefix("users", "u-1"))).toBe(true);
    pruneHeldUnder(store, heldPrefix("users", "u-1"));
    expect([...store.get().keys()]).toEqual([heldKey("users", "u-10", "title"), heldKey("addresses", "a-1", "street")]);
    expect(anyHeldUnder(store.get(), heldPrefix("users", "u-1"))).toBe(false);
    expect(anyHeldUnder(store.get(), heldPrefix("users"))).toBe(true);
  });

  it("by the page's own test of a key", () => {
    const store = seeded();
    pruneHeldWhere(store, (key) => key.startsWith("addresses:"));
    expect([...store.get().keys()]).toEqual([heldKey("addresses", "a-1", "street")]);
  });

  it("a prune that drops nothing tells no listener", () => {
    const store = seeded();
    const heard = vi.fn();
    store.subscribe(heard);
    pruneHeld(store, [...store.get().keys()]);
    pruneHeldUnder(store, heldPrefix("users", "u-2"));
    pruneHeldWhere(store, () => true);
    expect(heard).not.toHaveBeenCalled();
    pruneHeldUnder(store, heldPrefix("users"));
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

// ---- the applier, on pages with no edit guard ----

describe("commitHeld, with no edit guard: a box over a text of its own (a pick list's inline box)", () => {
  // The typed text is the box's own and never reaches the row, so there is nothing to put back.
  const KEY = heldKey("containerType", "row-1", "name");
  function inlineBox(stored = "Basket") {
    const store = makeHeldStore();
    let text: string | null = null;
    const save = vi.fn<(value: string) => boolean>(() => true);
    const shown = () => shownText(store.get(), KEY, text ?? stored);
    return {
      store, save, shown,
      type: (typed: string) => { if (!typeHeld(store, KEY, typed)) text = typed; },
      /** The box left, or Enter: what `useInlineBox`'s commit would ask. */
      commit: () => {
        const value = shown();
        const result = commitHeld(store, KEY, { text: value, stored, box: NAME }, { save: () => save(value) });
        text = null; // held: the overlay has the text; saved or released: the row shows it
        return result;
      },
      restore: () => restoreHeld(store, KEY),
    };
  }

  it("a text too long is held and nothing is sent; the commit answers false", () => {
    const box = inlineBox();
    box.type("123456789");
    expect(box.commit()).toBe(false);
    expect(box.save).not.toHaveBeenCalled();
    expect(box.shown()).toBe("123456789");
    expect(heldSentence(box.store.get(), KEY, NAME, "Steel basket")).toBe("Steel basket: Customer name must be at most 8 characters.");
  });

  it("left again unchanged it is held again and nothing is sent; shortened, it is saved once; the answer is the save's", () => {
    const box = inlineBox();
    box.type("123456789"); box.commit();
    const before = box.store.get();
    expect(box.commit()).toBe(false);
    expect(box.store.get()).toBe(before);
    box.type("Baskets");
    expect(box.commit()).toBe(true);
    expect(box.save.mock.calls).toEqual([["Baskets"]]);
    expect(box.store.get().size).toBe(0);
  });

  it("typed back to the stored value it is released: nothing is sent and the commit answers undefined", () => {
    const box = inlineBox();
    box.type("123456789"); box.commit();
    box.type("Basket");
    expect(box.commit()).toBeUndefined();
    expect(box.save).not.toHaveBeenCalled();
    expect(box.store.get().size).toBe(0);
  });

  it("Restore puts the stored value back and sends nothing", () => {
    const box = inlineBox();
    box.type("123456789"); box.commit();
    box.restore();
    expect(box.shown()).toBe("Basket");
    expect(box.save).not.toHaveBeenCalled();
  });

  it("a text that fits is the page's save, as before the hold", () => {
    const box = inlineBox();
    box.type("Baskets");
    expect(box.commit()).toBe(true);
    expect(box.store.get().size).toBe(0);
  });
});

describe("commitHeld, with no edit guard: a focus-record box typed into its row (a part's Inspections)", () => {
  // The row is typed into, so a first refusal puts it back to the text the record noted at focus.
  // A held box notes its STORED value at focus, as a held guard box registers it.
  const LOCATION: TextBox = { label: "Location", max: 6 };
  const KEY = heldKey("inspections", "i-1", "location");
  function rowBox() {
    const store = makeHeldStore();
    const rec = focusRecord();
    let row = { id: "i-1", location: "Core" };
    const saveRow = vi.fn<(value: string) => Promise<string | false>>(async (value) => value);
    const shown = () => shownText(store.get(), KEY, row.location);
    // The stored value: a held box's row still holds it; a box that is not held was typed into its
    // row, and the stored value is the text the record noted at focus.
    const commit = (value: string, atFocus: string) =>
      commitHeld(store, KEY, { text: value, stored: store.get().has(KEY) ? row.location : atFocus, box: LOCATION }, {
        putBack: () => { row = { ...row, location: atFocus }; },
        save: () => { row = { ...row, location: value }; return saveRow(value); },
      }) ?? false;
    return {
      store, saveRow, shown, row: () => row,
      focus: () => noteFocus(rec, KEY, store.get().has(KEY) ? row.location : shown()),
      type: (typed: string) => { if (!typeHeld(store, KEY, typed)) row = { ...row, location: typed }; },
      blur: () => leaveBox(rec, KEY, shown(), commit),
      enter: () => enterBox({ key: "Enter", preventDefault() {} }, rec, KEY, shown(), commit),
    };
  }

  it("a text too long is held, the row is put back to its text at focus, and nothing is sent", () => {
    const box = rowBox();
    box.focus(); box.type("Core, both ends"); box.blur();
    expect(box.store.get().get(KEY)).toBe("Core, both ends");
    expect(box.row()).toEqual({ id: "i-1", location: "Core" });
    expect(box.saveRow).not.toHaveBeenCalled();
    expect(box.shown()).toBe("Core, both ends");
  });

  it("tabbed through, and refused again by Enter, it writes nothing into the row; shortened, it saves once", async () => {
    const box = rowBox();
    box.focus(); box.type("Core, both ends"); box.blur();
    box.focus(); box.blur();
    box.focus(); box.type("Core, both ends!"); box.enter();
    expect(box.row().location).toBe("Core");
    expect(box.saveRow).not.toHaveBeenCalled();
    box.type("Case"); box.blur();
    await Promise.resolve();
    expect(box.saveRow.mock.calls).toEqual([["Case"]]);
    expect(box.store.get().size).toBe(0);
    expect(box.row().location).toBe("Case");
  });
});

// ---- a header box whose schema trims ----

type Customer = { code: string; name: string };
const CODE: TextBox = { label: "Customer code", max: 5, trim: true };
const NAME: TextBox = { label: "Customer name", max: 8 };
const BOXES = { code: CODE, name: NAME };
type Field = keyof typeof BOXES;

function headerPage(stored: Customer = { code: "ACME", name: "Acme" }) {
  const guard = makeEditGuard();
  const store = makeHeldStore();
  let record: Customer = { ...stored };
  const setRecord = vi.fn((update: (cur: Customer) => Customer) => { record = update(record); });
  const save = vi.fn();
  const hold = (): HeldBoxes<Field> => heldBoxes<Field>({
    guard, store,
    box: (key) => BOXES[key],
    stored: (key) => record[key],
    focus: (key) => guard.onFocusField(key),
    putBack: (key, value) => setRecord((cur) => ({ ...cur, [key]: value })),
    save,
  });
  const shown = (key: Field) => shownText(store.get(), key, record[key]);
  const box = (key: Field) => ({
    focus: () => hold().onFocus(key)({ target: { value: shown(key) } } as never),
    type: (text: string) => { if (!typeHeld(store, key, text)) setRecord((cur) => ({ ...cur, [key]: text })); },
    blur: () => hold().onBlur({ target: { value: shown(key) } } as never, key),
    enter: () => hold().onEnter(enterKey(shown(key)), key),
    restore: () => restoreHeld(store, key),
    shown: () => shown(key),
    held: () => store.get().get(key),
  });
  /** A payload from the server, applied through the guard as a page applies one. */
  const land = (fresh: Customer) => { const apply = guard.applyPayload(fresh); record = apply(record); };
  return { box, save, setRecord, state: () => record, store, land, hold };
}

describe("a box whose schema trims", () => {
  it("is measured trimmed: spaces around a text at the limit are saved, as the server would take them", () => {
    const page = headerPage(); const code = page.box("code");
    code.focus(); code.type("  12345  "); code.blur();
    expect(code.held()).toBeUndefined();
    // The guard hands the commit the text as the page sends it: trimmed.
    expect(page.save.mock.calls).toEqual([["code", "12345", "ACME"]]);
  });

  it("one character over after the trim is held, and the record is put back", () => {
    const page = headerPage(); const code = page.box("code");
    code.focus(); code.type(" 123456 "); code.blur();
    expect(code.held()).toBe("123456");
    expect(heldSentence(page.store.get(), "code", CODE)).toBe("Customer code must be at most 5 characters.");
    expect(page.state()).toEqual({ code: "ACME", name: "Acme" });
    expect(page.save).not.toHaveBeenCalled();
  });

  it("typed back to the stored value with a space added, a held box is released and nothing is sent", () => {
    const page = headerPage(); const code = page.box("code");
    code.focus(); code.type("123456"); code.blur();
    code.focus(); code.type(" ACME "); code.blur();
    expect(code.held()).toBeUndefined();
    expect(page.save).not.toHaveBeenCalled();
    expect(code.shown()).toBe("ACME");
  });

  it("a box that does not trim counts its spaces", () => {
    const page = headerPage(); const name = page.box("name");
    name.focus(); name.type("12345678 "); name.blur();
    expect(name.held()).toBe("12345678 ");
    expect(heldSentence(page.store.get(), "name", NAME)).toBe("Customer name must be at most 8 characters.");
  });
});

describe("the page's own commit is still the page's", () => {
  // A box with a check of its own (PR 6's blank required box) refuses in its commit and puts the
  // box back to the value it is handed as held at focus, answering false. The hold hands that
  // commit what the guard hands one, and hands its answer back.
  function pageWithBlankCheck() {
    const guard = makeEditGuard();
    const store = makeHeldStore();
    let record: Customer = { code: "ACME", name: "Acme" };
    const sent = vi.fn();
    const refused = vi.fn();
    const save = vi.fn((key: Field, text: string, atFocus: string): void | false => {
      if (text.trim() === "") { refused(key, atFocus); record = { ...record, [key]: atFocus }; return false; }
      sent(key, text);
    });
    const hold = () => heldBoxes<Field>({
      guard, store, box: (key) => BOXES[key], stored: (key) => record[key], focus: (key) => guard.onFocusField(key),
      putBack: (key, value) => { record = { ...record, [key]: value }; }, save,
    });
    const shown = () => shownText(store.get(), "name", record.name);
    return {
      sent, refused, save, state: () => record, shown,
      focus: () => hold().onFocus("name")({ target: { value: shown() } } as never),
      type: (text: string) => { if (!typeHeld(store, "name", text)) record = { ...record, name: text }; },
      blur: () => hold().onBlur({ target: { value: shown() } } as never, "name"),
      enter: () => hold().onEnter(enterKey(shown()), "name"),
      held: () => store.get().get("name"),
    };
  }

  it("a blank is the page's to refuse, with the value the box held at focus; a refused Enter then a blur says nothing more", () => {
    const page = pageWithBlankCheck();
    page.focus(); page.type(""); page.enter();
    expect(page.refused.mock.calls).toEqual([["name", "Acme"]]);
    expect(page.state().name).toBe("Acme");
    // The commit answered false, so the guard kept its session: the put-back text is a given one.
    page.blur();
    expect(page.save).toHaveBeenCalledOnce();
    expect(page.sent).not.toHaveBeenCalled();
    expect(page.held()).toBeUndefined();
  });

  it("a held box emptied is released and handed to that commit, which puts the stored value back", () => {
    const page = pageWithBlankCheck();
    page.focus(); page.type("123456789"); page.blur();
    expect(page.held()).toBe("123456789");
    page.focus(); page.type(""); page.blur();
    expect(page.held()).toBeUndefined();
    expect(page.refused.mock.calls).toEqual([["name", "Acme"]]);
    expect(page.shown()).toBe("Acme");
    expect(page.sent).not.toHaveBeenCalled();
  });
});

describe("a page's own check answers ahead of the hold, through the guard's wiring", () => {
  // A contact's Email: PR 6 refuses a text that is not an address, in the page's own sentence, and
  // puts the box back. That check answers first, whatever the text's length.
  const EMAIL: TextBox = { label: "Email", max: 12 };
  function emailPage() {
    const guard = makeEditGuard();
    const store = makeHeldStore();
    let record = { email: "a@b.co" };
    const said = vi.fn();
    const sent = vi.fn();
    const notAnAddress = (text: string) => text !== "" && !text.includes("@");
    const save = vi.fn((_key: "email", text: string, atFocus: string): void | false => {
      if (notAnAddress(text)) { said("Email must be an email address."); record = { email: atFocus }; return false; }
      sent(text);
    });
    const hold = () => heldBoxes<"email">({
      guard, store, box: () => EMAIL, stored: () => record.email, focus: () => guard.onFocusField("email"),
      putBack: (_key, value) => { record = { email: value }; }, save,
      pageRefuses: (_key, text) => notAnAddress(text),
    });
    const shown = () => shownText(store.get(), "email", record.email);
    return {
      store, said, sent, state: () => record, shown,
      focus: () => hold().onFocus("email")({ target: { value: shown() } } as never),
      type: (text: string) => { if (!typeHeld(store, "email", text)) record = { email: text }; },
      blur: () => hold().onBlur({ target: { value: shown() } } as never, "email"),
    };
  }

  it("a text that is too long AND not an address is the page's to refuse: its sentence, the box put back, nothing held", () => {
    const page = emailPage();
    page.focus(); page.type("not an address at all"); page.blur();
    expect(page.said.mock.calls).toEqual([["Email must be an email address."]]);
    expect(page.store.get().size).toBe(0);
    expect(page.state()).toEqual({ email: "a@b.co" });
    expect(page.sent).not.toHaveBeenCalled();
  });

  it("an address that is too long is held; typed on into a text that is not an address, it is released to the page's refusal", () => {
    const page = emailPage();
    page.focus(); page.type("someone@example.com"); page.blur();
    expect(page.store.get().get("email")).toBe("someone@example.com");
    expect(page.said).not.toHaveBeenCalled();
    page.focus(); page.type("someone at example dot com"); page.blur();
    expect(page.store.get().size).toBe(0);
    expect(page.said.mock.calls).toEqual([["Email must be an email address."]]);
    expect(page.shown()).toBe("a@b.co");
    expect(page.sent).not.toHaveBeenCalled();
  });

  it("an address that fits is sent as before", () => {
    const page = emailPage();
    page.focus(); page.type("c@d.co"); page.blur();
    expect(page.sent.mock.calls).toEqual([["c@d.co"]]);
  });
});

describe("a box normalised by more than a trim, through the guard's wiring", () => {
  // The customer's Invoice folder: the page's commit normalises the text, then compares and sends.
  const FOLDER: TextBox = { label: "Invoice folder", max: 8 };
  const normalise = (text: string) => text.trim().replace(/[\\/]+/g, "/").replace(/\/$/, "");
  function folderPage() {
    const guard = makeEditGuard();
    const store = makeHeldStore();
    let record = { invoiceFolder: "Acme" };
    const sent = vi.fn();
    const hold = () => heldBoxes<"invoiceFolder">({
      guard, store, box: () => FOLDER, stored: () => record.invoiceFolder, focus: () => guard.onFocusField("invoiceFolder"),
      putBack: (_key, value) => { record = { invoiceFolder: value }; },
      save: (_key, text) => { sent(normalise(text)); },
      normalize: () => normalise,
    });
    const shown = () => shownText(store.get(), "invoiceFolder", record.invoiceFolder);
    return {
      store, sent, shown,
      focus: () => hold().onFocus("invoiceFolder")({ target: { value: shown() } } as never),
      type: (text: string) => { if (!typeHeld(store, "invoiceFolder", text)) record = { invoiceFolder: text }; },
      blur: () => hold().onBlur({ target: { value: shown() } } as never, "invoiceFolder"),
    };
  }

  it("is measured as normalised: over the limit as typed and within it once normalised, it is sent", () => {
    const page = folderPage();
    page.focus(); page.type("Acme//26/"); page.blur();
    expect(page.store.get().size).toBe(0);
    expect(page.sent.mock.calls).toEqual([["Acme/26"]]);
  });

  it("still too long once normalised, it is held; a held text that normalises to the stored folder is released, nothing sent", () => {
    const page = folderPage();
    page.focus(); page.type("Acme/2026/Invoices/"); page.blur();
    expect(page.store.get().get("invoiceFolder")).toBe("Acme/2026/Invoices/");
    page.focus(); page.type(" Acme/ "); page.blur();
    expect(page.store.get().size).toBe(0);
    expect(page.sent).not.toHaveBeenCalled();
  });
});

describe("what a held box carries", () => {
  it("the sentence's id is namespaced, and safe for a key holding a colon or a space", () => {
    expect(heldSentenceId("poNumber")).toBe("held-poNumber");
    const row = heldSentenceId(heldKey("addresses", "a 1", "street"));
    expect(row).toBe("held-addresses_3a_a_20_1_3a_street");
    expect(row).toMatch(/^[A-Za-z0-9_-]+$/);
    // Two keys never share an id, a key that spells another's escape included.
    const keys = ["a:b", "a_3a_b", "a b", "a_b", "a-b", "ab", "a::b"];
    expect(new Set(keys.map(heldSentenceId)).size).toBe(keys.length);
  });

  it("aria-invalid and the sentence as its description while held; nothing while it is not", () => {
    const held = holding(NONE_HELD, "poNumber", "x".repeat(201));
    expect(heldBoxAttributes(held, "poNumber")).toEqual({ "aria-invalid": true, "aria-describedby": "held-poNumber" });
    expect(heldBoxAttributes(held, "notes")).toEqual({});
    expect(heldBoxAttributes(NONE_HELD, "poNumber")).toEqual({});
  });

  it("what the page already says of the box is kept, never overwritten: invalid when either says so, described by both", () => {
    const held = holding(NONE_HELD, "poNumber", "x".repeat(201));
    // Not held: the page's own, as it was.
    expect(heldBoxAttributes(NONE_HELD, "poNumber", { invalid: true, describedBy: "po-hint" }))
      .toEqual({ "aria-invalid": true, "aria-describedby": "po-hint" });
    expect(heldBoxAttributes(NONE_HELD, "poNumber", { invalid: false, describedBy: "po-hint" })).toEqual({ "aria-describedby": "po-hint" });
    expect(heldBoxAttributes(NONE_HELD, "poNumber", { invalid: false })).toEqual({});
    // Held: both, the page's ids first.
    expect(heldBoxAttributes(held, "poNumber", { invalid: false, describedBy: "po-hint po-refusal" }))
      .toEqual({ "aria-invalid": true, "aria-describedby": "po-hint po-refusal held-poNumber" });
    expect(heldBoxAttributes(held, "poNumber", { invalid: true })).toEqual({ "aria-invalid": true, "aria-describedby": "held-poNumber" });
  });
});

describe("keys that do not commit", () => {
  it("another key, or an Enter that ends an IME composition, does nothing to a box, held or not", () => {
    const page = headerPage(); const name = page.box("name");
    name.focus(); name.type("123456789");
    const other = enterKey("123456789", { key: "a" });
    page.hold().onEnter(other, "name");
    const composing = enterKey("123456789", { composing: true });
    page.hold().onEnter(composing, "name");
    expect(name.held()).toBeUndefined();
    expect(other.preventDefault).not.toHaveBeenCalled();
    expect(composing.preventDefault).not.toHaveBeenCalled();
    expect(page.save).not.toHaveBeenCalled();
    // The real Enter is claimed, and holds.
    const enter = enterKey("123456789");
    page.hold().onEnter(enter, "name");
    expect(enter.preventDefault).toHaveBeenCalled();
    expect(name.held()).toBe("123456789");
    // Held now: a stray key still does nothing.
    name.type("12345678");
    page.hold().onEnter(enterKey("12345678", { key: "Tab" }), "name");
    expect(name.held()).toBe("12345678");
    expect(page.save).not.toHaveBeenCalled();
  });
});

describe("what the guard is told about a held box", () => {
  it("a held box takes the cursor as holding the STORED value: a payload lands whole, and Restore then a blur sends nothing", () => {
    const page = headerPage(); const name = page.box("name");
    name.focus(); name.type("123456789"); name.blur();
    name.focus();
    page.land({ code: "ACME", name: "Acme Co" });
    expect(page.state().name).toBe("Acme Co");
    expect(name.shown()).toBe("123456789");
    name.restore();
    expect(name.shown()).toBe("Acme Co");
    name.blur();
    expect(page.save).not.toHaveBeenCalled();
  });

  it("the first refusal puts the record back to the newest value the guard gave the box, not the value at entry", () => {
    const page = headerPage(); const name = page.box("name");
    name.focus(); name.type("123456789");
    // A payload lands beside the typing: the typed text is kept, and the guard learns "Acme Co".
    page.land({ code: "ACME", name: "Acme Co" });
    expect(page.state().name).toBe("123456789");
    name.blur();
    expect(name.held()).toBe("123456789");
    expect(page.state().name).toBe("Acme Co");
  });

  it("one box held leaves a sibling box's typing and its guard session alone", () => {
    const page = headerPage(); const name = page.box("name"); const code = page.box("code");
    name.focus(); name.type("123456789"); name.blur();
    code.focus(); code.type("AC");
    page.land({ code: "ACME", name: "Acme Co" });
    // The sibling's typed text is kept under its cursor; the held box's record took the payload.
    expect(page.state()).toEqual({ code: "AC", name: "Acme Co" });
    // Restore of the held box, by the pointer (the cursor stays in the sibling), touches no session.
    name.restore();
    code.blur();
    expect(page.save.mock.calls).toEqual([["code", "AC", "ACME"]]);
  });
});

// ---- a cell of a keyed row (the customer page's addresses and contacts) ----

type Row = { id: string; street: string; city: string };
const STREET: TextBox = { label: "Street", max: 6 };
const cellKey = (rowId: string) => heldKey("addresses", rowId, "street");

function rowsPage() {
  const guard = makeEditGuard();
  const store = makeHeldStore();
  let rows: Row[] = [{ id: "a-1", street: "1 Main", city: "Tulsa" }, { id: "a-2", street: "2 Oak", city: "Enid" }];
  const save = vi.fn();
  const row = (id: string) => rows.find((r) => r.id === id)!;
  const idOf = (key: string) => key.split(":")[1];
  const hold = () => heldBoxes<string>({
    guard, store,
    box: () => STREET,
    stored: (key) => row(idOf(key))?.street ?? "",
    focus: (key) => guard.onFocusCell("addresses", idOf(key), "street"),
    putBack: (key, value) => { rows = rows.map((r) => (r.id === idOf(key) ? { ...r, street: value } : r)); },
    save,
  });
  const shown = (id: string) => shownText(store.get(), cellKey(id), row(id).street);
  const cell = (id: string) => ({
    focus: () => hold().onFocus(cellKey(id))({ target: { value: shown(id) } } as never),
    type: (text: string) => { if (!typeHeld(store, cellKey(id), text)) rows = rows.map((r) => (r.id === id ? { ...r, street: text } : r)); },
    blur: () => hold().onBlur({ target: { value: shown(id) } } as never, cellKey(id)),
    shown: () => shown(id),
    held: () => store.get().get(cellKey(id)),
  });
  const land = (fresh: Row[]) => { const apply = guard.applyRows("addresses", fresh); rows = apply(rows); };
  return { cell, save, rows: () => rows, land, store };
}

describe("a cell of a keyed row", () => {
  it("is held by its own key; its row is put back, and a rows payload lands whole under the held text", () => {
    const page = rowsPage(); const street = page.cell("a-1");
    street.focus(); street.type("1 Main Street"); street.blur();
    expect(street.held()).toBe("1 Main Street");
    // The sentence leads with the row's place as the screen shows it now, not as it was when held.
    expect(heldSentence(page.store.get(), cellKey("a-1"), STREET, "Address 1")).toBe("Address 1: Street must be at most 6 characters.");
    expect(page.rows()[0]).toEqual({ id: "a-1", street: "1 Main", city: "Tulsa" });
    expect(page.save).not.toHaveBeenCalled();
    street.focus();
    page.land([{ id: "a-2", street: "2 Oak", city: "Enid" }, { id: "a-1", street: "1 Elm", city: "Tulsa OK" }]);
    expect(page.rows()).toEqual([{ id: "a-2", street: "2 Oak", city: "Enid" }, { id: "a-1", street: "1 Elm", city: "Tulsa OK" }]);
    expect(street.shown()).toBe("1 Main Street");
    // The other row's cell of the same field is not held.
    expect(page.cell("a-2").held()).toBeUndefined();
    expect(page.cell("a-2").shown()).toBe("2 Oak");
  });

  it("shortened, it is saved through the page's save under its key", () => {
    const page = rowsPage(); const street = page.cell("a-1");
    street.focus(); street.type("1 Main Street"); street.blur();
    street.focus(); street.type("1 Elm"); street.blur();
    expect(street.held()).toBeUndefined();
    expect(page.save.mock.calls).toEqual([[cellKey("a-1"), "1 Elm", "1 Main"]]);
  });
});
