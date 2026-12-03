// Spreadsheet paste's frame (owner ruling 17 of the 2026-11-26 screen review, PR 5): the paste
// box's limit and its sentence, the two shapes of a row's line, and the too-many-columns sentence.
// The sentences are docs/execution/2026-11-26-ux-review/WORDING-TABLE.md's, copied here as
// literals (T-60, T-61, T-108, T-140 and point 8), never read back from the constants they pin.
import { describe, expect, it } from "vitest";
import {
  PASTE_TEXT_MAX, PASTE_TOO_LONG, pastedDecimalRefusal, pastedLine, pasteTooLong, rowCellLine, rowLine, tooManyColumns,
} from "@/lib/paste-entry";
import { percentBoxOf, type DecimalBox } from "@/lib/decimal-entry";
import { CUSTOMER_PASTE_LABELS } from "@/lib/customer-boxes";
import { CUSTOMER_PASTE_COLUMNS } from "@/lib/customer-constants";
import { PART_PASTE_LABELS } from "@/lib/part-boxes";
import { PART_PASTE_COLUMNS } from "@/lib/part-constants";
import { REFERENCE_KINDS, referencePasteLabels } from "@/lib/reference-constants";

describe("the paste box's limit (T-61, T-109, T-141; point 8)", () => {
  it("is 200,000 characters, and its sentence writes the figure with commas", () => {
    expect(PASTE_TEXT_MAX).toBe(200_000);
    expect(PASTE_TOO_LONG).toBe("The paste is too long. Use at most 200,000 characters.");
  });
  it("takes a text of exactly the limit and refuses one character more", () => {
    expect(pasteTooLong("x".repeat(200_000))).toBeNull();
    expect(pasteTooLong("x".repeat(200_001))).toBe("The paste is too long. Use at most 200,000 characters.");
  });
  it("measures the text as typed: white space counts, as the route's own measure does", () => {
    expect(pasteTooLong(" ".repeat(200_001))).toBe(PASTE_TOO_LONG);
    expect(pasteTooLong(`${" ".repeat(199_999)}x`)).toBeNull();
    expect(pasteTooLong("")).toBeNull();
  });
});

describe("a row's line", () => {
  it("a sentence follows the row and a colon", () => {
    expect(rowLine(3, "Code is required.")).toBe("Row 3: Code is required.");
  });
  it("a cell's own `<Label>: <tail>` follows the row and a comma", () => {
    expect(rowCellLine(3, "Each weight (lb): must be greater than zero."))
      .toBe("Row 3, Each weight (lb): must be greater than zero.");
  });
});

// A refused cell before its row is written in front of it (Task 2): a sentence that stands by
// itself, or a decimal cell that names itself.
describe("a refused cell's line", () => {
  it("a sentence takes the colon and a cell that names itself takes the comma", () => {
    expect(pastedLine(3, { kind: "sentence", text: "Part number is required." })).toBe("Row 3: Part number is required.");
    expect(pastedLine(3, { kind: "cell", text: "Each weight (lb): must be greater than zero." }))
      .toBe("Row 3, Each weight (lb): must be greater than zero.");
  });
});

// A pasted decimal keeps the sentence the server's schema says of it (`decimalField`): the same
// reading, and never the page's own answer for a blank box or a percent box.
describe("a pasted decimal cell, read as the schema reads it", () => {
  const positive: DecimalBox = { intDigits: 6, scale: 4, min: "positive" };
  it.each([
    ["1", null], [".36", null], ["36.", null], [" 2.5 ", null], ["999999.9999", null],
    ["", "Each weight (lb): enter a number without $ or commas, such as 0.36."],
    ["   ", "Each weight (lb): enter a number without $ or commas, such as 0.36."],
    ["abc", "Each weight (lb): enter a number without $ or commas, such as 0.36."],
    ["1e2", "Each weight (lb): enter a number without $ or commas, such as 0.36."],
    ["$5", "Each weight (lb): enter a number without $ or commas, such as 0.36."],
    ["1,000", "Each weight (lb): enter a number without $ or commas, such as 0.36."],
    ["0", "Each weight (lb): must be greater than zero."],
    ["-1", "Each weight (lb): must be greater than zero."],
    ["0.12345", "Each weight (lb): use at most 4 digits after the point."],
    ["1000000", "Each weight (lb): must be less than 1,000,000."],
  ])("%j", (cell, line) => {
    expect(pastedDecimalRefusal("Each weight (lb)", cell, positive)).toBe(line);
  });

  it("a box the screen reads as a percent still says the plain sentence, as the schema does", () => {
    const percent = percentBoxOf({ intDigits: 1, scale: 4, min: "nonnegative" });
    expect(percent.unit).toBe("percent");
    expect(pastedDecimalRefusal("Discount %", "4%", percent))
      .toBe("Discount %: enter a number without $ or commas, such as 0.36.");
  });
});

describe("the too-many-columns sentence (T-60, T-108, T-140)", () => {
  it("names the labels in order and how many cells the row held, lower case, with a full stop", () => {
    expect(tooManyColumns(["Code", "Name", "Default PO", "Order notes"], 5))
      .toBe("too many columns: expected 4 (Code, Name, Default PO, Order notes) but got 5.");
  });
});

describe("each paste's labels, in the order its columns are pasted", () => {
  it("customers", () => {
    expect([...CUSTOMER_PASTE_LABELS]).toEqual(["Code", "Name", "Default PO", "Order notes"]);
    expect(CUSTOMER_PASTE_LABELS).toHaveLength(CUSTOMER_PASTE_COLUMNS.length);
  });
  it("parts", () => {
    expect([...PART_PASTE_LABELS]).toEqual([
      "Customer code", "Part number", "Name", "Description", "Process name", "Material",
      "Each weight (lb)", "Load quantity", "Load weight (lb)", "Serialization required",
    ]);
    expect(PART_PASTE_LABELS).toHaveLength(PART_PASTE_COLUMNS.length);
  });
  it("a pick list: its own first heading, then its extra columns' labels", () => {
    expect(referencePasteLabels("containerType")).toEqual(["Name", "Tare each (lb)"]);
    expect(referencePasteLabels("terms")).toEqual(["Name", "Net days", "Discount %", "Discount days"]);
    expect(referencePasteLabels("glAccount")).toEqual(["Account number", "Description"]);
    expect(referencePasteLabels("inspectionCode")).toEqual(["Code", "Default scale"]);
    expect(referencePasteLabels("endingStatement")).toEqual(["Name", "Text", "Default"]);
    expect(referencePasteLabels("material")).toEqual(["Name"]);
    for (const kind of REFERENCE_KINDS) expect(referencePasteLabels(kind).length).toBeGreaterThan(0);
  });
});
