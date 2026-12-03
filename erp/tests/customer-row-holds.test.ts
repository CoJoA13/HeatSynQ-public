// Ruling 17, PR 7b, Task 2: the pure half of the hold on the customer page's saved address and
// contact rows (src/lib/customer-row-holds.ts). What each of the eight boxes is, how a row's box
// is named, which boxes a question names, which entries a landed list keeps, and the four
// questions' own words. The page's handlers over these are tests/customer-row-held-boxes.test.ts.
import { describe, expect, it } from "vitest";
import {
  ADDRESS_TEXTS, CONTACT_TEXTS, HIDE_INACTIVE_QUESTION, addressPlace, heldRowBoxes, markInactiveQuestion, ofSurvivingRows,
  rowBoxLabel, rowBoxName,
} from "../src/lib/customer-row-holds";
import {
  ADDRESS_CITY, ADDRESS_NAME, ADDRESS_STATE, ADDRESS_STREET, ADDRESS_ZIP, CONTACT_EMAIL, CONTACT_NAME, CONTACT_PHONE,
} from "../src/lib/customer-boxes";
import { heldKey, heldSentence, prunedWhere, type HeldTexts } from "../src/lib/held-texts";
import { confirmMessage } from "../src/lib/unsaved-guard";

const held = (...keys: string[]): HeldTexts => new Map(keys.map((key) => [key, `text of ${key}`]));

describe("the eight boxes", () => {
  it("an address row's five, in the order the row draws them, each the column's own box", () => {
    expect(Object.entries(ADDRESS_TEXTS)).toEqual([
      ["name", ADDRESS_NAME], ["street", ADDRESS_STREET], ["city", ADDRESS_CITY], ["state", ADDRESS_STATE], ["zip", ADDRESS_ZIP],
    ]);
    expect(Object.values(ADDRESS_TEXTS).map((box) => [box.label, box.max, box.trim ?? false])).toEqual([
      ["Name", 200, false], ["Street", 200, false], ["City", 100, false], ["State", 50, false], ["Zip", 20, false],
    ]);
  });

  it("a contact row's three: Name trimmed as its schema trims, Email and Phone as typed", () => {
    expect(Object.entries(CONTACT_TEXTS)).toEqual([["name", CONTACT_NAME], ["email", CONTACT_EMAIL], ["phone", CONTACT_PHONE]]);
    expect(Object.values(CONTACT_TEXTS).map((box) => [box.label, box.max, box.trim ?? false])).toEqual([
      ["Name", 200, true], ["Email", 200, false], ["Phone", 50, false],
    ]);
  });
});

describe("a row's name", () => {
  it("an address is numbered by its place in the list as drawn, from 1", () => {
    expect([0, 1, 9].map(addressPlace)).toEqual(["Address 1", "Address 2", "Address 10"]);
  });

  it("a box registers under its row's name, a colon and its label: its sentence less the limit", () => {
    expect(rowBoxLabel("Address 2", ADDRESS_STREET)).toBe("Address 2: Street");
    expect(rowBoxLabel("Pat Lee", CONTACT_PHONE)).toBe("Pat Lee: Phone");
    const key = heldKey("addresses", "a2", "street");
    expect(heldSentence(held(key), key, ADDRESS_STREET, "Address 2")).toBe(`${rowBoxLabel("Address 2", ADDRESS_STREET)} must be at most 200 characters.`);
  });

  it("its mark and Restore are named for the row and the label, with no colon", () => {
    expect(rowBoxName("Address 2", ADDRESS_STREET)).toBe("Address 2 Street");
    expect(rowBoxName("Pat Lee", CONTACT_EMAIL)).toBe("Pat Lee Email");
  });
});

describe("heldRowBoxes: the boxes a question names", () => {
  const rows = [{ id: "a1", place: "Address 1" }, { id: "a2", place: "Address 2" }, { id: "a3", place: "Address 3" }];

  it("names the held boxes of the rows it is handed, row by row then box by box as drawn", () => {
    const overlay = held(
      heldKey("addresses", "a3", "zip"), heldKey("addresses", "a2", "street"), heldKey("addresses", "a3", "name"), heldKey("addresses", "a2", "city"),
    );
    expect(heldRowBoxes(overlay, "addresses", rows)).toEqual([
      { key: "addresses:a2:street", label: "Address 2: Street" },
      { key: "addresses:a2:city", label: "Address 2: City" },
      { key: "addresses:a3:name", label: "Address 3: Name" },
      { key: "addresses:a3:zip", label: "Address 3: Zip" },
    ]);
  });

  it("names nothing of a row it is not handed, of the other list, or of the header", () => {
    const overlay = held("code", heldKey("contacts", "a2", "phone"), heldKey("addresses", "a1", "street"), heldKey("addresses", "a2", "street"));
    expect(heldRowBoxes(overlay, "addresses", [rows[1]])).toEqual([{ key: "addresses:a2:street", label: "Address 2: Street" }]);
    expect(heldRowBoxes(overlay, "contacts", [{ id: "a2", place: "Pat Lee" }])).toEqual([{ key: "contacts:a2:phone", label: "Pat Lee: Phone" }]);
    expect(heldRowBoxes(overlay, "addresses", [])).toEqual([]);
    expect(heldRowBoxes(held(), "addresses", rows)).toEqual([]);
  });

  it("a row whose id only starts another's is another row", () => {
    const overlay = held(heldKey("addresses", "a10", "street"));
    expect(heldRowBoxes(overlay, "addresses", [{ id: "a1", place: "Address 1" }])).toEqual([]);
  });
});

describe("ofSurvivingRows: what a landed list keeps", () => {
  const overlay = held(
    "code", "invoiceFolder", heldKey("addresses", "a1", "street"), heldKey("addresses", "a2", "street"), heldKey("addresses", "a2", "zip"),
    heldKey("contacts", "a2", "phone"), heldKey("contacts", "c1", "email"),
  );

  it("drops the entries of the list's rows that are gone, and nothing else", () => {
    expect([...prunedWhere(overlay, ofSurvivingRows("addresses", ["a1"])).keys()]).toEqual([
      "code", "invoiceFolder", "addresses:a1:street", "contacts:a2:phone", "contacts:c1:email",
    ]);
    expect([...prunedWhere(overlay, ofSurvivingRows("contacts", ["c1"])).keys()]).toEqual([
      "code", "invoiceFolder", "addresses:a1:street", "addresses:a2:street", "addresses:a2:zip", "contacts:c1:email",
    ]);
  });

  it("is a prune, never a reset: every row still listed keeps its text, and the same overlay comes back", () => {
    expect(prunedWhere(overlay, ofSurvivingRows("addresses", ["a2", "a1", "a9"]))).toBe(overlay);
  });

  it("an empty list takes every entry of its own rows and no other list's", () => {
    expect([...prunedWhere(overlay, ofSurvivingRows("addresses", [])).keys()]).toEqual(["code", "invoiceFolder", "contacts:a2:phone", "contacts:c1:email"]);
  });

  it("a surviving row whose id only starts a gone row's does not keep it", () => {
    const one = held(heldKey("addresses", "a10", "street"));
    expect(prunedWhere(one, ofSurvivingRows("addresses", ["a1"])).size).toBe(0);
  });
});

// The owner read the first; the other three are the lane's, told to the owner with PR 7b
// (WORDING.md, "Four answers for the hold's rows, 2026-11-29"). Each literal is copied from there.
describe("the four questions, as confirmMessage words them", () => {
  it("hiding inactive rows", () => {
    expect(confirmMessage(["Address 2: Street"], false, HIDE_INACTIVE_QUESTION.addresses))
      .toBe("Address 2: Street has unsaved changes. Hide inactive addresses and discard them?");
    expect(confirmMessage(["Pat Lee: Phone"], false, HIDE_INACTIVE_QUESTION.contacts))
      .toBe("Pat Lee: Phone has unsaved changes. Hide inactive contacts and discard them?");
  });

  it("marking a row inactive", () => {
    expect(confirmMessage(["Address 2: Street"], false, markInactiveQuestion("Address 2")))
      .toBe("Address 2: Street has unsaved changes. Mark Address 2 inactive and discard them?");
    expect(confirmMessage(["Pat Lee: Phone"], false, markInactiveQuestion("Pat Lee")))
      .toBe("Pat Lee: Phone has unsaved changes. Mark Pat Lee inactive and discard them?");
  });

  it("several boxes are listed as the leave prompt lists them", () => {
    expect(confirmMessage(["Address 2: Street", "Address 2: Zip", "Address 4: Name"], false, HIDE_INACTIVE_QUESTION.addresses))
      .toBe("Address 2: Street, Address 2: Zip and Address 4: Name have unsaved changes. Hide inactive addresses and discard them?");
  });
});
