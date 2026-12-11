"use client";
// Ship's launch on a page (#1146): the hub's Shipments section and the Orders board's rows share it,
// so the two cannot disagree. The decisions are `runShipLaunch`'s (ship-launch.ts); this hook hands
// it the page's own pieces: the tab's draft store, the read, the modal, the leave prompt and the
// router. One launch at a time: a second press while one is out does nothing.
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "./fetcher";
import { askConfirm, askPick } from "./modal";
import { askDiscard } from "./use-unsaved-section";
import { peekBrowserDraftSession } from "./draft-session";
import { runShipLaunch, SHIP_THIS_ORDER_ONLY, SHIP_WITH_TITLE, SHIPPABLE_STATUSES } from "./ship-launch";

export const NEW_SHIPMENT_PATH = "/shipping/new";

export type ShipLaunchOrder = { id: string; orderNumber: number; customerId: string };

/** `launching`: the id of the order whose Ship is reading the customer's other orders. */
export function useShipLaunch(): { launching: string | null; launch: (order: ShipLaunchOrder) => void } {
  const router = useRouter();
  const [launching, setLaunching] = useState<string | null>(null);
  const busy = useRef(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const launch = useCallback((order: ShipLaunchOrder) => {
    if (busy.current) return;
    busy.current = true;
    void runShipLaunch({
      self: { id: order.id, orderNumber: order.orderNumber }, customerId: order.customerId,
      retainedDraft: () => (peekBrowserDraftSession()?.store.labelsForPath(NEW_SHIPMENT_PATH).length ?? 0) > 0,
      readOthers: () => api(`/api/orders?customerId=${encodeURIComponent(order.customerId)}&status=${SHIPPABLE_STATUSES.join(",")}`),
      reading: (on) => setLaunching(on ? order.id : null),
      pick: (options) => askPick({ title: SHIP_WITH_TITLE, options, confirm: "Ship" }),
      shipThisOnly: (sentence) => askConfirm({ title: SHIP_WITH_TITLE, body: sentence, confirm: SHIP_THIS_ORDER_ONLY }),
      leave: () => askDiscard(),
      isCurrent: () => mounted.current,
      storage: () => window.sessionStorage,
      go: (href) => router.push(href),
    }).finally(() => { busy.current = false; });
  }, [router]);
  return { launching, launch };
}
