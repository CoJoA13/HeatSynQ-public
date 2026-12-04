import { describe, expect, it } from "vitest";
import {
  ADD_DISCOUNT_PAIR_REFUSAL, PASTED_DISCOUNT_PAIR_REFUSAL, addDiscountPairRefusal, discountPairSave, pastedDiscountPairRefusal,
} from "@/lib/terms-discount-pair";

// Owner ruling 2026-11-02 on #680: Terms' Discount % and Discount days save as a pair. Leaving one
// box holds its text until the other is filled, one save then sends both, and clearing both removes
// the discount. This leaf decides it; the table sends what it is told (reference-table-inline-edit).
const NONE = { discountPercent: null, discountDays: null };
const TWO_TEN = { discountPercent: "2", discountDays: 10 };

describe("discountPairSave", () => {
  it("a row with no discount: one box filled holds, whichever box it is", () => {
    expect(discountPairSave(NONE, { discountPercent: "2" })).toEqual({ kind: "hold" });
    expect(discountPairSave(NONE, { discountDays: "10" })).toEqual({ kind: "hold" });
  });

  it("a row with no discount: both boxes filled sends both", () => {
    expect(discountPairSave(NONE, { discountPercent: " 2 ", discountDays: " 10 " }))
      .toEqual({ kind: "send", discountPercent: "2", discountDays: "10" });
  });

  it("a row with a discount: changing one box sends both, the other as it stands", () => {
    expect(discountPairSave(TWO_TEN, { discountPercent: "3" }))
      .toEqual({ kind: "send", discountPercent: "3", discountDays: "10" });
    expect(discountPairSave(TWO_TEN, { discountDays: "15" }))
      .toEqual({ kind: "send", discountPercent: "2", discountDays: "15" });
  });

  it("a row with a discount: clearing one box holds, and clearing both removes it", () => {
    expect(discountPairSave(TWO_TEN, { discountPercent: "" })).toEqual({ kind: "hold" });
    expect(discountPairSave(TWO_TEN, { discountDays: "  " })).toEqual({ kind: "hold" });
    expect(discountPairSave(TWO_TEN, { discountPercent: "", discountDays: "" }))
      .toEqual({ kind: "send", discountPercent: null, discountDays: null });
  });

  it("nothing changed sends nothing, the stored figures spelled another way included", () => {
    expect(discountPairSave(NONE, {})).toEqual({ kind: "none" });
    expect(discountPairSave(NONE, { discountPercent: "", discountDays: " " })).toEqual({ kind: "none" });
    expect(discountPairSave(TWO_TEN, {})).toEqual({ kind: "none" });
    expect(discountPairSave(TWO_TEN, { discountPercent: "2.00", discountDays: "10" })).toEqual({ kind: "none" });
  });

  it("a stored row whose discount is undefined reads as none", () => {
    expect(discountPairSave({}, { discountPercent: "2" })).toEqual({ kind: "hold" });
  });
});

// Owner ruling 17 of the 2026-11-26 screen review, rows T-127 and T-128: the Add row refuses one of
// the pair typed without the other, before it posts. A box counts as filled exactly when the Add
// row would send it: the row drops a box that is blank once trimmed, and the server judges the pair
// by which keys arrive. That agreement is proven against the server in reference-tables.test.ts.
describe("addDiscountPairRefusal", () => {
  const PAIR = "An early-pay discount needs both Discount % and Discount days.";

  it("says the owner's sentence, built from the two boxes' labels", () => {
    expect(ADD_DISCOUNT_PAIR_REFUSAL).toBe(PAIR);
  });

  it.each<[{ discountPercent?: string; discountDays?: string }, string | null]>([
    [{ discountPercent: "2" }, PAIR],
    [{ discountPercent: "2", discountDays: "" }, PAIR],
    [{ discountPercent: "2", discountDays: "   " }, PAIR],
    [{ discountDays: "10" }, PAIR],
    [{ discountPercent: "", discountDays: "10" }, PAIR],
    [{ discountPercent: " ", discountDays: "10" }, PAIR],
    // 0 is a figure: the box is filled.
    [{ discountPercent: "0" }, PAIR],
    [{ discountPercent: "0", discountDays: "10" }, null],
    [{ discountPercent: "2", discountDays: "10" }, null],
    [{ discountPercent: " 2 ", discountDays: " 10 " }, null],
    [{}, null],
    [{ discountPercent: "", discountDays: "" }, null],
    [{ discountPercent: "  ", discountDays: " " }, null],
  ])("%j", (typed, sentence) => {
    expect(addDiscountPairRefusal(typed)).toBe(sentence);
  });
});

// Ruling 17, PR 5 (T-138): a pasted Terms row holding one of the pair without the other. Its line
// follows `Row <n>: `, so the sentence opens in lower case; the words after it are the Add row's.
describe("pastedDiscountPairRefusal", () => {
  const PAIR = "an early-pay discount needs both Discount % and Discount days.";

  it("says the owner's sentence, the Add row's but for its first letter", () => {
    expect(PASTED_DISCOUNT_PAIR_REFUSAL).toBe(PAIR);
    expect(PASTED_DISCOUNT_PAIR_REFUSAL.slice(1)).toBe(ADD_DISCOUNT_PAIR_REFUSAL.slice(1));
    expect(ADD_DISCOUNT_PAIR_REFUSAL).toBe("An early-pay discount needs both Discount % and Discount days.");
  });

  it.each<[{ discountPercent?: string; discountDays?: string }, string | null]>([
    [{ discountPercent: "2", discountDays: "" }, PAIR],
    [{ discountPercent: "", discountDays: "10" }, PAIR],
    [{ discountPercent: "0", discountDays: "" }, PAIR],
    [{ discountPercent: "2" }, PAIR],
    [{ discountPercent: "2", discountDays: "10" }, null],
    [{ discountPercent: "", discountDays: "" }, null],
    [{}, null],
  ])("%j", (cells, sentence) => {
    expect(pastedDiscountPairRefusal(cells)).toBe(sentence);
  });
});
