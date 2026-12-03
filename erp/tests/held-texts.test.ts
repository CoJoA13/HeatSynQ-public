// The hold's pure decisions (ruling 17, PR 7a; src/lib/held-texts.ts): a self-saving text box keeps
// a text that is too long, in an overlay keyed by box and drawn over the page's record. Every
// transition is a function of the overlay it is handed, and the decision of a commit is a function
// of four things a page of any shape can say: the text now, the stored value, the box, and whether
// the box is held. Nothing here renders, sends, or touches an edit guard.
import { describe, expect, it } from "vitest";
import {
  NONE_HELD, anyHeld, anyHeldUnder, heldKey, heldPrefix, heldSentence, holdDecision, holding, isHeld, pruned, prunedUnder,
  prunedWhere, released, savedUnlessHeld, shownText, typedBack, typedInto,
  type HeldTexts,
} from "../src/lib/held-texts";
import type { TextBox } from "../src/lib/text-entry";

const PO: TextBox = { label: "PO number", max: 5 };
const CODE: TextBox = { label: "Customer code", max: 5, trim: true };
const STREET: TextBox = { label: "Street", max: 5 };
const one = (key: string, text: string): HeldTexts => holding(NONE_HELD, key, text);

describe("holding a text", () => {
  it("keeps the text, and nothing else, under the box's key, and leaves the overlay it was handed alone", () => {
    const held = holding(NONE_HELD, "poNumber", "TOOLONG");
    expect([...held]).toEqual([["poNumber", "TOOLONG"]]);
    expect(NONE_HELD.size).toBe(0);
    expect(isHeld(held, "poNumber")).toBe(true);
    expect(isHeld(held, "notes")).toBe(false);
  });

  it("holding again replaces the text; the same text again is the same overlay", () => {
    const first = one("poNumber", "TOOLONG");
    expect(holding(first, "poNumber", "TOOLONG")).toBe(first);
    const second = holding(first, "poNumber", "LONGER STILL");
    expect(second).not.toBe(first);
    expect(second.get("poNumber")).toBe("LONGER STILL");
    expect(first.get("poNumber")).toBe("TOOLONG");
  });

  it("one box held leaves another box's entry as it was", () => {
    const both = holding(one("poNumber", "TOOLONG"), "notes", "N".repeat(9));
    expect([...both]).toEqual([["poNumber", "TOOLONG"], ["notes", "N".repeat(9)]]);
  });
});

describe("typing into a box", () => {
  it("writes a held box's text", () => {
    expect(typedInto(one("poNumber", "TOOLONG"), "poNumber", "TOOLON").get("poNumber")).toBe("TOOLON");
  });

  it("writes nothing for a box that is not held: the same overlay comes back", () => {
    expect(typedInto(NONE_HELD, "poNumber", "abc")).toBe(NONE_HELD);
    const held = one("notes", "N".repeat(9));
    expect(typedInto(held, "poNumber", "abc")).toBe(held);
  });

  it("the same text again is the same overlay", () => {
    const held = one("poNumber", "TOOLONG");
    expect(typedInto(held, "poNumber", "TOOLONG")).toBe(held);
  });
});

describe("what the box shows", () => {
  it("is the held text over the record, and the record's value when nothing is held", () => {
    expect(shownText(one("poNumber", "TOOLONG"), "poNumber", "PO-1")).toBe("TOOLONG");
    expect(shownText(one("poNumber", "TOOLONG"), "notes", "stored notes")).toBe("stored notes");
    expect(shownText(NONE_HELD, "poNumber", "PO-1")).toBe("PO-1");
  });

  it("a held text of no characters is still the held text, never the record's", () => {
    // Reached while typing: a held box emptied by the keyboard shows empty until it is committed.
    const emptied = typedInto(one("poNumber", "TOOLONG"), "poNumber", "");
    expect(isHeld(emptied, "poNumber")).toBe(true);
    expect(shownText(emptied, "poNumber", "PO-1")).toBe("");
  });
});

describe("the sentence under a held box is worded where it is drawn, never stored", () => {
  it("is the box's too-long sentence while it is held, and nothing while it is not", () => {
    const held = one("poNumber", "TOOLONG");
    expect(heldSentence(held, "poNumber", PO)).toBe("PO number must be at most 5 characters.");
    expect(heldSentence(held, "notes", PO)).toBeNull();
    expect(heldSentence(NONE_HELD, "poNumber", PO)).toBeNull();
  });

  it("leads with the row's place as the screen shows it NOW: a row that moved takes its new place", () => {
    const key = heldKey("addresses", "a-7", "street");
    const held = one(key, "1 Main Street");
    expect(heldSentence(held, key, STREET, "Address 2")).toBe("Address 2: Street must be at most 5 characters.");
    // The row above it is removed: the same entry, asked again, names the row's place today.
    expect(heldSentence(held, key, STREET, "Address 1")).toBe("Address 1: Street must be at most 5 characters.");
    // And the overlay holds no sentence that could have gone stale.
    expect([...held.values()]).toEqual(["1 Main Street"]);
  });

  it("stands while a held box is typed in, whatever the text is by then: the box is held until its next commit", () => {
    const typed = typedInto(one("poNumber", "TOOLONG"), "poNumber", "OK");
    expect(heldSentence(typed, "poNumber", PO)).toBe("PO number must be at most 5 characters.");
  });

  it("counts the limit with commas, as every sentence does", () => {
    expect(heldSentence(one("notes", "x"), "notes", { label: "Notes", max: 4000 })).toBe("Notes must be at most 4,000 characters.");
  });
});

describe("Saved is never drawn beside Not saved", () => {
  it("a held box reads no Saved, whatever the page's record of landed saves says of its text", () => {
    const held = one("poNumber", "PO-1");
    expect(savedUnlessHeld(held, "poNumber", true)).toBe(false);
    expect(savedUnlessHeld(held, "poNumber", false)).toBe(false);
    // A box that is not held reads what the page's record says.
    expect(savedUnlessHeld(held, "notes", true)).toBe(true);
    expect(savedUnlessHeld(NONE_HELD, "poNumber", true)).toBe(true);
    expect(savedUnlessHeld(NONE_HELD, "poNumber", false)).toBe(false);
  });
});

describe("a commit of a box that is not held", () => {
  const ask = (text: string, box = PO, stored = "PO-1") => holdDecision({ held: false, text, stored, box });

  it("text that is too long is held, and the record is put back", () => {
    expect(ask("TOOLONG")).toEqual({ kind: "hold", putBack: true });
  });

  it("text exactly at the limit is the page's commit, and one character over is held", () => {
    expect(ask("12345")).toEqual({ kind: "save" });
    expect(ask("123456")).toEqual({ kind: "hold", putBack: true });
  });

  it("text that fits is the page's commit, a blank included: only too-long text is held", () => {
    expect(ask("")).toEqual({ kind: "save" });
    expect(ask("   ", CODE)).toEqual({ kind: "save" });
  });

  it("a box whose schema trims is measured trimmed", () => {
    expect(ask("  12345  ", CODE, "ACME")).toEqual({ kind: "save" });
    expect(ask("  123456  ", CODE, "ACME")).toEqual({ kind: "hold", putBack: true });
  });

  it("text that reads as the stored value is the page's commit, as before: nothing to release", () => {
    expect(ask("PO-1")).toEqual({ kind: "save" });
  });
});

describe("a commit of a held box", () => {
  const ask = (text: string, box = PO, stored = "PO-1") => holdDecision({ held: true, text, stored, box });

  it("text that still does not fit stays held, and the record is not written", () => {
    expect(ask("TOOLONGER")).toEqual({ kind: "hold", putBack: false });
  });

  it("a tab-through, the text unchanged, is the same hold again: applying it changes nothing", () => {
    const held = one("poNumber", "TOOLONG");
    expect(ask("TOOLONG")).toEqual({ kind: "hold", putBack: false });
    expect(holding(held, "poNumber", "TOOLONG")).toBe(held);
  });

  it("text that fits is released and handed to the page's commit", () => {
    expect(ask("PO-2")).toEqual({ kind: "release-and-save" });
    expect(ask("")).toEqual({ kind: "release-and-save" });
  });

  it("text typed back to the stored value is released and nothing is sent", () => {
    expect(ask("PO-1")).toEqual({ kind: "release" });
    expect(ask("", PO, "")).toEqual({ kind: "release" });
  });

  it("the stored value is compared as the box measures: trimmed where its schema trims, as typed otherwise", () => {
    expect(ask(" ACME ", CODE, "ACME")).toEqual({ kind: "release" });
    expect(ask(" PO-1 ")).toEqual({ kind: "hold", putBack: false });
    expect(ask("PO-1 ")).toEqual({ kind: "release-and-save" });
  });

  it("a stored value that is itself too long is still the stored value: typed back to it, the box is released", () => {
    expect(ask("LEGACY-LONG", PO, "LEGACY-LONG")).toEqual({ kind: "release" });
  });
});

describe("a page's own check answers ahead of the hold", () => {
  // PR 6's blank and shape checks: a contact's Email that is not an address is refused by the
  // page, in its own sentence, and put back, whatever its length.
  it("a text the page refuses goes to the page's commit, too long or not, and is not held", () => {
    expect(holdDecision({ held: false, text: "not-an-address-and-long", stored: "a@b.co", box: PO, pageRefuses: true })).toEqual({ kind: "save" });
    expect(holdDecision({ held: false, text: "bad", stored: "a@b.co", box: PO, pageRefuses: true })).toEqual({ kind: "save" });
  });

  it("a held box whose text the page refuses is released and handed to that commit, which puts the stored value back", () => {
    expect(holdDecision({ held: true, text: "not-an-address-and-long", stored: "a@b.co", box: PO, pageRefuses: true }))
      .toEqual({ kind: "release-and-save" });
  });

  it("the stored value is never refused: a held box typed back to it is released though the page's check would refuse it", () => {
    expect(holdDecision({ held: true, text: "legacy", stored: "legacy", box: PO, pageRefuses: true })).toEqual({ kind: "release" });
  });

  it("a text the page does not refuse is judged as ever", () => {
    expect(holdDecision({ held: false, text: "TOOLONG", stored: "PO-1", box: PO, pageRefuses: false })).toEqual({ kind: "hold", putBack: true });
  });
});

describe("a box normalised by more than a trim", () => {
  // The customer's Invoice folder: the text is normalised before it is compared, measured and sent.
  const FOLDER: TextBox = { label: "Invoice folder", max: 8 };
  const normalize = (text: string) => text.trim().replace(/[\\/]+/g, "/").replace(/\/$/, "");

  it("is measured as normalised: a text over the limit as typed, and within it once normalised, is the page's commit", () => {
    expect("Acme//26/".length).toBeGreaterThan(8);
    expect(normalize("Acme//26/")).toBe("Acme/26");
    expect(holdDecision({ held: false, text: "Acme//26/", stored: "Acme", box: FOLDER, normalize })).toEqual({ kind: "save" });
    expect(holdDecision({ held: false, text: "Acme//26/", stored: "Acme", box: FOLDER })).toEqual({ kind: "hold", putBack: true });
  });

  it("a text still too long once normalised is held", () => {
    expect(holdDecision({ held: false, text: "Acme/2026/Invoices/", stored: "Acme", box: FOLDER, normalize })).toEqual({ kind: "hold", putBack: true });
  });

  it("a held box whose text normalises to the stored value is released", () => {
    expect(holdDecision({ held: true, text: " Acme/ ", stored: "Acme", box: FOLDER, normalize })).toEqual({ kind: "release" });
    expect(typedBack({ held: true, text: " Acme/ ", stored: "Acme", box: FOLDER, normalize })).toBe(true);
    expect(typedBack({ held: true, text: " Acme/ ", stored: "Acme", box: FOLDER })).toBe(false);
  });
});

describe("typed back to the stored value, asked outside a commit", () => {
  // A commit path that passes over a text the box was given (the edit guard's no-op test, a focus
  // record's "unchanged") never reaches the decision: the page asks this beside it.
  it("is true only for a held box whose text now reads as the stored value", () => {
    expect(typedBack({ held: true, text: "PO-1", stored: "PO-1", box: PO })).toBe(true);
    expect(typedBack({ held: true, text: "PO-2", stored: "PO-1", box: PO })).toBe(false);
    expect(typedBack({ held: false, text: "PO-1", stored: "PO-1", box: PO })).toBe(false);
    expect(typedBack({ held: true, text: " ACME ", stored: "ACME", box: CODE })).toBe(true);
    expect(typedBack({ held: true, text: " PO-1 ", stored: "PO-1", box: PO })).toBe(false);
  });
});

describe("Restore and release", () => {
  it("the entry goes, and no other does", () => {
    const both = holding(one("poNumber", "TOOLONG"), "notes", "N".repeat(9));
    const after = released(both, "poNumber");
    expect([...after.keys()]).toEqual(["notes"]);
    expect([...both.keys()]).toEqual(["poNumber", "notes"]);
    expect(shownText(after, "poNumber", "PO-1")).toBe("PO-1");
  });

  it("a box that is not held is the same overlay", () => {
    const held = one("notes", "N".repeat(9));
    expect(released(held, "poNumber")).toBe(held);
    expect(released(NONE_HELD, "poNumber")).toBe(NONE_HELD);
  });
});

describe("keys of a row's boxes", () => {
  it("a key joins its parts, and a prefix ends where a part ends", () => {
    expect(heldKey("addresses", "a-1", "street")).toBe("addresses:a-1:street");
    expect(heldKey("poNumber")).toBe("poNumber");
    expect(heldPrefix("addresses", "a-1")).toBe("addresses:a-1:");
    expect(heldPrefix("addresses")).toBe("addresses:");
    expect(heldKey("addresses", "a-1", "street").startsWith(heldPrefix("addresses", "a-1"))).toBe(true);
    // Another row whose id merely starts the same is not under the prefix.
    expect(heldKey("addresses", "a-10", "street").startsWith(heldPrefix("addresses", "a-1"))).toBe(false);
  });
});

describe("dropping the entries of boxes the page no longer draws", () => {
  const street = (id: string) => heldKey("addresses", id, "street");
  const three = holding(holding(holding(one(street("a-1"), "A".repeat(9)), street("a-10"), "B".repeat(9)), heldKey("contacts", "a-1", "name"), "C".repeat(9)),
    heldKey("addresses", "a-1", "city"), "D".repeat(9));

  it("by the keys that survive: a key that is gone takes its entry, and nothing else does", () => {
    const after = pruned(three, [street("a-1"), heldKey("contacts", "a-1", "name"), "addresses:a-99:street"]);
    expect([...after.keys()]).toEqual([street("a-1"), heldKey("contacts", "a-1", "name")]);
    expect(after.get(street("a-1"))).toBe("A".repeat(9));
  });

  it("by a prefix: a row that is gone takes every box of that row, and no other row's or list's", () => {
    const after = prunedUnder(three, heldPrefix("addresses", "a-1"));
    expect([...after.keys()]).toEqual([street("a-10"), heldKey("contacts", "a-1", "name")]);
    expect([...prunedUnder(three, heldPrefix("addresses")).keys()]).toEqual([heldKey("contacts", "a-1", "name")]);
  });

  it("by the page's own test of a key", () => {
    const after = prunedWhere(three, (key) => key.endsWith(":street"));
    expect([...after.keys()]).toEqual([street("a-1"), street("a-10")]);
  });

  it("is a prune, never a reset: with every entry kept the same overlay comes back", () => {
    expect(pruned(three, [...three.keys()].reverse())).toBe(three);
    expect(prunedUnder(three, heldPrefix("addresses", "a-2"))).toBe(three);
    expect(prunedWhere(three, () => true)).toBe(three);
    expect(pruned(NONE_HELD, [])).toBe(NONE_HELD);
  });

  it("with nothing surviving every entry goes", () => {
    expect(pruned(three, []).size).toBe(0);
    expect(prunedWhere(three, () => false).size).toBe(0);
  });
});

describe("whether anything is held", () => {
  it("anywhere", () => {
    expect(anyHeld(NONE_HELD)).toBe(false);
    const held = one("poNumber", "TOOLONG");
    expect(anyHeld(held)).toBe(true);
    expect(anyHeld(released(held, "poNumber"))).toBe(false);
    expect(anyHeld(typedInto(NONE_HELD, "poNumber", "abc"))).toBe(false);
  });

  it("under a prefix: what a page asks before another row or user is picked", () => {
    const held = holding(one(heldKey("users", "u-1", "title"), "T".repeat(9)), heldKey("surcharges", "s-10", "name"), "N".repeat(9));
    expect(anyHeldUnder(held, heldPrefix("users", "u-1"))).toBe(true);
    expect(anyHeldUnder(held, heldPrefix("users", "u-2"))).toBe(false);
    expect(anyHeldUnder(held, heldPrefix("users"))).toBe(true);
    // A row whose id merely starts the same is another row.
    expect(anyHeldUnder(held, heldPrefix("surcharges", "s-1"))).toBe(false);
    expect(anyHeldUnder(held, heldPrefix("surcharges", "s-10"))).toBe(true);
    expect(anyHeldUnder(NONE_HELD, "")).toBe(false);
    // And it is gone once that row's entries are pruned.
    expect(anyHeldUnder(prunedUnder(held, heldPrefix("users", "u-1")), heldPrefix("users"))).toBe(false);
  });
});
