import { describe, expect, it } from "vitest";
import {
  CHARGE_AMOUNT, CHARGE_DESCRIPTION, CONTAINER_COUNT, CONTAINER_PIECES, CUSTOMER_CONTAINER_ID, LINE_NET_WEIGHT,
  LINE_QUANTITY, LOAD_NET_WEIGHT, LOAD_QUANTITY, SCALE_GROSS, SERIAL_DESCRIPTION, SERIAL_TEXT, SERIALS_PER_LINE,
  TARE_EACH, WEIGHT_PER_LOAD,
} from "@/lib/order-boxes";
import { tooLongSentence } from "@/lib/text-entry";
import { NET_WEIGHT_LB, TARE_EACH_LB } from "@/lib/weight-terms";
import { wholeNumberSentence } from "@/lib/whole-number-entry";

describe("order boxes", () => {
  it.each([
    [LINE_NET_WEIGHT, NET_WEIGHT_LB, { intDigits: 10, scale: 2, min: "positive" }],
    [LOAD_NET_WEIGHT, NET_WEIGHT_LB, { intDigits: 10, scale: 2, min: "nonnegative" }],
    [TARE_EACH, TARE_EACH_LB, { intDigits: 10, scale: 2, min: "nonnegative" }],
    [SCALE_GROSS, "Scale gross (lb)", { intDigits: 10, scale: 2, min: "nonnegative" }],
    [CHARGE_AMOUNT, "Amount", { intDigits: 10, scale: 2, min: "nonnegative" }],
    [WEIGHT_PER_LOAD, "Weight per load (lb)", { intDigits: 8, scale: 2, min: "positive" }],
  ] as const)("%j", (orderBox, label, box) => {
    expect(orderBox).toEqual({ label, box });
  });
});

// Ruling 17 (the 2026-11-26 screen review; sentences approved 2026-11-27, rows T7 to T16): the saved
// order's whole-number and text boxes, each stated once. Every figure is spelled out here, never
// read back from the leaf, so a moved limit reds this file as well as the screens' and the server's.
describe("order boxes: the whole numbers and texts a refusal states the ceiling of", () => {
  it.each([
    [LINE_QUANTITY, { label: "quantity", min: 1, max: 10_000_000 }],
    [CONTAINER_COUNT, { label: "Containers", min: 1, max: 2_147_483_647 }],
    [CONTAINER_PIECES, { label: "Pieces", min: 1, max: 2_147_483_647 }],
    [LOAD_QUANTITY, { label: "quantity", min: 1, max: 2_147_483_647 }],
  ] as const)("a whole-number box is its sentence's subject and both bounds: %j", (box, stated) => {
    expect(box).toEqual(stated);
  });

  it.each([
    [CUSTOMER_CONTAINER_ID, { label: "customer container ID", max: 60 }],
    [SERIAL_TEXT, { label: "serial", max: 120, trim: true }],
    [SERIAL_DESCRIPTION, { label: "description", max: 500 }],
    [CHARGE_DESCRIPTION, { label: "description", max: 500, trim: true }],
  ] as const)("a text box is its limit, and trims exactly where its schema trims: %j", (box, stated) => {
    expect(box).toEqual(stated);
  });

  it("a line holds at most 10,000 serials", () => {
    expect(SERIALS_PER_LINE).toBe(10_000);
  });

  it("the boxes whose words fit the shared shapes give the approved sentences", () => {
    expect(wholeNumberSentence(LINE_QUANTITY, "Lead")).toBe("Lead: quantity must be a whole number from 1 to 10,000,000.");
    expect(wholeNumberSentence(LINE_QUANTITY, "Line 2")).toBe("Line 2: quantity must be a whole number from 1 to 10,000,000.");
    expect(wholeNumberSentence(CONTAINER_COUNT, "Container 1")).toBe("Container 1: Containers must be a whole number from 1 to 2,147,483,647.");
    expect(wholeNumberSentence(CONTAINER_PIECES, "Container 1")).toBe("Container 1: Pieces must be a whole number from 1 to 2,147,483,647.");
    expect(wholeNumberSentence(LOAD_QUANTITY, "Load 1")).toBe("Load 1: quantity must be a whole number from 1 to 2,147,483,647.");
    expect(tooLongSentence(CUSTOMER_CONTAINER_ID, "Container 1")).toBe("Container 1: customer container ID must be at most 60 characters.");
  });
});
