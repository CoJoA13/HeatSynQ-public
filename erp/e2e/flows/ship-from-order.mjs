// #1146 (owner rulings 2026-12-08): Ship on the order hub and on a board row. The hub's Ship lists
// the customer's other Open and Partially shipped orders, and New shipment opens with this order
// first and the ticked ones newest first, each at its full remainder, as Add order fills it; one
// voided after it was ticked stops the adding and is named as not added. The
// board's Shipped column reads the live shipments, a board row's Ship takes the same list (Cancel
// sends nothing, Enter in a box confirms), and a tab that already holds an unsaved new shipment
// adds nothing and says why, as does a handoff key whose entry is gone. A saved shipment's receipt in
// the same tab is cleared and the order added (ruling A). As admin, it keys four
// orders (voiding one) and one shipment for the shipping fixture customer and leaves them, which no
// later flow reads; the unsaved new shipment goes with the flow's own browser context.
import assert from "node:assert/strict";
import { answerModal, modalTitle, tickModal } from "../lib/modal.mjs";
import { assertNeverVisible, waitForEnabled } from "../lib/ui.mjs";
import { boardRow, createOrderViaUi, hubSection, orderPanel, waitForShipmentPage } from "../lib/orders.mjs";
import { openRecordTab } from "../lib/record-tabs.mjs";

const SHIP_WITH = "Ship with this order:";

/** The `#N` order panels on New shipment, in the order the form shows them. */
async function panelNumbers(page) {
  await openRecordTab(page, "Orders & containers");
  const links = page.locator("section h3 a").filter({ hasText: /^#\d+$/ });
  return (await links.allInnerTexts()).map((t) => Number(t.slice(1)));
}

async function waitForNewShipment(page) {
  await page.getByRole("heading", { name: "New shipment", exact: true }).waitFor({ state: "visible", timeout: 15000 });
}

export async function run(page, shot, ctx) {
  const { fixtures } = ctx;
  // --- A key whose entry is gone (another tab took it, or storage failed) adds nothing and says so. ---
  await page.goto(`${ctx.baseURL}/shipping/new?shipIntent=heatsynq:ship-intent:00000000-0000-4000-8000-000000000000`);
  await waitForNewShipment(page);
  await page.getByText("This shipment could not be started from the order. Pick the customer and add the orders here.",
    { exact: true }).waitFor({ state: "visible", timeout: 15000 });
  // `router.replace` drops the key asynchronously, after the sentence can already show; under the
  // nightly's `next dev` the address lagged it (2026-12-09), so wait for it rather than read it once.
  await page.waitForURL((url) => url.pathname === "/shipping/new" && url.search === "", { timeout: 15000 })
    .catch(() => assert.fail(`the key leaves the address once it is taken: ${page.url()}`));

  const order = (qty) => createOrderViaUi(page, ctx, { customerCode: fixtures.shipCustomerCode, lines: [{ partNumber: fixtures.shipPartANumber, qty }] });
  // Oldest first: the list and the panels go newest first.
  const older = await order(6);
  const newer = await order(7);
  // Keyed now, before the save: keying it later reloads the tab, which would take the saved
  // shipment's receipt with it.
  const pending = await order(5);
  const self = await order(10);

  // --- The hub: Ship sits in the Shipments header, open on an Open order. ---
  const shipments = await hubSection(page, "Shipments");
  const ship = shipments.getByRole("button", { name: "Ship", exact: true });
  await waitForEnabled(ship, "Ship on an Open order");
  await ship.click();
  assert.equal(await modalTitle(page), SHIP_WITH, "the hub's Ship asks which other orders go with it");
  const listed = await tickModal(page, [`#${older.number}`, `#${newer.number}`]);
  assert.ok(!listed.some((l) => l.startsWith(`#${self.number}`)), "the list leaves out the order being shipped");
  assert.ok(listed.indexOf(`#${newer.number}`) < listed.indexOf(`#${older.number}`), "the list goes newest first");
  await shot("ship-tick-list");
  // While the list is open, the older ticked order is voided elsewhere: it changed since it was picked.
  const voided = await ctx.apiMutate(page, `${ctx.baseURL}/api/orders/${older.id}`, {
    method: "DELETE", data: { reason: "E2E ship-from-order: an order that changed after it was ticked." } });
  assert.ok(voided.ok(), `voiding order #${older.number} answered ${voided.status()}`);
  await answerModal(page);

  // --- New shipment: this order first, then the ticked ones newest first. ---
  // Not the heading: the voided order's failed read turns the form unavailable, which draws its notices
  // alone, and on a fast server that happens before the heading is ever seen. The bare address is
  // unambiguous: the hub's and the `?shipIntent=` one before it do not match.
  await page.waitForURL((url) => url.pathname === "/shipping/new" && !url.search.includes("shipIntent"), { timeout: 15000 });
  // A voided order's read fails, which stops the adding (the ruling's "unavailable"): the form names
  // it as not reached, and comes back with the orders added before it once access is checked again.
  await page.getByText(`Order #${older.number} was not added. Add it with Add order once the form is back.`,
    { exact: true }).waitFor({ state: "visible", timeout: 15000 });
  await page.getByRole("button", { name: "Check access and saved record again", exact: true }).click();
  const expected = [self.number, newer.number];
  await page.waitForFunction((n) => document.querySelectorAll("section h3 a").length >= n, expected.length, { timeout: 15000 });
  assert.deepEqual(await panelNumbers(page), expected, "the panels are this order, then the ticked one still open");
  // This order ships short, so the board shows it Partially shipped; the others ship whole.
  const selfPanel = orderPanel(page, `#${self.number}`);
  await selfPanel.getByLabel("Line 1 ship-now quantity", { exact: true }).fill("4");
  await selfPanel.getByLabel("Line 1 ship-now weight", { exact: true }).fill("40");
  await shot("ship-seeded-form");
  await page.getByRole("button", { name: "Save shipment", exact: true }).click();
  await waitForShipmentPage(page);

  // --- The board: Shipped reads "4 of 10", and the row's Ship takes the same list. ---
  // Reached by the rail link, so this tab still holds the saved shipment's receipt.
  await page.getByRole("link", { name: "Orders", exact: true }).first().click();
  const row = await boardRow(page, self.number);
  await row.waitFor({ state: "visible", timeout: 15000 });
  const headers = (await page.locator("table thead th").allInnerTexts()).map((t) => t.replace(/[▲▼]/g, "").trim());
  const shippedAt = headers.indexOf("Shipped");
  assert.equal(shippedAt, headers.indexOf("Qty") + 1, "Shipped follows Qty");
  assert.equal((await row.locator("td").nth(shippedAt).innerText()).trim(), "4 of 10", "Shipped counts the live shipment");
  const rowShip = row.getByRole("button", { name: `Ship order #${self.number}`, exact: true });
  await rowShip.click();
  assert.equal(await modalTitle(page), SHIP_WITH, "a board row's Ship asks the same question");
  await answerModal(page, { confirm: false });
  assert.equal(new URL(page.url()).pathname, "/", "Cancel sends nothing and stays on the board");
  await rowShip.click();
  const dialog = page.locator("dialog[open]");
  await dialog.getByRole("checkbox").first().waitFor({ state: "visible" });
  await dialog.getByRole("checkbox").first().press("Enter");
  await waitForNewShipment(page);
  // Ruling A (2026-12-08): the form clears the bare receipt itself and seeds, with no sentence.
  await page.waitForFunction(() => document.querySelectorAll("section h3 a").length >= 1, null, { timeout: 15000 });
  assert.deepEqual(await panelNumbers(page), [self.number], "Enter with nothing ticked ships this order alone, past the receipt");
  await assertNeverVisible(page.getByText(/this tab already holds a new shipment/), "no held-draft line over a bare receipt");

  // --- A tab that holds an unsaved new shipment adds nothing and says why. ---
  const leave = (dialogEvent) => { void dialogEvent.accept(); };
  page.on("dialog", leave);
  try {
    await page.getByRole("link", { name: "Orders", exact: true }).first().click();
    await (await boardRow(page, pending.number)).waitFor({ state: "visible", timeout: 15000 });
  } finally {
    page.off("dialog", leave);
  }
  await (await boardRow(page, pending.number)).getByRole("button", { name: `Ship order #${pending.number}`, exact: true }).click();
  await waitForNewShipment(page);
  await page.getByText(`Order #${pending.number} was not added: this tab already holds a new shipment you have not saved. `
    + "Restore it or discard it, then press Ship on the order again.", { exact: true }).waitFor({ state: "visible", timeout: 15000 });
  await shot("ship-retained-draft");
}
