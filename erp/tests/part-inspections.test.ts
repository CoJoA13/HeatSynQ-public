import { describe, it, expect, beforeEach } from "vitest";
import { prisma, truncateAll } from "./helpers/db";
import { runWithContext } from "@/server/context";
import { createPart } from "@/server/parts";
import { readableMessage } from "@/server/error-message";
import { refusedTooBig } from "./helpers/zod-too-big";
import {
  listPartInspections, addPartInspection, updatePartInspection, deletePartInspection,
  reorderPartInspections,
} from "@/server/part-inspections";

const asSystem = <T>(fn: () => Promise<T>) =>
  runWithContext({ actor: { id: null, name: "test" }, user: null }, fn);

async function fixture() {
  const customer = await prisma.customer.create({ data: { code: "ACME", name: "Acme Foundry" } });
  const other = await prisma.customer.create({ data: { code: "BETA", name: "Beta Co" } });
  const code = await prisma.inspectionCode.create({ data: { name: "Brinell" } });
  const scale = await prisma.inspectionScale.create({ data: { name: "HB" } });
  const { id: partId } = await asSystem(() =>
    createPart({ customerId: customer.id, partNumber: "12345", eachWeight: 1 }));
  const { id: otherPartId } = await asSystem(() =>
    createPart({ customerId: other.id, partNumber: "99999", eachWeight: 1 }));
  return { customer, other, code, scale, partId, otherPartId };
}

describe("part inspections", () => {
  beforeEach(truncateAll);

  it("adds a row and lists in sort order with code and scale names", async () => {
    const { code, scale, partId } = await fixture();
    await asSystem(() => addPartInspection(partId, {
      inspectionCodeId: code.id, scaleId: scale.id, sort: 1, location: "hub",
    }));
    await asSystem(() => addPartInspection(partId, {
      inspectionCodeId: code.id, scaleId: scale.id, sort: 0, location: "flange OD",
    }));
    const rows = await listPartInspections(partId);
    expect(rows.map((r) => r.sort)).toEqual([0, 1]);
    expect(rows[0]).toMatchObject({
      inspectionCodeName: "Brinell", scaleName: "HB", location: "flange OD",
    });
  });

  it("scale is optional; min/max are optional decimals(10,4)", async () => {
    const { code, partId } = await fixture();
    const { id } = await asSystem(() => addPartInspection(partId, {
      inspectionCodeId: code.id, sort: 0,
    }));
    expect(id).toBeTruthy();
    await asSystem(() => updatePartInspection(partId, id, { min: "40", max: "45" }));
    const rows = await listPartInspections(partId);
    expect(rows[0].scaleId).toBeNull();
    expect(rows[0].scaleName).toBeNull();
    expect(rows[0].min).toBe(40);
    expect(rows[0].max).toBe(45);
  });

  it.each(["min", "max"] as const)("a negative %s is a 400, and zero is taken (owner ruling O1)", async (side) => {
    const { code, partId } = await fixture();
    const refusal = await asSystem(() => addPartInspection(partId, {
      inspectionCodeId: code.id, sort: 0, [side]: "-1",
    })).then(() => "accepted", (e) => readableMessage(e));
    expect(refusal).toBe(`${side}: cannot be negative.`);
    const { id } = await asSystem(() => addPartInspection(partId, { inspectionCodeId: code.id, sort: 0 }));
    const patched = await asSystem(() => updatePartInspection(partId, id, { [side]: "-0.5" }))
      .then(() => "accepted", (e) => readableMessage(e));
    expect(patched).toBe(`${side}: cannot be negative.`);
    await asSystem(() => updatePartInspection(partId, id, { [side]: "0" }));
    expect((await listPartInspections(partId))[0][side]).toBe(0);
  });

  // Owner ruling 17 of the 2026-11-26 screen review, rows T-118 and T-120. The Inspections Add row
  // refuses a Sample qty or a Location past its limit before it sends (InspectionsSection's `add`),
  // and each figure is the one this schema reads from src/lib/part-boxes.ts. Spelled out here,
  // never read from the leaf. The schema does not trim: a text at the limit is stored as sent.
  it.each([["sampleQty", 60], ["location", 200]] as const)("%s is stored at %i characters as sent, and refused one over (ruling 17)", async (field, max) => {
    const { code, partId } = await fixture();
    const atLimit = ` ${"9".repeat(max - 1)}`;
    await asSystem(() => addPartInspection(partId, { inspectionCodeId: code.id, sort: 0, [field]: atLimit }));
    expect((await listPartInspections(partId)).map((r) => r[field])).toEqual([atLimit]);
    await refusedTooBig(() => asSystem(() => addPartInspection(partId, { inspectionCodeId: code.id, sort: 1, [field]: "9".repeat(max + 1) })), [field], max);
    await refusedTooBig(() => asSystem(() => addPartInspection(partId, { inspectionCodeId: code.id, sort: 1, [field]: `${"9".repeat(max)} ` })), [field], max);
    expect(await prisma.partInspection.count()).toBe(1);
  });

  // Row T-115: the Add row refuses Min above Max before it sends, comparing the two figures as
  // this check does: strictly above, equal allowed, and only when both are given.
  it("Min equal to Max is stored; only Min above Max is refused (ruling 17, T-115)", async () => {
    const { code, partId } = await fixture();
    await asSystem(() => addPartInspection(partId, { inspectionCodeId: code.id, sort: 0, min: "30", max: "30.0" }));
    await asSystem(() => addPartInspection(partId, { inspectionCodeId: code.id, sort: 1, min: "40" }));
    await expect(asSystem(() => addPartInspection(partId, { inspectionCodeId: code.id, sort: 2, min: "30.0001", max: "30" })))
      .rejects.toThrow("min cannot exceed max");
    expect(await prisma.partInspection.count()).toBe(2);
  });

  it("min > max is a field-anchored 400", async () => {
    const { code, partId } = await fixture();
    await expect(asSystem(() => addPartInspection(partId, {
      inspectionCodeId: code.id, sort: 0, min: "40", max: "30",
    }))).rejects.toThrow("min cannot exceed max");
  });

  it("patching only max against a stored min rejects when the merge violates min <= max", async () => {
    const { code, partId } = await fixture();
    const { id } = await asSystem(() => addPartInspection(partId, {
      inspectionCodeId: code.id, sort: 0, min: "10", max: "50",
    }));
    await expect(asSystem(() => updatePartInspection(partId, id, { max: "5" })))
      .rejects.toThrow("min cannot exceed max");
  });

  it("patching only max against a stored min succeeds when the merge still satisfies min <= max", async () => {
    const { code, partId } = await fixture();
    const { id } = await asSystem(() => addPartInspection(partId, {
      inspectionCodeId: code.id, sort: 0, min: "10", max: "50",
    }));
    await asSystem(() => updatePartInspection(partId, id, { max: "20" }));
    const rows = await listPartInspections(partId);
    expect(rows[0].min).toBe(10);
    expect(rows[0].max).toBe(20);
  });

  // Owner ruling 2026-08-03 (design spec §3.9): the mockup's Key-Characteristic Quantity column
  // holds "8" on one row and "100%" on the next, so the field is free text and prints verbatim.
  it("sampleQty round-trips as free text, defaults blank, and caps at 60 chars", async () => {
    const { code, partId } = await fixture();
    const { id } = await asSystem(() => addPartInspection(partId, {
      inspectionCodeId: code.id, sort: 0, sampleQty: "8",
    }));
    const { id: bare } = await asSystem(() => addPartInspection(partId, {
      inspectionCodeId: code.id, sort: 1,
    }));
    expect((await listPartInspections(partId)).map((r) => r.sampleQty)).toEqual(["8", ""]);

    await asSystem(() => updatePartInspection(partId, id, { sampleQty: "100%" }));
    await asSystem(() => updatePartInspection(partId, bare, { sampleQty: "3 per basket" }));
    expect((await listPartInspections(partId)).map((r) => r.sampleQty)).toEqual(["100%", "3 per basket"]);

    await expect(asSystem(() => addPartInspection(partId, {
      inspectionCodeId: code.id, sort: 2, sampleQty: "x".repeat(61),
    }))).rejects.toThrow();
  });

  it("rejects soft-deleted code and scale", async () => {
    const { code, partId } = await fixture();
    const deadCode = await prisma.inspectionCode.create({ data: { name: "Gone", deletedAt: new Date() } });
    const deadScale = await prisma.inspectionScale.create({ data: { name: "GoneScale", deletedAt: new Date() } });
    await expect(asSystem(() => addPartInspection(partId, {
      inspectionCodeId: deadCode.id, sort: 0,
    }))).rejects.toThrow("That inspection code does not exist");
    await expect(asSystem(() => addPartInspection(partId, {
      inspectionCodeId: code.id, scaleId: deadScale.id, sort: 0,
    }))).rejects.toThrow("That inspection scale does not exist");
  });

  it("same code twice with different locations is allowed", async () => {
    const { code, partId } = await fixture();
    await asSystem(() => addPartInspection(partId, { inspectionCodeId: code.id, sort: 0, location: "flange OD" }));
    await asSystem(() => addPartInspection(partId, { inspectionCodeId: code.id, sort: 1, location: "hub" }));
    const rows = await listPartInspections(partId);
    expect(rows).toHaveLength(2);
  });

  it("update and delete scope to the part", async () => {
    const { code, partId, otherPartId } = await fixture();
    const { id } = await asSystem(() => addPartInspection(partId, { inspectionCodeId: code.id, sort: 0 }));
    await expect(asSystem(() => updatePartInspection(otherPartId, id, { location: "x" })))
      .rejects.toThrow("not found");
    await expect(asSystem(() => deletePartInspection(otherPartId, id)))
      .rejects.toThrow("not found");
  });

  it("audits as partInspection with a real diff on update", async () => {
    const { code, partId } = await fixture();
    const { id } = await asSystem(() => addPartInspection(partId, { inspectionCodeId: code.id, sort: 0 }));
    await asSystem(() => updatePartInspection(partId, id, { location: "flange OD" }));
    const entry = await prisma.auditLog.findFirst({
      where: { entity: "partInspection", entityId: id, action: "update" } });
    const before = entry!.before as { location: string }; const after = entry!.after as { location: string };
    expect(before.location).toBe(""); expect(after.location).toBe("flange OD");
  });

  describe("reorderPartInspections", () => {
    async function threeRows() {
      const { code, partId, otherPartId } = await fixture();
      const a = await asSystem(() => addPartInspection(partId, { inspectionCodeId: code.id, sort: 0, location: "a" }));
      const b = await asSystem(() => addPartInspection(partId, { inspectionCodeId: code.id, sort: 1, location: "b" }));
      const c = await asSystem(() => addPartInspection(partId, { inspectionCodeId: code.id, sort: 2, location: "c" }));
      return { partId, otherPartId, a: a.id, b: b.id, c: c.id };
    }

    it("persists the new order atomically and lists in it", async () => {
      const { partId, a, b, c } = await threeRows();
      await asSystem(() => reorderPartInspections(partId, [c, a, b]));
      const rows = await listPartInspections(partId);
      expect(rows.map((r) => r.id)).toEqual([c, a, b]);
      expect(rows.map((r) => r.sort)).toEqual([0, 1, 2]);
    });

    it("rejects a missing id with the exactly-once message", async () => {
      const { partId, a, b } = await threeRows();
      await expect(asSystem(() => reorderPartInspections(partId, [a, b])))
        .rejects.toThrow("The order must list every inspection row exactly once");
    });

    it("rejects a duplicate id (even at the right count) with the exactly-once message", async () => {
      const { partId, a, b } = await threeRows();
      await expect(asSystem(() => reorderPartInspections(partId, [a, a, b])))
        .rejects.toThrow("The order must list every inspection row exactly once");
    });

    it("rejects an extra/unknown id with the exactly-once message", async () => {
      const { partId, a, b, c } = await threeRows();
      await expect(asSystem(() => reorderPartInspections(partId, [a, b, c, "not-a-real-id"])))
        .rejects.toThrow("The order must list every inspection row exactly once");
    });

    // Deliberate: the URL's part is live, so assertPartLive passes; the set check then compares
    // orderedIds against THAT part's own live inspection ids (empty, here), not the ids' actual
    // owning part — so this is the set check's 400, not a 404. Documented rather than assumed.
    it("wrong-part scoping: part B's URL with part A's row ids is the set check's 400, not a 404", async () => {
      const { otherPartId, a, b, c } = await threeRows();
      await expect(asSystem(() => reorderPartInspections(otherPartId, [a, b, c])))
        .rejects.toThrow("The order must list every inspection row exactly once");
    });

    it("only writes and audits rows whose sort actually changes", async () => {
      const { partId, a, b, c } = await threeRows();
      // Swap only a and b; c (already at index 2) is unchanged and must not be touched.
      await asSystem(() => reorderPartInspections(partId, [b, a, c]));
      const entries = await prisma.auditLog.findMany({
        where: { entity: "partInspection", action: "update" }, orderBy: { at: "asc" } });
      expect(entries).toHaveLength(2);
      expect(new Set(entries.map((e) => e.entityId))).toEqual(new Set([a, b]));
      expect(entries.some((e) => e.entityId === c)).toBe(false);
    });

    it("404s a part that no longer exists / is soft-deleted", async () => {
      const { partId, a, b, c } = await threeRows();
      await prisma.part.update({ where: { id: partId }, data: { deletedAt: new Date() } });
      await expect(asSystem(() => reorderPartInspections(partId, [a, b, c])))
        .rejects.toThrow("Part not found");
    });
  });
});
