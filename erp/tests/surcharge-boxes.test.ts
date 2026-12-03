// Owner ruling 17 of the 2026-11-26 screen review, rows T-149 to T-152: the Surcharges screen's Add
// form refuses a box in its sentence before anything is sent. The leaf is src/lib/surcharge-boxes.ts;
// the form's handler is run from the page's own source in tests/admin-rate-boxes.test.ts ("Surcharges
// add"). Every sentence and figure is spelled out here, never read from the leaf.
import { describe, expect, it } from "vitest";
import {
  FLAT_NEEDS_AMOUNT, PERCENT_NEEDS_RATE, SURCHARGE_NAME, SURCHARGE_NAME_REQUIRED, addSurchargeRefusal,
} from "@/lib/surcharge-boxes";

const x = (n: number) => "x".repeat(n);

describe("surcharge-boxes: the leaf", () => {
  it("states the Name box once, and the screen's own sentences", () => {
    expect(SURCHARGE_NAME).toEqual({ label: "Name", max: 60, trim: true });
    // No full stop: the Selected surcharge's Name box has always said it so (the owner's point 15).
    expect(SURCHARGE_NAME_REQUIRED).toBe("Name is required");
    expect(PERCENT_NEEDS_RATE).toBe("Rate (%): a percent surcharge needs a rate.");
    expect(FLAT_NEEDS_AMOUNT).toBe("Amount ($): a flat surcharge needs an amount.");
  });

  describe("Add: the first refused box, Name before the figure", () => {
    it.each<[{ name: string; kind: "PERCENT" | "FLAT"; valueText: string }, string | null]>([
      [{ name: "", kind: "PERCENT", valueText: "4" }, "Name is required"],
      [{ name: "   ", kind: "FLAT", valueText: "5" }, "Name is required"],
      [{ name: x(61), kind: "PERCENT", valueText: "4" }, "Name must be at most 60 characters."],
      [{ name: "Fuel", kind: "PERCENT", valueText: "" }, "Rate (%): a percent surcharge needs a rate."],
      [{ name: "Fuel", kind: "PERCENT", valueText: "  " }, "Rate (%): a percent surcharge needs a rate."],
      [{ name: "Fuel", kind: "FLAT", valueText: "" }, "Amount ($): a flat surcharge needs an amount."],
      [{ name: "Fuel", kind: "FLAT", valueText: " " }, "Amount ($): a flat surcharge needs an amount."],
      // The figure's own sentences are the decimal rule's, unchanged.
      [{ name: "Fuel", kind: "PERCENT", valueText: "4%" }, "Rate (%): enter a number without % or commas, such as 7.25."],
      [{ name: "Fuel", kind: "FLAT", valueText: "1.234" }, "Amount ($): use at most 2 digits after the point."],
      // One line: the Name's refusal is named before the figure's.
      [{ name: "", kind: "PERCENT", valueText: "" }, "Name is required"],
      [{ name: x(61), kind: "FLAT", valueText: "1.234" }, "Name must be at most 60 characters."],
      [{ name: x(60), kind: "PERCENT", valueText: "4" }, null],
      [{ name: "Fuel", kind: "FLAT", valueText: "0" }, null],
      // The schema trims before it measures, so the screen does: spaces either side are not counted.
      [{ name: ` ${x(60)}  `, kind: "FLAT", valueText: "12.50" }, null],
      [{ name: ` ${x(61)} `, kind: "FLAT", valueText: "12.50" }, "Name must be at most 60 characters."],
    ])("%#", (draft, sentence) => {
      expect(addSurchargeRefusal(draft)).toBe(sentence);
    });
  });
});
