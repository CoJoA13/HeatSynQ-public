import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { prisma, truncateAll } from "./helpers/db";
import { type Prisma } from "../prisma/generated/prisma/client";

// The read-only listing of invoice and credit memo lines stored with a quantity below zero (owner
// ruling 17 of the 2026-11-26 screen review, row T59), run on the test database through Prisma, in
// the shape of tests/stored-negatives-listing.test.ts. Save lines refuses such a quantity now, so
// every row here is written with Prisma directly. No case starts psql and there is no paste block:
// how an install is asked is the coordinator's.

const sql = readFileSync(join(process.cwd(), "scripts/stored-negative-invoice-quantities.sql"), "utf8");

/** Runs `run` in a transaction PostgreSQL has been told is read-only. */
const readOnly = <T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return run(tx);
  });
/** The committed file's whole answer. */
const answer = () => readOnly((tx) => tx.$queryRawUnsafe<{ listing: string }[]>(sql));

/**
 * Writes what an install can hold: a draft, a finalized invoice, a discarded draft and a credit
 * memo, each with a line below zero beside lines at zero, above it and with no quantity, which the
 * listing must leave out. Answers the lines the query must give, in its order.
 */
async function anInstall(): Promise<string[]> {
  const customer = await prisma.customer.create({ data: { code: "AC", name: "Acme" } });
  const order = (orderNumber: number) => prisma.order.create({
    data: { orderNumber, customerId: customer.id, receivedDate: new Date("2026-08-01"), requestDate: new Date("2026-08-05") },
  });
  const [first, second, third] = [await order(58217), await order(58440), await order(58441)];
  const date = new Date("2026-08-10");
  const line = (position: number, kind: "PART" | "OPERATION" | "CHARGE" | "TAX", qty: number | null) => ({ position, kind, qty });

  // A draft: the screen shows two tables, so the charge between the two part lines is "Surcharges line 1".
  await prisma.invoice.create({ data: {
    orderId: first.id, customerId: customer.id, invoiceDate: date,
    lines: { create: [line(1, "PART", 10), line(2, "OPERATION", null), line(3, "CHARGE", -2), line(4, "PART", -5), line(5, "OPERATION", 0), line(6, "TAX", null)] },
  } });
  // A discarded draft of the same order, and the finalized invoice a credit memo was raised from.
  await prisma.invoice.create({ data: {
    orderId: first.id, customerId: customer.id, invoiceDate: date, deletedAt: new Date(),
    lines: { create: [line(1, "PART", -1)] },
  } });
  const finalized = await prisma.invoice.create({ data: {
    orderId: second.id, customerId: customer.id, invoiceDate: date, status: "FINALIZED", finalizedAt: new Date(),
    lines: { create: [line(1, "PART", -40), line(2, "OPERATION", 3)] },
  } });
  await prisma.invoice.create({ data: {
    kind: "CREDIT", creditNumber: 7001, sourceInvoiceId: finalized.id,
    orderId: second.id, customerId: customer.id, invoiceDate: date,
    lines: { create: [line(1, "PART", -40), line(2, "OPERATION", 3)] },
  } });
  // An order whose invoice holds nothing below zero.
  await prisma.invoice.create({ data: {
    orderId: third.id, customerId: customer.id, invoiceDate: date,
    lines: { create: [line(1, "PART", 0), line(2, "OPERATION", null)] },
  } });

  return [
    "invoice line | invoice | #58217 | AC | Surcharges line 1 | charge | -2 | draft",
    "invoice line | invoice | #58217 | AC | Part / operation line 3 | part | -5 | draft",
    "invoice line | invoice | #58217 | AC | Part / operation line 1 | part | -1 | discarded",
    "invoice line | invoice | #58440 | AC | Part / operation line 1 | part | -40 | finalized",
    "invoice line | credit 7001 | #58440 | AC | Part / operation line 1 | part | -40 | draft",
  ];
}

const snapshot = async () => ({
  invoices: await prisma.invoice.findMany({ orderBy: { id: "asc" } }),
  lines: await prisma.invoiceLine.findMany({ orderBy: { id: "asc" } }),
  orders: await prisma.order.findMany({ orderBy: { id: "asc" } }),
  customers: await prisma.customer.findMany({ orderBy: { id: "asc" } }),
});

describe("scripts/stored-negative-invoice-quantities.sql on the test database", () => {
  beforeEach(truncateAll);

  it("with no quantity stored below zero, answers the count line alone", async () => {
    expect(await answer()).toEqual([{ listing: "0 invoice line(s) stored with a quantity below zero" }]);
  });

  it("lists every line stored below zero, named as the invoice page names its row, and nothing at zero, above it or blank", async () => {
    const lines = await anInstall();
    const [{ listing }] = await answer();
    expect(listing.split("\n")[0]).toBe("5 invoice line(s) stored with a quantity below zero");
    // The two documents of order #58217 are told apart by a generated id, so their order is not
    // fixed; every other line is.
    expect(listing.split("\n").slice(1).sort()).toEqual([...lines].sort());
    expect(listing.split("\n").slice(4)).toEqual(lines.slice(3));
  });

  it("changes no row, run outside any read-only transaction", async () => {
    await anInstall();
    const before = await snapshot();
    await prisma.$queryRawUnsafe(sql);
    expect(await snapshot()).toEqual(before);
  });
});

describe("scripts/stored-negative-invoice-quantities.sql, the file", () => {
  // What PostgreSQL is sent, without its comment lines.
  const statement = sql.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n").trim();

  it("is one statement, a SELECT or a WITH", () => {
    expect(statement).toMatch(/^(SELECT|WITH)\b/);
    expect(statement.replace(/;$/, "")).not.toContain(";");
  });

  it.each([
    "INSERT", "UPDATE", "DELETE", "MERGE", "TRUNCATE", "DROP", "ALTER", "CREATE", "GRANT", "REVOKE", "COPY", "CALL",
    "DO", "SET", "INTO", "LOCK", "VACUUM", "REFRESH", "REINDEX", "EXECUTE", "NEXTVAL", "SETVAL", "SHARE",
  ])("holds no word that writes: %s", (word) => {
    expect(statement).not.toMatch(new RegExp(`\\b${word}\\b`, "i"));
  });

  it.each(['"User"', '"Setting"', '"Session"', "password"])("names no user, setting or session column: %s", (name) => {
    expect(statement.toLowerCase()).not.toContain(name.toLowerCase());
  });
});
