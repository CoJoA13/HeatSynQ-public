import { describe, expect, it } from "vitest";
import { paymentApplyPayload } from "../src/lib/payment-apply-payload";
import { WRITE_OFF_REASON } from "../src/lib/money-boxes";

const row = (key: string, patch: Partial<Parameters<typeof paymentApplyPayload>[0][number]> = {}) => ({
  key, documentNumber: `INV-${key}`, amount: "", takeDiscount: "false", discountAmount: "", writeOffAmount: "", writeOffReason: "", ...patch,
});
const open = { allowed: true };

describe("paymentApplyPayload", () => {
  it("sends a typed amount as its trimmed text", () => {
    expect(paymentApplyPayload([row("A", { amount: " .36 " })], open))
      .toEqual({ ok: true, lines: [{ invoiceId: "A", type: "PAYMENT", amount: ".36" }] });
  });
  it("lists every refusal at once, in row and column order", () => {
    expect(paymentApplyPayload([row("A", { amount: "1e2" }), row("B", { writeOffAmount: "1.234", writeOffReason: "" })], open)).toEqual({
      ok: false,
      error: [
        "INV-A, Amount: enter a number without $ or commas, such as 0.36.",
        "INV-B, Write-off: use at most 2 digits after the point.",
        "INV-B: a write-off needs a reason.",
      ].join("\n"),
    });
  });
  it("names a zero and a too-large amount", () => {
    expect(paymentApplyPayload([row("A", { amount: "0" })], open)).toEqual({ ok: false, error: "INV-A, Amount: must be greater than zero." });
    expect(paymentApplyPayload([row("A", { amount: "12345678901" })], open))
      .toEqual({ ok: false, error: "INV-A, Amount: must be less than 10,000,000,000." });
  });
  it("answers a typed write-off without access with the gate's title alone, beside a refused Amount", () => {
    expect(paymentApplyPayload([row("A", { amount: "1e2" }), row("B", { writeOffAmount: "5", writeOffReason: "x" })],
      { allowed: false, title: "Requires the \"write off\" special action." })).toEqual({ ok: false, error: "Requires the \"write off\" special action." });
    // A closed gate always carries its title (`permission-ui.ts`), so the dead fallback `Write-off
    // access is required.` is gone (ruling 13, PR 2); the refusal is the gate's own sentence.
  });
  it("answers a typed write-off without access with the gate's title alone, beside a refused Amount on the SAME row", () => {
    expect(paymentApplyPayload([row("A", { amount: "1e2", writeOffAmount: "5", writeOffReason: "x" })],
      { allowed: false, title: "Requires the \"write off\" special action." })).toEqual({ ok: false, error: "Requires the \"write off\" special action." });
  });
  it("asks for at least one amount when every box is blank, and takes a ticked discount alone", () => {
    expect(paymentApplyPayload([row("A")], open))
      .toEqual({ ok: false, error: "Enter at least one payment, discount, or write-off amount before applying." });
    expect(paymentApplyPayload([row("A", { takeDiscount: "true", discountAmount: "20" })], open))
      .toEqual({ ok: true, lines: [{ invoiceId: "A", type: "DISCOUNT", amount: "20" }] });
  });
  // Ruling 17, T61: a write-off Reason over its limit is named by the row's document, as the
  // grid's other reason sentence is. The grid sends the reason trimmed, so the trimmed text is
  // what is measured: the server measures what it is sent.
  describe("a write-off Reason over its limit", () => {
    const max = WRITE_OFF_REASON.max;
    it("is refused by the row's document, and no line is built", () => {
      expect(paymentApplyPayload([row("1001", { writeOffAmount: "5", writeOffReason: "x".repeat(max + 1) })], open))
        .toEqual({ ok: false, error: "INV-1001: Reason must be at most 4,000 characters." });
    });
    it("exactly at the limit goes, whole", () => {
      expect(paymentApplyPayload([row("A", { writeOffAmount: "5", writeOffReason: "x".repeat(max) })], open))
        .toEqual({ ok: true, lines: [{ invoiceId: "A", type: "WRITE_OFF", amount: "5", reason: "x".repeat(max) }] });
    });
    it("is measured as it is sent: spaces around a reason at the limit do not refuse it", () => {
      expect(paymentApplyPayload([row("A", { writeOffAmount: "5", writeOffReason: `  ${"x".repeat(max)}  ` })], open))
        .toEqual({ ok: true, lines: [{ invoiceId: "A", type: "WRITE_OFF", amount: "5", reason: "x".repeat(max) }] });
    });
    it("sits after the row's Write-off refusal, in column order, with the other rows' refusals", () => {
      expect(paymentApplyPayload([
        row("A", { amount: "1e2" }), row("B", { writeOffAmount: "1.234", writeOffReason: "x".repeat(max + 1) }), row("C", { writeOffAmount: "5" }),
      ], open)).toEqual({ ok: false, error: [
        "INV-A, Amount: enter a number without $ or commas, such as 0.36.",
        "INV-B, Write-off: use at most 2 digits after the point.",
        "INV-B: Reason must be at most 4,000 characters.",
        "INV-C: a write-off needs a reason.",
      ].join("\n") });
    });
    it("a reason with no write-off amount is not sent, so it is not measured", () => {
      expect(paymentApplyPayload([row("A", { amount: "10", writeOffReason: "x".repeat(max + 1) })], open))
        .toEqual({ ok: true, lines: [{ invoiceId: "A", type: "PAYMENT", amount: "10" }] });
    });
  });
  it("keeps the line order: payment, discount, then a write-off with its trimmed reason", () => {
    expect(paymentApplyPayload([row("A", { amount: "10", takeDiscount: "true", discountAmount: "2.50", writeOffAmount: " 1 ", writeOffReason: " r " })], open))
      .toEqual({ ok: true, lines: [
        { invoiceId: "A", type: "PAYMENT", amount: "10" },
        { invoiceId: "A", type: "DISCOUNT", amount: "2.5" },
        { invoiceId: "A", type: "WRITE_OFF", amount: "1", reason: "r" },
      ] });
  });
});
