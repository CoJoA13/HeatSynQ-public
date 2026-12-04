import { describe, it, expect, beforeEach, vi } from "vitest";
import { prisma, truncateAll } from "./helpers/db";
import { createCustomer } from "@/server/customers";
import { listAddresses, addAddress, updateAddress, deleteAddress } from "@/server/customer-addresses";
import { listContacts, addContact, updateContact, deleteContact } from "@/server/customer-contacts";
import * as audit from "@/server/audit";
import { readableMessage } from "@/server/error-message";
import { refusedTooBig } from "./helpers/zod-too-big";
const { readAudit } = audit;

async function customer() {
  return (await createCustomer({ code: "ACME", name: "Acme" })).id;
}

describe("customer addresses", () => {
  beforeEach(async () => await truncateAll());

  it("adds typed addresses and lists them by kind then name", async () => {
    const id = await customer();
    await addAddress(id, { kind: "BILL_TO", name: "Accounts Payable", street: "1 Mill Rd" });
    await addAddress(id, { kind: "SHIP_TO", name: "Dock 2" });
    const rows = await listAddresses(id);
    expect(rows.map((a) => `${a.kind}:${a.name}`)).toEqual(["SHIP_TO:Dock 2", "BILL_TO:Accounts Payable"]);
  });

  // Owner ruling 17 of the 2026-11-26 screen review, rows T-77 to T-81. The Add address row
  // refuses a box past its limit before it sends (the customer page's `addAddress`), and each
  // figure is the one this schema reads from src/lib/customer-boxes.ts. Spelled out here, never
  // read from the leaf. The schema does not trim, so a text at the limit is stored as sent and one
  // more space is refused.
  it.each([
    ["name", 200], ["street", 200], ["city", 100], ["state", 50], ["zip", 20],
  ] as const)("%s is stored at %i characters as sent, and refused one over (ruling 17)", async (field, max) => {
    const id = await customer();
    const atLimit = ` ${"x".repeat(max - 1)}`;
    await addAddress(id, { kind: "SHIP_TO", [field]: atLimit });
    expect((await listAddresses(id)).map((a) => a[field])).toEqual([atLimit]);
    await refusedTooBig(() => addAddress(id, { kind: "SHIP_TO", [field]: "x".repeat(max + 1) }), [field], max);
    await refusedTooBig(() => addAddress(id, { kind: "SHIP_TO", [field]: `${"x".repeat(max)} ` }), [field], max);
    expect(await prisma.customerAddress.count()).toBe(1);
  });

  it("makes the first address of a kind the default automatically", async () => {
    const id = await customer();
    const { id: first } = await addAddress(id, { kind: "SHIP_TO", name: "Dock 1" });
    expect((await listAddresses(id)).find((a) => a.id === first)?.isDefault).toBe(true);
  });

  it("promoting a new default demotes the previous one of that kind only", async () => {
    const id = await customer();
    const { id: ship1 } = await addAddress(id, { kind: "SHIP_TO", name: "Dock 1" });
    const { id: bill } = await addAddress(id, { kind: "BILL_TO", name: "AP" });
    const { id: ship2 } = await addAddress(id, { kind: "SHIP_TO", name: "Dock 2", isDefault: true });
    const rows = await listAddresses(id);
    const by = (x: string) => rows.find((a) => a.id === x)!;
    expect(by(ship2).isDefault).toBe(true);
    expect(by(ship1).isDefault).toBe(false);
    expect(by(bill).isDefault).toBe(true); // a different kind keeps its own default
  });

  it("rejects an unknown kind and an unknown field", async () => {
    const id = await customer();
    await expect(addAddress(id, { kind: "WAREHOUSE", name: "x" })).rejects.toThrow();
    await expect(addAddress(id, { kind: "SHIP_TO", name: "x", bogus: 1 })).rejects.toThrow();
  });

  it("404s when the customer does not exist", async () => {
    await expect(addAddress("nope", { kind: "SHIP_TO", name: "x" })).rejects.toMatchObject({ status: 404 });
  });

  it("soft deletes and audits as its own entity", async () => {
    const id = await customer();
    const { id: addr } = await addAddress(id, { kind: "SHIP_TO", name: "Dock 1" });
    await updateAddress(id, addr, { city: "Toledo" });
    await deleteAddress(id, addr);
    expect(await listAddresses(id)).toHaveLength(0);
    expect(await prisma.customerAddress.findUnique({ where: { id: addr } })).not.toBeNull();
    const entries = await readAudit("customerAddress", addr);
    expect(entries.map((e) => e.action)).toEqual(["delete", "update", "create"]);
  });

  it("update audit diff reflects the committed change, not the pre-transaction state", async () => {
    // Regression for Fix 1 (final review): updateAddress runs inside prisma.$transaction, and
    // auditedUpdate used to take its before/after snapshots on the untransacted top-level client,
    // so `after` was read before the transaction committed and came back identical to `before`.
    const id = await customer();
    const { id: addr } = await addAddress(id, { kind: "SHIP_TO", name: "Dock A", city: "Toledo" });
    await updateAddress(id, addr, { name: "Dock B", city: "Cleveland" });
    const [entry] = await readAudit("customerAddress", addr);
    const before = entry.before as { name: string; city: string };
    const after = entry.after as { name: string; city: string };
    expect(before).not.toEqual(after);
    expect(before).toMatchObject({ name: "Dock A", city: "Toledo" });
    expect(after).toMatchObject({ name: "Dock B", city: "Cleveland" });
  });

  it("promotes a remaining address when the default is deleted", async () => {
    const id = await customer();
    const { id: first } = await addAddress(id, { kind: "SHIP_TO", name: "Dock 1" });
    const { id: second } = await addAddress(id, { kind: "SHIP_TO", name: "Dock 2" });
    await deleteAddress(id, first);
    expect((await listAddresses(id)).find((a) => a.id === second)?.isDefault).toBe(true);
  });

  it("changing kind on a default promotes a new default in the old kind and resolves duplicates in the new kind", async () => {
    const id = await customer();
    const { id: ship1 } = await addAddress(id, { kind: "SHIP_TO", name: "Dock 1" }); // default
    const { id: ship2 } = await addAddress(id, { kind: "SHIP_TO", name: "Dock 2" });
    await addAddress(id, { kind: "BILL_TO", name: "AP" }); // default
    await updateAddress(id, ship1, { kind: "BILL_TO" });
    const rows = await listAddresses(id);
    const shipDefaults = rows.filter((r) => r.kind === "SHIP_TO" && r.isDefault);
    const billDefaults = rows.filter((r) => r.kind === "BILL_TO" && r.isDefault);
    expect(shipDefaults.map((r) => r.id)).toEqual([ship2]);
    expect(billDefaults).toHaveLength(1);
  });

  it("clearing isDefault on the sole default of a kind re-promotes it", async () => {
    const id = await customer();
    const { id: first } = await addAddress(id, { kind: "SHIP_TO", name: "Dock 1" }); // default
    await updateAddress(id, first, { isDefault: false });
    const shipDefaults = (await listAddresses(id)).filter((r) => r.kind === "SHIP_TO" && r.isDefault);
    expect(shipDefaults.map((r) => r.id)).toEqual([first]);
  });

  it("deactivating the default promotes the remaining active address", async () => {
    const id = await customer();
    const { id: first } = await addAddress(id, { kind: "SHIP_TO", name: "Dock 1" }); // default
    const { id: second } = await addAddress(id, { kind: "SHIP_TO", name: "Dock 2" });
    await updateAddress(id, first, { active: false });
    const rows = await listAddresses(id, { includeInactive: true });
    const by = (x: string) => rows.find((a) => a.id === x)!;
    expect(by(second).isDefault).toBe(true);
    expect(by(first).isDefault).toBe(false);
  });

  it("reactivating an address after its default was deleted recovers the default", async () => {
    const id = await customer();
    const { id: first } = await addAddress(id, { kind: "SHIP_TO", name: "Dock 1" }); // default
    const { id: second } = await addAddress(id, { kind: "SHIP_TO", name: "Dock 2" });
    await updateAddress(id, second, { active: false }); // only "first" is active now, still default
    await deleteAddress(id, first); // deletes the default; the only remaining address is inactive
    await updateAddress(id, second, { active: true });
    const rows = await listAddresses(id);
    expect(rows.find((a) => a.id === second)?.isDefault).toBe(true);
  });

  // Group B1: normalization writes (demoteAllIn/normalizeDefaultsIn) used to write with bare
  // updateMany/update calls that never went through the audited* helpers, so a demoted address's
  // history kept claiming isDefault: true forever after it was actually demoted.
  it("routes the demotion caused by promoting a different address through the audit helpers", async () => {
    const id = await customer();
    const { id: first } = await addAddress(id, { kind: "SHIP_TO", name: "Dock 1" }); // auto-default
    await addAddress(id, { kind: "SHIP_TO", name: "Dock 2", isDefault: true }); // demotes Dock 1

    const actual = await prisma.customerAddress.findUnique({ where: { id: first } });
    expect(actual?.isDefault).toBe(false);

    const [entry] = await readAudit("customerAddress", first);
    expect(entry.action).toBe("update");
    expect((entry.after as { isDefault: boolean }).isDefault).toBe(false);
  });

  // Group B1, second half: a normalization that runs after an explicit auditedUpdate (inside the
  // same transaction) must not leave that update's own "after" snapshot disagreeing with what
  // actually got committed to the row.
  it("an update whose own row gets renormalized still has an after-snapshot matching the committed row", async () => {
    const id = await customer();
    const { id: ship1 } = await addAddress(id, { kind: "SHIP_TO", name: "Dock 1" }); // default
    await addAddress(id, { kind: "SHIP_TO", name: "Dock 2" });
    await addAddress(id, { kind: "BILL_TO", name: "AP" }); // default of BILL_TO

    // Move ship1 (currently the SHIP_TO default) into BILL_TO, which already has a default.
    // Nothing here sets isDefault explicitly, so the primary write leaves it untouched — the
    // *normalization* is what has to resolve the resulting two-defaults-in-BILL_TO conflict.
    await updateAddress(id, ship1, { kind: "BILL_TO" });

    const actual = await prisma.customerAddress.findUnique({ where: { id: ship1 } });
    const [entry] = await readAudit("customerAddress", ship1);
    expect((entry.after as { isDefault: boolean }).isDefault).toBe(actual?.isDefault);
  });

  // Group C3: deleteAddress's soft delete and its re-normalization used to be two sequential
  // top-level operations. If normalization failed after the delete had already committed on its
  // own, the delete would stick while the kind was left with active addresses and no default.
  // Fusing them into one transaction means a normalization failure must roll the delete back too.
  it("rolls the soft delete back if the fused normalization fails", async () => {
    const id = await customer();
    const { id: first } = await addAddress(id, { kind: "SHIP_TO", name: "Dock 1" }); // default
    await addAddress(id, { kind: "SHIP_TO", name: "Dock 2" }); // promotion candidate on delete

    // normalizeDefaultsIn promotes "Dock 2" through setDefault -> auditedUpdate; force that
    // specific write to fail so the transaction aborts after the soft delete already ran.
    const spy = vi.spyOn(audit, "auditedUpdate").mockRejectedValueOnce(new Error("boom"));
    try {
      await expect(deleteAddress(id, first)).rejects.toThrow("boom");
    } finally {
      spy.mockRestore();
    }

    const row = await prisma.customerAddress.findUnique({ where: { id: first } });
    expect(row?.deletedAt).toBeNull();
  });
});

describe("customer contacts", () => {
  beforeEach(async () => await truncateAll());

  it("adds contacts with per-document flags, defaulting them off", async () => {
    const id = await customer();
    await addContact(id, { name: "Dana Reed", email: "dana@acme.test", getsInvoices: true });
    const [c] = await listContacts(id);
    expect(c).toMatchObject({
      name: "Dana Reed", email: "dana@acme.test",
      getsInvoices: true, getsShippers: false, getsStatements: false, getsCerts: false,
    });
  });

  it("requires a name and rejects a malformed email", async () => {
    const id = await customer();
    await expect(addContact(id, { email: "x@y.test" })).rejects.toThrow();
    await expect(addContact(id, { name: "X", email: "not-an-email" })).rejects.toThrow();
  });

  // Owner ruling 17 of the 2026-11-26 screen review, rows T-88 to T-91. The Add contact row
  // refuses a box before it sends (the customer page's `addContact`), and each limit, and the
  // email's whole rule, is what this schema reads from src/lib/customer-boxes.ts. Spelled out
  // here, never read from the leaf. Name is trimmed before it is measured; Email and Phone are
  // measured as sent.
  it("Name, Email and Phone are stored at their limits and refused one over (ruling 17)", async () => {
    const id = await customer();
    const email = `${"a".repeat(195)}@b.co`;
    const phone = ` ${"5".repeat(49)}`;
    await addContact(id, { name: ` ${"n".repeat(200)} `, email, phone });
    expect((await listContacts(id)).map((c) => [c.name, c.email, c.phone])).toEqual([["n".repeat(200), email, phone]]);
    await refusedTooBig(() => addContact(id, { name: "n".repeat(201) }), ["name"], 200);
    await refusedTooBig(() => addContact(id, { name: "X", email: `a${email}` }), ["email"], 200);
    await refusedTooBig(() => addContact(id, { name: "X", phone: "5".repeat(51) }), ["phone"], 50);
    await refusedTooBig(() => addContact(id, { name: "X", phone: `${"5".repeat(50)} ` }), ["phone"], 50);
    expect(await prisma.customerContact.count()).toBe(1);
  });

  it("an email is an address or blank, measured as sent: the first thing said of a bad one is its shape (ruling 17)", async () => {
    const id = await customer();
    const said = (email: string) => addContact(id, { name: "X", email }).then(() => "stored", (e) => readableMessage(e));
    for (const email of ["nope", "a@b", " ", " pat@example.com", "pat@example.com ", "x".repeat(250)]) {
      expect(await said(email), JSON.stringify(email)).toBe("email: Invalid email address");
    }
    expect(await said("")).toBe("stored");
    expect(await said("pat@example.com")).toBe("stored");
    expect(await prisma.customerContact.count()).toBe(2);
  });

  it("accepts a blank email — phone-only contacts are normal", async () => {
    const id = await customer();
    await addContact(id, { name: "Shop Phone", phone: "555-0100" });
    expect((await listContacts(id))[0].email).toBe("");
  });

  it("rejects an unknown field", async () => {
    const id = await customer();
    await expect(addContact(id, { name: "X", bogus: 1 })).rejects.toThrow();
  });

  it("404s when the customer does not exist", async () => {
    await expect(addContact("nope", { name: "X" })).rejects.toMatchObject({ status: 404 });
  });

  it("soft deletes and audits as its own entity", async () => {
    const id = await customer();
    const { id: contact } = await addContact(id, { name: "Dana" });
    await updateContact(id, contact, { getsCerts: true });
    await deleteContact(id, contact);
    expect(await listContacts(id)).toHaveLength(0);
    expect(await prisma.customerContact.findUnique({ where: { id: contact } })).not.toBeNull();
    expect((await readAudit("customerContact", contact)).map((e) => e.action))
      .toEqual(["delete", "update", "create"]);
  });

  it("update audit diff reflects the committed change", async () => {
    // Content coverage alongside the address regression above — customer-children.test.ts
    // previously asserted only the sequence of audit actions, never their content, for either
    // child entity.
    const id = await customer();
    const { id: contact } = await addContact(id, { name: "Dana", phone: "555-0100" });
    await updateContact(id, contact, { name: "Dana Reed", phone: "555-0199" });
    const [entry] = await readAudit("customerContact", contact);
    const before = entry.before as { name: string; phone: string };
    const after = entry.after as { name: string; phone: string };
    expect(before).not.toEqual(after);
    expect(before).toMatchObject({ name: "Dana", phone: "555-0100" });
    expect(after).toMatchObject({ name: "Dana Reed", phone: "555-0199" });
  });

  it("rejects whitespace-only names", async () => {
    const id = await customer();
    await expect(addContact(id, { name: "   " })).rejects.toThrow();
  });

  it("stores names trimmed", async () => {
    const id = await customer();
    await addContact(id, { name: "  Dana Reed  " });
    const [c] = await listContacts(id);
    expect(c.name).toBe("Dana Reed");
  });

  it("partial updates preserve untouched flags", async () => {
    const id = await customer();
    const { id: contact } = await addContact(id, {
      name: "Dana",
      getsInvoices: true,
      getsStatements: true,
    });
    await updateContact(id, contact, { phone: "555-0100" });
    const [c] = await listContacts(id);
    expect(c).toMatchObject({
      getsInvoices: true,
      getsStatements: true,
      getsShippers: false,
      getsCerts: false,
    });
  });
});

// Round-7 review: deleteAddress/deleteContact pre-check the live row with a findFirst, then
// soft-delete in a separate statement. Two overlapping DELETEs (an ordinary double-click on the
// row's delete link) can both pass that check before either writes, and auditedSoftDelete
// updated by id alone with no `deletedAt: null` condition — so both succeeded, the second
// re-stamped deletedAt with a later time, and the history showed two deletions of one row. The
// pre-check cannot close this; only a conditional write can. Looped because the interleaving is
// timing-dependent, exactly like the reciprocal-parent race in customers.test.ts.
describe("concurrent child deletion", () => {
  beforeEach(async () => await truncateAll());

  it("soft-deletes once and audits once when two deletes overlap", async () => {
    for (let i = 0; i < 5; i++) {
      const id = (await createCustomer({ code: `C${i}`, name: `C${i}` })).id;
      const { id: addressId } = await addAddress(id, { kind: "SHIP_TO", name: "Dock" });
      const { id: contactId } = await addContact(id, { name: "Pat" });

      const addr = await Promise.allSettled([deleteAddress(id, addressId), deleteAddress(id, addressId)]);
      const ct = await Promise.allSettled([deleteContact(id, contactId), deleteContact(id, contactId)]);

      expect(addr.filter((r) => r.status === "fulfilled"), `address attempt ${i}`).toHaveLength(1);
      expect(ct.filter((r) => r.status === "fulfilled"), `contact attempt ${i}`).toHaveLength(1);
      expect(
        (await readAudit("customerAddress", addressId)).filter((e) => e.action === "delete"),
        `address audit attempt ${i}`,
      ).toHaveLength(1);
      expect(
        (await readAudit("customerContact", contactId)).filter((e) => e.action === "delete"),
        `contact audit attempt ${i}`,
      ).toHaveLength(1);
    }
  });
});

// Round-8 review: the update path has the same check/write window the delete path had. The
// service pre-checks the live row with findFirst, then updates by id unconditionally, so a
// DELETE committing in between left the PUT modifying a soft-deleted row and appending an
// "update" entry AFTER that row's "delete" entry — while reporting success to the user.
describe("an edit racing a delete", () => {
  beforeEach(async () => await truncateAll());

  it("never records an update after the delete of the same row", async () => {
    for (let i = 0; i < 5; i++) {
      const id = (await createCustomer({ code: `C${i}`, name: `C${i}` })).id;
      const { id: contactId } = await addContact(id, { name: "Pat" });
      const { id: addressId } = await addAddress(id, { kind: "SHIP_TO", name: "Dock" });

      await Promise.allSettled([updateContact(id, contactId, { phone: "555-1234" }), deleteContact(id, contactId)]);
      await Promise.allSettled([updateAddress(id, addressId, { city: "Erie" }), deleteAddress(id, addressId)]);

      for (const [model, rowId] of [["customerContact", contactId], ["customerAddress", addressId]] as const) {
        // readAudit is newest-first; oldest-first is easier to reason about here.
        const actions = (await readAudit(model, rowId)).map((e) => e.action).reverse();
        const deleteAt = actions.indexOf("delete");
        expect(deleteAt, `${model} was never deleted on attempt ${i}`).toBeGreaterThanOrEqual(0);
        expect(actions.slice(deleteAt + 1), `${model} audited after its delete on attempt ${i}`).toEqual([]);
      }
    }
  });
});
