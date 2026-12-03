import { describe, expect, it } from "vitest";
import { invoiceLineRefusals } from "../src/lib/invoice-line-refusals";
import { INVOICE_LINE_DESCRIPTION } from "../src/lib/money-boxes";

const row = (kind: string, over: Partial<{ description: string; qty: string; weight: string; amount: string }> = {}) =>
  ({ kind, description: "", qty: "", weight: "", amount: "1", ...over });

describe("invoiceLineRefusals", () => {
  it("names a refused box by its table and its row in that table, and lists every refusal", () => {
    expect(invoiceLineRefusals([
      row("OPERATION", { weight: "1.234", amount: "5" }),
      row("CHARGE", { amount: "" }),
      row("OPERATION", { qty: "1.5", weight: "", amount: "1e2" }),
      row("TAX", { amount: "-3" }),
    ])).toEqual([
      "Part / operation line 1, Net weight (lb): use at most 2 digits after the point.",
      "Part / operation line 2: quantity must be a whole number from 0 to 2,147,483,647.",
      "Part / operation line 2, Amount: enter a number without $ or commas, such as 0.36.",
      "Surcharges line 1, Amount: enter a number without $ or commas, such as 0.36.",
    ]);
  });
  it("a PART row's amount past the box says its limits", () => {
    expect(invoiceLineRefusals([row("PART", { amount: "12345678901" })]))
      .toEqual(["Part / operation line 1, Amount: must be between -10,000,000,000 and 10,000,000,000."]);
  });
  // Ruling 17, T58: a Description over its limit is named by the row's table and its number in
  // that table, as every other box of the row is. The text goes as typed, so it is measured as typed.
  describe("a Description over its limit", () => {
    const max = INVOICE_LINE_DESCRIPTION.max;
    it("is named in each table by the row's own number there", () => {
      expect(invoiceLineRefusals([
        row("OPERATION", { description: "x".repeat(max) }),
        row("CHARGE", { description: "y".repeat(max + 1) }),
        row("OPERATION", { description: "z".repeat(max + 1) }),
      ])).toEqual([
        "Part / operation line 2: Description must be at most 4,000 characters.",
        "Surcharges line 1: Description must be at most 4,000 characters.",
      ]);
    });
    it("exactly at the limit is no refusal, in either table", () => {
      expect(invoiceLineRefusals([row("PART", { description: "x".repeat(max) }), row("TAX", { description: "y".repeat(max) })])).toEqual([]);
    });
    it("is measured as typed: spaces count, as the server counts them", () => {
      expect(invoiceLineRefusals([row("CHARGE", { description: `${"x".repeat(max)} ` })]))
        .toEqual(["Surcharges line 1: Description must be at most 4,000 characters."]);
    });
    it("comes first in its row, the Description being the row's first box", () => {
      expect(invoiceLineRefusals([row("OPERATION", { description: "x".repeat(max + 1), qty: "1.5", weight: "1.234", amount: "" })])).toEqual([
        "Part / operation line 1: Description must be at most 4,000 characters.",
        "Part / operation line 1: quantity must be a whole number from 0 to 2,147,483,647.",
        "Part / operation line 1, Net weight (lb): use at most 2 digits after the point.",
        "Part / operation line 1, Amount: enter a number without $ or commas, such as 0.36.",
      ]);
    });
  });
  // Ruling 17, T59 (owner, 2026-11-27): the row's existing sentence gains its bounds, 0 to the
  // INTEGER column's largest figure. A quantity below zero, which the box took before, is refused.
  // The page keeps its own reading of the text (`Number`, a blank is no quantity).
  describe("a quantity out of its bounds", () => {
    const PART_OP = "Part / operation line 2: quantity must be a whole number from 0 to 2,147,483,647.";
    const SURCHARGE = "Surcharges line 1: quantity must be a whole number from 0 to 2,147,483,647.";
    const refused = (qty: string) => invoiceLineRefusals([row("PART"), row("CHARGE", { qty }), row("OPERATION", { qty })]);
    it.each(["-1", "1.5", "2147483648", "-0.5", "abc", " -1 "])("refuses %j in each table, by the row's own number there", (qty) => {
      expect(refused(qty)).toEqual([PART_OP, SURCHARGE]);
    });
    it.each(["0", "2147483647", "", "   ", " 7 ", "1"])("takes %j", (qty) => {
      expect(refused(qty)).toEqual([]);
    });
    it("keeps the page's own reading of the text: what `Number` reads as a whole number in bounds is taken", () => {
      expect(refused("1e2")).toEqual([]);
      expect(refused("1e10")).toEqual([PART_OP, SURCHARGE]);
    });
  });
  it("clean rows are no refusal", () => {
    expect(invoiceLineRefusals([
      row("PART", { amount: ".36" }), row("OPERATION", { amount: "36." }), row("CHARGE", { amount: "-0.5" }),
      row("TAX", { weight: "", qty: "", amount: "0" }), row("PART", { qty: " 7 ", amount: "1" }),
    ])).toEqual([]);
  });
});
