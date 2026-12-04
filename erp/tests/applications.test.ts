import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { prisma, truncateAll } from "./helpers/db";
import { runWithContext } from "@/server/context";
import {
  applyPayment, voidApplication, discountOffer, applyCredit, discountBlockMessage, paymentCandidates,
  invoiceOpenBalanceById, openInvoicesForPayer, type DiscountBlock,
} from "@/server/applications";
import { invoiceOpenBalance, paymentOnAccount, creditRemaining, type ApplicationLite } from "@/server/ar-balances";
import { parseDateOnly } from "@/lib/business-days";
import type { Payment, Terms } from "../prisma/generated/prisma/client";
import { refusedTooBig } from "./helpers/zod-too-big";

// Task 7 (P5B §4.1/§4.2): the single cash write path. `applyPayment` settles a payment across one
// or more finalized invoices under ONE sorted claim (orders, then the invoice rows); each line
// records a PAYMENT/DISCOUNT/WRITE_OFF `Application`, and the unapplied remainder is on-account by
// construction (no write). Over-application against the invoice's open balance, over-application
// of the payment, the early-pay discount window, the write-off reason, and void-restores are all
// exercised here; the invoice-row-lock discipline that makes two concurrent applications refuse
// the second is its own file (applications-concurrency.test.ts).

const asSystem = <T>(fn: () => Promise<T>) =>
  runWithContext({ actor: { id: null, name: "test" }, user: null }, fn);

beforeEach(truncateAll);

let seq = 0;

async function makeTerms(discountPercent: string | null, discountDays: number | null, netDays = 30): Promise<Terms> {
  seq += 1;
  return prisma.terms.create({
    data: { name: `Terms-${seq}`, netDays, discountPercent, discountDays },
  });
}

type Fixture = { invoiceId: string; orderId: string; orderNumber: number; customerId: string };

async function finalizedInvoice(opts: {
  total: number; invoiceDate?: string; termsId?: string | null; customerId?: string;
}): Promise<Fixture> {
  seq += 1;
  const customerId = opts.customerId ?? (await prisma.customer.create({
    data: { code: `APC${seq}`, name: `AP Customer ${seq}`, termsId: opts.termsId ?? undefined },
  })).id;
  const orderNumber = 500000 + seq;
  const order = await prisma.order.create({
    data: {
      orderNumber, customerId, status: "SHIPPED",
      receivedDate: parseDateOnly("2026-08-01"), requestDate: parseDateOnly("2026-08-01"),
    },
  });
  // #79: a finalized invoice carries its ISSUED discount terms, frozen. This fixture writes them
  // directly (it builds the row rather than going through `finalizeInvoice`), so it has to write
  // what finalize writes — otherwise it models an invoice that could not exist.
  const issued = opts.termsId
    ? await prisma.terms.findUniqueOrThrow({
        where: { id: opts.termsId }, select: { discountPercent: true, discountDays: true } })
    : null;
  const invoice = await prisma.invoice.create({
    data: {
      kind: "INVOICE", status: "FINALIZED",
      orderId: order.id, customerId,
      invoiceDate: parseDateOnly(opts.invoiceDate ?? "2026-08-08"),
      total: opts.total, finalizedAt: new Date(),
      termsDiscountPercent: issued?.discountPercent ?? null,
      termsDiscountDays: issued?.discountDays ?? null,
    },
  });
  return { invoiceId: invoice.id, orderId: order.id, orderNumber, customerId };
}

async function makePayment(customerId: string, amount: number, receivedDate = "2026-08-08"): Promise<Payment> {
  seq += 1;
  const batch = await prisma.receiptBatch.create({
    data: { batchNumber: 900000 + seq, depositDate: parseDateOnly("2026-08-08") },
  });
  const paymentType = await prisma.paymentType.create({ data: { name: `PT-${seq}` } });
  return prisma.payment.create({
    data: {
      batchId: batch.id, customerId, paymentTypeId: paymentType.id,
      amount, receivedDate: parseDateOnly(receivedDate),
    },
  });
}

const toLite = (a: { amount: { toNumber(): number }; type: ApplicationLite["type"]; deletedAt: Date | null }): ApplicationLite =>
  ({ amount: a.amount.toNumber(), type: a.type, deletedAt: a.deletedAt });

async function openBalance(invoiceId: string): Promise<number> {
  const inv = await prisma.invoice.findUniqueOrThrow({
    where: { id: invoiceId }, include: { applications: true },
  });
  return invoiceOpenBalance(inv.total.toNumber(), inv.applications.map(toLite));
}

async function onAccount(paymentId: string): Promise<number> {
  const p = await prisma.payment.findUniqueOrThrow({
    where: { id: paymentId }, include: { applications: true },
  });
  return paymentOnAccount(p.amount.toNumber(), p.applications.map(toLite));
}

// Task 8: a finalized CREDIT lives in the same `Invoice` table as an INVOICE (kind discriminates),
// on its OWN order — nothing ties it to the target invoice's order, so a test that puts them on
// different orders is the realistic shape ("apply this job's credit to that job's invoice") and
// exercises the two-order claim for real (same-order would collapse to one claim via dedup).
async function finalizedCredit(opts: { total: number; status?: "DRAFT" | "FINALIZED"; customerId?: string }): Promise<Fixture> {
  seq += 1;
  const customerId = opts.customerId ?? (await prisma.customer.create({
    data: { code: `APCR${seq}`, name: `AP Credit Customer ${seq}` },
  })).id;
  const orderNumber = 550000 + seq;
  const order = await prisma.order.create({
    data: {
      orderNumber, customerId, status: "SHIPPED",
      receivedDate: parseDateOnly("2026-08-01"), requestDate: parseDateOnly("2026-08-01"),
    },
  });
  const status = opts.status ?? "FINALIZED";
  const credit = await prisma.invoice.create({
    data: {
      kind: "CREDIT", status,
      orderId: order.id, customerId,
      invoiceDate: parseDateOnly("2026-08-08"),
      total: opts.total, finalizedAt: status === "FINALIZED" ? new Date() : null,
    },
  });
  return { invoiceId: credit.id, orderId: order.id, orderNumber, customerId };
}

async function creditOpenRemaining(creditId: string): Promise<number> {
  const c = await prisma.invoice.findUniqueOrThrow({
    where: { id: creditId }, include: { creditApplications: true },
  });
  return creditRemaining(c.total.toNumber(), c.creditApplications.map(toLite));
}

// -------------------------------------------------------------------------------------------
// Step 1: partial payment + open balance, then over-application refusal.
// -------------------------------------------------------------------------------------------

describe("applyPayment — partial payment and open balance", () => {
  it("applies a partial payment; open balance drops, on-account stays zero", async () => {
    const inv = await finalizedInvoice({ total: 1000 });
    const payment = await makePayment(inv.customerId, 600);

    await asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "PAYMENT", amount: 600 }],
    }));

    expect(await openBalance(inv.invoiceId)).toBe(400);
    expect(await onAccount(payment.id)).toBe(0);
  });

  it("refuses a payment line that would exceed the invoice's open balance", async () => {
    const inv = await finalizedInvoice({ total: 1000 });
    const first = await makePayment(inv.customerId, 600);
    await asSystem(() => applyPayment({
      paymentId: first.id, lines: [{ invoiceId: inv.invoiceId, type: "PAYMENT", amount: 600 }],
    }));

    const second = await makePayment(inv.customerId, 600);
    await expect(asSystem(() => applyPayment({
      paymentId: second.id, lines: [{ invoiceId: inv.invoiceId, type: "PAYMENT", amount: 600 }],
    }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/exceeds the invoice's open balance of 400/),
    });
    // Nothing from the refused call was written.
    expect(await openBalance(inv.invoiceId)).toBe(400);
    expect(await prisma.application.count({ where: { paymentId: second.id } })).toBe(0);
  });

  it("leaves the unapplied remainder on-account with no write", async () => {
    const inv = await finalizedInvoice({ total: 1000 });
    const payment = await makePayment(inv.customerId, 600);
    await asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "PAYMENT", amount: 250 }],
    }));
    expect(await onAccount(payment.id)).toBe(350); // 600 − 250, no on-account row
    expect(await prisma.application.count({ where: { paymentId: payment.id } })).toBe(1);
  });

  it("refuses when the PAYMENT lines exceed the payment's unapplied amount", async () => {
    const inv = await finalizedInvoice({ total: 1000 });
    const payment = await makePayment(inv.customerId, 500);
    await expect(asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "PAYMENT", amount: 600 }],
    }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/unapplied amount of 500/),
    });
  });

  it("settles two invoices from one payment in a single call", async () => {
    const a = await finalizedInvoice({ total: 400 });
    const b = await finalizedInvoice({ total: 700, customerId: a.customerId }); // same payer, two invoices
    const payment = await makePayment(a.customerId, 1000);
    await asSystem(() => applyPayment({
      paymentId: payment.id, lines: [
        { invoiceId: a.invoiceId, type: "PAYMENT", amount: 400 },
        { invoiceId: b.invoiceId, type: "PAYMENT", amount: 600 },
      ],
    }));
    expect(await openBalance(a.invoiceId)).toBe(0);
    expect(await openBalance(b.invoiceId)).toBe(100);
    expect(await onAccount(payment.id)).toBe(0);
  });

  it("audits a PAYMENT application with real content — amount, type, applied date, and the invoice's order number", async () => {
    const inv = await finalizedInvoice({ total: 1000 });
    const payment = await makePayment(inv.customerId, 600, "2026-08-05");
    await asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "PAYMENT", amount: 600 }],
    }));
    const app = await prisma.application.findFirstOrThrow({ where: { invoiceId: inv.invoiceId, type: "PAYMENT" } });
    const entry = await prisma.auditLog.findFirst({
      where: { entity: "application", entityId: app.id, action: "create" },
    });
    expect(entry).not.toBeNull();
    const after = entry!.after as Record<string, unknown>;
    expect(after.amount).toBe(600);
    expect(after.type).toBe("PAYMENT");
    expect(after.invoiceId).toBe(inv.invoiceId);
    expect(after.paymentId).toBe(payment.id);
    expect(after.appliedDate).toBe("2026-08-05"); // = payment.receivedDate
    expect(after.invoiceOrderNumber).toBe(inv.orderNumber);
  });
});

// -------------------------------------------------------------------------------------------
// Step 3: target validation — only a live FINALIZED INVOICE can take a payment.
// -------------------------------------------------------------------------------------------

describe("applyPayment — target validation", () => {
  it("404s a missing invoice", async () => {
    const inv = await finalizedInvoice({ total: 100 });
    const payment = await makePayment(inv.customerId, 100);
    await expect(asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: "nope", type: "PAYMENT", amount: 10 }],
    }))).rejects.toMatchObject({ status: 404 });
  });

  it("refuses a DRAFT invoice", async () => {
    const inv = await finalizedInvoice({ total: 1000 });
    await prisma.invoice.update({ where: { id: inv.invoiceId }, data: { status: "DRAFT" } });
    const payment = await makePayment(inv.customerId, 100);
    await expect(asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "PAYMENT", amount: 100 }],
    }))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/finalized/i) });
  });

  it("refuses a CREDIT memo as a payment target", async () => {
    const inv = await finalizedInvoice({ total: 1000 });
    await prisma.invoice.update({ where: { id: inv.invoiceId }, data: { kind: "CREDIT" } });
    const payment = await makePayment(inv.customerId, 100);
    await expect(asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "PAYMENT", amount: 100 }],
    }))).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/credit/i) });
  });
});

// -------------------------------------------------------------------------------------------
// FIX (Codex): a payment settles only its own customer's family (§4.1) — an unrelated customer's
// invoice must be refused; a sibling division's invoice in the SAME family is allowed (the
// spec-permitted cross-division case).
// -------------------------------------------------------------------------------------------

describe("applyPayment — family scoping", () => {
  it("refuses a payment line targeting an unrelated customer's invoice", async () => {
    const payerInv = await finalizedInvoice({ total: 1000 });
    const strangerInv = await finalizedInvoice({ total: 1000 }); // a different, unrelated customer
    const payment = await makePayment(payerInv.customerId, 1000);
    await expect(asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: strangerInv.invoiceId, type: "PAYMENT", amount: 100 }],
    }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/outside this payment's family/),
    });
    expect(await prisma.application.count({ where: { invoiceId: strangerInv.invoiceId } })).toBe(0);
  });

  it("allows a payment to settle a sibling division's invoice in the same family", async () => {
    seq += 1;
    const parent = await prisma.customer.create({ data: { code: `FAMP${seq}`, name: `Fam Parent ${seq}` } });
    const childA = await prisma.customer.create({ data: { code: `FAMA${seq}`, name: `Fam Child A ${seq}`, parentId: parent.id } });
    const childB = await prisma.customer.create({ data: { code: `FAMB${seq}`, name: `Fam Child B ${seq}`, parentId: parent.id } });
    // The invoice belongs to childB; the payment is childA's — same family (shared parent).
    const sibInv = await finalizedInvoice({ total: 500, customerId: childB.id });
    const payment = await makePayment(childA.id, 500);
    await asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: sibInv.invoiceId, type: "PAYMENT", amount: 300 }],
    }));
    expect(await openBalance(sibInv.invoiceId)).toBe(200);
  });
});

// -------------------------------------------------------------------------------------------
// Step 5: the early-pay discount window.
// -------------------------------------------------------------------------------------------

describe("discountOffer — the early-pay window", () => {
  it("returns discountPercent × the invoice open balance inside the window", async () => {
    const terms = await makeTerms("2.00", 10); // 2/10 Net 30
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-08");
    expect((await asSystem(() => discountOffer(payment.id, inv.invoiceId))).amount).toBe(20); // 2% × 1000
  });

  it("returns 0 once the window has closed", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-28"); // invoiceDate + 20 days
    expect((await asSystem(() => discountOffer(payment.id, inv.invoiceId))).amount).toBe(0);
  });

  it("returns 0 when the terms carry no discount", async () => {
    const terms = await makeTerms(null, null);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-08");
    expect((await asSystem(() => discountOffer(payment.id, inv.invoiceId))).amount).toBe(0);
  });

  it("is inclusive of the last day of the window", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-18"); // invoiceDate + 10 days exactly
    expect((await asSystem(() => discountOffer(payment.id, inv.invoiceId))).amount).toBe(20);
  });

  // #79. The discount read the invoice CUSTOMER's current terms relation, so reassigning a customer
  // rewrote what invoices already in their hands were worth — in BOTH directions. An invoice is
  // frozen paper (§5.4): it now carries the numbers behind its own `termsName`.
  it("keeps the discount its ISSUED terms offered when the customer is moved off them (#79)", async () => {
    const issued = await makeTerms("2.00", 10); // 2/10 Net 30 on the day it was sent
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: issued.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-08");
    expect((await asSystem(() => discountOffer(payment.id, inv.invoiceId))).amount).toBe(20);

    // The customer is moved to plain Net 30 AFTER the paper went out.
    const now = await makeTerms(null, null);
    await prisma.customer.update({ where: { id: inv.customerId }, data: { termsId: now.id } });

    // Before the fix this collapsed to 0 — a discount the customer had been promised in writing.
    expect((await asSystem(() => discountOffer(payment.id, inv.invoiceId))).amount).toBe(20);
  });

  it("does not GRANT a discount the paper never offered (#79, the other direction)", async () => {
    const issued = await makeTerms(null, null); // plain Net 30 on the day it was sent
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: issued.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-08");
    expect((await asSystem(() => discountOffer(payment.id, inv.invoiceId))).amount).toBe(0);

    const now = await makeTerms("2.00", 10);
    await prisma.customer.update({ where: { id: inv.customerId }, data: { termsId: now.id } });

    // Before the fix this became 20 — money off an invoice that never offered any.
    expect((await asSystem(() => discountOffer(payment.id, inv.invoiceId))).amount).toBe(0);
  });

  /**
   * #69 (owner ruling, 2026-08-19): the discount is earned ONLY by a payment that SETTLES the
   * invoice. A partial payment inside the window earns nothing at all.
   *
   * The BASIS did not change — the eligible figure is still `discountPercent × the open balance`,
   * which is what every test above pins. What changed is that the figure is only OFFERED when this
   * payment's unapplied cash can actually settle the remainder net of it (`cash ≥ open − eligible`).
   * The offer and the save must agree, or the apply grid would show a "Take 20.00" checkbox that
   * `applyPayment` then refuses.
   */
  it("offers nothing when this payment's cash cannot settle the invoice (#69)", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 500, "2026-08-08"); // a part payment, in window
    expect((await asSystem(() => discountOffer(payment.id, inv.invoiceId))).amount).toBe(0);
  });

  it("offers the figure when the cash covers the remainder net of the discount (#69)", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    // 980.00 is exactly what a customer taking 2/10 on a 1,000.00 invoice remits.
    const payment = await makePayment(inv.customerId, 980, "2026-08-08");
    expect((await asSystem(() => discountOffer(payment.id, inv.invoiceId))).amount).toBe(20);
  });

  it("offers nothing one cent short of settling (#69, the boundary)", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 979.99, "2026-08-08");
    expect((await asSystem(() => discountOffer(payment.id, inv.invoiceId))).amount).toBe(0);
  });

  /** The half of the ruling that is easy to lose: settlement is judged against what is STILL OPEN,
   *  not against the original total. A customer who part-paid earlier can still settle the
   *  remainder early and earn the percentage on what remains. */
  it("offers on the REMAINDER when a later payment settles what an earlier one left (#69)", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const first = await makePayment(inv.customerId, 500, "2026-08-08");
    await asSystem(() => applyPayment({
      paymentId: first.id, lines: [{ invoiceId: inv.invoiceId, type: "PAYMENT", amount: 500 }],
    }));
    // 490 settles the remaining 500 net of 2% of it.
    const second = await makePayment(inv.customerId, 490, "2026-08-08");
    expect((await asSystem(() => discountOffer(second.id, inv.invoiceId))).amount).toBe(10);
  });

  /** Cash this payment has ALREADY spent elsewhere is not available to settle this invoice. */
  it("counts only the payment's UNAPPLIED cash toward settling (#69)", async () => {
    const terms = await makeTerms("2.00", 10);
    const a = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const b = await finalizedInvoice({
      total: 1000, invoiceDate: "2026-08-08", termsId: terms.id, customerId: a.customerId });
    const payment = await makePayment(a.customerId, 1000, "2026-08-08");
    expect((await asSystem(() => discountOffer(payment.id, b.invoiceId))).amount).toBe(20);

    // Spend 500 of it on invoice A: 500 is left, which no longer settles B's 1,000.
    await asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: a.invoiceId, type: "PAYMENT", amount: 500 }],
    }));
    expect((await asSystem(() => discountOffer(payment.id, b.invoiceId))).amount).toBe(0);
  });

  it("refuses to APPLY a discount the issued terms never offered, not just to display none (#79)", async () => {
    // The guard that matters: `discountOffer` feeds the UI, but `applyPayment` caps the DISCOUNT
    // line independently. Both must read the frozen pair or the save would still let one through.
    const issued = await makeTerms(null, null);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: issued.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-08");
    const now = await makeTerms("2.00", 10);
    await prisma.customer.update({ where: { id: inv.customerId }, data: { termsId: now.id } });

    await expect(asSystem(() => applyPayment({
      paymentId: payment.id,
      lines: [{ invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 20 }],
    // Pinned to the exact refusal: several other messages in `resolveReason` also say "discount",
    // so a loose /discount/i could pass through the wrong branch entirely. Since #175 the three
    // date/history causes are three different sentences, so the exact string also pins WHICH of
    // them refused — this one is the frozen terms, not the window and not a spent entitlement.
    }))).rejects.toMatchObject({
      status: 400,
      message: "this invoice was issued under terms that carry no early-pay discount",
    });
  });

  // -----------------------------------------------------------------------------------------
  // #155 arm 2 — the offer says WHY it is zero. Every `.amount` assertion above is unchanged; what
  // is new is the blocker beside it and, for the one operator-fixable blocker, the two figures the
  // apply grid's hint is built from. This is the ONLY mechanised coverage arm 2 can have below the
  // E2E flows: the rendering itself lives in a `.tsx` and there is no DOM test environment here.
  // -----------------------------------------------------------------------------------------

  it("carries no blocker when it has a figure to offer (#155 arm 2)", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 980, "2026-08-08");
    expect(await asSystem(() => discountOffer(payment.id, inv.invoiceId))).toEqual({
      amount: 20, blockedBy: null, settlingAmount: null, wouldEarn: null,
    });
  });

  it("names the settling figure and what it earns when the receipt is too small (#155 arm 2)", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 500, "2026-08-08");
    // 980.00 = the 1,000.00 open, net of the 20.00 the settling call would earn. Both figures come
    // from here rather than the client, which knows neither the entitlement cap nor this receipt's
    // unapplied cash.
    expect(await asSystem(() => discountOffer(payment.id, inv.invoiceId))).toEqual({
      amount: 0, blockedBy: "would_not_settle", settlingAmount: 980, wouldEarn: 20,
    });
  });

  it("names the figure one cent short of settling, where the offer itself vanishes (#155 arm 2)", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 979.99, "2026-08-08");
    // The hint is at its most useful exactly here: 0.01 more reaching this invoice earns 20.00, and
    // before arm 2 the cell rendered nothing at all to say so.
    expect(await asSystem(() => discountOffer(payment.id, inv.invoiceId))).toEqual({
      amount: 0, blockedBy: "would_not_settle", settlingAmount: 980, wouldEarn: 20,
    });
  });

  /**
   * **The wording constraint, pinned as arithmetic.** The guard measures this receipt's UNAPPLIED
   * cash, never its face amount — so the natural sentence "remit 980.00 to earn 20.00" is FALSE for
   * a receipt that has already spent part of itself: this 1,000.00 check has a face amount ABOVE the
   * 980.00 figure and is still refused, because 500.00 of it is committed to another invoice.
   *
   * What the hint therefore says is `Applying 980.00 HERE would earn 20.00`, which stays true in
   * both halves below — and the second half proves 980.00 is the real threshold rather than a
   * decorative number: put the 500.00 back and the offer appears, at exactly the promised 20.00.
   */
  it("names a figure that stays true for a receipt already part-spent elsewhere (#155 arm 2)", async () => {
    const terms = await makeTerms("2.00", 10);
    const a = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const b = await finalizedInvoice({
      total: 1000, invoiceDate: "2026-08-08", termsId: terms.id, customerId: a.customerId });
    const payment = await makePayment(a.customerId, 1000, "2026-08-08");
    await asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: a.invoiceId, type: "PAYMENT", amount: 500 }],
    }));

    const offer = await asSystem(() => discountOffer(payment.id, b.invoiceId));
    expect(offer).toEqual({ amount: 0, blockedBy: "would_not_settle", settlingAmount: 980, wouldEarn: 20 });
    // The discrepancy the sentence has to survive: the check is BIG enough on paper and still blocked.
    expect(payment.amount.toNumber()).toBeGreaterThan(Number(offer.settlingAmount));

    const spent = await prisma.application.findFirstOrThrow({
      where: { invoiceId: a.invoiceId, type: "PAYMENT", deletedAt: null } });
    await asSystem(() => voidApplication(spent.id, "applied to the wrong invoice"));
    expect(await asSystem(() => discountOffer(payment.id, b.invoiceId))).toEqual({
      amount: 20, blockedBy: null, settlingAmount: null, wouldEarn: null,
    });
  });

  it("names the REMAINING open balance's figure, not the original total's (#155 arm 2)", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const first = await makePayment(inv.customerId, 500, "2026-08-08");
    await asSystem(() => applyPayment({
      paymentId: first.id, lines: [{ invoiceId: inv.invoiceId, type: "PAYMENT", amount: 500 }],
    }));
    // 500.00 still open -> 10.00 eligible -> 490.00 settles it. A hint naming 980.00/20.00 here
    // would send the operator after a figure twice what the invoice still needs.
    const second = await makePayment(inv.customerId, 400, "2026-08-08");
    expect(await asSystem(() => discountOffer(second.id, inv.invoiceId))).toEqual({
      amount: 0, blockedBy: "would_not_settle", settlingAmount: 490, wouldEarn: 10,
    });
  });

  /** The three SILENT blockers (owner ruling: §5.14 does not ask you to narrate a dead end). Each
   *  is named on the server anyway — a read that cannot say why it answered zero is the defect —
   *  and each carries NEITHER figure, which is what keeps the apply grid's cell empty for them. */
  it("blames the issued terms, silently, when they carry no discount (#155 arm 2)", async () => {
    const terms = await makeTerms(null, null);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-08");
    expect(await asSystem(() => discountOffer(payment.id, inv.invoiceId))).toEqual({
      amount: 0, blockedBy: "no_terms_discount", settlingAmount: null, wouldEarn: null,
    });
  });

  it("blames the closed window, silently, when the receipt is late (#155 arm 2)", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    // A receipt that could settle it outright — so the ONLY thing wrong is the date, and naming
    // `window_closed` rather than `would_not_settle` is what keeps the cell silent.
    const payment = await makePayment(inv.customerId, 1000, "2026-08-28");
    expect(await asSystem(() => discountOffer(payment.id, inv.invoiceId))).toEqual({
      amount: 0, blockedBy: "window_closed", settlingAmount: null, wouldEarn: null,
    });
  });

  it("blames the spent entitlement, silently, after a void reopens the invoice (#155 arm 2)", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-08");
    await asSystem(() => applyPayment({
      paymentId: payment.id, lines: [
        { invoiceId: inv.invoiceId, type: "PAYMENT", amount: 980 },
        { invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 20 },
      ],
    }));
    // Voiding the PAYMENT reopens 980.00 with the 20.00 entitlement already given away (#81). The
    // receipt's whole 1,000.00 is unapplied again, so the SETTLEMENT test would pass — proving the
    // blocker is ordered correctly and the operator is not told to remit more for nothing.
    const paid = await prisma.application.findFirstOrThrow({
      where: { invoiceId: inv.invoiceId, type: "PAYMENT", deletedAt: null } });
    await asSystem(() => voidApplication(paid.id, "applied to the wrong invoice"));
    expect(await asSystem(() => discountOffer(payment.id, inv.invoiceId))).toEqual({
      amount: 0, blockedBy: "entitlement_spent", settlingAmount: null, wouldEarn: null,
    });
  });
});

// -------------------------------------------------------------------------------------------
// Task 13 reads: invoiceOpenBalanceById + openInvoicesForPayer. Not part of Task 7's original
// surface — added for the batch-apply screen, which needs a per-invoice open balance and a
// pickable list of a payer's (and its family's) open invoices, neither of which any existing
// route surfaces (see the file-header comment above `openInvoicesForPayer`).
// -------------------------------------------------------------------------------------------

describe("invoiceOpenBalanceById", () => {
  it("returns the full total for a fresh invoice and the reduced balance after a payment", async () => {
    const inv = await finalizedInvoice({ total: 1000 });
    expect(await asSystem(() => invoiceOpenBalanceById(inv.invoiceId))).toBe(1000);
    const payment = await makePayment(inv.customerId, 600);
    await asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "PAYMENT", amount: 600 }],
    }));
    expect(await asSystem(() => invoiceOpenBalanceById(inv.invoiceId))).toBe(400);
  });

  it("404s a missing invoice", async () => {
    await expect(asSystem(() => invoiceOpenBalanceById("nope"))).rejects.toMatchObject({ status: 404 });
  });
});

describe("openInvoicesForPayer", () => {
  it("lists a standalone payer's own open finalized invoices only", async () => {
    const invA = await finalizedInvoice({ total: 1000 });
    const invB = await finalizedInvoice({ total: 500 }); // different customer — must not leak in
    const rows = await asSystem(() => openInvoicesForPayer(invA.customerId));
    expect(rows.map((r) => r.id)).toEqual([invA.invoiceId]);
    expect(rows.map((r) => r.id)).not.toContain(invB.invoiceId);
    expect(rows[0].open).toBe(1000);
    expect(rows[0].total).toBe(1000);
  });

  it("excludes a fully-settled invoice and a CREDIT-kind document", async () => {
    const inv = await finalizedInvoice({ total: 300 });
    const payment = await makePayment(inv.customerId, 300);
    await asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "PAYMENT", amount: 300 }],
    }));
    seq += 1;
    const order = await prisma.order.create({
      data: {
        orderNumber: 501000 + seq, customerId: inv.customerId, status: "SHIPPED",
        receivedDate: parseDateOnly("2026-08-01"), requestDate: parseDateOnly("2026-08-01"),
      },
    });
    await prisma.invoice.create({
      data: {
        kind: "CREDIT", status: "FINALIZED", orderId: order.id, customerId: inv.customerId,
        invoiceDate: parseDateOnly("2026-08-08"), total: -100, finalizedAt: new Date(),
      },
    });
    expect(await asSystem(() => openInvoicesForPayer(inv.customerId))).toEqual([]);
  });

  it("rolls up a PARENT payer's own invoices plus its children's", async () => {
    seq += 1;
    const parent = await prisma.customer.create({ data: { code: `APP${seq}`, name: `Parent ${seq}` } });
    const child = await prisma.customer.create({ data: { code: `APCH${seq}`, name: `Child ${seq}`, parentId: parent.id } });
    async function invoiceFor(customerId: string, total: number) {
      seq += 1;
      const order = await prisma.order.create({
        data: {
          orderNumber: 502000 + seq, customerId, status: "SHIPPED",
          receivedDate: parseDateOnly("2026-08-01"), requestDate: parseDateOnly("2026-08-01"),
        },
      });
      return prisma.invoice.create({
        data: {
          kind: "INVOICE", status: "FINALIZED", orderId: order.id, customerId,
          invoiceDate: parseDateOnly("2026-08-08"), total, finalizedAt: new Date(),
        },
      });
    }
    const parentInv = await invoiceFor(parent.id, 100);
    const childInv = await invoiceFor(child.id, 200);
    const rows = await asSystem(() => openInvoicesForPayer(parent.id));
    expect(rows.map((r) => r.id).sort()).toEqual([parentInv.id, childInv.id].sort());
  });

  it("404s a missing customer", async () => {
    await expect(asSystem(() => openInvoicesForPayer("nope"))).rejects.toMatchObject({ status: 404 });
  });
});

describe("applyPayment — DISCOUNT line", () => {
  it("refuses a DISCOUNT line outside the window", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-28");
    await expect(asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 20 }],
      // #175: the window, not the terms and not the entitlement. These terms DO carry a discount and
      // nothing has been taken, so a message naming either of those would be false here.
    }))).rejects.toMatchObject({
      status: 400,
      // #178: names when the window ran through — invoiceDate 2026-08-08 + 10 days — so the operator
      // does not have to open the invoice and do the arithmetic. Byte-exact so the deadline can never
      // silently drop back out of the sentence.
      message: "this payment is dated after the invoice's early-pay discount window, which ran through 2026-08-18",
    });
  });

  it("applies a DISCOUNT inside the window and stamps reason 'early-pay terms'", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 980, "2026-08-08");
    await asSystem(() => applyPayment({
      paymentId: payment.id, lines: [
        { invoiceId: inv.invoiceId, type: "PAYMENT", amount: 980 },
        { invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 20 },
      ],
    }));
    expect(await openBalance(inv.invoiceId)).toBe(0); // 980 paid + 20 discounted
    const disc = await prisma.application.findFirstOrThrow({ where: { invoiceId: inv.invoiceId, type: "DISCOUNT" } });
    expect(disc.reason).toBe("early-pay terms");
    const entry = await prisma.auditLog.findFirst({
      where: { entity: "application", entityId: disc.id, action: "create" },
    });
    expect((entry!.after as Record<string, unknown>).reason).toBe("early-pay terms");
  });

  // FIX (Codex): the early-pay window opening does NOT license waiving the whole receivable as a
  // "discount" — a DISCOUNT line is capped at discountPercent × the open balance.
  it("refuses a DISCOUNT line greater than the eligible early-pay amount, naming it", async () => {
    const terms = await makeTerms("2.00", 10); // 2/10 → eligible 20 on a 1000 invoice
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-08");
    await expect(asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 1000 }],
    }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/discount exceeds the eligible early-pay amount of 20/),
    });
    expect(await prisma.application.count({ where: { invoiceId: inv.invoiceId } })).toBe(0);
  });

  /**
   * #69 (owner ruling, 2026-08-19) — the SETTLEMENT guard, `applyPayment`'s independent half.
   *
   * This DISCOUNT line is inside the window, is exactly the eligible 20.00, and was ACCEPTED before
   * the ruling. It is refused now because nothing in the call settles the invoice: 20.00 of discount
   * against a 1,000.00 open balance is a 980.00 receivable the shop was never paid for early. The
   * message names the rule — the flat "no early-pay discount applies" this branch threw for every
   * other cause until #175 would have sent the operator hunting for a terms or window problem that
   * isn't there.
   */
  it("refuses a DISCOUNT that does not settle the invoice — the settlement rule (#69)", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-08");
    await expect(asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 20 }],
    }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/earned only by a payment that settles the invoice/),
    });
    expect(await prisma.application.count({ where: { invoiceId: inv.invoiceId } })).toBe(0);
  });

  it("refuses a DISCOUNT riding on a PARTIAL payment (#69)", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-08");
    await expect(asSystem(() => applyPayment({
      paymentId: payment.id, lines: [
        { invoiceId: inv.invoiceId, type: "PAYMENT", amount: 500 },
        { invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 20 },
      ],
    }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/earned only by a payment that settles the invoice/),
    });
    // The whole call rolls back — the 500.00 payment does not land without its refused discount.
    expect(await prisma.application.count({ where: { invoiceId: inv.invoiceId } })).toBe(0);
  });

  /**
   * LOAD-BEARING (brief): the cash figure is pre-aggregated from the whole payload BEFORE the
   * sequential per-line loop. Derive it inside the loop instead and the same request passes or
   * fails on the ORDER its lines happen to arrive in — `[DISCOUNT, PAYMENT]` refused,
   * `[PAYMENT, DISCOUNT]` accepted. The UI happens to emit PAYMENT first (BatchDetail.tsx), which
   * is exactly why this needs a test rather than a habit.
   */
  it("judges settlement on the whole payload, whatever order the lines arrive in (#69)", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 980, "2026-08-08");
    await asSystem(() => applyPayment({
      paymentId: payment.id, lines: [
        { invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 20 }, // discount FIRST
        { invoiceId: inv.invoiceId, type: "PAYMENT", amount: 980 },
      ],
    }));
    expect(await openBalance(inv.invoiceId)).toBe(0);
  });

  /**
   * A WRITE_OFF does not settle an invoice for this purpose. The owner's ruling is that the
   * discount is earned by a full early PAYMENT; a short-pay the shop absorbs is the opposite of
   * being paid early, so cash + discount — never cash + discount + write-off — is what has to
   * cover the open balance. (The invoice does land at zero here; it still earns no discount.)
   */
  it("does not let a WRITE_OFF stand in for the cash that earns the discount (#69)", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-08");
    await expect(asSystem(() => applyPayment({
      paymentId: payment.id, lines: [
        { invoiceId: inv.invoiceId, type: "PAYMENT", amount: 950 },
        { invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 20 },
        { invoiceId: inv.invoiceId, type: "WRITE_OFF", amount: 30, reason: "short pay" },
      ],
    }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/earned only by a payment that settles the invoice/),
    });
    expect(await prisma.application.count({ where: { invoiceId: inv.invoiceId } })).toBe(0);
  });

  /** The pre-aggregation is keyed PER INVOICE: cash aimed at invoice A can never settle invoice B. */
  it("does not let one invoice's cash settle another invoice's discount (#69)", async () => {
    const terms = await makeTerms("2.00", 10);
    const a = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const b = await finalizedInvoice({
      total: 1000, invoiceDate: "2026-08-08", termsId: terms.id, customerId: a.customerId });
    const payment = await makePayment(a.customerId, 2000, "2026-08-08");
    await expect(asSystem(() => applyPayment({
      paymentId: payment.id, lines: [
        { invoiceId: a.invoiceId, type: "PAYMENT", amount: 1000 },
        { invoiceId: b.invoiceId, type: "DISCOUNT", amount: 20 },
      ],
    }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/earned only by a payment that settles the invoice/),
    });
    expect(await prisma.application.count()).toBe(0);
  });

  /**
   * #81 (P1) — the cap was PER LINE, not aggregate.
   *
   * `APPLY.lines` permits repeated lines against the same invoice, and `resolveReason` derived
   * eligibility only from applications persisted BEFORE the call — so `elig` was recomputed
   * identically for every line in one request. Fifty $20 lines each passed the $20 per-line check,
   * the running open-balance guard permitted the $1,000 aggregate, and the entire receivable was
   * waived as an "early-pay discount". The per-line cap that closed the single-line case
   * (`bb40d66`) is what made this look guarded.
   */
  it("refuses repeated DISCOUNT lines that together exceed the eligible amount — the fifty-line waiver", async () => {
    const terms = await makeTerms("2.00", 10); // 2/10 → eligible 20 on a 1000 invoice
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-08");

    await expect(asSystem(() => applyPayment({
      paymentId: payment.id,
      lines: Array.from({ length: 50 }, () => ({
        invoiceId: inv.invoiceId, type: "DISCOUNT" as const, amount: 20,
      })),
    }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/discount exceeds the eligible early-pay amount of 20/),
    });

    // The whole call rolls back — not "the first eligible 20 landed and the rest were refused".
    expect(await prisma.application.count({ where: { invoiceId: inv.invoiceId } })).toBe(0);
    expect(await openBalance(inv.invoiceId)).toBe(1000);
  });

  it("refuses a SECOND discount line that tips a legal first one over the cap", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-08");

    // 15 + 10 = 25 > 20. Each line alone would pass the per-line check. The payment settles the
    // invoice (975 + 25 = 1000) so the #69 settlement guard passes and the CAP is what refuses —
    // without that cash the refusal would come from the settlement guard and this test would be
    // pinning the wrong rule.
    await expect(asSystem(() => applyPayment({
      paymentId: payment.id,
      lines: [
        { invoiceId: inv.invoiceId, type: "PAYMENT", amount: 975 },
        { invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 15 },
        { invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 10 },
      ],
    }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/discount exceeds the eligible early-pay amount of 20/),
    });
    expect(await prisma.application.count({ where: { invoiceId: inv.invoiceId } })).toBe(0);
  });

  it("still allows split discount lines that together stay within the cap", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-08");

    // The aggregate cap must not become "one discount line per invoice" — 12 + 8 = 20 is legal.
    // Both lines are judged against the payload's WHOLE discount total (980 + 12 + 8 = 1000), so
    // the first one is not refused for leaving 8.00 open — the #69 pre-aggregation, again.
    await asSystem(() => applyPayment({
      paymentId: payment.id,
      lines: [
        { invoiceId: inv.invoiceId, type: "PAYMENT", amount: 980 },
        { invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 12 },
        { invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 8 },
      ],
    }));
    expect(await prisma.application.count({ where: { invoiceId: inv.invoiceId, type: "DISCOUNT" } })).toBe(2);
    expect(await openBalance(inv.invoiceId)).toBe(0);
  });

  /**
   * The CROSS-REQUEST half of the cap (#81, raised independently by Codex on MR !129).
   *
   * The in-request tally alone did nothing here, because every call started its tally at zero and
   * `discountFor` is a percentage of the CURRENT open balance — which a discount reduces. So a
   * second call was offered a fresh, only slightly smaller entitlement: $20, then $19.60 of the
   * remaining $980, then $19.21… converging on the whole receivable. Measured before the fix: the
   * second call took its $19.60 and the invoice sat at $960.40 on a nominal 2% entitlement.
   *
   * The ceiling is now a percentage of the STABLE invoice total minus the discount already taken,
   * floored against the current per-call offer — the tighter of the two, never the looser, so no
   * terms-policy question is decided (see `remainingDiscountFor`).
   */
  it("refuses a SECOND discount request once the entitlement is spent — the creep is closed", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-08");

    await asSystem(() => applyPayment({
      paymentId: payment.id, lines: [
        { invoiceId: inv.invoiceId, type: "PAYMENT", amount: 980 },
        { invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 20 },
      ],
    }));
    // Voiding the PAYMENT reopens the invoice with the entitlement already spent — since #69 that is
    // the ONLY way to reach the state this test is about (a live DISCOUNT on a still-open invoice),
    // because a discount that does not settle can no longer be written in the first place.
    const paid = await prisma.application.findFirstOrThrow({
      where: { invoiceId: inv.invoiceId, type: "PAYMENT", deletedAt: null } });
    await asSystem(() => voidApplication(paid.id, "applied to the wrong invoice"));
    expect(await openBalance(inv.invoiceId)).toBe(980);

    // The entitlement is spent, so the UI is offered nothing — it must never show an amount the
    // save would refuse.
    expect((await asSystem(() => discountOffer(payment.id, inv.invoiceId))).amount).toBe(0);

    // Measured before the #81 fix: this second request took its 19.60 and left the invoice at
    // 960.40 on a nominal 2% entitlement. It settles (960.40 + 19.60 = 980), so #69's guard passes
    // it through and the ENTITLEMENT cap is what refuses — which is the rule under test.
    await expect(asSystem(() => applyPayment({
      paymentId: payment.id, lines: [
        { invoiceId: inv.invoiceId, type: "PAYMENT", amount: 960.4 },
        { invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 19.6 },
      ],
      // #175: the ENTITLEMENT, named as such. The window is open and the terms carry 2/10 — the only
      // thing wrong is that the 20.00 has already been given away, and the refusal now says so.
    }))).rejects.toMatchObject({
      status: 400,
      message: "this invoice has no early-pay discount left to take",
    });
    expect(await openBalance(inv.invoiceId)).toBe(980); // unmoved
  });

  /**
   * #69's interaction with the #81 entitlement cap, pinned because it is a real behavior change and
   * it is NOT the settlement guard doing it.
   *
   * Splitting the entitlement across two REQUESTS used to be legal (12 now, 8 later). It no longer
   * is, because every request carrying a DISCOUNT must now settle the invoice. The remaining
   * two-step shape — pay 980 today, take the 20 tomorrow — passes the settlement guard (a
   * DISCOUNT-only call against a 20.00 remainder DOES settle it) and is refused by the cap instead:
   * the eligible figure is 2% of the 20.00 still open, i.e. 0.40. That refusal predates this change
   * and is unchanged by it — the assertion pins the CAP's message precisely so a future reader can
   * see the settlement guard let it through.
   *
   * The 0.40 the cap does offer cannot be taken either (0.40 does not settle 20.00), so in practice
   * a discount is now takeable only in the same call as the payment that settles the invoice.
   */
  it("leaves the entitlement cap — not the settlement guard — refusing the two-step discount", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-08");

    await asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "PAYMENT", amount: 980 }],
    }));
    expect(await openBalance(inv.invoiceId)).toBe(20);
    expect((await asSystem(() => discountOffer(payment.id, inv.invoiceId))).amount).toBe(0.4);

    await expect(asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 20 }],
    }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/discount exceeds the eligible early-pay amount of 0.4/),
    });
    await expect(asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 0.4 }],
    }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/earned only by a payment that settles the invoice/),
    });
    expect(await openBalance(inv.invoiceId)).toBe(20); // unmoved by either refusal
  });

  /**
   * The ceiling must never be LOOSER than the per-call offer, or closing the creep would quietly
   * widen the partial-payment case: on a half-paid $1,000 invoice today's rule offers 2% of the
   * $500 remaining, while the entitlement rule alone would allow the full $20. The minimum keeps
   * today's answer.
   */
  it("keeps the per-call offer when it is the smaller of the two — no policy widening", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-08");

    await asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "PAYMENT", amount: 500 }],
    }));
    // 2% of the remaining 500 = 10, which is BELOW the 20 entitlement — so 10 is the answer.
    expect((await asSystem(() => discountOffer(payment.id, inv.invoiceId))).amount).toBe(10);
    // 480 + 20 settles the remaining 500, so #69's guard passes and the CAP is what refuses the 20.
    await expect(asSystem(() => applyPayment({
      paymentId: payment.id, lines: [
        { invoiceId: inv.invoiceId, type: "PAYMENT", amount: 480 },
        { invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 20 },
      ],
    }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/discount exceeds the eligible early-pay amount of 10/),
    });
  });

  /** A VOIDED discount frees its entitlement again — the same "voided counts for nothing" rule
   *  every ar-balances sum applies, so a mis-keyed discount can be corrected and re-taken. */
  it("restores the entitlement when a discount is voided", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-08");
    await asSystem(() => applyPayment({
      paymentId: payment.id, lines: [
        { invoiceId: inv.invoiceId, type: "PAYMENT", amount: 980 },
        { invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 20 },
      ],
    }));
    expect((await asSystem(() => discountOffer(payment.id, inv.invoiceId))).amount).toBe(0);

    const app = await prisma.application.findFirstOrThrow({
      where: { invoiceId: inv.invoiceId, type: "DISCOUNT", deletedAt: null } });
    await asSystem(() => voidApplication(app.id, "keyed the wrong discount"));

    // The entitlement is free again: 0.40 is 2% of the 20.00 the void reopened, which is only
    // offered at all because the consumed 20.00 no longer counts (it would be a flat 0 otherwise).
    expect((await asSystem(() => discountOffer(payment.id, inv.invoiceId))).amount).toBe(0.4);

    // Void the payment too and the invoice is back where it started — a full 2% of 1,000.00.
    const paid = await prisma.application.findFirstOrThrow({
      where: { invoiceId: inv.invoiceId, type: "PAYMENT", deletedAt: null } });
    await asSystem(() => voidApplication(paid.id, "keyed the wrong invoice"));
    expect((await asSystem(() => discountOffer(payment.id, inv.invoiceId))).amount).toBe(20);
  });

  it("caps each invoice on its own — one invoice's discount does not consume another's", async () => {
    const terms = await makeTerms("2.00", 10);
    const a = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    // Same customer, so one payment can settle both and the running maps are keyed per invoice.
    const b = await finalizedInvoice({
      total: 1000, invoiceDate: "2026-08-08", termsId: terms.id, customerId: a.customerId });
    const payment = await makePayment(a.customerId, 2000, "2026-08-08");

    // Each invoice is settled by its own cash + its own 20.00 discount (#69), and each gets the
    // full entitlement — one invoice's discount never eats into the other's.
    await asSystem(() => applyPayment({
      paymentId: payment.id,
      lines: [
        { invoiceId: a.invoiceId, type: "PAYMENT", amount: 980 },
        { invoiceId: a.invoiceId, type: "DISCOUNT", amount: 20 },
        { invoiceId: b.invoiceId, type: "PAYMENT", amount: 980 },
        { invoiceId: b.invoiceId, type: "DISCOUNT", amount: 20 },
      ],
    }));
    expect(await openBalance(a.invoiceId)).toBe(0);
    expect(await openBalance(b.invoiceId)).toBe(0);
    expect(await prisma.application.count({ where: { type: "DISCOUNT", deletedAt: null } })).toBe(2);
  });

  // -----------------------------------------------------------------------------------------
  // #175 — the offer and the save name the SAME blocker.
  //
  // `discountOffer` has told the four blockers apart since #155 arm 2; `resolveReason`, one function
  // later, threw one flat sentence for three of them. The fix is not the wording. It is that both
  // now read the eligible figure AND its blocker from one composition (`eligibleDiscountFor`), so
  // they cannot drift into disagreeing about a single invoice — which is what #69 and #81 were both
  // about, and what a second copy of the window/cap arithmetic would reintroduce.
  //
  // These four pin the agreement rather than the prose: each asserts the save's message is
  // `discountBlockMessage` OF THE BLOCK THE OFFER JUST REPORTED, so a save that resolved some other
  // blocker fails here however good its own sentence is. The exact strings are pinned separately —
  // three by the cause-specific tests above (#79 terms / outside the window / entitlement spent) and
  // the fourth by the byte-exact settlement test below.
  //
  // `would_not_settle` is the one whose two sides are not the same TEST — the offer asks whether this
  // receipt's unapplied cash could settle the invoice, the save whether the payload exactly does —
  // so it is included precisely because agreement there is a claim worth checking rather than a
  // tautology.
  // -----------------------------------------------------------------------------------------

  const agreementCases: {
    block: DiscountBlock;
    what: string;
    /** `coveredCents`/`openCents` are what the save will compute for the forced line; they reach the
     *  message only for `would_not_settle`, and are the real figures in every case regardless.
     *  `deadline` reaches the message only for `window_closed` (#178) — the date the save names — and
     *  is omitted by the other three, whose sentences ignore it. */
    build: () => Promise<{
      paymentId: string; invoiceId: string; discount: number; coveredCents: number; openCents: number;
      deadline?: Date;
    }>;
  }[] = [
    {
      block: "no_terms_discount",
      what: "the issued terms carry none",
      build: async () => {
        const terms = await makeTerms(null, null);
        const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
        const payment = await makePayment(inv.customerId, 1000, "2026-08-08");
        return { paymentId: payment.id, invoiceId: inv.invoiceId, discount: 20, coveredCents: 2000, openCents: 100000 };
      },
    },
    {
      block: "window_closed",
      what: "the receipt is dated past the deadline",
      build: async () => {
        const terms = await makeTerms("2.00", 10);
        const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
        // Big enough to settle outright, so the ONLY thing wrong is the date.
        const payment = await makePayment(inv.customerId, 1000, "2026-08-28");
        // invoiceDate 2026-08-08 + 10 days — the deadline the save names (#178). formatDateOnly reads
        // UTC, so this renders as 2026-08-18 to match the save's threaded `termsBlockFor` deadline.
        return {
          paymentId: payment.id, invoiceId: inv.invoiceId, discount: 20, coveredCents: 2000, openCents: 100000,
          deadline: new Date("2026-08-18T00:00:00.000Z"),
        };
      },
    },
    {
      block: "entitlement_spent",
      what: "a void reopened an invoice whose 20.00 is already given away",
      build: async () => {
        const terms = await makeTerms("2.00", 10);
        const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
        const payment = await makePayment(inv.customerId, 1000, "2026-08-08");
        await asSystem(() => applyPayment({
          paymentId: payment.id, lines: [
            { invoiceId: inv.invoiceId, type: "PAYMENT", amount: 980 },
            { invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 20 },
          ],
        }));
        const paid = await prisma.application.findFirstOrThrow({
          where: { invoiceId: inv.invoiceId, type: "PAYMENT", deletedAt: null } });
        await asSystem(() => voidApplication(paid.id, "applied to the wrong invoice"));
        // 980.00 open again (the live 20.00 DISCOUNT still counts), and 19.60 is 2% of it — a figure
        // the window and the open balance both allow, so ONLY the spent entitlement refuses it.
        return { paymentId: payment.id, invoiceId: inv.invoiceId, discount: 19.6, coveredCents: 1960, openCents: 98000 };
      },
    },
    {
      block: "would_not_settle",
      what: "the receipt is too small to close the invoice",
      build: async () => {
        const terms = await makeTerms("2.00", 10);
        const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
        const payment = await makePayment(inv.customerId, 500, "2026-08-08");
        return { paymentId: payment.id, invoiceId: inv.invoiceId, discount: 20, coveredCents: 2000, openCents: 100000 };
      },
    },
  ];

  for (const c of agreementCases) {
    it(`refuses with the blocker the offer reports — ${c.block}: ${c.what} (#175)`, async () => {
      const f = await c.build();
      const offer = await asSystem(() => discountOffer(f.paymentId, f.invoiceId));
      expect(offer.blockedBy).toBe(c.block);
      expect(offer.amount).toBe(0);

      const liveBefore = await prisma.application.count({ where: { deletedAt: null } });
      // Composing from `offer.blockedBy` rather than `c.block` is a CONVENIENCE, not the thing that
      // makes this bite — an earlier comment here claimed it was. By this point `expect(offer
      // .blockedBy).toBe(c.block)` above has already thrown on any mismatch, so the two forms are
      // exactly equivalent (#175 review, Minor 1; corrected because the commit right before this one
      // fixed the same class of overclaim in a test comment).
      //
      // WHAT ACTUALLY PINS AGREEMENT, and why both sides cannot be wrong together: the offer is
      // pinned to a hard-coded label on the line above, and each of the four sentences is pinned to
      // its own literal elsewhere in this file. So the save must throw exactly THAT cause's literal —
      // resolve a different blocker and this fails, even though the sentence thrown is a real one
      // from the same table.
      await expect(asSystem(() => applyPayment({
        paymentId: f.paymentId,
        lines: [{ invoiceId: f.invoiceId, type: "DISCOUNT", amount: f.discount }],
      }))).rejects.toMatchObject({
        status: 400,
        message: discountBlockMessage(offer.blockedBy!, {
          coveredCents: f.coveredCents, openCents: f.openCents,
        }, f.deadline),
      });
      // Nothing landed: the refusal rolls the whole call back, in every one of the four.
      expect(await prisma.application.count({ where: { deletedAt: null } })).toBe(liveBefore);
    });
  }

  /**
   * #175 moved #69's settlement sentence into `discountBlockMessage` VERBATIM. Pinned byte-exact
   * here, independently of that function, because the agreement test above composes its expectation
   * from the implementation and would therefore pass on any two strings that happened to match —
   * including a re-worded pair. This one fails if the sentence changes at all.
   */
  it("leaves #69's settlement sentence exactly as it was (#175)", async () => {
    const terms = await makeTerms("2.00", 10);
    const inv = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const payment = await makePayment(inv.customerId, 1000, "2026-08-08");
    await expect(asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "DISCOUNT", amount: 20 }],
    }))).rejects.toMatchObject({
      status: 400,
      message: "an early-pay discount is earned only by a payment that settles the invoice"
        + " — this covers 20 of the 1000 open",
    });
  });
});

// -------------------------------------------------------------------------------------------
// Step 8: a write-off needs a reason; the reason is stored and audited.
// -------------------------------------------------------------------------------------------

describe("applyPayment — WRITE_OFF line", () => {
  it("refuses a WRITE_OFF with no reason", async () => {
    const inv = await finalizedInvoice({ total: 1000 });
    const payment = await makePayment(inv.customerId, 1000);
    await expect(asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "WRITE_OFF", amount: 100 }],
    }))).rejects.toMatchObject({ status: 400, message: "a write-off needs a reason" });
    expect(await prisma.application.count()).toBe(0);
  });

  it("refuses a WRITE_OFF whose reason is only whitespace", async () => {
    const inv = await finalizedInvoice({ total: 1000 });
    const payment = await makePayment(inv.customerId, 1000);
    await expect(asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "WRITE_OFF", amount: 100, reason: "   " }],
    }))).rejects.toMatchObject({ status: 400, message: "a write-off needs a reason" });
  });

  // Owner ruling 17 of the 2026-11-26 screen review, row T61. The apply grid refuses a write-off
  // Reason past its limit by the row's document (payment-apply-payload), and that figure is the one
  // this schema reads from src/lib/money-boxes.ts. Spelled out here, never read from the leaf. The
  // schema measures the reason as sent, before the service trims it: the grid sends it trimmed, so
  // the grid measures the trimmed text.
  it("a WRITE_OFF reason is stored at 4,000 characters, and refused at 4,001 as sent (ruling 17, T61)", async () => {
    const inv = await finalizedInvoice({ total: 1000 });
    const payment = await makePayment(inv.customerId, 1000);
    const writeOff = (reason: string) => asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "WRITE_OFF", amount: 100, reason }],
    }));
    await refusedTooBig(() => writeOff("x".repeat(4001)), ["lines", 0, "reason"], 4000);
    await refusedTooBig(() => writeOff(`${"x".repeat(4000)} `), ["lines", 0, "reason"], 4000);
    expect(await prisma.application.count()).toBe(0);
    await writeOff("x".repeat(4000));
    const app = await prisma.application.findFirstOrThrow({ where: { invoiceId: inv.invoiceId, type: "WRITE_OFF" } });
    expect(app.reason).toBe("x".repeat(4000));
  });

  it("reduces the open balance and records the reason on the application and the audit entry", async () => {
    const inv = await finalizedInvoice({ total: 1000 });
    const payment = await makePayment(inv.customerId, 1000);
    await asSystem(() => applyPayment({
      paymentId: payment.id,
      lines: [{ invoiceId: inv.invoiceId, type: "WRITE_OFF", amount: 100, reason: "  uncollectable remainder  " }],
    }));
    expect(await openBalance(inv.invoiceId)).toBe(900);
    const app = await prisma.application.findFirstOrThrow({ where: { invoiceId: inv.invoiceId, type: "WRITE_OFF" } });
    expect(app.reason).toBe("uncollectable remainder"); // trimmed
    const entry = await prisma.auditLog.findFirst({
      where: { entity: "application", entityId: app.id, action: "create" },
    });
    const after = entry!.after as Record<string, unknown>;
    expect(after.reason).toBe("uncollectable remainder");
    expect(after.type).toBe("WRITE_OFF");
    expect(after.amount).toBe(100);
  });
});

// -------------------------------------------------------------------------------------------
// Step 10: void restores the invoice open balance and the payment on-account.
// -------------------------------------------------------------------------------------------

describe("voidApplication — restores balances", () => {
  it("restores the invoice open balance and the payment on-account", async () => {
    const inv = await finalizedInvoice({ total: 1000 });
    const payment = await makePayment(inv.customerId, 600);
    await asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "PAYMENT", amount: 600 }],
    }));
    const app = await prisma.application.findFirstOrThrow({ where: { invoiceId: inv.invoiceId } });
    expect(await openBalance(inv.invoiceId)).toBe(400);
    expect(await onAccount(payment.id)).toBe(0);

    await asSystem(() => voidApplication(app.id, "misapplied to the wrong invoice"));

    expect(await openBalance(inv.invoiceId)).toBe(1000);
    expect(await onAccount(payment.id)).toBe(600);
    const entry = await prisma.auditLog.findFirst({
      where: { entity: "application", entityId: app.id, action: "delete" },
    });
    expect(entry!.reason).toBe("misapplied to the wrong invoice");
  });

  it("requires a non-blank reason to void", async () => {
    const inv = await finalizedInvoice({ total: 1000 });
    const payment = await makePayment(inv.customerId, 600);
    await asSystem(() => applyPayment({
      paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "PAYMENT", amount: 600 }],
    }));
    const app = await prisma.application.findFirstOrThrow({ where: { invoiceId: inv.invoiceId } });
    await expect(asSystem(() => voidApplication(app.id, "   "))).rejects.toThrow(/reason/i);
    expect(await openBalance(inv.invoiceId)).toBe(400); // untouched
  });

  it("404s a missing or already-voided application", async () => {
    await expect(asSystem(() => voidApplication("nope", "x"))).rejects.toMatchObject({ status: 404 });
  });
});

// -------------------------------------------------------------------------------------------
// Task 8: applyCredit — a finalized CREDIT memo applied to a finalized INVOICE, both balances
// (the invoice's open balance AND the credit's own remaining) guarded under one claim.
// -------------------------------------------------------------------------------------------

describe("applyCredit — both balances guarded", () => {
  it("applies a credit; invoice open drops and credit remaining drops together", async () => {
    const inv = await finalizedInvoice({ total: 1000 });
    const credit = await finalizedCredit({ total: -500, customerId: inv.customerId }); // remaining 500
    expect(await creditOpenRemaining(credit.invoiceId)).toBe(500);

    await asSystem(() => applyCredit({
      creditInvoiceId: credit.invoiceId, invoiceId: inv.invoiceId, amount: 300,
    }));

    expect(await openBalance(inv.invoiceId)).toBe(700);
    expect(await creditOpenRemaining(credit.invoiceId)).toBe(200);
    const app = await prisma.application.findFirstOrThrow({ where: { invoiceId: inv.invoiceId, type: "CREDIT" } });
    expect(app.creditInvoiceId).toBe(credit.invoiceId);
    expect(app.paymentId).toBeNull();
  });

  it("refuses an application that would exceed the credit's remaining", async () => {
    const inv = await finalizedInvoice({ total: 1000 });
    const credit = await finalizedCredit({ total: -500, customerId: inv.customerId }); // remaining 500
    await asSystem(() => applyCredit({
      creditInvoiceId: credit.invoiceId, invoiceId: inv.invoiceId, amount: 300,
    })); // remaining now 200

    await expect(asSystem(() => applyCredit({
      creditInvoiceId: credit.invoiceId, invoiceId: inv.invoiceId, amount: 250,
    }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/exceeds the credit's remaining of 200/),
    });
    // Nothing from the refused call was written.
    expect(await creditOpenRemaining(credit.invoiceId)).toBe(200);
    expect(await openBalance(inv.invoiceId)).toBe(700);
  });

  it("refuses an application that would exceed the invoice's open balance, even with plenty of credit left", async () => {
    const inv = await finalizedInvoice({ total: 100 }); // open only 100
    const credit = await finalizedCredit({ total: -1000, customerId: inv.customerId }); // remaining 1000, plenty

    await expect(asSystem(() => applyCredit({
      creditInvoiceId: credit.invoiceId, invoiceId: inv.invoiceId, amount: 200,
    }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/exceeds the invoice's open balance of 100/),
    });
    expect(await creditOpenRemaining(credit.invoiceId)).toBe(1000); // untouched
    expect(await openBalance(inv.invoiceId)).toBe(100); // untouched
  });

  it("refuses a DRAFT credit source", async () => {
    const credit = await finalizedCredit({ total: -500, status: "DRAFT" });
    const inv = await finalizedInvoice({ total: 1000 });

    await expect(asSystem(() => applyCredit({
      creditInvoiceId: credit.invoiceId, invoiceId: inv.invoiceId, amount: 100,
    }))).rejects.toMatchObject({
      status: 400,
      message: "Only a finalized credit can be applied.",
    });
    expect(await prisma.application.count()).toBe(0);
  });

  // R11c. The test above reaches the first of two places that refuse a draft credit, the unlocked
  // stub pass. The second makes the same check again under the claim, and only a credit unlocked
  // between the two reaches it: no test here races that. So both are held to one sentence from
  // the source: each throws the one constant, and the words are written once.
  it("refuses a DRAFT credit in one sentence, at the stub pass and again under the claim", () => {
    const source = readFileSync(fileURLToPath(new URL("../src/server/applications.ts", import.meta.url)), "utf8");
    expect(source.match(/throw new HttpError\(400, DRAFT_CREDIT_REFUSAL\);/g)).toHaveLength(2);
    expect(source.match(/"[^"\n]*finalized credit can be applied[^"\n]*"/gi)).toEqual(['"Only a finalized credit can be applied."']);
  });

  it("refuses a plain INVOICE as the credit source", async () => {
    const notACredit = await finalizedInvoice({ total: 500 });
    const inv = await finalizedInvoice({ total: 1000 });
    await expect(asSystem(() => applyCredit({
      creditInvoiceId: notACredit.invoiceId, invoiceId: inv.invoiceId, amount: 100,
    }))).rejects.toMatchObject({ status: 400 });
  });

  it("refuses a CREDIT as the application target", async () => {
    const credit = await finalizedCredit({ total: -500 });
    const alsoACredit = await finalizedCredit({ total: -900 });
    await expect(asSystem(() => applyCredit({
      creditInvoiceId: credit.invoiceId, invoiceId: alsoACredit.invoiceId, amount: 100,
    }))).rejects.toMatchObject({ status: 400 });
  });

  it("404s a missing credit or missing target invoice", async () => {
    const credit = await finalizedCredit({ total: -500 });
    const inv = await finalizedInvoice({ total: 1000 });
    await expect(asSystem(() => applyCredit({
      creditInvoiceId: "nope", invoiceId: inv.invoiceId, amount: 100,
    }))).rejects.toMatchObject({ status: 404 });
    await expect(asSystem(() => applyCredit({
      creditInvoiceId: credit.invoiceId, invoiceId: "nope", amount: 100,
    }))).rejects.toMatchObject({ status: 404 });
  });

  it("audits a CREDIT application with real content — type, amount, both FKs, and today's applied date", async () => {
    const inv = await finalizedInvoice({ total: 1000 });
    const credit = await finalizedCredit({ total: -500, customerId: inv.customerId });
    await asSystem(() => applyCredit({
      creditInvoiceId: credit.invoiceId, invoiceId: inv.invoiceId, amount: 300,
    }));
    const app = await prisma.application.findFirstOrThrow({ where: { invoiceId: inv.invoiceId, type: "CREDIT" } });
    const entry = await prisma.auditLog.findFirst({
      where: { entity: "application", entityId: app.id, action: "create" },
    });
    expect(entry).not.toBeNull();
    const after = entry!.after as Record<string, unknown>;
    expect(after.type).toBe("CREDIT");
    expect(after.amount).toBe(300);
    expect(after.invoiceId).toBe(inv.invoiceId);
    expect(after.creditInvoiceId).toBe(credit.invoiceId);
    expect(after.paymentId).toBeNull();
    expect(typeof after.appliedDate).toBe("string"); // formatted "YYYY-MM-DD", not an ISO timestamp
  });

  it("voiding a CREDIT application snapshots its source credit's order number, not a bare cuid (audit.ts SNAPSHOT_INCLUDE carry)", async () => {
    const inv = await finalizedInvoice({ total: 1000 });
    const credit = await finalizedCredit({ total: -500, customerId: inv.customerId });
    await asSystem(() => applyCredit({
      creditInvoiceId: credit.invoiceId, invoiceId: inv.invoiceId, amount: 300,
    }));
    const app = await prisma.application.findFirstOrThrow({ where: { invoiceId: inv.invoiceId, type: "CREDIT" } });

    await asSystem(() => voidApplication(app.id, "issued in error"));

    const entry = await prisma.auditLog.findFirst({
      where: { entity: "application", entityId: app.id, action: "delete" },
    });
    expect(entry).not.toBeNull();
    const before = entry!.before as Record<string, unknown>;
    const snapshotCredit = before.creditInvoice as Record<string, unknown> | null;
    expect(snapshotCredit).not.toBeNull();
    expect(snapshotCredit!.kind).toBe("CREDIT");
    expect((snapshotCredit!.order as Record<string, unknown>).orderNumber).toBe(credit.orderNumber);
  });

  // FIX (Codex): a credit applies only within its OWN customer's family — an unrelated customer's
  // invoice is refused; a sibling division's invoice in the SAME family is allowed.
  it("refuses a credit applied to an unrelated customer's invoice", async () => {
    const credit = await finalizedCredit({ total: -500 });
    const strangerInv = await finalizedInvoice({ total: 1000 }); // a different, unrelated customer
    await expect(asSystem(() => applyCredit({
      creditInvoiceId: credit.invoiceId, invoiceId: strangerInv.invoiceId, amount: 100,
    }))).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/outside this credit's family/),
    });
    expect(await prisma.application.count()).toBe(0);
  });

  it("allows a credit applied to a sibling division's invoice in the same family", async () => {
    seq += 1;
    const parent = await prisma.customer.create({ data: { code: `CFAMP${seq}`, name: `Credit Fam Parent ${seq}` } });
    const childA = await prisma.customer.create({ data: { code: `CFAMA${seq}`, name: `Credit Fam Child A ${seq}`, parentId: parent.id } });
    const childB = await prisma.customer.create({ data: { code: `CFAMB${seq}`, name: `Credit Fam Child B ${seq}`, parentId: parent.id } });
    // The credit belongs to childA; the target invoice to childB — same family (shared parent).
    const credit = await finalizedCredit({ total: -500, customerId: childA.id });
    const sibInv = await finalizedInvoice({ total: 1000, customerId: childB.id });
    await asSystem(() => applyCredit({
      creditInvoiceId: credit.invoiceId, invoiceId: sibInv.invoiceId, amount: 300,
    }));
    expect(await openBalance(sibInv.invoiceId)).toBe(700);
    expect(await creditOpenRemaining(credit.invoiceId)).toBe(200);
  });
});

// -------------------------------------------------------------------------------------------
// #613 (2026-10-22 review, landing unit 21): the Apply panel's one batched read. Each candidate
// row carries the SAME `DiscountOffer` record the pair read (`discountOffer`) answers for that
// payment and invoice, and the open balance the payer list answers, from one read of the payment
// and one of the family's open invoices. The agreement is pinned per blocker, because a batched
// path that re-derived the offer is exactly how the grid and the refusal drift (#69, #81).
// -------------------------------------------------------------------------------------------

describe("paymentCandidates — the batched Apply-panel read (#613)", () => {
  it("answers each open invoice with the pair read's offer and open balance", async () => {
    const terms = await makeTerms("2.00", 10);
    const none = await makeTerms(null, null);
    const offered = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", termsId: terms.id });
    const customerId = offered.customerId;
    const partly = await finalizedInvoice({ total: 1000, invoiceDate: "2026-08-08", customerId, termsId: terms.id });
    const closed = await finalizedInvoice({ total: 300, invoiceDate: "2026-07-01", customerId, termsId: terms.id });
    // A sibling division's invoice under no-discount terms: in the family, offered nothing.
    const sibling = await prisma.customer.create({ data: { code: `BAT${seq}`, name: "Sibling", parentId: customerId, termsId: none.id } });
    const unterms = await finalizedInvoice({ total: 400, invoiceDate: "2026-08-08", customerId: sibling.id, termsId: none.id });
    // 1,000.00 cash: settles `offered` with its discount, so `partly` (its open reduced by an earlier
    // 600.00) and the rest would not settle or carry no window.
    const payment = await makePayment(customerId, 1000, "2026-08-08");
    const earlier = await makePayment(customerId, 600, "2026-08-08");
    await asSystem(() => applyPayment({ paymentId: earlier.id, lines: [{ invoiceId: partly.invoiceId, type: "PAYMENT", amount: 600 }] }));

    const rows = await asSystem(() => paymentCandidates(payment.id, customerId));
    expect(rows.map((r) => r.id).sort()).toEqual([offered.invoiceId, partly.invoiceId, closed.invoiceId, unterms.invoiceId].sort());
    for (const row of rows) {
      const pair = await asSystem(() => discountOffer(payment.id, row.id));
      expect(row.discount, row.id).toEqual(pair);
      expect(row.open, row.id).toBe(await openBalance(row.id));
    }
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(byId[offered.invoiceId].discount).toEqual({ amount: 20, blockedBy: null, settlingAmount: null, wouldEarn: null });
    expect(byId[partly.invoiceId].open).toBe(400);
    expect(byId[closed.invoiceId].discount.blockedBy).toBe("window_closed");
    expect(byId[unterms.invoiceId].discount.blockedBy).toBe("no_terms_discount");
  });

  it("refuses a payment id that names no payment, and lists nothing for a payer with no open invoice", async () => {
    const inv = await finalizedInvoice({ total: 1000 });
    const payment = await makePayment(inv.customerId, 1000);
    await expect(asSystem(() => paymentCandidates("nope", inv.customerId))).rejects.toMatchObject({ status: 404 });
    await asSystem(() => applyPayment({ paymentId: payment.id, lines: [{ invoiceId: inv.invoiceId, type: "PAYMENT", amount: 1000 }] }));
    expect(await asSystem(() => paymentCandidates(payment.id, inv.customerId))).toEqual([]);
  });

  // The offer and the balance on a row are read TOGETHER (the `agingReport` precedent): one
  // read-only RepeatableRead transaction, never Serializable (a display read must not abort an
  // overlapping posting). Captured by plain property save/restore, never `vi.spyOn` on this client.
  it("reads in one RepeatableRead transaction", async () => {
    const inv = await finalizedInvoice({ total: 1000 });
    const payment = await makePayment(inv.customerId, 1000);
    const captured: unknown[] = [];
    const client = prisma as unknown as { $transaction: (...args: unknown[]) => unknown };
    const original = client.$transaction;
    client.$transaction = function (this: unknown, ...args: unknown[]) {
      captured.push(args[1]);
      return original.apply(this, args);
    };
    try {
      await asSystem(() => paymentCandidates(payment.id, inv.customerId));
    } finally {
      delete (client as { $transaction?: unknown }).$transaction;
    }
    expect(client.$transaction).toBe(original);
    expect(captured.map((o) => (o as { isolationLevel?: string } | undefined)?.isolationLevel)).toEqual(["RepeatableRead"]);
  });
});
