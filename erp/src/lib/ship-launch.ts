// Ship (#1146, owner rulings 2026-12-08, rounds 1 and 2): starting a new shipment from an order, on
// the order hub's Shipments section and at the end of an Orders board row. Client-safe and pure:
// the gates and their titles, the "Ship with this order:" list's options, the handoff New shipment
// takes once (`?shipIntent=`), the seeding run, and the sentences the form shows when an order
// does not arrive. Nothing here sends a request; the pages own their reads.
//
// The server has no status refusal at create (Q3-c A): the Open / Partially shipped rule is the
// screens' own, the one Add order's list and `runNewShipmentAddOrder` already apply, so these titles
// state that rule rather than retype a server sentence. The voided title is the server's
// (`shippers.ts`, "Order #N has been voided").
import { z } from "zod";
import { newId } from "./client-id";
import type { OrderStatusValue } from "./order-constants";
import { PERMISSIONS_LOADING, PERMISSIONS_UNREAD, permissionsFailed, type Gate, type HeldPermissions } from "./permission-ui";
import { denialSentence } from "./permission-words";
import { addOrderOptionLabel } from "./shipment-gates";
import type { AddOrderOutcome } from "./new-shipment-recovery";
import type { Stamp } from "./draft-store";

/** What New shipment needs to read (`readSource`, new-shipment-recovery.ts): all three, or nothing. */
export const SHIP_PERMISSIONS = ["shipping.create", "customers.view", "orders.view"] as const;
/** The statuses Ship, Add order and the list offer (Q3-c, Q3-d). */
export const SHIPPABLE_STATUSES: readonly OrderStatusValue[] = ["OPEN", "PARTIAL_SHIPPED"];
/** Ship's words while the customer's other orders are read (1c), Add order's own. */
export const LOADING_ORDERS = "Loading orders…";
/** The list's title (ruled). */
export const SHIP_WITH_TITLE = "Ship with this order:";
/** The failed read's one button that ships (1c). */
export const SHIP_THIS_ORDER_ONLY = "Ship this order only";

/** Ship's permission half, and the Shipping list's New Shipment (Q3-a): closed without any of the
 *  three, titled with all three, since the form needs all three. */
export function shipPermissionGate(held: HeldPermissions): Gate {
  if (held === undefined) return { allowed: false, disabled: true, title: PERMISSIONS_LOADING, unread: { kind: "pending" } };
  if (permissionsFailed(held)) return { allowed: false, disabled: true, title: PERMISSIONS_UNREAD, unread: { kind: "failed", error: held.failedRead } };
  const allowed = SHIP_PERMISSIONS.every((key) => held.includes(key));
  return { allowed, disabled: !allowed, title: allowed ? undefined : denialSentence(SHIP_PERMISSIONS) };
}

type ShipOrder = { orderNumber: number; status: string; voided: boolean };

/** Why this order cannot be shipped, or null (Q3-b, c, d). A credit hold leaves it open (Q3-e):
 *  the form shows the hold up front. */
export function shipStatusRefusal(o: ShipOrder): string | null {
  if (o.voided) return `Order #${o.orderNumber} has been voided`;
  switch (o.status) {
    case "OPEN": case "PARTIAL_SHIPPED": return null;
    case "SHIPPED": return `Order #${o.orderNumber} has shipped complete; there is nothing left to ship.`;
    case "INVOICED": return `Order #${o.orderNumber} has been invoiced; there is nothing left to ship.`;
    default: return `Order #${o.orderNumber} is reopened, and a reopened order cannot be added to a shipment.`;
  }
}

/** The hub's Ship: the permission first (a reason the user cannot fix), then the order's state. */
export function shipGate(held: HeldPermissions, o: ShipOrder): Gate {
  const permission = shipPermissionGate(held);
  if (!permission.allowed) return permission;
  const refusal = shipStatusRefusal(o);
  return refusal === null ? permission : { allowed: false, disabled: true, title: refusal };
}

/** Whether a board row draws Ship at all (ruling 2): its other rows leave the cell empty. */
export function shipsFromBoard(row: { status: string; voided: boolean }): boolean {
  return !row.voided && (SHIPPABLE_STATUSES as readonly string[]).includes(row.status);
}

type ListedOrder = { id: string; orderNumber: number; poNumber: string | null };

/** The list's tick boxes: the customer's other orders in the read's order (newest first), as Add
 *  order labels them (1b A). */
export function shipPickOptions(rows: readonly ListedOrder[], currentId: string): { value: string; label: string }[] {
  return rows.filter((r) => r.id !== currentId).map((r) => ({ value: r.id, label: addOrderOptionLabel(r) }));
}

export type PickedOrder = { id: string; orderNumber: number };

/** The orders the form adds, in panel order (1f A): this order, then the ticked ones in the list's
 *  order, whatever order they were ticked in. */
export function pickedShipOrders(self: PickedOrder, rows: readonly ListedOrder[], ticked: readonly string[]): PickedOrder[] {
  const picked = new Set(ticked);
  return [self, ...rows.filter((r) => r.id !== self.id && picked.has(r.id)).map((r) => ({ id: r.id, orderNumber: r.orderNumber }))];
}

export function otherOrdersUnreadSentence(error: string): string {
  return `The customer's other orders could not be loaded: ${error}`;
}

// ---- The handoff (1f A): the `?printIntent=` precedent (order-print-intent.ts) ----

export type ShipIntent = { version: 1; customerId: string; orders: PickedOrder[] };

const intentSchema = z.object({
  version: z.literal(1), customerId: z.string().min(1).max(200),
  orders: z.array(z.object({ id: z.string().min(1).max(200), orderNumber: z.number().int().positive() }).strict()).min(1, "A shipment from an order needs an order").max(500),
}).strict();
const PREFIX = "heatsynq:ship-intent:";
const KEY = /^heatsynq:ship-intent:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Writes the picked orders and the customer under a fresh key; the hub then opens `shipIntentHref`. */
export function storeShipIntent(storage: Storage, intent: ShipIntent): string {
  const raw = JSON.stringify(intentSchema.parse(intent));
  const key = PREFIX + newId();
  storage.setItem(key, raw);
  return key;
}

export function shipIntentHref(key: string): string {
  return `/shipping/new?shipIntent=${encodeURIComponent(key)}`;
}

/** Read and delete: the entry is taken once, so a reload or Back seeds nothing. A key of another
 *  shape is not this feature's and is left alone; anything unreadable is a lost key. */
export function takeShipIntent(storage: Storage, key: string): ShipIntent | null {
  if (!KEY.test(key)) return null;
  try {
    const raw = storage.getItem(key);
    storage.removeItem(key);
    if (raw === null) return null;
    return intentSchema.parse(JSON.parse(raw)) as ShipIntent;
  } catch { return null; }
}

/** The href Ship opens: a stored intent's, or, when the entry could not be stored, a key with no
 *  entry, so the form opens blank and says the shipment could not be started (1f). */
export function shipLaunchHref(storage: () => Storage, intent: ShipIntent): string {
  let key: string;
  try { key = storeShipIntent(storage(), intent); } catch { key = PREFIX + newId(); }
  return shipIntentHref(key);
}

export type ShipLaunch = {
  self: PickedOrder; customerId: string;
  /** This tab holds a new shipment the user has not saved (1h A, `labelsForPath("/shipping/new")`). */
  retainedDraft: () => boolean;
  /** The customer's Open and Partially shipped orders, newest first (1b). */
  readOthers: () => Promise<readonly ListedOrder[]>;
  /** While the read is out, Ship reads "Loading orders…" and is closed (1c A). */
  reading: (on: boolean) => void;
  pick: (options: { value: string; label: string }[]) => Promise<string[] | null>;
  /** The failed read's question: true for "Ship this order only". */
  shipThisOnly: (sentence: string) => Promise<boolean>;
  /** The leave prompt, when the page holds unsaved work (Q1-d). */
  leave: () => Promise<boolean>;
  /** Whether the page that pressed Ship is still the one in front: checked after every await. */
  isCurrent: () => boolean;
  storage: () => Storage;
  go: (href: string) => void;
};

/** Ship, from the hub or a board row: the list when the customer has other orders to ship, then
 *  New shipment with the picked orders. Cancel at any question sends nothing and remembers nothing. */
export async function runShipLaunch(l: ShipLaunch): Promise<void> {
  let orders: PickedOrder[] = [l.self];
  if (!l.retainedDraft()) {
    let rows: readonly ListedOrder[] | null = null; let failure = "";
    l.reading(true);
    try { rows = await l.readOthers(); } catch (e) { failure = (e as Error).message; } finally { if (l.isCurrent()) l.reading(false); }
    if (!l.isCurrent()) return;
    if (rows === null) {
      if (!(await l.shipThisOnly(otherOrdersUnreadSentence(failure))) || !l.isCurrent()) return;
    } else {
      const options = shipPickOptions(rows, l.self.id);
      if (options.length > 0) {
        const ticked = await l.pick(options);
        if (ticked === null || !l.isCurrent()) return;
        orders = pickedShipOrders(l.self, rows, ticked);
      }
    }
  }
  if (!(await l.leave()) || !l.isCurrent()) return;
  l.go(shipLaunchHref(l.storage, { version: 1, customerId: l.customerId, orders }));
}

export const LOST_SHIP_INTENT = "This shipment could not be started from the order. Pick the customer and add the orders here.";

// ---- Seeding (1f, 1g) ----

export type SeedReport = { added: number; refused: number[]; notReached: number[] };

/** Picks the customer, then adds each order one after another (each add is an edit read the draft
 *  binding takes one at a time). A shipped or changed order is left off and the run goes on; an
 *  unavailable or stale answer stops it, and the orders after it are not reached. */
export async function seedShipment(orders: readonly PickedOrder[], run: {
  pickCustomer: () => Promise<boolean>; addOrder: (orderId: string) => Promise<AddOrderOutcome>;
}): Promise<SeedReport> {
  const report: SeedReport = { added: 0, refused: [], notReached: [] };
  if (!(await run.pickCustomer())) return { ...report, notReached: orders.map((o) => o.orderNumber) };
  for (let i = 0; i < orders.length; i++) {
    const outcome = await run.addOrder(orders[i].id);
    if (outcome === "added") report.added++;
    else if (outcome === "shipped" || outcome === "changed") report.refused.push(orders[i].orderNumber);
    else { report.notReached = orders.slice(i).map((o) => o.orderNumber); break; }
  }
  return report;
}

/** `#1`, `#1 and #2`, `#1, #2 and #3`. */
function orderNumbers(numbers: readonly number[]): string {
  const words = numbers.map((n) => `#${n}`);
  return words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}
const orderWord = (numbers: readonly number[]) => `Order${numbers.length === 1 ? "" : "s"} ${orderNumbers(numbers)}`;

/** The left-off orders, in the Orders panel (1g A); `noneAdded` when every picked order was refused. */
export function refusedOnArrivalSentence(numbers: readonly number[], noneAdded: boolean): string {
  const one = numbers.length === 1;
  return `${orderWord(numbers)} could not be added: ${one ? "it has" : "they have"} shipped or changed since you picked ${one ? "it" : "them"}. `
    + (noneAdded ? "No order was added." : "The other orders were added.");
}

/** The orders a stopped run did not reach (1g). */
export function notReachedSentence(numbers: readonly number[]): string {
  const one = numbers.length === 1;
  return `${orderWord(numbers)} ${one ? "was" : "were"} not added. Add ${one ? "it" : "them"} with Add order once the form is back.`;
}

/** The orders a retained new-shipment draft kept out (Q1-c, 1h). */
export function retainedDraftSentence(numbers: readonly number[]): string {
  return `${orderWord(numbers)} ${numbers.length === 1 ? "was" : "were"} not added: this tab already holds a new shipment you have not saved. `
    + "Restore it or discard it, then press Ship on the order again.";
}

// ---- The form's side of the handoff (1f, 1h) ----

/** What the form does with a handoff key once it may decide: nothing until permissions have
 *  answered and the form's first read has landed (`view.mode` past "loading"), then once. The
 *  `automatic-print.ts` precedent: nothing is taken while waiting, and a decision is never taken
 *  twice (a strict-mode re-run, or the key's parameter dropped from the address, sees `handled`). */
export type ShipIntentStep = { handled: boolean };
export function stepShipIntent(state: ShipIntentStep, inputs: { requested: boolean; permissionsReady: boolean; formRead: boolean }):
{ state: ShipIntentStep; decision: "idle" | "wait" | "take" } {
  if (state.handled || !inputs.requested) return { state, decision: "idle" };
  if (!inputs.permissionsReady || !inputs.formRead) return { state, decision: "wait" };
  return { state: { handled: true }, decision: "take" };
}

/** Whether the form may seed the taken intent. `seed` only on a fresh form: editing, nothing typed
 *  (the tab's store lists no unsaved new shipment). A saved shipment's receipt (the "completed" mode,
 *  which outlives the save in this tab) is `clear-receipt` when it is bare: no later unsaved input
 *  beside it (`laterCopy`) and nothing listed. The form clears it as its Dismiss completed shipment
 *  would, reads the form again and seeds (owner ruling A, 2026-12-08: no new sentence). A receipt
 *  holding later unsaved input is an unsaved copy, so it is `retained` (Q1-c (i)), as is any other
 *  state the tab holds. A form whose read failed cannot add anything (`unreachable`: the orders are
 *  named as not added, 1g). */
export function shipIntentAction(form: { mode: string; retainedLabels: number; laterCopy: boolean }):
"seed" | "clear-receipt" | "retained" | "unreachable" {
  if (form.mode === "unavailable" || form.mode === "error") return "unreachable";
  if (form.mode === "completed" && !form.laterCopy && form.retainedLabels === 0) return "clear-receipt";
  if (form.mode !== "editing" || form.retainedLabels > 0) return "retained";
  return "seed";
}

/** Ruling A's clear: the receipt's own Dismiss, through `dismissCompleted` on the stamp the view
 *  shows. False when there is no receipt to clear or the store refused (the receipt changed). The
 *  form then reads itself again, as the Dismiss button's handler does. */
export function clearShipReceipt(binding: {
  getSnapshot(): { completedStamp?: Stamp }; dismissCompleted(expected: Stamp): boolean;
}): boolean {
  const stamp = binding.getSnapshot().completedStamp;
  return stamp !== undefined && binding.dismissCompleted(stamp);
}
