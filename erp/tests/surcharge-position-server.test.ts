// Ruling 17, PR 6, Task 4: what the surcharge service does with the values the Surcharges page now
// refuses first (tests/surcharge-self-saving-boxes.test.ts): a Position that is no whole number of
// at least 0, a Percent surcharge sent with no rate and a Flat one with no amount. A page's check
// is true of the server only while the server refuses the same value, so each refusal is run here,
// with what a request that goes round a screen still reads: no sentence of the server's changed.
// The service throws the ZodError; `readableMessage`, the mapping `handle` applies, words it here.
// No route handler is called.
//
// The Position's floor is the one src/lib/surcharge-boxes.ts states (`SURCHARGE_POSITION.min`),
// which the schema reads. Every figure is spelled out here, never read from the leaf.
import { beforeEach, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { prisma, truncateAll } from "./helpers/db";
import { runWithContext } from "@/server/context";
import { createSurcharge, setCustomerSurcharge, updateSurcharge } from "@/server/surcharges";
import { readableMessage } from "@/server/error-message";

const asSystem = <T>(fn: () => Promise<T>) =>
  runWithContext({ actor: { id: null, name: "test" }, user: null }, fn);

/** The first issue of a refused schema parse, as `[path, code, line]`. */
async function issueOf(attempt: Promise<unknown>): Promise<[string, string, string]> {
  const error = await attempt.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(ZodError);
  const { issues } = error as ZodError;
  return [issues[0].path.join("."), issues[0].code, readableMessage(error)];
}

const FLAT = { name: "Expedite", kind: "FLAT", amount: "75.00" } as const;
const stored = async (id: string) => prisma.surcharge.findUniqueOrThrow({ where: { id } });

describe("a surcharge's Position on the server", () => {
  beforeEach(truncateAll);

  it("0 is stored, on create and on update: the floor the leaf states", async () => {
    const { id } = await asSystem(() => createSurcharge({ ...FLAT, position: 0 }));
    expect((await stored(id)).position).toBe(0);
    await asSystem(() => updateSurcharge(id, { ...FLAT, position: 3 }));
    expect((await stored(id)).position).toBe(3);
    await asSystem(() => updateSurcharge(id, { ...FLAT, position: 0 }));
    expect((await stored(id)).position).toBe(0);
  });

  it("-1 is refused on create and on update, and the row is unchanged", async () => {
    expect(await issueOf(asSystem(() => createSurcharge({ ...FLAT, position: -1 }))))
      .toEqual(["position", "too_small", "position: Too small: expected number to be >=0"]);
    expect(await prisma.surcharge.count()).toBe(0);
    const { id } = await asSystem(() => createSurcharge({ ...FLAT, position: 4 }));
    expect(await issueOf(asSystem(() => updateSurcharge(id, { ...FLAT, position: -1 }))))
      .toEqual(["position", "too_small", "position: Too small: expected number to be >=0"]);
    expect((await stored(id)).position).toBe(4);
  });

  it("a fraction is refused, and the row is unchanged", async () => {
    const { id } = await asSystem(() => createSurcharge({ ...FLAT, position: 4 }));
    expect(await issueOf(asSystem(() => updateSurcharge(id, { ...FLAT, position: 1.5 }))))
      .toEqual(["position", "invalid_type", "position: Invalid input: expected int, received number"]);
    expect((await stored(id)).position).toBe(4);
  });

  it("a figure past a safe integer is refused by the schema, as the page refuses it", async () => {
    const { id } = await asSystem(() => createSurcharge({ ...FLAT, position: 4 }));
    const [path] = await issueOf(asSystem(() => updateSurcharge(id, { ...FLAT, position: 9007199254740992 })));
    expect(path).toBe("position");
    expect((await stored(id)).position).toBe(4);
  });

  it("a text, a blank and none at all are refused: the page sends a number or nothing", async () => {
    const { id } = await asSystem(() => createSurcharge({ ...FLAT, position: 4 }));
    for (const position of ["3", "", null, undefined]) {
      const [path, code] = await issueOf(asSystem(() => updateSurcharge(id, { ...FLAT, position })));
      expect([path, code], JSON.stringify(position)).toEqual(["position", "invalid_type"]);
    }
    expect((await stored(id)).position).toBe(4);
  });
});

describe("the two kind sentences on the server, unchanged", () => {
  beforeEach(truncateAll);

  it("a Percent surcharge updated with no rate, and a Flat one with no amount, are refused as before", async () => {
    const { id } = await asSystem(() => createSurcharge({ name: "Energy", kind: "PERCENT", rate: "0.04", position: 1 }));
    expect(await issueOf(asSystem(() => updateSurcharge(id, { name: "Energy", kind: "PERCENT", rate: null, amount: null, position: 1 }))))
      .toEqual(["rate", "custom", "rate: A percent surcharge needs a rate"]);
    expect(await issueOf(asSystem(() => updateSurcharge(id, { name: "Energy", kind: "FLAT", rate: null, amount: null, position: 1 }))))
      .toEqual(["amount", "custom", "amount: A flat surcharge needs an amount"]);
    const row = await stored(id);
    expect([row.kind, row.rate?.toString(), row.amount]).toEqual(["PERCENT", "0.04", null]);
  });

  it("a customer's override has no kind rule: cleared of both figures it is stored, so that screen cannot raise either sentence", async () => {
    const customer = await prisma.customer.create({ data: { code: "ACME", name: "Acme Foundry" } });
    const { id } = await asSystem(() => createSurcharge({ name: "Energy", kind: "PERCENT", rate: "0.04", position: 1 }));
    await asSystem(() => setCustomerSurcharge(customer.id, id, { rate: null, amount: null }));
    await asSystem(() => setCustomerSurcharge(customer.id, id, { optOut: false }));
    const override = await prisma.customerSurcharge.findFirstOrThrow({ where: { customerId: customer.id, surchargeId: id, deletedAt: null } });
    expect([override.rate, override.amount, override.optOut]).toEqual([null, null, false]);
  });
});
