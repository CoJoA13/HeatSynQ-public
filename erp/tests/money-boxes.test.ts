import { describe, expect, it } from "vitest";
import {
  AMOUNT_TO_APPLY, AMOUNT_TO_WRITE_OFF, APPLY_LINE_AMOUNT, APPLY_LINE_WRITE_OFF, CONTROL_TOTAL,
  CREDIT_LIMIT, INVOICE_LINE_AMOUNT, INVOICE_LINE_DESCRIPTION, INVOICE_LINE_NET_WEIGHT, INVOICE_LINE_QUANTITY, PAYMENT_AMOUNT,
  PAYMENT_REFERENCE, WRITE_OFF_REASON,
} from "@/lib/money-boxes";
import { NET_WEIGHT_LB } from "@/lib/weight-terms";

describe("money boxes", () => {
  it("states each box once", () => {
    expect(INVOICE_LINE_NET_WEIGHT).toEqual({ label: NET_WEIGHT_LB, box: { intDigits: 10, scale: 2 } });
    expect(INVOICE_LINE_AMOUNT).toEqual({ label: "Amount", box: { intDigits: 10, scale: 2 } });
    expect(APPLY_LINE_AMOUNT).toEqual({ label: "Amount", box: { intDigits: 10, scale: 2, min: "positive" } });
    expect(APPLY_LINE_WRITE_OFF).toEqual({ label: "Write-off", box: { intDigits: 10, scale: 2, min: "positive" } });
    expect(AMOUNT_TO_APPLY).toEqual({ label: "Amount to apply", box: { intDigits: 10, scale: 2, min: "positive" } });
    expect(AMOUNT_TO_WRITE_OFF).toEqual({ label: "Amount to write off", box: { intDigits: 10, scale: 2, min: "positive" } });
    expect(PAYMENT_AMOUNT).toEqual({ label: "Payment amount", box: { intDigits: 10, scale: 2, min: "positive" } });
    expect(CONTROL_TOTAL).toEqual({ label: "Control total", box: { intDigits: 10, scale: 2 } });
    expect(CREDIT_LIMIT).toEqual({ label: "Credit limit", box: { intDigits: 10, scale: 2 } });
  });

  it("gives the write-off column the apply amount's own box", () => {
    expect(APPLY_LINE_WRITE_OFF.box).toBe(APPLY_LINE_AMOUNT.box);
  });

  // Ruling 17 (T58, T60 to T62): each text's label and limit, as its schema held it before the
  // schema read it from here. None is trimmed before it is measured.
  it("states each text box once", () => {
    expect(INVOICE_LINE_DESCRIPTION).toEqual({ label: "Description", max: 4000 });
    expect(PAYMENT_REFERENCE).toEqual({ label: "Check #", max: 200 });
    expect(WRITE_OFF_REASON).toEqual({ label: "Reason", max: 4000 });
  });

  // Ruling 17, T59 (owner, 2026-11-27): an invoice line's quantity from 0 to the INTEGER column's
  // largest figure. Before it the lines schema stated neither bound.
  it("states the invoice line's quantity once, from 0 to 2,147,483,647", () => {
    expect(INVOICE_LINE_QUANTITY).toEqual({ label: "quantity", min: 0, max: 2_147_483_647 });
  });
});
