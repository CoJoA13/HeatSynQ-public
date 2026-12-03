import { z } from "zod";
import { Prisma } from "../../prisma/generated/prisma/client";
import { prisma } from "./db";
import { HttpError } from "./errors";
import { withDbErrors } from "./db-errors";
import { auditedCreate, auditedUpdate, auditedSoftDelete } from "./audit";
import { assertRefExists } from "./reference-guards";
import { decimalBoxField } from "./decimal-field";
import { INSPECTION_LOCATION, INSPECTION_MAX, INSPECTION_MIN, INSPECTION_SAMPLE_QTY } from "@/lib/part-boxes";

export type InspectionRow = {
  id: string; inspectionCodeId: string; inspectionCodeName: string;
  scaleId: string | null; scaleName: string | null;
  min: number | null; max: number | null; sampleQty: string; location: string; sort: number;
};

// Kept in sync with prisma/schema.prisma's @db.Decimal declarations on PartInspection.
const FIELDS = {
  inspectionCodeId: z.string().min(1),
  scaleId: z.string().nullable().optional(),
  min: decimalBoxField(INSPECTION_MIN.box),
  max: decimalBoxField(INSPECTION_MAX.box),
  // Display text, deliberately not a number (owner ruling 2026-08-03, design spec §3.9): the
  // traveler's Key-Characteristic Quantity column carries "8" on one row and "100%" on the
  // next, so anything numeric here would reject half of the real values. 60 chars is a column
  // width, not a domain rule — it exists so a paste of a paragraph can't blow the PDF's layout.
  // Both limits are src/lib/part-boxes.ts's, which the Add row reads before it sends (ruling 17,
  // T-118 and T-120).
  sampleQty: z.string().max(INSPECTION_SAMPLE_QTY.max).optional(),
  location: z.string().max(INSPECTION_LOCATION.max).optional(),
  sort: z.number().int().min(0),
};
const ADD = z.object(FIELDS).strict().superRefine((v, ctx) => {
  if (v.min != null && v.max != null && v.min > v.max) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["min"], message: "min cannot exceed max" });
  }
});
// min/max cross-check is re-run against the merged (current + patch) values in the service,
// since a partial patch touching only one side of the pair can't be validated in isolation here.
const EDIT = z.object(FIELDS).partial().strict();

async function assertPartLive(partId: string, tx: Prisma.TransactionClient): Promise<void> {
  const part = await tx.part.findFirst({ where: { id: partId, deletedAt: null }, select: { id: true } });
  if (!part) throw new HttpError(404, "Part not found");
}

export async function listPartInspections(
  partId: string, db: Prisma.TransactionClient = prisma,
): Promise<InspectionRow[]> {
  const rows = await db.partInspection.findMany({
    where: { partId, deletedAt: null },
    include: { inspectionCode: { select: { name: true } }, scale: { select: { name: true } } },
    orderBy: { sort: "asc" },
  });
  return rows.map((r) => ({
    id: r.id,
    inspectionCodeId: r.inspectionCodeId,
    inspectionCodeName: r.inspectionCode.name,
    scaleId: r.scaleId,
    scaleName: r.scale?.name ?? null,
    min: r.min?.toNumber() ?? null,
    max: r.max?.toNumber() ?? null,
    sampleQty: r.sampleQty,
    location: r.location,
    sort: r.sort,
  }));
}

export async function addPartInspection(partId: string, input: Record<string, unknown>): Promise<{ id: string }> {
  const data = ADD.parse(input);
  const row = await withDbErrors({ entity: "Inspection" }, () =>
    prisma.$transaction(async (tx) => {
      await assertPartLive(partId, tx);
      await assertRefExists("inspectionCode", data.inspectionCodeId, tx);
      if (data.scaleId != null) await assertRefExists("inspectionScale", data.scaleId, tx);
      return auditedCreate("partInspection", { partId, ...data }, () =>
        tx.partInspection.create({ data: { partId, ...data } }), { tx });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  return { id: row.id };
}

/** Writes only if still live and still scoped to this part, one statement — the claimLive
 *  precedent (parts.ts). */
async function claimLive(
  tx: Prisma.TransactionClient, id: string, partId: string, data: Prisma.PartInspectionUpdateManyMutationInput,
) {
  const { count } = await tx.partInspection.updateMany({ where: { id, partId, deletedAt: null }, data });
  if (count === 0) throw new HttpError(404, "Inspection not found");
}

export async function updatePartInspection(
  partId: string, inspId: string, input: Record<string, unknown>,
): Promise<void> {
  const patch = EDIT.parse(input);
  // Scoped purely for the ordinary "already gone" 404 — NOT what the min/max merge validates
  // against. A pre-transaction read is stale the instant a concurrent patch to the other bound
  // (this call touches only max, a racing call touches only min) commits between this read and
  // this call's own write; the merge below re-reads live, on tx, instead.
  const current = await prisma.partInspection.findFirst({
    where: { id: inspId, partId, deletedAt: null }, select: { id: true } });
  if (!current) throw new HttpError(404, "Inspection not found");

  const touchesMin = Object.hasOwn(input, "min");
  const touchesMax = Object.hasOwn(input, "max");
  const touchesCode = Object.hasOwn(input, "inspectionCodeId");
  const touchesScale = Object.hasOwn(input, "scaleId");
  // F5: Serializable now also covers a min/max touch, alongside the existing FK cases — a
  // cross-field invariant, not just the cross-row ones assertRefExists guards. Two concurrent
  // patches that each touch only one side of the min/max pair (one raising min, one lowering
  // max) must not each validate against a merge that's already stale by the time either commits
  // and jointly leave the row holding min > max; Postgres aborts whichever side would produce a
  // result no serial ordering could, surfacing as P2034 -> 409 via withDbErrors.
  const needsSerializable =
    (touchesCode && patch.inspectionCodeId != null) || (touchesScale && patch.scaleId != null) ||
    touchesMin || touchesMax;
  const iso = needsSerializable ? { isolationLevel: Prisma.TransactionIsolationLevel.Serializable } : undefined;

  await withDbErrors({ entity: "Inspection" }, () =>
    prisma.$transaction(async (tx) => {
      if (touchesCode && patch.inspectionCodeId != null) {
        await assertRefExists("inspectionCode", patch.inspectionCodeId, tx);
      }
      if (touchesScale && patch.scaleId != null) {
        await assertRefExists("inspectionScale", patch.scaleId, tx);
      }
      // Re-read live, on tx, and merge against THIS read rather than the pre-check above — this
      // in-tx read is what the Serializable isolation above actually protects; validating
      // against the pre-check would leave the exact TOCTOU window the isolation bump is meant to
      // close.
      const live = await tx.partInspection.findFirst({ where: { id: inspId, partId, deletedAt: null } });
      if (!live) throw new HttpError(404, "Inspection not found");
      const mergedMin = touchesMin ? patch.min ?? null : live.min?.toNumber() ?? null;
      const mergedMax = touchesMax ? patch.max ?? null : live.max?.toNumber() ?? null;
      if (mergedMin != null && mergedMax != null && mergedMin > mergedMax) {
        throw new HttpError(400, "min cannot exceed max");
      }
      await auditedUpdate("partInspection", inspId, () => claimLive(tx, inspId, partId, patch), { tx });
    }, iso));
}

/**
 * Atomically re-sorts a part's live inspection rows to `orderedIds`' order — the server-side
 * replacement for the UI's old two-PATCH swap (G1, MR !13 round 2 review). That swap read as two
 * independent `updatePartInspection` calls: if the second PATCH failed (network blip, a
 * concurrent edit), the first still committed, leaving both rows holding the SAME sort value —
 * and since `listPartInspections` orders purely by `sort`, a tie is nondeterministic and a
 * later attempt to "swap back" can't repair it (swapping two equal values is a no-op). One
 * transaction makes the whole reorder all-or-nothing.
 *
 * Serializable, and the live id set is read on `tx` (the addPartInspection precedent): a
 * concurrent add/delete of a row on this part between the client's last list-load and this call
 * must not let a now-stale `orderedIds` silently apply against a set that's since changed shape.
 */
export async function reorderPartInspections(partId: string, orderedIds: string[]): Promise<void> {
  await withDbErrors({ entity: "Inspection" }, () =>
    prisma.$transaction(async (tx) => {
      await assertPartLive(partId, tx);
      const live = await tx.partInspection.findMany({
        where: { partId, deletedAt: null }, select: { id: true, sort: true },
      });
      const liveIds = new Set(live.map((r) => r.id));
      const noDuplicates = new Set(orderedIds).size === orderedIds.length;
      const sameSet = noDuplicates && orderedIds.length === liveIds.size &&
        orderedIds.every((id) => liveIds.has(id));
      if (!sameSet) {
        throw new HttpError(400, "The order must list every inspection row exactly once");
      }
      const sortById = new Map(live.map((r) => [r.id, r.sort]));
      for (const [index, id] of orderedIds.entries()) {
        if (sortById.get(id) === index) continue; // unchanged — no junk audit entry
        await auditedUpdate("partInspection", id, () => claimLive(tx, id, partId, { sort: index }), { tx });
      }
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
}

export async function deletePartInspection(partId: string, inspId: string): Promise<void> {
  const current = await prisma.partInspection.findFirst({
    where: { id: inspId, partId, deletedAt: null }, select: { id: true } });
  if (!current) throw new HttpError(404, "Inspection not found");
  await withDbErrors({ entity: "Inspection" }, () =>
    prisma.$transaction((tx) => auditedSoftDelete("partInspection", inspId, undefined, tx)));
}
