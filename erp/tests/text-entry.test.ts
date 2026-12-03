// One rule reads a typed text with a limit (owner ruling 17 of the 2026-11-26 screen review; the
// sentences approved 2026-11-27, docs/execution/2026-11-26-ux-review/WORDING-TABLE.md): a refusal
// names its box by its label, where the server's zod answer named the camelCase key
// (`poNumber: Too big: expected string to have <=200 characters`). The text is measured as the
// server's schema measures it, trimmed or as typed, so the screen refuses what the server would.
import { describe, expect, it } from "vitest";
import { countText, requiredSentence, textRefusal, tooLongSentence, type TextBox } from "@/lib/text-entry";

const PO: TextBox = { label: "PO number", max: 200 };
const RFQ: TextBox = { label: "RFQ number", max: 200, trim: true };

describe("countText", () => {
  it("writes a character count with commas", () => {
    expect(countText(60)).toBe("60");
    expect(countText(200)).toBe("200");
    expect(countText(4000)).toBe("4,000");
    expect(countText(200000)).toBe("200,000");
  });
});

describe("tooLongSentence", () => {
  it("makes the label the sentence's subject", () => {
    expect(tooLongSentence(PO)).toBe("PO number must be at most 200 characters.");
    expect(tooLongSentence({ label: "Notes", max: 4000 })).toBe("Notes must be at most 4,000 characters.");
  });

  it("leads with a row's place and a colon", () => {
    expect(tooLongSentence({ label: "Quote notes", max: 500 }, "Line 1, operation 1"))
      .toBe("Line 1, operation 1: Quote notes must be at most 500 characters.");
  });
});

describe("requiredSentence", () => {
  it("names the box, after its row's place where it has one", () => {
    expect(requiredSentence("Username")).toBe("Username is required.");
    expect(requiredSentence("Name", "Row 3")).toBe("Row 3: Name is required.");
  });
});

describe("textRefusal", () => {
  it("takes a text at its limit and refuses one character more", () => {
    expect(textRefusal("x".repeat(200), PO)).toBeNull();
    expect(textRefusal("x".repeat(201), PO)).toBe("PO number must be at most 200 characters.");
  });

  it("measures a box as typed unless its schema trims", () => {
    expect(textRefusal("x".repeat(200) + " ", PO)).toBe("PO number must be at most 200 characters.");
    expect(textRefusal("  " + "x".repeat(200) + "  ", RFQ)).toBeNull();
    expect(textRefusal("  " + "x".repeat(201) + "  ", RFQ)).toBe("RFQ number must be at most 200 characters.");
  });

  it("takes a blank unless the box is required, a blank being no characters as the box is measured", () => {
    expect(textRefusal("", PO)).toBeNull();
    expect(textRefusal("   ", RFQ)).toBeNull();
    expect(textRefusal("", PO, { required: true })).toBe("PO number is required.");
    expect(textRefusal("   ", RFQ, { required: true })).toBe("RFQ number is required.");
    // An untrimmed box of three spaces holds three characters, as the server reads it.
    expect(textRefusal("   ", PO, { required: true })).toBeNull();
  });

  it("puts the row's place in front of either sentence", () => {
    expect(textRefusal("x".repeat(201), PO, { place: "Line 2" })).toBe("Line 2: PO number must be at most 200 characters.");
    expect(textRefusal("", PO, { place: "Line 2", required: true })).toBe("Line 2: PO number is required.");
  });
});
