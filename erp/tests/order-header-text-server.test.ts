// Ruling 17, PR 7a, Task 1: the order hub now refuses a PO number, VS reference, Customer job or
// Order notes past its limit before anything is sent (tests/order-hub-held-boxes.test.ts). That
// check is true of the server only while `updateOrder`'s schema holds the same limit and measures
// the same way, so each bound is run here: a text exactly at the limit is stored, one character
// over is refused by zod for that one reason, and a text is measured as sent (no trim). The
// figures are spelled out, so a limit moved in the leaf the schema reads reds a case. The create
// schema (src/server/order-create.ts) holds the same four columns to the same four boxes, and is
// run at the same two edges.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, truncateAll, seedOrderGatePrereqs } from "./helpers/db";
import { refusedTooBig } from "./helpers/zod-too-big";
import { runWithContext } from "@/server/context";
import { createOrder, updateOrder, type OrderDetail } from "@/server/orders";
import { ORDER_HEADER_TEXTS } from "@/lib/order-boxes";
import { textRefusal } from "@/lib/text-entry";

const asSystem = <T>(fn: () => Promise<T>) =>
  runWithContext({ actor: { id: null, name: "test" }, user: null }, fn);

// The cleared-date-server.test.ts fixture: a customer with one part that can be ordered.
async function orderable(): Promise<{ customerId: string; partId: string }> {
  const customer = await prisma.customer.create({ data: { code: "C1", name: "Customer 1" } });
  const part = await prisma.part.create({ data: { customerId: customer.id, partNumber: "P-1", eachWeight: "1.0000" } });
  const code = await prisma.processStepCode.create({ data: { code: "HT-1", name: "Austenitize" } });
  const rev = await prisma.partProcessRevision.create({ data: { partId: part.id, revisionNumber: 1 } });
  await prisma.partProcessStep.create({
    data: { revisionId: rev.id, position: 1, codeId: code.id, instruction: "Austenitize at 1650F." },
  });
  return { customerId: customer.id, partId: part.id };
}
/** A new order of that part, with `header` over the header's defaults. */
async function newOrder({ customerId, partId }: { customerId: string; partId: string }, header: Record<string, string> = {}): Promise<OrderDetail> {
  const { order } = await asSystem(() => createOrder({
    customerId, receivedDate: "2026-08-03", requestDate: "2026-08-10",
    lines: [{ partId, qty: 10, weight: "25.00" }], ...header,
  }));
  return order;
}
const savedOrder = async (): Promise<OrderDetail> => newOrder(await orderable());

const BOUNDS = [
  { field: "poNumber", max: 200 },
  { field: "vsOrderNumber", max: 60 },
  { field: "customerJobNo", max: 60 },
  { field: "notes", max: 4000 },
] as const;

describe("updateOrder holds each header text to the limit its box states", () => {
  beforeEach(async () => { await truncateAll(); await seedOrderGatePrereqs(); });

  it.each(BOUNDS)("$field: $max characters are stored, and one more is refused", async ({ field, max }) => {
    expect(ORDER_HEADER_TEXTS[field].box.max).toBe(max);
    const order = await savedOrder();
    const atLimit = "x".repeat(max);
    const after = await asSystem(() => updateOrder(order.id, { [field]: atLimit }));
    expect(after[field]).toBe(atLimit);
    // The page's check agrees at both edges.
    expect(textRefusal(atLimit, ORDER_HEADER_TEXTS[field].box)).toBeNull();
    expect(textRefusal(`${atLimit}x`, ORDER_HEADER_TEXTS[field].box)).not.toBeNull();
    await refusedTooBig(() => asSystem(() => updateOrder(order.id, { [field]: `${atLimit}x` })), [field], max);
    const row = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(row[field]).toBe(atLimit);
  });

  it.each(BOUNDS)("$field is measured as sent: a trailing space counts, on the server as on the page", async ({ field, max }) => {
    const order = await savedOrder();
    const padded = `${"x".repeat(max)} `;
    expect(textRefusal(padded, ORDER_HEADER_TEXTS[field].box)).not.toBeNull();
    await refusedTooBig(() => asSystem(() => updateOrder(order.id, { [field]: padded })), [field], max);
    // And spaces inside the limit are stored as sent, untrimmed.
    const spaced = ` ${"x".repeat(max - 2)} `;
    expect((await asSystem(() => updateOrder(order.id, { [field]: spaced })))[field]).toBe(spaced);
  });
});

describe("createOrder holds each header text to the same box", () => {
  beforeEach(async () => { await truncateAll(); await seedOrderGatePrereqs(); });

  it.each(BOUNDS)("$field: $max characters are stored on a new order, and one more is refused", async ({ field, max }) => {
    const fixture = await orderable();
    const atLimit = "x".repeat(max);
    expect((await newOrder(fixture, { [field]: atLimit }))[field]).toBe(atLimit);
    await refusedTooBig(() => newOrder(fixture, { [field]: `${atLimit}x` }), [field], max);
    // The refused save created nothing: the one order is the one saved at the limit.
    expect(await prisma.order.count()).toBe(1);
  });

  it("both schemas read the four limits from the boxes, and neither states one", () => {
    const read = (file: string) => readFileSync(fileURLToPath(new URL(`../src/server/${file}`, import.meta.url)), "utf8");
    const create = read("order-create.ts");
    expect(create).toContain('poNumber: z.string().max(ORDER_PO_NUMBER.max).default(""),');
    expect(create).toContain('vsOrderNumber: z.string().max(ORDER_VS_REFERENCE.max).default(""),');
    expect(create).toContain('customerJobNo: z.string().max(ORDER_CUSTOMER_JOB.max).default(""),');
    expect(create).toContain('notes: z.string().max(ORDER_NOTES.max).default(""),');
    const edit = read("order-edit.ts");
    for (const name of ["ORDER_PO_NUMBER", "ORDER_VS_REFERENCE", "ORDER_CUSTOMER_JOB", "ORDER_NOTES"]) {
      expect(edit).toContain(`z.string().max(${name}.max).optional(),`);
    }
    for (const text of [create, edit]) expect(text).not.toMatch(/(?:poNumber|vsOrderNumber|customerJobNo|notes): z\.string\(\)\.max\(\d/);
  });
});
