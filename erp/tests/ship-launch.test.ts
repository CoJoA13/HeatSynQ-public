import { describe, expect, it } from "vitest";
import {
  LOADING_ORDERS, LOST_SHIP_INTENT, notReachedSentence, otherOrdersUnreadSentence, pickedShipOrders, refusedOnArrivalSentence,
  retainedDraftSentence, runShipLaunch, seedShipment, shipIntentAction, stepShipIntent, shipGate, shipIntentHref, shipPermissionGate, shipPickOptions, shipsFromBoard,
  storeShipIntent, takeShipIntent, type ShipIntent,
} from "@/lib/ship-launch";

// #1146 (owner rulings 2026-12-08, rounds 1 and 2): Ship on the order hub and on a board row, the
// "Ship with this order:" list, the handoff to New shipment and what the form says when an order
// does not arrive. Each guard below names the mutation that reds it.

const ALL = ["shipping.create", "customers.view", "orders.view"];
const THREE = "Requires the Shipping create, Customers view and Orders view permissions.";
const order = (status: string, voided = false) => ({ orderNumber: 1042, status, voided }) as const;

describe("Ship's permission gate (Q3-a)", () => {
  it("is closed, titled Loading…, while the permission read is out", () => {
    expect(shipPermissionGate(undefined)).toMatchObject({ allowed: false, disabled: true, title: "Loading…" });
  });
  it("is closed, titled as a failed read, after the read failed", () => {
    expect(shipPermissionGate({ failedRead: "boom" })).toMatchObject({ allowed: false, disabled: true, title: "Your permissions could not be loaded." });
  });
  // Mutation: check one key alone (any of the three) and its missing case stays open.
  it.each(ALL)("is closed, naming all three, without %s", (missing) => {
    expect(shipPermissionGate(ALL.filter((k) => k !== missing))).toEqual({ allowed: false, disabled: true, title: THREE });
  });
  it("is open with all three", () => {
    expect(shipPermissionGate(ALL)).toEqual({ allowed: true, disabled: false, title: undefined });
  });
});

describe("Ship's gate on an order (Q3-b, c, d, e)", () => {
  it("is open on an Open and on a Partially shipped order", () => {
    expect(shipGate(ALL, order("OPEN")).allowed).toBe(true);
    expect(shipGate(ALL, order("PARTIAL_SHIPPED")).allowed).toBe(true);
  });
  it("names a voided order with the server's sentence, whatever its status", () => {
    expect(shipGate(ALL, order("OPEN", true))).toEqual({ allowed: false, disabled: true, title: "Order #1042 has been voided" });
  });
  it.each([
    ["SHIPPED", "Order #1042 has shipped complete; there is nothing left to ship."],
    ["INVOICED", "Order #1042 has been invoiced; there is nothing left to ship."],
    ["REOPENED", "Order #1042 is reopened, and a reopened order cannot be added to a shipment."],
  ])("is closed on %s with its sentence", (status, title) => {
    expect(shipGate(ALL, order(status))).toEqual({ allowed: false, disabled: true, title });
  });
  it("says the permission first", () => {
    expect(shipGate(ALL.slice(1), order("SHIPPED")).title).toBe(THREE);
    expect(shipGate(undefined, order("OPEN", true)).title).toBe("Loading…");
  });
  it("draws on a board row only for an Open or Partially shipped order that is not voided", () => {
    expect(shipsFromBoard({ status: "OPEN", voided: false })).toBe(true);
    expect(shipsFromBoard({ status: "PARTIAL_SHIPPED", voided: false })).toBe(true);
    expect(shipsFromBoard({ status: "OPEN", voided: true })).toBe(false);
    for (const status of ["SHIPPED", "INVOICED", "REOPENED"]) expect(shipsFromBoard({ status, voided: false })).toBe(false);
  });
});

describe("the list's options and the picked orders (1b, 1f)", () => {
  const rows = [
    { id: "c", orderNumber: 1003, poNumber: "PO-3" },
    { id: "this", orderNumber: 1002, poNumber: "" },
    { id: "a", orderNumber: 1001, poNumber: "" },
  ];
  it("lists the customer's other orders in the read's order, as Add order labels them", () => {
    expect(shipPickOptions(rows, "this")).toEqual([{ value: "c", label: "#1003 · PO PO-3" }, { value: "a", label: "#1001" }]);
  });
  // Mutation: keep the ticks' own order and the second case reds.
  it("puts this order first, then the ticked ones in the list's order", () => {
    const self = { id: "this", orderNumber: 1002 };
    expect(pickedShipOrders(self, rows, [])).toEqual([self]);
    expect(pickedShipOrders(self, rows, ["a", "c"])).toEqual([self, { id: "c", orderNumber: 1003 }, { id: "a", orderNumber: 1001 }]);
  });
  it("says what the button reads while the read is out, and the failed read's sentence", () => {
    expect(LOADING_ORDERS).toBe("Loading orders…");
    expect(otherOrdersUnreadSentence("Network down")).toBe("The customer's other orders could not be loaded: Network down");
  });
});

describe("the handoff (1f)", () => {
  function memoryStorage(): Storage {
    const map = new Map<string, string>();
    return { get length() { return map.size; }, clear: () => map.clear(), key: (i) => [...map.keys()][i] ?? null,
      getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); } };
  }
  const intent: ShipIntent = { version: 1, customerId: "cust", orders: [{ id: "o1", orderNumber: 1001 }, { id: "o2", orderNumber: 1002 }] };

  it("is taken once: a second take finds nothing", () => {
    const storage = memoryStorage();
    const key = storeShipIntent(storage, intent);
    expect(shipIntentHref(key)).toBe(`/shipping/new?shipIntent=${encodeURIComponent(key)}`);
    expect(takeShipIntent(storage, key)).toEqual(intent);
    // Mutation: drop the removeItem and this reds.
    expect(takeShipIntent(storage, key)).toBeNull();
    expect(storage.length).toBe(0);
  });
  it("reads no key of another feature's", () => {
    const storage = memoryStorage();
    storage.setItem("heatsynq:order-print:x", JSON.stringify(intent));
    expect(takeShipIntent(storage, "heatsynq:order-print:x")).toBeNull();
    expect(storage.getItem("heatsynq:order-print:x")).not.toBeNull();
  });
  it("takes a malformed entry as lost, and still removes it", () => {
    const storage = memoryStorage();
    const key = storeShipIntent(storage, intent);
    storage.setItem(key, "{\"version\":1}");
    expect(takeShipIntent(storage, key)).toBeNull();
    expect(storage.getItem(key)).toBeNull();
  });
  it("refuses to store an intent with no order", () => {
    expect(() => storeShipIntent(memoryStorage(), { ...intent, orders: [] })).toThrow(/order/);
  });
  it("words a lost key", () => {
    expect(LOST_SHIP_INTENT).toBe("This shipment could not be started from the order. Pick the customer and add the orders here.");
  });
});

describe("the form's sentences (1g, 1h)", () => {
  it("names one refused order, or several", () => {
    expect(refusedOnArrivalSentence([1042], false))
      .toBe("Order #1042 could not be added: it has shipped or changed since you picked it. The other orders were added.");
    expect(refusedOnArrivalSentence([1042, 1043], false))
      .toBe("Orders #1042 and #1043 could not be added: they have shipped or changed since you picked them. The other orders were added.");
    expect(refusedOnArrivalSentence([1, 2, 3], true))
      .toBe("Orders #1, #2 and #3 could not be added: they have shipped or changed since you picked them. No order was added.");
  });
  it("names the orders not reached", () => {
    expect(notReachedSentence([7])).toBe("Order #7 was not added. Add it with Add order once the form is back.");
    expect(notReachedSentence([7, 8])).toBe("Orders #7 and #8 were not added. Add them with Add order once the form is back.");
  });
  it("names the orders a retained draft kept out", () => {
    expect(retainedDraftSentence([7])).toBe("Order #7 was not added: this tab already holds a new shipment you have not saved. Restore it or discard it, then press Ship on the order again.");
    expect(retainedDraftSentence([7, 8])).toBe("Orders #7 and #8 were not added: this tab already holds a new shipment you have not saved. Restore it or discard it, then press Ship on the order again.");
  });
});

describe("seeding (1f, 1g)", () => {
  const orders = [{ id: "a", orderNumber: 1 }, { id: "b", orderNumber: 2 }, { id: "c", orderNumber: 3 }];
  const run = async (outcomes: Record<string, string>, customer = true) => {
    const calls: string[] = [];
    const report = await seedShipment(orders, {
      pickCustomer: async () => { calls.push("customer"); return customer; },
      addOrder: async (id) => { calls.push(id); return outcomes[id] as never; },
    });
    return { calls, report };
  };
  it("picks the customer, then adds each order one after another", async () => {
    const { calls, report } = await run({ a: "added", b: "added", c: "added" });
    expect(calls).toEqual(["customer", "a", "b", "c"]);
    expect(report).toEqual({ added: 3, refused: [], notReached: [] });
  });
  // Mutation: stop on "shipped"/"changed" and c is never asked.
  it("leaves a shipped or changed order off and goes on", async () => {
    const { calls, report } = await run({ a: "shipped", b: "added", c: "changed" });
    expect(calls).toEqual(["customer", "a", "b", "c"]);
    expect(report).toEqual({ added: 1, refused: [1, 3], notReached: [] });
  });
  // Mutation: go on after "unavailable" and c is asked.
  it.each(["unavailable", "stale"])("stops on %s, and names the orders not reached", async (stop) => {
    const { calls, report } = await run({ a: "added", b: stop, c: "added" });
    expect(calls).toEqual(["customer", "a", "b"]);
    expect(report).toEqual({ added: 1, refused: [], notReached: [2, 3] });
  });
  it("adds nothing when the customer could not be picked", async () => {
    const { calls, report } = await run({}, false);
    expect(calls).toEqual(["customer"]);
    expect(report).toEqual({ added: 0, refused: [], notReached: [1, 2, 3] });
  });
});

describe("Ship's launch (1c, 1e, 1f, 1h, Q1-d)", () => {
  type Call = string;
  function memory(): Storage {
    const map = new Map<string, string>();
    return { get length() { return map.size; }, clear: () => map.clear(), key: (i) => [...map.keys()][i] ?? null,
      getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); } };
  }
  const self = { id: "this", orderNumber: 1002 };
  const others = [{ id: "c", orderNumber: 1003, poNumber: "PO-3" }, { id: "this", orderNumber: 1002, poNumber: "" }, { id: "a", orderNumber: 1001, poNumber: "" }];
  function launch(over: Partial<Parameters<typeof runShipLaunch>[0]> = {}) {
    const calls: Call[] = []; const storage = memory(); const went: string[] = [];
    const run = runShipLaunch({
      self, customerId: "cust",
      retainedDraft: () => false,
      readOthers: async () => { calls.push("read"); return others; },
      reading: (on) => calls.push(on ? "reading" : "read done"),
      pick: async (options) => { calls.push(`pick ${options.map((o) => o.value).join(",")}`); return ["a"]; },
      shipThisOnly: async (sentence) => { calls.push(sentence); return true; },
      leave: async () => { calls.push("leave"); return true; },
      isCurrent: () => true, storage: () => storage, go: (href) => { went.push(href); },
      ...over,
    });
    const taken = () => {
      expect(went).toHaveLength(1);
      return takeShipIntent(storage, decodeURIComponent(went[0].split("shipIntent=")[1]));
    };
    return { run, calls, went, taken };
  }

  it("reads, lists the other orders, asks to leave, then opens the form with this order and the ticked one", async () => {
    const h = launch(); await h.run;
    expect(h.calls).toEqual(["reading", "read", "read done", "pick c,a", "leave"]);
    expect(h.taken()).toEqual({ version: 1, customerId: "cust", orders: [self, { id: "a", orderNumber: 1001 }] });
  });
  it("goes straight to the form with this order alone when the customer has no other", async () => {
    const h = launch({ readOthers: async () => [{ id: "this", orderNumber: 1002, poNumber: "" }] }); await h.run;
    expect(h.calls).toEqual(["reading", "read done", "leave"]);
    expect(h.taken()?.orders).toEqual([self]);
  });
  // Mutation: read even with a retained draft and "reading" appears.
  it("asks nothing and reads nothing over a retained draft: the form says why the order was not added", async () => {
    const h = launch({ retainedDraft: () => true }); await h.run;
    expect(h.calls).toEqual(["leave"]);
    expect(h.taken()?.orders).toEqual([self]);
  });
  it("offers this order alone after a failed read, and goes nowhere on Cancel", async () => {
    const failed = launch({ readOthers: async () => { throw new Error("Network down"); } }); await failed.run;
    expect(failed.calls).toEqual(["reading", "read done", "The customer's other orders could not be loaded: Network down", "leave"]);
    expect(failed.taken()?.orders).toEqual([self]);
    const cancelled = launch({ readOthers: async () => { throw new Error("x"); }, shipThisOnly: async () => false }); await cancelled.run;
    expect(cancelled.went).toEqual([]);
  });
  it("goes nowhere when the list is cancelled, or the leave prompt is", async () => {
    const list = launch({ pick: async () => null }); await list.run;
    expect(list.calls).not.toContain("leave"); expect(list.went).toEqual([]);
    const leave = launch({ leave: async () => false }); await leave.run;
    expect(leave.went).toEqual([]);
  });
  // Mutation: drop any one isCurrent check and its case goes on to the form.
  it("goes nowhere once the page that pressed Ship has gone", async () => {
    // The page is gone right after the named step, and only then: each check is reached alone.
    for (const [step, over] of [
      ["read", {}],
      ["pick c,a", {}],
      ["The customer's other orders could not be loaded: x", { readOthers: async () => { throw new Error("x"); } }],
      ["leave", {}],
    ] as const) {
      const calls: string[] = [];
      const h = launch({ ...over, isCurrent: () => calls.at(-1) !== step,
        readOthers: async () => { calls.push("read"); if ("readOthers" in over) return over.readOthers(); return others; },
        pick: async (options) => { calls.push(`pick ${options.map((o) => o.value).join(",")}`); return ["a"]; },
        shipThisOnly: async (sentence) => { calls.push(sentence); return true; },
        leave: async () => { calls.push("leave"); return true; } });
      await h.run;
      expect(h.went, step).toEqual([]);
      expect(calls.at(-1), step).toBe(step);
    }
  });
  it("opens the form on a key with no entry when the entry cannot be stored", async () => {
    const h = launch({ storage: () => { throw new Error("blocked"); } }); await h.run;
    expect(h.went[0]).toMatch(/^\/shipping\/new\?shipIntent=heatsynq%3Aship-intent%3A/);
  });
});

describe("the form's side of the handoff (1f, 1h)", () => {
  // Mutation: decide before permissions or before the form's read and the wait cases take.
  it("waits for permissions and the form's first read, then takes once", () => {
    const fresh = { handled: false };
    expect(stepShipIntent(fresh, { requested: false, permissionsReady: true, formRead: true }).decision).toBe("idle");
    expect(stepShipIntent(fresh, { requested: true, permissionsReady: false, formRead: true }).decision).toBe("wait");
    expect(stepShipIntent(fresh, { requested: true, permissionsReady: true, formRead: false }).decision).toBe("wait");
    const taken = stepShipIntent(fresh, { requested: true, permissionsReady: true, formRead: true });
    expect(taken.decision).toBe("take");
    expect(stepShipIntent(taken.state, { requested: true, permissionsReady: true, formRead: true }).decision).toBe("idle");
  });
  const form = (mode: string, retainedLabels = 0, laterCopy = false) => ({ mode, retainedLabels, laterCopy });
  it("seeds only a fresh form", () => {
    expect(shipIntentAction(form("editing"))).toBe("seed");
  });
  // Mutation: drop any one condition and its case seeds (or, for the receipt, clears).
  it("leaves a form the tab already holds untouched", () => {
    expect(shipIntentAction(form("editing", 1))).toBe("retained");
    for (const mode of ["offer", "conflict", "blocked-two-copies", "pending", "unknown"]) {
      expect(shipIntentAction(form(mode)), mode).toBe("retained");
    }
    // Ruling A: a receipt that still holds later unsaved input is an unsaved copy.
    expect(shipIntentAction(form("completed", 0, true))).toBe("retained");
    expect(shipIntentAction(form("completed", 1))).toBe("retained");
  });
  // Ruling A (2026-12-08). Mutation: drop the "completed" clause and a bare receipt is retained.
  it("clears a bare receipt, then seeds", () => {
    expect(shipIntentAction(form("completed"))).toBe("clear-receipt");
  });
  it("names the orders as not added when the form could not be read", () => {
    expect(shipIntentAction(form("unavailable"))).toBe("unreachable");
    expect(shipIntentAction(form("error", 1))).toBe("unreachable");
  });
});
