// Mark settled (#1180, owner rulings 2026-12-10). A Reopened order whose correction was settled by a
// credit alone, and that will never ship again, stays Reopened for good: no shipment, credit or
// application writes its status, and the only other way out, unlocking the invoice, is refused once
// money is applied or the month is closed. Mark settled returns it to Invoiced on purpose, with a
// reason, so it leaves Backlog and the board's Open orders. Unlocking the invoice still works after it.
import { Prisma } from "../../prisma/generated/prisma/client";
import { prisma } from "./db";
import { HttpError } from "./errors";
import { withDbErrors } from "./db-errors";
import { auditedUpdate } from "./audit";
import { claimOrder } from "./order-locks";
import { finalizedInvoiceIdFor } from "./invoice-guards";

type Db = typeof prisma | Prisma.TransactionClient;

/** Whether the order's finalized invoice has a finalized credit against it, read on `db`. */
async function hasFinalizedCredit(db: Db, invoiceId: string): Promise<boolean> {
  return (await db.invoice.count({
    where: { kind: "CREDIT", status: "FINALIZED", deletedAt: null, sourceInvoiceId: invoiceId },
  })) > 0;
}

/** The hub's display read: whether Mark settled is offered. A Reopened order alone is asked, so every
 *  other order's read costs no statement. Guards nothing: `markOrderSettled` asks again under its claim. */
export async function settleable(status: string, finalizedInvoiceId: string | null): Promise<boolean> {
  if (status !== "REOPENED" || finalizedInvoiceId === null) return false;
  return hasFinalizedCredit(prisma, finalizedInvoiceId);
}

export const SETTLE_REASON_REQUIRED = "A reason is required to mark an order settled";

export async function markOrderSettled(id: string, reason: string): Promise<void> {
  const why = reason.trim();
  if (!why) throw new HttpError(400, SETTLE_REASON_REQUIRED);
  // Serializable with the order claimed first, as finalize and unlock, the other two writers of an
  // invoice-owned status, run: each claims the order, so they take turns on it.
  await withDbErrors({ entity: "Order" }, () => prisma.$transaction(async (tx) => {
    const order = await claimOrder(tx, id);
    if (!order || order.deletedAt !== null) throw new HttpError(404, "Order not found");
    if (order.status !== "REOPENED") {
      throw new HttpError(400, `Order #${order.orderNumber} is not Reopened, so it cannot be marked settled`);
    }
    const invoiceId = await finalizedInvoiceIdFor(tx, id);
    if (invoiceId === null || !(await hasFinalizedCredit(tx, invoiceId))) {
      throw new HttpError(400,
        `Order #${order.orderNumber} has no finalized credit against its invoice, so it cannot be marked settled`);
    }
    await auditedUpdate("order", id,
      () => tx.order.update({ where: { id }, data: { status: "INVOICED" } }),
      { tx, reason: why, snapshot: "header" }); // a status flip: R5's pair (R26, #711 step 5)
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
}
