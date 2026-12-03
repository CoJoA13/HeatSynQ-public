// Both shipment pages' tabs (spec 2026-10-30-ux-redesign-design.md §4.4; PR 4, owner 2026-10-31):
// New shipment's three, the saved shipment's four, and the tab a New shipment box id sits on, so a
// refused Save opens it before the cursor lands (review focus 1).
import { describe, expect, it } from "vitest";
import { tabForLocation, tabsWithUnsaved } from "@/lib/record-tabs";
import { SHIPMENT_BOX, shipmentContainerBoxId, shipmentLineBoxId } from "@/lib/shipment-box-ids";
import { SHIPMENT_HEADER_TEXTS } from "@/lib/shipment-boxes";
import {
  NEW_SHIPMENT_TAB_LABEL, SHIPMENT_TAB_LABEL, newShipmentTabForBox, newShipmentTabs, shipmentTabs,
} from "@/lib/shipment-tabs";

describe("New shipment's tabs", () => {
  it("names the three tabs in order, Customer & route first", () => {
    expect(newShipmentTabs().map((t) => [t.key, t.label])).toEqual([
      ["route", "Customer & route"], ["orders", "Orders & containers"], ["freight", "Freight & review"],
    ]);
    expect(NEW_SHIPMENT_TAB_LABEL).toBe("New shipment sections");
    expect(tabForLocation(newShipmentTabs(), "", "")).toBe("route");
  });

  it("names the tab each refusable box sits on", () => {
    expect(newShipmentTabForBox(SHIPMENT_BOX.customer)).toBe("route");
    expect(newShipmentTabForBox(SHIPMENT_BOX.creditHoldReason)).toBe("route");
    expect(newShipmentTabForBox(SHIPMENT_BOX.shipDate)).toBe("route");
    expect(newShipmentTabForBox(SHIPMENT_BOX.addOrder)).toBe("orders");
    expect(newShipmentTabForBox(shipmentLineBoxId("order-1", 0, "weight"))).toBe("orders");
    expect(newShipmentTabForBox(shipmentContainerBoxId("order-1", 2, "tareEach"))).toBe("orders");
    expect(newShipmentTabForBox(SHIPMENT_BOX.freightAmount)).toBe("freight");
    expect(newShipmentTabForBox(SHIPMENT_BOX.packageCount)).toBe("freight");
    // Ruling 17: the header texts a refused Save can name. Route and Comments sit with the ship
    // date; the other four on Freight & review, or the jump would open the wrong tab.
    expect(newShipmentTabForBox(SHIPMENT_BOX.route)).toBe("route");
    expect(newShipmentTabForBox(SHIPMENT_BOX.comments)).toBe("route");
    expect(newShipmentTabForBox(SHIPMENT_BOX.freightClass)).toBe("freight");
    expect(newShipmentTabForBox(SHIPMENT_BOX.freightDescription)).toBe("freight");
    expect(newShipmentTabForBox(SHIPMENT_BOX.proNumber)).toBe("freight");
    expect(newShipmentTabForBox(SHIPMENT_BOX.scacCode)).toBe("freight");
    expect(newShipmentTabForBox("something-else")).toBe("route");
  });
});

describe("the saved shipment's tabs", () => {
  it("names the four tabs in order, Orders & quantities first", () => {
    expect(shipmentTabs().map((t) => [t.key, t.label])).toEqual([
      ["orders", "Orders & quantities"], ["header", "Header & freight"], ["documents", "Documents"], ["history", "History"],
    ]);
    expect(SHIPMENT_TAB_LABEL).toBe("Shipment sections");
    expect(tabForLocation(shipmentTabs(), "", "#documents")).toBe("documents");
    expect(tabForLocation(shipmentTabs(), "", "#history")).toBe("history");
    expect(tabForLocation(shipmentTabs(), "?tab=header", "")).toBe("header");
  });

  it("badges the grids' unsaved work on Orders & quantities alone (review focus 2)", () => {
    for (const label of ["Lines", "Containers", "Serials"]) {
      expect([...tabsWithUnsaved(shipmentTabs(), [label])]).toEqual(["orders"]);
    }
    expect(tabsWithUnsaved(shipmentTabs(), []).size).toBe(0);
  });

  it("badges Header & freight for each of its six text boxes, which register only while one is marked Not saved (ruling 17, PR 7a)", () => {
    // The labels the boxes register under, typed in the tab leaf and held here to the boxes' own.
    const labels = Object.values(SHIPMENT_HEADER_TEXTS).map((text) => text.label);
    expect(labels).toEqual(["Route", "Comments", "Freight class", "Freight description", "Pro number", "SCAC"]);
    expect(shipmentTabs().find((tab) => tab.key === "header")!.sections).toEqual(labels);
    for (const label of labels) expect([...tabsWithUnsaved(shipmentTabs(), [label])]).toEqual(["header"]);
    // A held box beside an unsaved grid badges both tabs; Documents and History list nothing.
    expect([...tabsWithUnsaved(shipmentTabs(), ["Lines", "SCAC"])]).toEqual(["orders", "header"]);
    expect(shipmentTabs().filter((tab) => tab.key === "documents" || tab.key === "history").map((tab) => tab.sections)).toEqual([[], []]);
    // The two boxes of that tab that are not texts with a limit register nothing, so neither is listed.
    for (const label of ["Freight amount", "Package count"]) expect(tabsWithUnsaved(shipmentTabs(), [label]).size).toBe(0);
  });
});
