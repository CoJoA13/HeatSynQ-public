import { z } from "zod";
import { Prisma } from "../../prisma/generated/prisma/client";
import { prisma } from "./db";
import { HttpError } from "./errors";
import { withDbErrors } from "./db-errors";
import { auditedCreate, auditedUpdate, auditedSoftDelete } from "./audit";
import { assertRefExists } from "./reference-guards";
import { decimalBoxField } from "./decimal-field";
import { PRICE_PER, PRICE_PER_LABELS, type PricePerValue } from "../lib/part-constants";
import { BREAK_PRICE, BREAK_THRESHOLD, MINIMUM_CHARGE, SETUP_CHARGE, UNIT_PRICE } from "../lib/price-boxes";

export type PartBreakRow = { id: string; threshold: number; price: number };
export type PartPriceRow = {
  id: string;
  processStepCodeId: string;
  stepCode: string;
  stepName: string;
  // The GL account rides along on the read so createInvoice never has to re-walk step codes to
  // find the account a revenue line posts to (P5A spec §3.4's whole reason for this restructure).
  glAccountId: string | null;
  glAccountName: string;
  position: number;
  setupCharge: number | null;
  unitPrice: number | null;
  minimumCharge: number | null;
  pricePer: PricePerValue;
  breaks: PartBreakRow[];
};

// Kept in sync with prisma/schema.prisma's @db.Decimal declarations on PartPrice.
const PRICE_FIELDS = {
  processStepCodeId: z.string().min(1),
  position: z.number().int().min(0),
  setupCharge: decimalBoxField(SETUP_CHARGE.box),
  unitPrice: decimalBoxField(UNIT_PRICE.box),
  minimumCharge: decimalBoxField(MINIMUM_CHARGE.box),
  pricePer: z.enum(PRICE_PER).optional(),
};
const ADD_PRICE = z.object(PRICE_FIELDS).strict();
const EDIT_PRICE = z.object(PRICE_FIELDS).partial().strict();

// Kept in sync with prisma/schema.prisma's @db.Decimal declarations on PartPriceBreak.
const BREAK_FIELDS = {
  threshold: decimalBoxField(BREAK_THRESHOLD.box, { required: true }),
  price: decimalBoxField(BREAK_PRICE.box, { required: true }),
};
const ADD_BREAK = z.object(BREAK_FIELDS).strict();
const EDIT_BREAK = z.object(BREAK_FIELDS).partial().strict();

// Exported for quotes.ts (Phase 6): QuotePrice is the exact PartPrice mirror (spec ruling 2),
// and the LOT-refuses-breaks refusal must read identically in both places rather than drifting
// as two hand-kept copies. It names the unit by the Price per list's own option, `Lot (flat)`
// (owner ruling 17 of the 2026-11-26 screen review, row T-121), read from the list's labels.
export const LOT_WITH_BREAKS = `An operation priced per ${PRICE_PER_LABELS.LOT} cannot carry price breaks.`;

/**
 * The price-row shape both pricing tiers read (#622): a row's step code with its GL account (GL
 * comes from the STEP CODE, `?? ""` for none, P5A spec §3.4; a quote row carries no GL columns,
 * Phase 6 spec §4.1), and its live breaks by threshold. A `PartPrice` and a `QuotePrice` include it
 * alike, under `PRICE_ROW_ORDER`, so tier 1 and tier 2 resolve identically. The breaks are always
 * read through the live row that includes them: live breaks can sit under a soft-deleted row, and
 * reaching them by any other key would surface them.
 */
export const PRICE_ROW_INCLUDE = {
  processStepCode: {
    select: { code: true, name: true, glAccountId: true, glAccount: { select: { name: true } } },
  },
  breaks: { where: { deletedAt: null }, orderBy: { threshold: "asc" } },
} as const satisfies Prisma.PartPriceInclude & Prisma.QuotePriceInclude;
export const PRICE_ROW_ORDER = [{ position: "asc" }, { id: "asc" }] as const satisfies Prisma.PartPriceOrderByWithRelationInput[];

/**
 * `db` defaults to the top-level client, the `listAddresses` / `readShipperDetail` precedent (#60).
 *
 * It is NOT optional in spirit for a transactional caller: invoice pricing reads through
 * `listPartPricesByPart` from inside its Serializable transaction, and reading through the
 * singleton put those reads on a DIFFERENT connection — outside the transaction's snapshot AND
 * outside its read-set. A concurrent price edit was therefore invisible to SSI (no 40001, no
 * retry), and the reads could tear across a mid-flight price change, producing an invoice from
 * prices inconsistent with the rest of its own snapshot. Pass the `tx`.
 */
export async function listPartPrices(
  partId: string, db: Prisma.TransactionClient = prisma,
): Promise<PartPriceRow[]> {
  return (await listPartPricesByPart([partId], db)).get(partId) ?? [];
}

/**
 * The live price rows of several parts in ONE read (#622: invoice pricing read each order line's
 * part separately, a part shared by two lines twice), by part id. Each part's rows keep
 * `listPartPrices`' order: the read is ordered `position, id` across the parts, and grouping keeps
 * that order within each. A part with no live row has no entry. Pass the `tx` (#60, above).
 */
export async function listPartPricesByPart(
  partIds: readonly string[], db: Prisma.TransactionClient = prisma,
): Promise<Map<string, PartPriceRow[]>> {
  const byPart = new Map<string, PartPriceRow[]>();
  if (partIds.length === 0) return byPart;
  const rows = await db.partPrice.findMany({
    where: { partId: { in: [...new Set(partIds)] }, deletedAt: null },
    include: PRICE_ROW_INCLUDE,
    orderBy: [...PRICE_ROW_ORDER],
  });
  for (const r of rows) {
    const list = byPart.get(r.partId) ?? [];
    list.push({
      id: r.id, processStepCodeId: r.processStepCodeId,
      stepCode: r.processStepCode.code, stepName: r.processStepCode.name,
      glAccountId: r.processStepCode.glAccountId,
      glAccountName: r.processStepCode.glAccount?.name ?? "",
      position: r.position,
      setupCharge: r.setupCharge?.toNumber() ?? null,
      unitPrice: r.unitPrice?.toNumber() ?? null,
      minimumCharge: r.minimumCharge?.toNumber() ?? null,
      pricePer: r.pricePer,
      breaks: r.breaks.map((b) => ({ id: b.id, threshold: b.threshold.toNumber(), price: b.price.toNumber() })),
    });
    byPart.set(r.partId, list);
  }
  return byPart;
}

/**
 * Serializable: assigns a registered FK (`processStepCodeId` -> `processStepCode`, checked via
 * `assertRefExists`), the FK-writer pattern (CLAUDE.md) that pairs a live read of the target with
 * the write inside one Serializable transaction.
 */
export async function addPartPrice(partId: string, input: Record<string, unknown>): Promise<{ id: string }> {
  const data = ADD_PRICE.parse(input);
  const row = await withDbErrors({ entity: "Price row", conflictField: "operation" }, () =>
    prisma.$transaction(async (tx) => {
      const part = await tx.part.findFirst({ where: { id: partId, deletedAt: null }, select: { id: true } });
      if (!part) throw new HttpError(404, "Part not found");
      await assertRefExists("processStepCode", data.processStepCodeId, tx);
      // Live-rows-only: the (partId, processStepCodeId) pair is unique only among live rows
      // (@@unique ... where: deletedAt IS NULL), so a deleted row must never block a re-price.
      // findFirst, never findUnique.
      const dupe = await tx.partPrice.findFirst({
        where: { partId, processStepCodeId: data.processStepCodeId, deletedAt: null }, select: { id: true } });
      if (dupe) throw new HttpError(400, "That operation is already priced on this part");
      return auditedCreate("partPrice", { partId, ...data }, () =>
        tx.partPrice.create({ data: { partId, ...data } }), { tx });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  return { id: row.id };
}

/** Writes only if still live and still scoped to this part, one statement — the claimLive
 *  precedent (part-inspections.ts:80). */
async function claimLivePrice(
  tx: Prisma.TransactionClient, id: string, partId: string, data: Prisma.PartPriceUpdateManyMutationInput,
) {
  const { count } = await tx.partPrice.updateMany({ where: { id, partId, deletedAt: null }, data });
  if (count === 0) throw new HttpError(404, "Price row not found");
}

export async function updatePartPrice(
  partId: string, priceId: string, input: Record<string, unknown>,
): Promise<void> {
  const patch = EDIT_PRICE.parse(input);
  const current = await prisma.partPrice.findFirst({
    where: { id: priceId, partId, deletedAt: null }, select: { id: true } });
  if (!current) throw new HttpError(404, "Price row not found");

  // Serializable whenever this assigns the FK (a processStepCodeId change, the FK-writer pattern)
  // OR touches pricePer — the latter is the write-skew partner of addPriceBreak's LOT read: both
  // sides must run Serializable for Postgres to abort the interleaving that would otherwise
  // produce a LOT row with live breaks.
  const iso = (patch.processStepCodeId !== undefined || patch.pricePer !== undefined)
    ? { isolationLevel: Prisma.TransactionIsolationLevel.Serializable } : undefined;

  await withDbErrors({ entity: "Price row", conflictField: "operation" }, () =>
    prisma.$transaction(async (tx) => {
      if (patch.processStepCodeId !== undefined) {
        await assertRefExists("processStepCode", patch.processStepCodeId, tx);
        const dupe = await tx.partPrice.findFirst({
          where: {
            partId, processStepCodeId: patch.processStepCodeId, deletedAt: null, id: { not: priceId },
          },
          select: { id: true },
        });
        if (dupe) throw new HttpError(400, "That operation is already priced on this part");
      }
      if (patch.pricePer === "LOT") {
        const breakCount = await tx.partPriceBreak.count({ where: { partPriceId: priceId, deletedAt: null } });
        if (breakCount > 0) throw new HttpError(400, LOT_WITH_BREAKS);
      }
      await auditedUpdate("partPrice", priceId, () => claimLivePrice(tx, priceId, partId, patch), { tx });
    }, iso));
}

/**
 * Atomically re-sorts a part's live price rows to `orderedIds`' order — mirrors
 * `reorderPartInspections` (part-inspections.ts) exactly, for the same reason: a two-PATCH
 * `position` swap is a permutation of the multiset of position values, so no sequence of up/down
 * clicks can ever undo a tie once one forms (fix-wave 1, Task 5 review finding 1). If the second
 * of the two PATCHes failed — a network blip, a session expiry, the row soft-deleted by another
 * user mid-swap — or `addRow` raced a still-loading/failed list fetch and computed the same
 * `Math.max + 1`, two rows ended up sharing one `position`, and since `listPartPrices` orders
 * purely by `position` (then `id`), that tie is permanent: the up/down buttons between the tied
 * rows become no-ops forever. This ordering is what an invoice prints in. One transaction makes
 * the whole reorder all-or-nothing instead.
 *
 * Serializable, and the live id set is read on `tx` (the `addPartPrice`/`reorderPartInspections`
 * precedent): a concurrent add/delete of a price row on this part between the client's last list
 * load and this call must not let a now-stale `orderedIds` silently apply against a set that has
 * since changed shape.
 */
export async function reorderPartPrices(partId: string, orderedIds: string[]): Promise<void> {
  await withDbErrors({ entity: "Price row" }, () =>
    prisma.$transaction(async (tx) => {
      const part = await tx.part.findFirst({ where: { id: partId, deletedAt: null }, select: { id: true } });
      if (!part) throw new HttpError(404, "Part not found");
      const live = await tx.partPrice.findMany({
        where: { partId, deletedAt: null }, select: { id: true, position: true },
      });
      const liveIds = new Set(live.map((r) => r.id));
      const noDuplicates = new Set(orderedIds).size === orderedIds.length;
      const sameSet = noDuplicates && orderedIds.length === liveIds.size &&
        orderedIds.every((id) => liveIds.has(id));
      if (!sameSet) {
        throw new HttpError(400, "The order must list every price row exactly once");
      }
      const positionById = new Map(live.map((r) => [r.id, r.position]));
      for (const [index, id] of orderedIds.entries()) {
        if (positionById.get(id) === index) continue; // unchanged — no junk audit entry
        await auditedUpdate("partPrice", id, () => claimLivePrice(tx, id, partId, { position: index }), { tx });
      }
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
}

/** Its breaks are left as they are: the row is gone from every live read, and soft-deleting
 *  children individually would write audit noise for rows nothing can reach. */
export async function deletePartPrice(partId: string, priceId: string): Promise<void> {
  const current = await prisma.partPrice.findFirst({
    where: { id: priceId, partId, deletedAt: null }, select: { id: true } });
  if (!current) throw new HttpError(404, "Price row not found");
  await withDbErrors({ entity: "Price row" }, () =>
    prisma.$transaction((tx) => auditedSoftDelete("partPrice", priceId, undefined, tx)));
}

/**
 * Serializable: reads the price row's `pricePer` and writes a break — the write-skew partner of
 * `updatePartPrice`'s LOT check above, which reads breaks and writes `pricePer`. Both Serializable
 * is what lets Postgres abort the interleaving that would otherwise produce a LOT row with breaks.
 */
export async function addPriceBreak(
  partId: string, priceId: string, input: Record<string, unknown>,
): Promise<{ id: string }> {
  const data = ADD_BREAK.parse(input);
  const row = await withDbErrors({ entity: "Price break", conflictField: "threshold" }, () =>
    prisma.$transaction(async (tx) => {
      const price = await tx.partPrice.findFirst({
        where: { id: priceId, partId, deletedAt: null }, select: { pricePer: true } });
      if (!price) throw new HttpError(404, "Price row not found");
      if (price.pricePer === "LOT") throw new HttpError(400, LOT_WITH_BREAKS);
      const dupe = await tx.partPriceBreak.findFirst({
        where: { partPriceId: priceId, threshold: data.threshold, deletedAt: null }, select: { id: true } });
      if (dupe) throw new HttpError(400, "A price break with that threshold already exists");
      return auditedCreate("partPriceBreak", { partPriceId: priceId, ...data }, () =>
        tx.partPriceBreak.create({ data: { partPriceId: priceId, ...data } }), { tx });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
  return { id: row.id };
}

/** Writes only if still live and still scoped to this price row, one statement — the claimLive
 *  precedent. */
async function claimLiveBreak(
  tx: Prisma.TransactionClient, id: string, partPriceId: string,
  data: Prisma.PartPriceBreakUpdateManyMutationInput,
) {
  const { count } = await tx.partPriceBreak.updateMany({ where: { id, partPriceId, deletedAt: null }, data });
  if (count === 0) throw new HttpError(404, "Price break not found");
}

export async function updatePriceBreak(
  partId: string, priceId: string, breakId: string, input: Record<string, unknown>,
): Promise<void> {
  const patch = EDIT_BREAK.parse(input);
  const price = await prisma.partPrice.findFirst({
    where: { id: priceId, partId, deletedAt: null }, select: { id: true } });
  if (!price) throw new HttpError(404, "Price row not found");
  const current = await prisma.partPriceBreak.findFirst({
    where: { id: breakId, partPriceId: priceId, deletedAt: null }, select: { id: true } });
  if (!current) throw new HttpError(404, "Price break not found");

  await withDbErrors({ entity: "Price break", conflictField: "threshold" }, () =>
    prisma.$transaction(async (tx) => {
      if (patch.threshold !== undefined) {
        const dupe = await tx.partPriceBreak.findFirst({
          where: {
            partPriceId: priceId, threshold: patch.threshold, deletedAt: null, id: { not: breakId },
          },
          select: { id: true },
        });
        if (dupe) throw new HttpError(400, "A price break with that threshold already exists");
      }
      await auditedUpdate("partPriceBreak", breakId, () => claimLiveBreak(tx, breakId, priceId, patch), { tx });
    }));
}

export async function deletePriceBreak(partId: string, priceId: string, breakId: string): Promise<void> {
  const price = await prisma.partPrice.findFirst({
    where: { id: priceId, partId, deletedAt: null }, select: { id: true } });
  if (!price) throw new HttpError(404, "Price row not found");
  const current = await prisma.partPriceBreak.findFirst({
    where: { id: breakId, partPriceId: priceId, deletedAt: null }, select: { id: true } });
  if (!current) throw new HttpError(404, "Price break not found");
  await withDbErrors({ entity: "Price break" }, () =>
    prisma.$transaction((tx) => auditedSoftDelete("partPriceBreak", breakId, undefined, tx)));
}
