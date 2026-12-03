import { describe, expect, it } from "vitest";
import { TARE_EACH } from "@/lib/order-boxes";
import {
  CREDIT_HOLD_OVERRIDE_REASON, FREIGHT_AMOUNT, PACKAGE_COUNT, REVERSE_REASON, SHIPMENT_COMMENTS, SHIPMENT_CONTAINER_COUNT,
  SHIPMENT_FREIGHT_CLASS, SHIPMENT_FREIGHT_DESCRIPTION, SHIPMENT_PRO_NUMBER, SHIPMENT_ROUTE, SHIPMENT_SCAC, SHIPMENT_TARE_EACH,
  SHIP_NOW_NET_WEIGHT, SHIP_NOW_QUANTITY,
} from "@/lib/shipment-boxes";
import { tooLongSentence } from "@/lib/text-entry";
import { TARE_EACH_LB } from "@/lib/weight-terms";
import { wholeNumberSentence } from "@/lib/whole-number-entry";

describe("shipment boxes", () => {
  it.each([
    [SHIP_NOW_NET_WEIGHT, "Ship now net weight (lb)", { intDigits: 10, scale: 2, min: "nonnegative" }],
    [SHIPMENT_TARE_EACH, TARE_EACH_LB, { intDigits: 10, scale: 2, min: "nonnegative" }],
    [FREIGHT_AMOUNT, "Freight amount", { intDigits: 10, scale: 2, min: "nonnegative" }],
  ] as const)("%j", (shipmentBox, label, box) => {
    expect(shipmentBox).toEqual({ label, box });
  });

  it("a shipment's Tare each is the order's one definition, not a second copy", () => {
    expect(SHIPMENT_TARE_EACH).toBe(TARE_EACH);
  });
});

// Ruling 17 (the 2026-11-26 screen review; sentences approved 2026-11-27, rows T24 and T27 to T40):
// both shipment pages' whole-number and text boxes, each stated once. Every figure is spelled out
// here, never read back from the leaf, so a moved limit reds this file as well as the screens' and
// the server's.
describe("shipment boxes: the whole numbers and texts a refusal states the ceiling of", () => {
  it.each([
    [PACKAGE_COUNT, { label: "Package count", min: 0, max: 2_147_483_647 }],
    [SHIP_NOW_QUANTITY, { label: "ship-now quantity", min: 0, max: 2_147_483_647 }],
    [SHIPMENT_CONTAINER_COUNT, { label: "containers", min: 1, max: 2_147_483_647 }],
  ] as const)("a whole-number box is its sentence's subject and both bounds: %j", (box, stated) => {
    expect(box).toEqual(stated);
  });

  // No shipment schema trims before it measures, so no box carries `trim`.
  it.each([
    [SHIPMENT_ROUTE, { label: "Route", max: 200 }],
    [SHIPMENT_COMMENTS, { label: "Comments", max: 4000 }],
    [SHIPMENT_FREIGHT_CLASS, { label: "Freight class", max: 30 }],
    [SHIPMENT_FREIGHT_DESCRIPTION, { label: "Freight description", max: 200 }],
    [SHIPMENT_PRO_NUMBER, { label: "Pro number", max: 30 }],
    [SHIPMENT_SCAC, { label: "SCAC", max: 30 }],
    [CREDIT_HOLD_OVERRIDE_REASON, { label: "Credit hold override reason", max: 1000 }],
    [REVERSE_REASON, { label: "Reason for reversing", max: 1000 }],
  ] as const)("a text box is its label and its limit, measured as typed: %j", (box, stated) => {
    expect(box).toEqual(stated);
  });

  it("the boxes give the approved sentences through the shared shapes", () => {
    expect(wholeNumberSentence(PACKAGE_COUNT)).toBe("Package count must be a whole number from 0 to 2,147,483,647.");
    expect(wholeNumberSentence(SHIP_NOW_QUANTITY, "Line 1")).toBe("Line 1: ship-now quantity must be a whole number from 0 to 2,147,483,647.");
    expect(wholeNumberSentence(SHIPMENT_CONTAINER_COUNT, "Container 1")).toBe("Container 1: containers must be a whole number from 1 to 2,147,483,647.");
    expect(wholeNumberSentence(SHIP_NOW_QUANTITY, "Order #701 line 1")).toBe("Order #701 line 1: ship-now quantity must be a whole number from 0 to 2,147,483,647.");
    expect(wholeNumberSentence(SHIPMENT_CONTAINER_COUNT, "Order #701 container 1")).toBe("Order #701 container 1: containers must be a whole number from 1 to 2,147,483,647.");
    expect(tooLongSentence(SHIPMENT_ROUTE)).toBe("Route must be at most 200 characters.");
    expect(tooLongSentence(SHIPMENT_COMMENTS)).toBe("Comments must be at most 4,000 characters.");
    expect(tooLongSentence(SHIPMENT_FREIGHT_CLASS)).toBe("Freight class must be at most 30 characters.");
    expect(tooLongSentence(SHIPMENT_FREIGHT_DESCRIPTION)).toBe("Freight description must be at most 200 characters.");
    expect(tooLongSentence(SHIPMENT_PRO_NUMBER)).toBe("Pro number must be at most 30 characters.");
    expect(tooLongSentence(SHIPMENT_SCAC)).toBe("SCAC must be at most 30 characters.");
    expect(tooLongSentence(CREDIT_HOLD_OVERRIDE_REASON)).toBe("Credit hold override reason must be at most 1,000 characters.");
    expect(tooLongSentence(REVERSE_REASON)).toBe("Reason for reversing must be at most 1,000 characters.");
  });
});
