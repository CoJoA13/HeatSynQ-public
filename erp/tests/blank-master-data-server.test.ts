// Ruling 17, PR 6, Task 3: what each service does with the values the customer page and the part
// page now refuse first (tests/blank-self-saving-boxes.test.ts): a blank customer code or name, a
// saved contact's blank Name or an Email that is not an address, a blank part number, and a saved
// inspection's Min above its stored Max. A page's check is true of the server only while the
// server refuses the same value, so each refusal is run here, with what a request that goes round
// a screen still reads: none of it was changed. The table's rows quote a schema refusal as the
// route words it (`code: Too small: …`); the service throws the ZodError, and `readableMessage`,
// the mapping `handle` applies, words it here. No route handler is called. A blank Email is the
// one value here the server takes: it clears the address.
import { beforeEach, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { prisma, truncateAll } from "./helpers/db";
import { runWithContext } from "@/server/context";
import { updateCustomer } from "@/server/customers";
import { addContact, updateContact } from "@/server/customer-contacts";
import { createPart, updatePart } from "@/server/parts";
import { addPartInspection, updatePartInspection } from "@/server/part-inspections";
import { readableMessage } from "@/server/error-message";

const asSystem = <T>(fn: () => Promise<T>) =>
  runWithContext({ actor: { id: null, name: "test" }, user: null }, fn);

/** The first issue of a refused schema parse, as `[path, code, line]`: the one `handle` words,
 *  and the line it words it as (`readableMessage`, the mapping `handle` applies). */
async function issueOf(attempt: Promise<unknown>): Promise<[string, string, string]> {
  const error = await attempt.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(ZodError);
  const { issues } = error as ZodError;
  return [issues[0].path.join("."), issues[0].code, readableMessage(error)];
}
const TOO_SMALL = "Too small: expected string to have >=1 characters";

async function fixture() {
  const customer = await prisma.customer.create({ data: { code: "ACME", name: "Acme Foundry" } });
  const contact = await asSystem(() => addContact(customer.id, { name: "Pat Lee", email: "pat@example.com" }));
  const part = await asSystem(() => createPart({ customerId: customer.id, partNumber: "12345", eachWeight: 1 }));
  const code = await prisma.inspectionCode.create({ data: { name: "Hardness" } });
  const inspection = await asSystem(() => addPartInspection(part.id, { inspectionCodeId: code.id, sort: 0, min: "40", max: "50" }));
  return { customerId: customer.id, contactId: contact.id, partId: part.id, inspectionId: inspection.id };
}

describe("the servers still refuse what the pages now refuse first (ruling 17, PR 6, Task 3)", () => {
  beforeEach(truncateAll);

  it.each([
    ["code", ""], ["code", "   "], ["name", ""], ["name", "   "],
  ])("T-62, T-64: a customer's %s of %j is refused by the schema (trimmed, then too small), and the row is unchanged", async (field, value) => {
    const { customerId } = await fixture();
    expect(await issueOf(asSystem(() => updateCustomer(customerId, { [field]: value })))).toEqual([field, "too_small", `${field}: ${TOO_SMALL}`]);
    expect(await prisma.customer.findUniqueOrThrow({ where: { id: customerId } })).toMatchObject({ code: "ACME", name: "Acme Foundry" });
  });

  it.each([[""], ["   "]])("T-82: a saved contact's Name of %j is refused by the schema, and the row is unchanged", async (name) => {
    const { customerId, contactId } = await fixture();
    expect(await issueOf(asSystem(() => updateContact(customerId, contactId, { name })))).toEqual(["name", "too_small", `name: ${TOO_SMALL}`]);
    expect((await prisma.customerContact.findUniqueOrThrow({ where: { id: contactId } })).name).toBe("Pat Lee");
  });

  it.each([
    ["nope"], [" "], [" pat@example.com"], ["x".repeat(300)],
  ])("T-84: a saved contact's Email of %j is refused as not an address, and the row is unchanged", async (email) => {
    const { customerId, contactId } = await fixture();
    expect(await issueOf(asSystem(() => updateContact(customerId, contactId, { email })))).toEqual(["email", "invalid_format", "email: Invalid email address"]);
    expect((await prisma.customerContact.findUniqueOrThrow({ where: { id: contactId } })).email).toBe("pat@example.com");
  });

  it("T-85 (PR 7's row): a well-formed address that is too long is refused as too big, never as not an address", async () => {
    const { customerId, contactId } = await fixture();
    const long = `${"x".repeat(250)}@example.com`;
    expect(await issueOf(asSystem(() => updateContact(customerId, contactId, { email: long })))).toEqual(["email", "too_big", "email: Too big: expected string to have <=200 characters"]);
  });

  it("a blank Email is taken: it clears the address", async () => {
    const { customerId, contactId } = await fixture();
    await asSystem(() => updateContact(customerId, contactId, { email: "" }));
    expect((await prisma.customerContact.findUniqueOrThrow({ where: { id: contactId } })).email).toBe("");
  });

  it.each([[""], ["   "]])("T-110: a part number of %j is refused by the schema, and the row is unchanged", async (partNumber) => {
    const { partId } = await fixture();
    expect(await issueOf(asSystem(() => updatePart(partId, { partNumber })))).toEqual(["partNumber", "too_small", `partNumber: ${TOO_SMALL}`]);
    expect((await prisma.part.findUniqueOrThrow({ where: { id: partId } })).partNumber).toBe("12345");
  });

  // tests/part-inspections.test.ts pins the Max side ("patching only max against a stored min");
  // this is the Min side, and both sides' passes.
  it("T-116: a patch of Min alone is judged against the stored Max, in the server's own words; equal and a cleared side pass", async () => {
    const { partId, inspectionId } = await fixture();
    await expect(asSystem(() => updatePartInspection(partId, inspectionId, { min: "50.0001" })))
      .rejects.toThrow("min cannot exceed max");
    expect((await prisma.partInspection.findUniqueOrThrow({ where: { id: inspectionId } })).min?.toNumber()).toBe(40);
    await asSystem(() => updatePartInspection(partId, inspectionId, { min: "50" }));
    await asSystem(() => updatePartInspection(partId, inspectionId, { max: null }));
    await asSystem(() => updatePartInspection(partId, inspectionId, { min: "900" }));
    const stored = await prisma.partInspection.findUniqueOrThrow({ where: { id: inspectionId } });
    expect([stored.min?.toNumber(), stored.max]).toEqual([900, null]);
  });

  // The merged check runs on every patch of the row, whatever it touches: a row that already
  // stores Min above Max (none can be written through the service) would refuse a Location edit
  // in the same words. The page's check does not reach that path; the server's sentence stands.
  it("the merged Min and Max are checked on a patch that touches neither", async () => {
    const { partId, inspectionId } = await fixture();
    await prisma.partInspection.update({ where: { id: inspectionId }, data: { min: "60" } });
    await expect(asSystem(() => updatePartInspection(partId, inspectionId, { location: "hub" })))
      .rejects.toThrow("min cannot exceed max");
  });
});
