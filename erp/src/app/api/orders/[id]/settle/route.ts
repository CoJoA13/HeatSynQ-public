import { NextResponse } from "next/server";
import { handle, requireUser, reasonFromBody } from "@/server/http";
import { mustDo } from "@/server/permissions";
import { markOrderSettled } from "@/server/order-settle";
import { getOrder } from "@/server/orders";

// POST /api/orders/[id]/settle — Mark settled (#1180): a Reopened order settled by a credit returns to
// Invoiced. Gated on the unlock_invoice special action (owner ruling 2026-12-10), the people who can
// already move an invoiced order's status. The reason is required and trimmed in the service.
export const POST = handle(async (req, { params }) => {
  mustDo(requireUser(), "unlock_invoice");
  const { id } = await params;
  const body: unknown = await req.json().catch(() => null);
  await markOrderSettled(id, reasonFromBody(body));
  return NextResponse.json(await getOrder(id));
});
