import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { ShipmentsSection } from "@/app/orders/[id]/ShipmentsSection";
import type { Gate } from "@/lib/permission-ui";
import { BUTTON_PRIMARY_COMPACT } from "@/lib/ui-classes";

// #1146 (owner rulings 2026-12-08): Ship sits in the hub's Shipments section header (Q1-b (i)),
// closed with its gate's title, and reads "Loading orders…", closed, while the customer's other
// orders are read (1c A). It stays in the header when the section cannot list shipments: Ship
// needs shipping.create, not shipping.view.
const OPEN: Gate = { allowed: true, disabled: false, title: undefined };
const section = (ship: { gate: Gate; loading: boolean }, viewGate: Gate = OPEN) => renderToStaticMarkup(
  <ShipmentsSection orderId="o1" orderNumber={1042} viewGate={viewGate} ship={{ ...ship, onShip: () => {} }} />);
const button = (html: string) => html.match(/<button[^>]*>[^<]*<\/button>/)?.[0] ?? "";

describe("the hub's Ship", () => {
  it("is the header's button, open on an open gate", () => {
    const b = button(section({ gate: OPEN, loading: false }));
    expect(b).toBe(`<button type="button" class="${BUTTON_PRIMARY_COMPACT}">Ship</button>`);
  });
  it("is closed with its gate's title", () => {
    const b = button(section({ gate: { allowed: false, disabled: true, title: "Order #1042 has been voided" }, loading: false }));
    expect(b).toContain('disabled=""');
    expect(b).toContain('title="Order #1042 has been voided"');
  });
  it("reads Loading orders…, closed, while the list's read is out", () => {
    const b = button(section({ gate: OPEN, loading: true }));
    expect(b).toContain('disabled=""');
    expect(b).toContain(">Loading orders…</button>");
  });
  it("stays in the header when shipping.view is missing", () => {
    const html = section({ gate: OPEN, loading: false }, { allowed: false, disabled: true, title: "Requires the Shipping view permission." });
    expect(button(html)).toContain(">Ship</button>");
    expect(html).toContain("Requires the Shipping view permission.");
  });
  it("is launched by the hub with the order's gate and its own number and customer", () => {
    const page = readFileSync("src/app/orders/[id]/page.tsx", "utf8");
    expect(page).toContain("ship={{ gate: shipGate(perms, order), loading: shipLaunch.launching === id,");
    expect(page).toContain("onShip: () => shipLaunch.launch({ id, orderNumber: order.orderNumber, customerId: order.customerId }) }}");
  });
});

// Q3-a's second half: the Shipping list's New Shipment follows Ship's three-permission gate, and
// the list's subtitle is the ruled one (D1, owner ruling 2026-12-08).
describe("the Shipping list", () => {
  const list = readFileSync("src/app/shipping/ShippingList.tsx", "utf8");
  it("closes New Shipment on Ship's gate", () => {
    expect(list).toContain("const createGate = shipPermissionGate(perms);");
    expect(list).toContain('onClick={() => router.push("/shipping/new")} disabled={createGate.disabled} title={createGate.title}');
  });
  it("says what the list holds", () => {
    expect(list).toContain('subtitle="Every packing list and bill of lading: what went out, when, and on which truck."');
  });
});
