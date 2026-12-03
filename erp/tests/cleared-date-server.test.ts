// Ruling 17, PR 6, Task 2: what each header PATCH's service does with a cleared date, which is
// what the three pages now refuse first (tests/cleared-dates.test.ts). The pages' check is true of
// the server only while the server refuses the same value, so each refusal is run here, with the
// words a request that goes round a screen still reads: none of them was changed. (The table's
// rows T19 and T55 quote the schema's refusal as the route words it, `shipDate: Too small: …`; the
// service throws the ZodError that `handle` turns into that line.)
import { beforeEach, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { prisma, truncateAll, seedOrderGatePrereqs } from "./helpers/db";
import { runWithContext } from "@/server/context";
import { createOrder, updateOrder, type OrderDetail } from "@/server/orders";
import { createShipper, updateShipper } from "@/server/shippers";
import { updateInvoice } from "@/server/invoices";

const asSystem = <T>(fn: () => Promise<T>) =>
  runWithContext({ actor: { id: null, name: "test" }, user: null }, fn);

// The invoice-guards.test.ts fixtures, trimmed to one order.
async function savedOrder(): Promise<OrderDetail> {
  const customer = await prisma.customer.create({ data: { code: "C1", name: "Customer 1" } });
  const part = await prisma.part.create({ data: { customerId: customer.id, partNumber: "P-1", eachWeight: "1.0000" } });
  const code = await prisma.processStepCode.create({ data: { code: "HT-1", name: "Austenitize" } });
  const rev = await prisma.partProcessRevision.create({ data: { partId: part.id, revisionNumber: 1 } });
  await prisma.partProcessStep.create({
    data: { revisionId: rev.id, position: 1, codeId: code.id, instruction: "Austenitize at 1650F." },
  });
  const { order } = await asSystem(() => createOrder({
    customerId: customer.id, receivedDate: "2026-08-03", requestDate: "2026-08-10",
    lines: [{ partId: part.id, qty: 10, weight: "25.00" }],
  }));
  return order;
}

/** The one issue of a refused schema parse, as `[path, code]`. */
async function issueOf(attempt: Promise<unknown>): Promise<[string, string]> {
  const error = await attempt.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(ZodError);
  const { issues } = error as ZodError;
  expect(issues).toHaveLength(1);
  return [issues[0].path.join("."), issues[0].code];
}

describe("a cleared date is refused by each header PATCH's service, in the words it had", () => {
  beforeEach(async () => { await truncateAll(); await seedOrderGatePrereqs(); });

  it("an order's Received date and Request date: the date sentence, with the empty value quoted", async () => {
    const order = await savedOrder();
    await expect(asSystem(() => updateOrder(order.id, { receivedDate: "" })))
      .rejects.toMatchObject({ status: 400, message: '"" is not a valid date (yyyy-mm-dd) for Received date' });
    await expect(asSystem(() => updateOrder(order.id, { requestDate: "" })))
      .rejects.toMatchObject({ status: 400, message: '"" is not a valid date (yyyy-mm-dd) for Request date' });
    const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect([row.receivedDate.toISOString().slice(0, 10), row.requestDate.toISOString().slice(0, 10)])
      .toEqual(["2026-08-03", "2026-08-10"]);
  });

  it("a shipment's Ship date: the schema's too-small refusal of `shipDate`", async () => {
    const order = await savedOrder();
    const { shipper } = await asSystem(() => createShipper({
      customerId: order.customerId, shipDate: "2026-08-04",
      orders: [{
        orderId: order.id, containers: [], serials: [],
        lines: [{ orderLineId: order.lines[0].id, qty: order.lines[0].qty, weight: order.lines[0].weight, lineComplete: true }],
      }],
    }, { canOverrideCreditHold: false }));
    expect(await issueOf(asSystem(() => updateShipper(shipper.id, { shipDate: "" })))).toEqual(["shipDate", "too_small"]);
    const row = await prisma.shipper.findUniqueOrThrow({ where: { id: shipper.id } });
    expect(row.shipDate.toISOString().slice(0, 10)).toBe("2026-08-04");
  });

  it("an invoice draft's Invoice date: the schema's too-small refusal of `invoiceDate`", async () => {
    const order = await savedOrder();
    const invoice = await prisma.invoice.create({
      data: { orderId: order.id, customerId: order.customerId, kind: "INVOICE", status: "DRAFT", invoiceDate: new Date("2026-08-06") },
    });
    expect(await issueOf(asSystem(() => updateInvoice(invoice.id, { invoiceDate: "" })))).toEqual(["invoiceDate", "too_small"]);
    const row = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(row.invoiceDate.toISOString().slice(0, 10)).toBe("2026-08-06");
  });
});
