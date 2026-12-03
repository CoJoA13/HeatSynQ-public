import { z } from "zod";
import { Prisma } from "../../prisma/generated/prisma/client";
import { prisma } from "./db";
import { HttpError } from "./errors";
import { withDbErrors } from "./db-errors";
import { auditedUpdate } from "./audit";
import { assertRefExists } from "./reference-guards";
import { decimalBoxField } from "./decimal-field";
import { READING_VALUE, READINGS_PER_REQUIREMENT } from "@/lib/part-boxes";
import { computePassed } from "../lib/pass-fail";
import { claimCertsOrder } from "./order-locks";
// `CertDetail` (and nothing else) still comes from certs.ts, but as an `import type` — erased
// entirely at compile time, so it creates no runtime edge and is NOT part of the certs.ts <->
// cert-results.ts cycle Task 7's review found and this file's own `readCertDetail` (below) exists
// to break. Confirmed the same way context.ts's `import type { SessionUser }` was confirmed not to
// be part of ITS OWN cycle with sessions.ts: a value-import graph walk finds no edge here at all.
import type { CertDetail } from "./certs";
import { formatDateOnly } from "../lib/business-days";
import type { CertScopeValue } from "../lib/cert-constants";

type Db = Prisma.TransactionClient;

const num = (d: Prisma.Decimal | null) => (d === null ? null : d.toNumber());

/**
 * Spec §6.3: one `CertRequirement` per LIVE `PartInspection` of each order line's part, lines in
 * their own `position` order, inspections within a line in the part's own `sort` order — one
 * running `position` across the whole cert, since that is what orders the printed document
 * (`CertRequirement.position`'s own schema comment). `min`/`max`/`sampleQty`/`location` are
 * COPIED from `PartInspection` and frozen here; editing the part next month must not rewrite a
 * cert already being filled in. A part with no live inspections contributes no rows.
 *
 * Called from `createCert` (certs.ts) inside its own transaction — `tx` genuinely threads
 * through, never opens a second connection. Every inspection code and scale the rows name is
 * checked live with `assertRefExists(…, tx)`, the registered-FK writer pattern (reference-guards.ts),
 * which is why the enclosing transaction has to be Serializable: the target has to still be live
 * in the SAME transaction that inserts the FK, not in a snapshot taken before it. One read per
 * distinct id is enough for that (SSI's read set is per row), so `assertInspectionRefs` checks each
 * once, and the rows go in as one `createMany` (#625).
 */
export async function seedRequirements(tx: Db, certId: string): Promise<void> {
  const cert = await tx.cert.findFirst({ where: { id: certId }, select: { orderId: true } });
  if (!cert) return; // seedRequirements is only ever called right after createCertInTx's own insert

  const lines = await tx.orderLine.findMany({
    where: { orderId: cert.orderId },
    orderBy: { position: "asc" },
    select: { id: true, partId: true, position: true, part: { select: { partNumber: true, name: true } } },
  });
  if (lines.length === 0) return;

  // One query for every named part's live inspections (the resolveCertSettings precedent,
  // certs.ts, for avoiding a query per line) — `sort` ascending makes each part's own rows arrive
  // in the part's own print order, and grouping below preserves that relative order per part.
  const inspections = await tx.partInspection.findMany({
    where: { partId: { in: lines.map((l) => l.partId) }, deletedAt: null },
    orderBy: { sort: "asc" },
  });
  const byPart = new Map<string, typeof inspections>();
  for (const insp of inspections) {
    const arr = byPart.get(insp.partId);
    if (arr) arr.push(insp); else byPart.set(insp.partId, [insp]);
  }

  const seeded = lines.flatMap((line) => (byPart.get(line.partId) ?? []).map((insp) => ({ line, insp })));
  if (seeded.length === 0) return;
  await assertInspectionRefs(tx, seeded.map((s) => s.insp));
  await tx.certRequirement.createMany({
    data: seeded.map(({ line, insp }, i) => ({
      certId, orderLineId: line.id, orderLineIdAtSeed: line.id, position: i + 1,
      // Snapshot at seed (ruling 23 extended): what the requirement prints if the line is
      // later corrected away — min/max/sampleQty/location were always frozen copies; the
      // line identity now freezes the same way.
      linePosition: line.position, partNumber: line.part.partNumber, partName: line.part.name,
      inspectionCodeId: insp.inspectionCodeId, scaleId: insp.scaleId,
      min: insp.min, max: insp.max, sampleQty: insp.sampleQty, location: insp.location,
    })),
  });
}

/**
 * Checks each inspection code and scale the requirements will name, once per distinct id, on the
 * seeder's own `tx` (`assertRefExists`). The ids are taken in the order the rows are written, code
 * before scale, so the first refusal is the one a per-row check would have raised first: a check
 * that passed once passes again in the same transaction.
 */
async function assertInspectionRefs(
  tx: Db, inspections: readonly { inspectionCodeId: string; scaleId: string | null }[],
): Promise<void> {
  const codes = new Set<string>();
  const scales = new Set<string>();
  for (const insp of inspections) {
    if (!codes.has(insp.inspectionCodeId)) {
      codes.add(insp.inspectionCodeId);
      await assertRefExists("inspectionCode", insp.inspectionCodeId, tx);
    }
    if (insp.scaleId !== null && !scales.has(insp.scaleId)) {
      scales.add(insp.scaleId);
      await assertRefExists("inspectionScale", insp.scaleId, tx);
    }
  }
}

/**
 * Ruling 28 (issue #56): a rider line added AFTER a certification exists seeds its
 * `PartInspection` requirements into every LIVE cert on the order, in the same transaction —
 * mirrors creation-time seeding above, frozen at add time, appended after the cert's existing
 * requirements (the rider is the order's last line, so print order stays line-position order).
 * Typed readings on existing requirements are untouched. Each cert's growth is its own audited
 * update — a cert silently gaining requirements would be a hole in its history.
 */
export async function seedLineIntoLiveCerts(tx: Db, orderId: string, orderLineId: string): Promise<void> {
  const line = await tx.orderLine.findFirst({
    where: { id: orderLineId },
    select: { id: true, partId: true, position: true, part: { select: { partNumber: true, name: true } } },
  });
  if (!line) return;
  const inspections = await tx.partInspection.findMany({
    where: { partId: line.partId, deletedAt: null },
    orderBy: { sort: "asc" },
  });
  if (inspections.length === 0) return;

  const certs = await tx.cert.findMany({ where: { orderId, deletedAt: null }, select: { id: true } });
  // Checked once for every cert: the inspections are the same rows whichever cert they seed. Only
  // when there is a cert to seed, as before, so an order with no live cert reads none of them.
  if (certs.length > 0) await assertInspectionRefs(tx, inspections);
  for (const cert of certs) {
    await auditedUpdate("cert", cert.id, async () => {
      const { _max } = await tx.certRequirement.aggregate({ where: { certId: cert.id }, _max: { position: true } });
      const after = _max.position ?? 0;
      await tx.certRequirement.createMany({
        data: inspections.map((insp, i) => ({
          certId: cert.id, orderLineId: line.id, orderLineIdAtSeed: line.id, position: after + i + 1,
          linePosition: line.position, partNumber: line.part.partNumber, partName: line.part.name,
          inspectionCodeId: insp.inspectionCodeId, scaleId: insp.scaleId,
          min: insp.min, max: insp.max, sampleQty: insp.sampleQty, location: insp.location,
        })),
      });
    }, { tx, reason: "Rider line added to the order (ruling 28)" });
  }
}

// -------------------------------------------------------------------------------------------
// The cert detail read (moved here from certs.ts, Task 7 review, 2026-08-04 — see order-locks.ts's
// header comment for why): certs.ts's `getCert`/`createCertInTx`/`updateCert` now import
// `readCertDetail` from HERE instead of the reverse, which is what makes the two files' import
// graph one-directional (certs.ts -> cert-results.ts, never back).
// -------------------------------------------------------------------------------------------

const DETAIL_INCLUDE = {
  order: {
    select: {
      orderNumber: true, poNumber: true, receivedDate: true,
      customer: { select: { code: true, name: true } },
      // The LEAD line only — `material` prints the lead part's material (spec §10.3), the same
      // lead-line-only precedent `resolveCertSettings` follows for scope.
      lines: {
        where: { position: 1 }, take: 1,
        select: { part: { select: { material: { select: { name: true } } } } },
      },
    },
  },
  shipper: { select: { shipperNumber: true } },
  requirements: {
    orderBy: { position: "asc" },
    include: {
      inspectionCode: { select: { name: true } },
      scale: { select: { name: true } },
      readings: { orderBy: { position: "asc" } },
    },
  },
} satisfies Prisma.CertInclude;

type DetailRow = Prisma.CertGetPayload<{ include: typeof DETAIL_INCLUDE }>;

function toCertDetail(row: DetailRow, sequence: number | null): CertDetail {
  const readings = row.requirements.flatMap((r) => r.readings);
  return {
    id: row.id, orderId: row.orderId, orderNumber: row.order.orderNumber, sequence,
    customerCode: row.order.customer.code, customerName: row.order.customer.name,
    scope: row.scope as CertScopeValue,
    loadNumber: row.loadNumber, shipperId: row.shipperId,
    shipperNumber: row.shipper?.shipperNumber ?? null,
    printedAt: row.printedAt ? row.printedAt.toISOString() : null,
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
    readingCount: readings.length,
    passedCount: readings.filter((r) => r.passed === true).length,
    failCount: readings.filter((r) => r.passed === false).length,
    freeform: row.freeform, internalNotes: row.internalNotes,
    poNumber: row.order.poNumber,
    material: row.order.lines[0]?.part.material?.name ?? "",
    receivedDate: formatDateOnly(row.order.receivedDate),
    requirements: row.requirements.map((r) => ({
      // The SNAPSHOT unconditionally, never the live join (round-4 finding): a requirement's
      // whole row is a frozen copy (min/max/sampleQty/location always were) — a later part rename
      // or an earlier rider's removal must not shift a seeded certification's identity.
      id: r.id, orderLineId: r.orderLineId, orderLineIdAtSeed: r.orderLineIdAtSeed,
      linePosition: r.linePosition, partNumber: r.partNumber, partName: r.partName,
      position: r.position, inspectionCodeId: r.inspectionCodeId, inspectionCodeName: r.inspectionCode.name,
      scaleId: r.scaleId, scaleName: r.scale?.name ?? null,
      min: num(r.min), max: num(r.max), sampleQty: r.sampleQty, location: r.location,
      readings: r.readings.map((rd) => ({
        id: rd.id, position: rd.position, value: num(rd.value),
        passed: rd.passed, overridden: rd.overridden, note: rd.note,
      })),
    })),
  };
}

/**
 * Deliberately NOT filtered on `deletedAt` — a voided cert is still readable (spec §5.6: "Stored
 * cert PDFs survive; new prints refused"), the exact `readDetail` precedent orders.ts follows for
 * a voided order.
 *
 * `replaceReadings` below builds its own return value from the SAME `tx` its writes just landed
 * on, the `updateCert`/`createCertInTx` precedent (certs.ts), rather than opening a second read
 * against `prisma` after commit.
 *
 * The sequence lookup here is a single, un-batched query — deliberately NOT certs.ts's own
 * `sequenceMap`, which batches the identical lookup across many rows for `listCerts`/
 * `certsForOrder` (worth it there: one query per list, not one per row). Reusing it here would
 * mean importing it back from certs.ts, recreating exactly the cycle this function was just
 * pulled out of certs.ts to break. A single cert's own detail view only ever needs one pair, so a
 * direct query is both simpler and the right shape for this call site.
 */
export async function readCertDetail(db: Db, id: string): Promise<CertDetail> {
  const row = await db.cert.findFirst({ where: { id }, include: DETAIL_INCLUDE });
  if (!row) throw new HttpError(404, "Certification not found");

  const sequence = row.shipperId === null ? null
    : (await db.shipperOrder.findFirst({
      where: { shipperId: row.shipperId, orderId: row.orderId }, select: { sequence: true },
    }))?.sequence ?? null;

  return toCertDetail(row, sequence);
}

// -------------------------------------------------------------------------------------------
// Results — many readings per requirement, computed-but-overridable pass/fail (spec §6.3).
// -------------------------------------------------------------------------------------------

const READING = z.object({
  value: decimalBoxField(READING_VALUE.box),
  passed: z.boolean().nullable().optional(),
  overridden: z.boolean().optional().default(false),
  note: z.string().max(500).optional().default(""),
}).strict()
  // A verdict must never contradict the measurement's presence (round-5 finding): overriding
  // without a value stored "passed" with nothing measured, and overriding a populated value to
  // pending hid an out-of-bounds reading from the failure count. Non-overridden rows need
  // neither check — `computePassed` derives their verdict from the value alone.
  .superRefine((r, ctx) => {
    if (!r.overridden) return;
    if ((r.value ?? null) === null) {
      ctx.addIssue({ code: "custom", message: "An override needs a measurement value — a verdict cannot stand on nothing" });
    } else if (typeof r.passed !== "boolean") {
      ctx.addIssue({ code: "custom", message: "An overridden reading needs an explicit pass/fail verdict" });
    }
  });

const REQUIREMENT_PATCH = z.object({
  id: z.string().min(1),
  readings: z.array(READING).max(READINGS_PER_REQUIREMENT), // the owner's real sample carries 27 under one requirement
}).strict();

const REPLACE = z.object({
  requirements: z.array(REQUIREMENT_PATCH),
}).strict();

/**
 * MERGE semantics, not a full wipe: replaces the READINGS under whichever requirements are named
 * in `input`, and leaves every OTHER requirement's readings on this cert completely untouched.
 * Omitting a requirement from the payload is not the same as clearing it — a partial submit must
 * never silently destroy readings someone already typed elsewhere on the cert (the project's own
 * lesson, applied here deliberately: an editor keeps only what the user actually typed, never
 * more). Requirement rows themselves are never added, removed or re-derived here
 * (`seedRequirements` owns that, once, at cert creation; the frozen copy is the point). A
 * requirement id that does not belong to this cert is a 400 naming it, so a stale client payload
 * fails loudly rather than silently writing nothing.
 *
 * `passed` is computed per reading with `computePassed` against the requirement's own frozen
 * min/max UNLESS the row sets `overridden: true`, in which case the supplied `passed` is stored
 * verbatim (§6.3) — the override itself is what carries into the audit diff, not printed (§3.21).
 *
 * `withDbErrors` → Serializable `$transaction` → `claimCertsOrder` (the same order-row-lock
 * discipline `updateCert`/`voidCert` already use, certs.ts) → `auditedUpdate("cert", …)` wrapping
 * a delete-and-recreate of each NAMED requirement's readings only. Refuses once `printedAt` is set
 * unless `opts.afterPrint` — the caller (Task 11's route) passes
 * `canDo(user, "edit_cert_results_after_print")`.
 */
export async function replaceReadings(
  certId: string, input: unknown, opts: { afterPrint: boolean },
): Promise<CertDetail> {
  const data = REPLACE.parse(input);

  return withDbErrors({ entity: "Cert" }, () => prisma.$transaction(async (tx) => {
    await claimCertsOrder(tx, certId);
    const cert = await tx.cert.findFirst({ where: { id: certId } });
    if (!cert || cert.deletedAt !== null) throw new HttpError(404, "Certification not found");
    if (cert.printedAt !== null && !opts.afterPrint) {
      throw new HttpError(400, "This certification has already been printed");
    }

    // Every named requirement must belong to THIS cert — validated up front, before any write,
    // so a stale/foreign id refuses the whole call rather than partially applying it.
    const requirements = await tx.certRequirement.findMany({
      where: { certId }, select: { id: true, min: true, max: true },
    });
    const byId = new Map(requirements.map((r) => [r.id, r]));
    for (const patch of data.requirements) {
      if (!byId.has(patch.id)) {
        throw new HttpError(400, `Requirement ${patch.id} does not belong to this certification`);
      }
    }

    await auditedUpdate("cert", certId, async () => {
      for (const patch of data.requirements) {
        const req = byId.get(patch.id)!;
        const min = req.min === null ? null : req.min.toNumber();
        const max = req.max === null ? null : req.max.toNumber();

        await tx.certReading.deleteMany({ where: { requirementId: patch.id } });
        if (patch.readings.length === 0) continue;
        await tx.certReading.createMany({
          data: patch.readings.map((r, i) => {
            const value = r.value ?? null;
            const passed = r.overridden ? (r.passed ?? null) : computePassed(value, min, max);
            return {
              requirementId: patch.id, position: i + 1, value,
              passed, overridden: r.overridden, note: r.note,
            };
          }),
        });
      }
    }, { tx });

    return readCertDetail(tx, certId);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }));
}
