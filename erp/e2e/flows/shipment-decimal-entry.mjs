// Decimal entry, pull request 4 (#517): New shipment and a saved shipment check a typed figure
// through the one rule, name each refused box by its place, list every refusal at once, and send
// nothing.
//
//   - New shipment with a Ship now net weight of `$5`, a Tare each of `-1` and a Freight amount of
//     `$5`: Save shipment lists the three in the page's red line, takes the cursor to the weight,
//     marks the three boxes and keeps the line on screen (ruling R13), and no shipment is created
//     (no POST, and the customer's shipment list is what it was). Fixed, with `.36` as the freight,
//     it saves, and the shipment stores a freight of 0.36.
//   - The saved shipment: Save containers with Tare each `-1` on container 1 and `1.234` on
//     container 2 lists both in that order panel, not in the page's banner, and sends no PUT. A
//     Freight amount of `-1` on blur goes back to the stored figure, the banner names it and no
//     PATCH is sent; `.5` then saves and is stored as 0.5.
//
//   - The hold, on the same saved shipment (ruling 17, PR 7a, T20). This flow already owns a saved
//     shipment and ends on its Header & freight tab, which is why the step lives here. A Route is
//     saved first, so there is a stored value to come back to. A Route of 201 characters is then
//     not sent and not put back: it stays in the box, marked Not saved, with `Route must be at
//     most 200 characters.` under it, the Header & freight tab is badged, and Print shipping
//     ticket, the certifications box, Print BOL and the order panel's own ticket all wait under
//     `Save the changes first, or restore a value marked Not saved — a print archives what the
//     server holds`. Restore puts the stored Route back, takes the mark and the badge away and
//     opens the prints, and sends nothing. The step then puts the Route back as it found it.
//
// What is stored is read from the API (a GET is a read, which the harness allows). The order
// belongs to the shipping fixture customer, whose teardown reaps it and its shipments; the flow
// changes no shared fixture state, so it has nothing to restore. It ends with nothing unsaved.
import assert from "node:assert/strict";
import { mutate, readJson } from "../lib/order-entry-workspace.mjs";
import { orderPanel, startNewShipment, waitForShipmentPage } from "../lib/orders.mjs";
import { assertNeverVisible, waitForClosedUnder, waitForEnabled, waitForFocused, waitForState, waitForTitle, waitForValue } from "../lib/ui.mjs";
import { openRecordTab } from "../lib/record-tabs.mjs";
import { assertRefusalShown, panelMessage, redLine, waitForRedLines, watchRequests } from "../lib/refusal-lines.mjs";

export async function run(page, shot, ctx) {
  const { fixtures } = ctx;
  const saved = await mutate(page, ctx, "/api/orders", {
    clientRequestId: crypto.randomUUID(), customerId: fixtures.shipCustomerId, poNumber: "DECIMAL-SHIP",
    lines: [{ partId: fixtures.shipPartAId, qty: 10, weight: 100 }],
    containers: [{ typeId: fixtures.containerTypeId, count: 2 }, { typeId: fixtures.containerTypeId, count: 3 }],
  });
  const order = { id: saved.order.id, number: saved.order.orderNumber };
  const shipmentIds = async () =>
    (await readJson(page, ctx, `/api/shippers?customerId=${fixtures.shipCustomerId}&includeVoided=1`)).map((row) => row.id).sort();
  const before = await shipmentIds();

  // 1. New shipment: three refused boxes, listed at once, and nothing created.
  await startNewShipment(page, ctx, fixtures.shipCustomerId, [order]);
  const form = orderPanel(page, `#${order.number}`);
  await form.getByLabel("Container 2 tare each", { exact: true }).waitFor();
  const weight = form.getByLabel("Line 1 ship-now weight", { exact: true });
  const creates = watchRequests(page, "POST", "/api/shippers", { exact: true });
  await weight.fill("$5");
  await form.getByLabel("Container 1 tare each", { exact: true }).fill("-1");
  await openRecordTab(page, "Freight & review"); // the freight boxes' tab (PR 4)
  await page.getByLabel("Freight amount", { exact: true }).fill("$5");
  await page.getByRole("button", { name: "Save shipment", exact: true }).click();
  await waitForRedLines(redLine(page), [
    `Order #${order.number}, Line 1, Ship now net weight (lb): enter a number without $ or commas, such as 0.36.`,
    `Order #${order.number}, Container 1, Tare each (lb): cannot be negative.`,
    "Freight amount: enter a number without $ or commas, such as 0.36.",
  ]);
  // Ruling R13: the cursor goes to the first refused box, each refused box is marked, and the
  // banner stays on screen with the page scrolled to its foot.
  await waitForFocused(weight, "the Line 1 Ship now net weight box after Save shipment listed its refusals");
  await shot("new-shipment-refused");
  await assertRefusalShown(page, redLine(page),
    [weight, form.getByLabel("Container 1 tare each", { exact: true }), page.getByLabel("Freight amount", { exact: true })],
    "New shipment's refused Save");
  assert.equal(creates.count(), 0, "Save shipment with refused boxes must send nothing");
  assert.deepEqual(await shipmentIds(), before, "refused boxes must not create a shipment");

  // 1b. Only the Freight amount refused, with Orders & containers open at Save: the refusal opens
  //     Freight & review first and puts the cursor in that box (PR 4; its plan's review focus 1).
  await openRecordTab(page, "Orders & containers");
  await weight.fill("80");
  await form.getByLabel("Container 1 tare each", { exact: true }).fill("1.5");
  await page.getByRole("button", { name: "Save shipment", exact: true }).click();
  await waitForRedLines(redLine(page), ["Freight amount: enter a number without $ or commas, such as 0.36."]);
  await page.getByRole("tab", { name: "Freight & review", selected: true }).waitFor({ state: "visible" });
  await waitForFocused(page.getByLabel("Freight amount", { exact: true }), "the Freight amount box after Save shipment named it alone");
  assert.equal(creates.count(), 0, "a refused Freight amount alone must send nothing");

  // 2. Fixed, with `.36` as the freight: it saves, and the shipment stores that freight.
  await page.getByLabel("Freight amount", { exact: true }).fill(".36");
  await page.getByRole("button", { name: "Save shipment", exact: true }).click();
  const shipment = await waitForShipmentPage(page);
  assert.equal(creates.count(), 1, "the fixed shipment must be one save");
  creates.stop();
  const stored = async () => {
    const { shipper } = await readJson(page, ctx, `/api/shippers/${shipment.id}`);
    const row = shipper.orders[0];
    return {
      freight: shipper.freightAmount, weight: row.lines[0].weight,
      tares: row.containers.map((container) => container.tareEach),
    };
  };
  assert.deepEqual(await stored(), { freight: 0.36, weight: 80, tares: [1.5, null] },
    "the shipment must store the fixed figures, and a freight of .36 as 0.36");

  // 3. The saved shipment: Save containers with two refused rows lists both in the order's panel.
  const panel = orderPanel(page, `${order.number}-1`);
  await panel.getByLabel("Container 2 tare each", { exact: true }).waitFor();
  const puts = watchRequests(page, "PUT", `/api/shippers/${shipment.id}/orders/`);
  await panel.getByLabel("Container 1 tare each", { exact: true }).fill("-1");
  await panel.getByLabel("Container 2 tare each", { exact: true }).fill("1.234");
  await panel.getByRole("button", { name: "Save containers", exact: true }).click();
  await waitForRedLines(panelMessage(panel), [
    "Container 1, Tare each (lb): cannot be negative.",
    "Container 2, Tare each (lb): use at most 2 digits after the point.",
  ]);
  await assertNeverVisible(page.locator("p.mb-3.bg-red-50"),
    "a refused grid save must show in its own panel, not in the page's banner", 300);
  await shot("saved-shipment-containers-refused");
  assert.equal(puts.count(), 0, "Save containers with refused rows must send nothing");
  puts.stop();
  assert.deepEqual((await stored()).tares, [1.5, null], "refused rows must not change what the shipment stores");
  await panel.getByRole("button", { name: "Discard changes to containers", exact: true }).click();
  await panelMessage(panel).waitFor({ state: "hidden" });
  await waitForValue(panel.getByLabel("Container 1 tare each", { exact: true }), "1.5");

  // 4. A Freight amount the rule refuses goes back to the stored figure and is named in the banner.
  await openRecordTab(page, "Header & freight"); // the saved shipment's header tab (PR 4)
  const freight = page.getByLabel("Freight amount", { exact: true });
  const banner = page.locator("p.mb-3.bg-red-50");
  const patches = watchRequests(page, "PATCH", `/api/shippers/${shipment.id}`, { exact: true });
  await waitForValue(freight, "0.36");
  await freight.fill("-1");
  await freight.press("Tab");
  await waitForRedLines(banner, ["Freight amount: cannot be negative."]);
  await waitForValue(freight, "0.36");
  await shot("saved-shipment-freight-refused");
  assert.equal(patches.count(), 0, "a refused Freight amount must send nothing");
  assert.equal((await stored()).freight, 0.36, "a refused Freight amount must not be stored");

  // 5. `.5` is a figure: it saves and is stored.
  const answered = page.waitForResponse((res) =>
    new URL(res.url()).pathname === `/api/shippers/${shipment.id}`
    && res.request().method() === "PATCH" && res.ok());
  await freight.fill(".5");
  await freight.press("Tab");
  await answered;
  assert.equal(patches.count(), 1, "a Freight amount typed as .5 must be one save");
  patches.stop();
  assert.equal((await stored()).freight, 0.5, "a Freight amount typed as .5 must be stored as 0.5");
  await waitForValue(freight, "0.5");

  // 6. The hold: a Route that is too long stays in its box, and every print waits.
  await heldRoute(page, shot, ctx, shipment.id);
}

// The title every print control of a saved shipment carries while the page holds unsaved work:
// the page's own sentence (src/lib/shipment-gates.ts), spelled out here.
const PRINTS_WAIT =
  "Save the changes first, or restore a value marked Not saved — a print archives what the server holds";

/** The hold on a saved shipment (ruling 17, PR 7a, T20). It comes in with Header & freight open
 *  and nothing unsaved, on this flow's own shipment. Every count is read after a read of the
 *  shipment through the API, issued once the screen has settled. It leaves the Route as it found
 *  it, and nothing held. */
async function heldRoute(page, shot, ctx, shipmentId) {
  const path = `/api/shippers/${shipmentId}`;
  const storedRoute = async () => (await readJson(page, ctx, path)).shipper.route;
  const routeSaved = () => page.waitForResponse((res) =>
    new URL(res.url()).pathname === path && res.request().method() === "PATCH" && res.ok());
  const before = await storedRoute();

  const route = page.getByRole("textbox", { name: "Route", exact: true });
  const notSaved = page.getByRole("alert", { name: "Route not saved", exact: true });
  const sentence = page.locator('[id="held-route"]');
  const badge = page.getByRole("tab", { name: /^Header & freight/ }).getByText("Unsaved changes", { exact: true });
  const ticket = page.getByRole("button", { name: "Print shipping ticket", exact: true });
  const bol = page.getByRole("button", { name: "Print BOL", exact: true });
  const withCerts = page.getByRole("checkbox", { name: "Also print certifications", exact: true });
  // The order panel's own ticket sits on Orders & quantities, whose panel stays mounted while
  // Header & freight is open; its title and its disabled state are read where it is. This
  // shipment holds one order, so there is one such button.
  const orderTicket = page.locator("button", { hasText: "Print this order's ticket" });
  const prints = [
    [ticket, "Print shipping ticket"], [bol, "Print BOL"], [orderTicket, "the order panel's Print this order's ticket"],
  ];
  const longRoute = "R".repeat(201);

  const patches = watchRequests(page, "PATCH", path, { exact: true });

  // --- A Route that fits is saved, so Restore has a stored value to come back to. ---
  await waitForValue(route, before);
  await route.fill("E2E-HOLD-ROUTE");
  await Promise.all([routeSaved(), route.press("Tab")]);
  await page.getByRole("status", { name: "Route saved" }).waitFor({ state: "visible" });
  assert.equal(await storedRoute(), "E2E-HOLD-ROUTE", "the Route that fits must be stored");
  assert.equal(patches.count(), 1, "a Route that fits is one PATCH");
  for (const [print, what] of prints) {
    await waitForEnabled(print, `${what}, before anything is held`);
    await waitForTitle(print, null, `${what}, before anything is held`);
  }
  await waitForEnabled(withCerts, "the certifications box, before anything is held");
  await assertNeverVisible(badge, "the Header & freight tab must not be badged before anything is held", 500);

  // --- 201 characters, and the box left: held, nothing sent, every print closed. ---
  await route.fill(longRoute);
  await route.press("Tab");
  await notSaved.waitFor({ state: "visible" });
  assert.equal((await sentence.innerText()).trim(), "Route must be at most 200 characters.");
  assert.equal(await route.getAttribute("aria-invalid"), "true", "a held box must be marked invalid");
  assert.equal(await route.getAttribute("aria-describedby"), "held-route", "a held box must name its sentence");
  await waitForValue(route, longRoute);
  for (const [print, what] of prints) {
    await waitForClosedUnder(print, PRINTS_WAIT, `${what}, while the Route is marked Not saved`);
  }
  assert.equal(await withCerts.isDisabled(), true, "the certifications box must be closed while the Route is marked Not saved");
  await waitForState(badge, "visible", "the Header & freight tab must badge a Route marked Not saved");
  await assertNeverVisible(page.getByRole("status", { name: "Route saved" }), "a held box must not read Saved", 500);
  assert.equal(await storedRoute(), "E2E-HOLD-ROUTE", "a held Route must not change what is stored");
  assert.equal(patches.count(), 1, "a Route that is too long must send nothing");
  await shot("saved-shipment-route-held-not-saved");

  // --- Restore: the stored Route back in the box, the mark and the badge gone, the prints open. ---
  await page.getByRole("button", { name: "Restore Route", exact: true }).click();
  await waitForValue(route, "E2E-HOLD-ROUTE");
  await assertNeverVisible(notSaved, "Restore must clear the Not saved mark", 500);
  await assertNeverVisible(sentence, "Restore must clear the sentence under the box", 500);
  assert.equal(await route.getAttribute("aria-invalid"), null, "a restored box is no longer marked invalid");
  for (const [print, what] of prints) {
    await waitForEnabled(print, `${what}, once the Route is restored`);
    await waitForTitle(print, null, `${what}, once the Route is restored`);
  }
  await waitForEnabled(withCerts, "the certifications box, once the Route is restored");
  await assertNeverVisible(badge, "Restore must take the Header & freight tab's badge away", 500);
  assert.equal(await storedRoute(), "E2E-HOLD-ROUTE", "Restore must not change what is stored");
  assert.equal(patches.count(), 1, "Restore must send nothing");

  // --- Put the Route back as the step found it. ---
  await route.fill(before);
  await Promise.all([routeSaved(), route.press("Tab")]);
  assert.equal(await storedRoute(), before, "the hold step must leave the Route as it found it");
  assert.equal(patches.count(), 2, "putting the Route back is one more PATCH and no more");
  patches.stop();
}
