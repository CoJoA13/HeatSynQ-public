import { describe, expect, it } from "vitest";
import { createDraftStore } from "../src/lib/draft-store";
import { newShipmentBaselineFrom, newShipmentDraftFrom, newShipmentRecoveryAdapter, readNewShipmentAccess, runNewShipmentAddOrder, runNewShipmentCustomer,
  runNewShipmentRead, runNewShipmentSave, type NewShipmentReadRequirements, type NewShipmentSource } from "../src/lib/new-shipment-recovery";
import { clearShipReceipt, seedShipment, shipIntentAction } from "../src/lib/ship-launch";

// #1146 ruling 1h: before it shows the list, Ship asks the tab's draft store whether it holds a new
// shipment the user has not saved, by the form's path (`labelsForPath("/shipping/new")`), while the
// page in front is the order hub or the board, not the form. These are that question asked of the
// real store with the form's real adapter, the form unmounted. The last case settles the open point
// on the receipt: a saved shipment's receipt outlives the save and the form's leaving, and the
// path question does not see it, so the form must meet it itself.

const PATH = "/shipping/new";
function source(): NewShipmentSource {
  return { permissions: ["shipping.create", "shipping.view", "customers.view", "orders.view"],
    customer: { id: "customer", code: "C", name: "Customer", creditHold: false }, addresses: [], carriers: [],
    orders: [{ id: "order", customerId: "customer", orderNumber: 42, poNumber: "PO", customerJobNo: "JOB", status: "OPEN", voided: false,
      lines: [{ id: "line", position: 1, qty: 10, weight: 20, part: { partNumber: "P", name: "Part" } }],
      containers: [], serials: [], orderLineShippedToDate: [{ orderLineId: "line", shippedToDateQty: 0, shippedToDateWeight: 0 }] }] };
}
const seed = { clientRequestId: "3f6a1b2c-1111-4d22-8e33-9f0a1b2c3d4e", defaultShipDate: "2026-09-12", defaultFreightTerms: "PREPAID" as const };

function openForm() {
  const store = createDraftStore();
  const owner = store.acceptIdentity(store.beginIdentityCheck(), "user")!;
  const bind = () => store.bind({ owner, record: { kind: "new-shipment", id: "new" }, editor: newShipmentRecoveryAdapter.kind },
    { label: "New shipment", href: PATH }, newShipmentRecoveryAdapter);
  const binding = bind();
  const detach = binding.attach("the-form");
  const readId = binding.beginRead();
  expect(binding.acceptRead({ kind: "authorized", readId, baseline: newShipmentBaselineFrom(source()), editable: true },
    { ...newShipmentDraftFrom(seed), customerId: "customer" })).toBe(true);
  return { store, binding, detach, bind };
}

describe("the hub's question to the draft store (#1146, 1h)", () => {
  it("answers for the form's path with a typed draft, the form unmounted", () => {
    const h = openForm();
    h.binding.change((d) => ({ ...d, comments: "typed" }));
    h.detach();
    expect(h.store.labelsForPath(PATH)).toEqual(["New shipment"]);
  });

  it("answers nothing for a form left untouched", () => {
    const h = openForm();
    h.detach();
    expect(h.store.labelsForPath(PATH)).toEqual([]);
  });

  it("does not see a saved shipment's receipt, which outlives the save and the form's leaving", async () => {
    const h = openForm();
    h.binding.change((d) => ({ ...d, selected: [{ orderId: "order", lines: [
      { key: "k", isNew: true, orderLineId: "line", qty: "2", weight: "4.00", lineComplete: "false" }], containers: [], serials: [] }] }));
    await runNewShipmentSave({ binding: h.binding, requestId: "3f6a1b2c-1111-4d22-8e33-9f0a1b2c3d4f",
      write: async () => ({ shipper: { id: "s1", shipperNumber: 77 }, warnings: [] }), persisted: () => {} });
    expect(h.binding.getSnapshot().completed).toEqual({ id: "s1", shipperNumber: 77, warnings: [] });
    h.detach();
    expect(h.store.labelsForPath(PATH)).toEqual([]);
    // The form, mounted again in the same tab, binds the same editor and finds the receipt.
    const again = h.bind();
    expect(again).toBe(h.binding);
    again.attach("the-form-again");
    // Its first read asks for the saved shipment by id (`readNewShipmentAccess`'s receipt branch),
    // and the read's answer shows the receipt.
    expect(again.readRequirements(again.beginRead())?.createdId).toBe("s1");
  });
});

// Owner ruling A (2026-12-08): Ship clears a bare receipt itself, through `dismissCompleted`, then
// picks the customer and adds the orders; a receipt that still holds later unsaved input counts as an
// unsaved copy and keeps the held-draft line. Each case below runs the form's own steps against the
// real store and the real read (`readNewShipmentAccess` over a stub of the API's answers).
describe("Ship after a save in the same tab (#1146, ruling A)", () => {
  const api = async (path: string): Promise<unknown> => {
    const s = source();
    if (path === "/api/shippers/s1") return { shipper: { id: "s1", shipperNumber: 77 } };
    if (path === "/api/customers/customer") return s.customer;
    if (path === "/api/customers/customer/addresses") return [];
    if (path === "/api/picklists/carrier") return [];
    if (path === "/api/orders/order") return s.orders[0];
    throw new Error(`unexpected read ${path}`);
  };
  const read = (q: NewShipmentReadRequirements) => readNewShipmentAccess(q, source().permissions, api);
  const authorized = () => true;
  const formRead = (binding: ReturnType<typeof openForm>["binding"]) =>
    runNewShipmentRead({ binding, read, authorized, initialize: () => newShipmentDraftFrom(seed) });
  // The form's decision, as NewShipment's Ship effect takes it from the view and the store.
  const decide = (h: ReturnType<typeof openForm>) => {
    const view = h.binding.getSnapshot();
    return shipIntentAction({ mode: view.mode, retainedLabels: h.store.labelsForPath(PATH).length,
      laterCopy: view.reference !== undefined || view.current !== undefined });
  };
  async function saveThenReturn(typedDuringSave: boolean) {
    const h = await saveAndReopen(typedDuringSave);
    await formRead(h.binding);
    expect(h.binding.getSnapshot().mode).toBe("completed");
    return h;
  }
  async function saveAndReopen(typedDuringSave: boolean) {
    const h = openForm();
    h.binding.change((d) => ({ ...d, selected: [{ orderId: "order", lines: [
      { key: "k", isNew: true, orderLineId: "line", qty: "2", weight: "4.00", lineComplete: "false" }], containers: [], serials: [] }] }));
    let answer!: () => void;
    const landed = new Promise<void>((resolve) => { answer = resolve; });
    const saved = runNewShipmentSave({ binding: h.binding, requestId: "3f6a1b2c-1111-4d22-8e33-9f0a1b2c3d50",
      write: async () => { await landed; return { shipper: { id: "s1", shipperNumber: 77 }, warnings: [] }; }, persisted: () => {} });
    await Promise.resolve();
    if (typedDuringSave) h.binding.change((d) => ({ ...d, comments: "typed while it saved" }));
    answer(); await saved;
    h.detach();
    // Ship opens the form again in this tab; its first read asks for the receipt.
    h.bind().attach("the-form-again");
    return h;
  }

  // Mutation: make clearShipReceipt answer true without calling dismissCompleted, and the read
  // after it finds the receipt again (mode "completed"), so no customer is picked.
  it("clears a bare receipt, reads the form again and picks the customer", async () => {
    const h = await saveThenReturn(false);
    expect(h.binding.getSnapshot().reference).toBeUndefined();
    expect(decide(h)).toBe("clear-receipt");
    expect(clearShipReceipt(h.binding)).toBe(true);
    await formRead(h.binding);
    const view = h.binding.getSnapshot();
    expect(view.mode).toBe("editing");
    expect(view.completed).toBeUndefined();
    expect(decide(h)).toBe("seed");
    expect(await runNewShipmentCustomer({ binding: h.binding, customerId: "customer", read, authorized })).toBe(true);
    expect(h.binding.getSnapshot().current?.data.customerId).toBe("customer");
  });

  // Mutation: drop both `laterCopy` and `retainedLabels` from shipIntentAction's receipt clause, and
  // this receipt is cleared (each alone is red in tests/ship-launch.test.ts).
  it("keeps a receipt that holds later unsaved input, which is an unsaved copy", async () => {
    const h = await saveThenReturn(true);
    expect(h.binding.getSnapshot().reference?.data.comments).toBe("typed while it saved");
    // The store lists that copy by the form's path, so the hub's own question (1h) gives the held-draft
    // line before the list opens; the form's `laterCopy` is its answer from the view alone.
    expect(h.store.labelsForPath(PATH)).toEqual(["New shipment"]);
    expect(decide(h)).toBe("retained");
    expect(h.binding.getSnapshot().completed).toEqual({ id: "s1", shipperNumber: 77, warnings: [] });
  });
});

// Owner ruling of 2026-12-08 on Codex's finding: a user with Ship's three permissions but no Shipping
// view cannot read the kept receipt (`GET /api/shippers/:id`), so the form's read is refused it, the
// view has no stamp to dismiss by, and Ship added nothing in that tab until a reload. Now the form
// drops a receipt refused for that reason, as Dismiss would, and reads a fresh form; nothing of the
// saved shipment shows. A refusal for any other reason keeps the receipt.
describe("a receipt the user may not read (#1146, no Shipping view)", () => {
  const ship = ["shipping.create", "customers.view", "orders.view"];
  const api = (shipper: unknown) => async (path: string): Promise<unknown> => {
    const s = source();
    if (path === "/api/shippers/s1") return shipper;
    if (path === "/api/customers/customer") return s.customer;
    if (path === "/api/customers/customer/addresses") return [];
    if (path === "/api/picklists/carrier") return [];
    if (path === "/api/orders/order") return s.orders[0];
    throw new Error(`unexpected read ${path}`);
  };
  const reader = (permissions: string[], shipper: unknown = { shipper: { id: "s1", shipperNumber: 77 } }) =>
    (q: NewShipmentReadRequirements) => readNewShipmentAccess(q, permissions, api(shipper));
  const authorized = () => true;
  async function savedAndReopened() {
    const h = openForm();
    h.binding.change((d) => ({ ...d, selected: [{ orderId: "order", lines: [
      { key: "k", isNew: true, orderLineId: "line", qty: "2", weight: "4.00", lineComplete: "false" }], containers: [], serials: [] }] }));
    await runNewShipmentSave({ binding: h.binding, requestId: "3f6a1b2c-1111-4d22-8e33-9f0a1b2c3d51",
      write: async () => ({ shipper: { id: "s1", shipperNumber: 77 }, warnings: [] }), persisted: () => {} });
    h.detach();
    h.bind().attach("the-form-again");
    return h;
  }

  // Mutation: drop the `dismissUnreadReceipt` call from runNewShipmentRead (or the read's
  // `receiptHidden` mark), and the form lands unavailable with the receipt kept, so nothing is added.
  it("drops the receipt, reads a fresh form, and Ship adds the orders", async () => {
    const h = await savedAndReopened();
    const read = reader(ship);
    await runNewShipmentRead({ binding: h.binding, read, authorized, initialize: () => newShipmentDraftFrom(seed) });
    const view = h.binding.getSnapshot();
    expect(view.mode).toBe("editing");
    expect(view.completed).toBeUndefined();
    expect(shipIntentAction({ mode: view.mode, retainedLabels: h.store.labelsForPath(PATH).length,
      laterCopy: view.reference !== undefined || view.current !== undefined })).toBe("seed");
    const report = await seedShipment([{ id: "order", orderNumber: 42 }], {
      pickCustomer: () => runNewShipmentCustomer({ binding: h.binding, customerId: "customer", read, authorized }),
      addOrder: (orderId) => runNewShipmentAddOrder({ binding: h.binding, orderId, read, authorized, newKey: () => "new-key" }),
    });
    expect(report).toEqual({ added: 1, refused: [], notReached: [] });
    expect(h.binding.getSnapshot().current?.data.selected.map((o) => o.orderId)).toEqual(["order"]);
  });

  // Mutation: drop `result.receiptHidden &&` from runNewShipmentRead's drop, and a deleted
  // shipment's receipt is dropped too.
  it("keeps the receipt when the read is refused for any other reason", async () => {
    const h = await savedAndReopened();
    await runNewShipmentRead({ binding: h.binding, read: reader([...ship, "shipping.view"], { shipper: { id: "s1", shipperNumber: 77, deletedAt: "2026-12-08" } }),
      authorized, initialize: () => newShipmentDraftFrom(seed) });
    expect(h.binding.getSnapshot().mode).toBe("unavailable");
    // The next read still asks for the saved shipment: the receipt is kept.
    expect(h.binding.readRequirements(h.binding.beginRead())?.createdId).toBe("s1");
  });

  // The store's own guards. Mutation: drop the requirements check, and a read whose requirements
  // were not taken drops the receipt; drop the read-id checks together with the preparation's id check
  // (each alone is covered by the other, as in readRequirements), and an earlier read drops it.
  it("drops a receipt only for the read whose requirements were taken with it", async () => {
    const h = await savedAndReopened();
    const first = h.binding.beginRead();
    expect(h.binding.dismissUnreadReceipt(first)).toBe(false);
    expect(h.binding.readRequirements(first)?.createdId).toBe("s1");
    const second = h.binding.beginRead();
    expect(h.binding.readRequirements(second)?.createdId).toBe("s1");
    expect(h.binding.dismissUnreadReceipt(first)).toBe(false);
    expect(h.binding.readRequirements(h.binding.beginRead())?.createdId).toBe("s1");
  });
});
