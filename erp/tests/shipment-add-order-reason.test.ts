// The saved shipment's Add order and the Credit hold override reason (owner ruling 17 of the
// 2026-11-26 screen review; the owner's answer of 2026-11-27 on the gap PR 2 reported). The reason
// box beside Add order feeds two saves: Save lines, whose leaf already refuses a reason over the
// server's limit, and Add order, whose route took a reason of any length. The route now holds the
// same limit (tests/shipper-routes.test.ts), and the page refuses a longer reason before it sends.
//
// vitest has no DOM, so the page's own `addOrder` is lifted out of its source (helpers/lift-callback)
// and run over a hand-built environment. The reason is measured as this sender sends it, which is
// trimmed (Save lines sends the same box as typed, and is measured so). The refusal goes where this
// control's refusals already go on this page: the page banner (`setError`).
import { describe, expect, it, vi } from "vitest";
import { CREDIT_HOLD_OVERRIDE_REASON } from "@/lib/shipment-boxes";
import { textRefusal } from "@/lib/text-entry";
import { callback } from "./helpers/lift-callback";

const TOO_LONG = "Credit hold override reason must be at most 1,000 characters.";

/** One click of Add order with `creditHoldReason` in the reason box. `held` is the customer's
 *  credit hold, `allowed` whether the actor holds the override action. */
function click(creditHoldReason: string, opts: { held?: boolean; allowed?: boolean } = {}) {
  const api = vi.fn(async (_url: string, _init: { method: string; body: string }) => { void _url; void _init; return { shipper: { id: "s1" }, warnings: [] }; });
  const applyMutation = vi.fn(async (run: () => Promise<unknown>) => run());
  const setError = vi.fn(); const setAddingOrder = vi.fn(); const setAddOrderChoice = vi.fn();
  const run = callback<() => Promise<void>>("app/shipping/[id]/ShipmentDetail.tsx", "ShipmentDetail", "addOrder", {
    addOrderChoice: "order-b", id: "s1", held: opts.held ?? true, overrideGate: { allowed: opts.allowed ?? true }, creditHoldReason,
    api, applyMutation, setError, setAddingOrder, setAddOrderChoice, textRefusal, CREDIT_HOLD_OVERRIDE_REASON,
    ordersNow: { current: [] }, focusAddedRowOnceKnown: vi.fn(), newRowKey: () => null,
  });
  const sent = () => api.mock.calls.map(([url, init]) => [url, init.method, JSON.parse(init.body)]);
  return { run, api, applyMutation, setError, setAddingOrder, setAddOrderChoice, sent };
}

describe("ShipmentDetail: Add order and the credit hold override reason (ruling 17)", () => {
  it.each([
    ["1,001 characters", "r".repeat(1001)],
    ["1,001 characters inside spaces", `  ${"r".repeat(1001)}  `],
  ])("a reason of %s is refused in the page banner, nothing is sent, and the choice and the reason stay", async (_what, reason) => {
    const h = click(reason); await h.run();
    expect(h.setError.mock.calls).toEqual([[TOO_LONG]]);
    expect(h.api).not.toHaveBeenCalled();
    expect(h.applyMutation).not.toHaveBeenCalled();
    // The button never went busy, and the picked order was not cleared: the click did nothing else.
    expect(h.setAddingOrder).not.toHaveBeenCalled();
    expect(h.setAddOrderChoice).not.toHaveBeenCalled();
  });

  it("a reason of exactly 1,000 characters is sent, measured as it is sent: trimmed", async () => {
    const h = click(`  ${"r".repeat(1000)}  `); await h.run();
    expect(h.sent()).toEqual([["/api/shippers/s1/orders", "POST", { orderId: "order-b", creditHoldReason: "r".repeat(1000) }]]);
    expect(h.setError.mock.calls).toEqual([[null]]);
    expect(h.setAddOrderChoice.mock.calls).toEqual([[""]]);
    expect(h.setAddingOrder.mock.calls).toEqual([[true], [false]]);
  });

  it("a short reason is sent trimmed, as before", async () => {
    const h = click("  owner approved  "); await h.run();
    expect(h.sent()).toEqual([["/api/shippers/s1/orders", "POST", { orderId: "order-b", creditHoldReason: "owner approved" }]]);
  });

  it("a blank reason behaves as before: the add is sent with no reason, and the page refuses nothing", async () => {
    const h = click("   "); await h.run();
    expect(h.sent()).toEqual([["/api/shippers/s1/orders", "POST", { orderId: "order-b" }]]);
    expect(h.setError.mock.calls).toEqual([[null]]);
  });

  it.each([
    ["a customer not on hold", { held: false, allowed: true }],
    ["an actor without the override", { held: true, allowed: false }],
  ])("a reason that is not sent refuses nothing: %s, with a long reason left in the box", async (_what, opts) => {
    const h = click("r".repeat(1001), opts); await h.run();
    expect(h.sent()).toEqual([["/api/shippers/s1/orders", "POST", { orderId: "order-b" }]]);
    expect(h.setError.mock.calls).toEqual([[null]]);
  });
});
