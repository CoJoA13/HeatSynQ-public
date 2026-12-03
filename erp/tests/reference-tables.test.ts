import { describe, it, expect, beforeEach } from "vitest";
import { Prisma } from "../prisma/generated/prisma/client";
import { prisma, truncateAll } from "./helpers/db";
import { listReference, createReference, updateReference, deleteReference } from "@/server/reference";
import { readAudit } from "@/server/audit";
import { pasteReference } from "@/server/paste";
import {
  GL_ACCOUNT_DESCRIPTION, REFERENCE_KINDS, REFERENCE_EXTRA_FIELDS, REFERENCE_NAME_MAX, REFERENCE_TEXT, referenceNameBox,
} from "@/lib/reference-constants";
import { addDiscountPairRefusal } from "@/lib/terms-discount-pair";
import { readWholeNumber } from "@/lib/whole-number-entry";
import { callback } from "./helpers/lift-callback";
import { refusedTooBig } from "./helpers/zod-too-big";
import { HttpError } from "@/server/errors";
import { withDbErrors } from "@/server/db-errors";
import { POST as createRoute } from "@/app/api/admin/reference/[kind]/route";
import { PUT as updateRoute } from "@/app/api/admin/reference/[kind]/[id]/route";
import { signInWith } from "./helpers/auth";

describe("flat reference tables", () => {
  beforeEach(async () => await truncateAll());

  it("exposes every kind the owner needs to key", () => {
    expect([...REFERENCE_KINDS].sort()).toEqual([
      "carrier", "commentSnippet", "containerType", "endingStatement", "glAccount",
      "inspectionCode", "inspectionScale", "material", "paymentType", "specification", "terms",
    ]);
  });

  it("round-trips create+list for every kind", async () => {
    for (const kind of REFERENCE_KINDS) {
      await createReference(kind, { name: `${kind}-1` });
      const rows = await listReference(kind);
      expect(rows, kind).toHaveLength(1);
      expect(rows[0].name, kind).toBe(`${kind}-1`);
    }
  });

  // F2: BASE's name was stored verbatim while resolveLinkNames() trimmed before its lookup, so a
  // name typed with surrounding whitespace could be displayed, submitted unchanged, and rejected
  // as "does not exist". Trimming on store keeps what's saved consistent with what's resolved.
  it("stores a name trimmed of surrounding whitespace", async () => {
    const { id } = await createReference("terms", { name: "  Net 45  " });
    const row = (await listReference("terms")).find((r) => r.id === id);
    expect(row?.name).toBe("Net 45");
  });

  it("rejects duplicate names on every kind", async () => {
    for (const kind of REFERENCE_KINDS) {
      await createReference(kind, { name: "dup" });
      await expect(createReference(kind, { name: "dup" }), kind).rejects.toThrow(HttpError);
    }
  });

  it("inspection code carries an optional default scale", async () => {
    const scale = await createReference("inspectionScale", { name: "Brinell" });
    const { id } = await createReference("inspectionCode", { name: "HB", defaultScaleId: scale.id });
    const row = (await listReference("inspectionCode")).find((r) => r.id === id);
    expect(row?.defaultScaleId).toBe(scale.id);
  });

  it("payment type carries an optional GL account", async () => {
    const gl = await createReference("glAccount", { name: "1010" });
    const { id } = await createReference("paymentType", { name: "Check", glAccountId: gl.id });
    const row = (await listReference("paymentType")).find((r) => r.id === id);
    expect(row?.glAccountId).toBe(gl.id);
  });

  it("comment snippet and specification carry a text body", async () => {
    await createReference("commentSnippet", { name: "Liability", text: "Seller's liability is limited to…" });
    await createReference("specification", { name: "AMS 2759/1", text: "Heat treatment of steel parts" });
    expect((await listReference("commentSnippet"))[0].text).toMatch(/liability/i);
    expect((await listReference("specification"))[0].text).toMatch(/steel/i);
  });

  // Phase 6 ruling 13: the eleventh kind. `text` is the statement body (the commentSnippet
  // precedent), `isDefault` the at-most-one-live-default flag (its normalization has its own
  // describe below).
  it("ending statement carries a text body and a default flag", async () => {
    const { id } = await createReference("endingStatement", {
      name: "Standard", text: "This quotation is valid for 30 days.", isDefault: true,
    });
    const row = (await listReference("endingStatement")).find((r) => r.id === id);
    expect(row?.text).toMatch(/valid for 30 days/);
    expect(row?.isDefault).toBe(true);
  });

  it("ending statement rejects a text body over 4000 characters, like commentSnippet", async () => {
    await expect(createReference("endingStatement", { name: "Too long", text: "x".repeat(4001) }))
      .rejects.toThrow();
  });

  // `setup` returns the non-default extra value to seed the first row with. The two FK fields
  // (inspectionCode.defaultScaleId, paymentType.glAccountId) can't be a static literal — a real
  // row has to exist first to reference — so every entry gets a callback, run inside the test
  // body, rather than mixing static objects with FK lookups.
  const KINDS_WITH_EXTRAS = [
    { kind: "glAccount", setup: async () => ({ description: "old" }), field: "description", fresh: "" },
    {
      kind: "inspectionCode",
      setup: async () => ({ defaultScaleId: (await createReference("inspectionScale", { name: "Brinell" })).id }),
      field: "defaultScaleId", fresh: null,
    },
    {
      kind: "paymentType",
      setup: async () => ({ glAccountId: (await createReference("glAccount", { name: "1010" })).id }),
      field: "glAccountId", fresh: null,
    },
    { kind: "commentSnippet", setup: async () => ({ text: "old" }), field: "text", fresh: "" },
    { kind: "specification", setup: async () => ({ text: "old" }), field: "text", fresh: "" },
    { kind: "endingStatement", setup: async () => ({ text: "old" }), field: "text", fresh: "" },
  ] as const;

  it.each(KINDS_WITH_EXTRAS)(
    "$kind: a re-created name is a new row with default extras",
    async ({ kind, setup, field, fresh }) => {
      const extra = await setup();
      const first = await createReference(kind, { name: "X1", ...extra });

      // The predecessor must genuinely hold the non-default value — otherwise the reset check
      // below would pass even if createReference never applied `extra` in the first place.
      const firstRow = (await listReference(kind)).find((r) => r.id === first.id);
      expect(firstRow?.[field]).not.toBe(fresh);

      await deleteReference(kind, first.id);
      const second = await createReference(kind, { name: "X1" });
      expect(second.id).not.toBe(first.id);
      const rows = await listReference(kind);
      expect(rows.find((r) => r.id === second.id)?.[field]).toBe(fresh);
    },
  );

  it("rejects an unknown extra field rather than silently dropping it", async () => {
    await expect(createReference("material", { name: "1045", bogus: true })).rejects.toThrow();
  });

  it("rejects a bad defaultScaleId with a clean 400, not a raw Prisma FK error", async () => {
    expect.assertions(3);
    try {
      await createReference("inspectionCode", { name: "HB", defaultScaleId: "nope" });
    } catch (err) {
      expect(err).toMatchObject({ status: 400 });
      const message = (err as { message: string }).message;
      expect(message.toLowerCase()).not.toContain("fkey");
      expect(message.toLowerCase()).toContain("does not exist");
    }
  });

  it("rejects a bad glAccountId with a clean 400, not a raw Prisma FK error", async () => {
    expect.assertions(3);
    try {
      await createReference("paymentType", { name: "Check", glAccountId: "nope" });
    } catch (err) {
      expect(err).toMatchObject({ status: 400 });
      const message = (err as { message: string }).message;
      expect(message.toLowerCase()).not.toContain("fkey");
      expect(message.toLowerCase()).toContain("does not exist");
    }
  });
});

// #99: updateReference used to find rows by BARE id, so a soft-deleted row updated and 200'd —
// and the endingStatement promote normalizer early-returned on the false premise that the
// update() below would 404 (it only 404s hard-missing ids, via P2025). The live-row guard at the
// top of updateReference's transaction makes soft-deleted and hard-missing present identically:
// the same 404 shape db-errors.ts mints for P2025 (`${entity} not found`).
describe("update refuses a soft-deleted row — 404, identical to a hard-missing id (#99)", () => {
  beforeEach(async () => await truncateAll());

  it("promoting a soft-deleted ending statement 404s; its raw flag and the live default are untouched", async () => {
    const live = await createReference("endingStatement", { name: "Live default", isDefault: true });
    const dead = await createReference("endingStatement", { name: "Doomed" });
    await deleteReference("endingStatement", dead.id);

    await expect(updateReference("endingStatement", dead.id, { isDefault: true }))
      .rejects.toMatchObject({ status: 404, message: "Ending statement not found" });

    // The refused write must not have landed on the dead row, and must not have demoted the
    // live default (before the guard, the early-returning normalizer skipped the demote-scan
    // but the flag write still landed on the deleted row).
    const deadRow = await prisma.endingStatement.findFirst({ where: { id: dead.id } });
    expect(deadRow?.deletedAt).not.toBeNull();
    expect(deadRow?.isDefault).toBe(false);
    const liveRow = await prisma.endingStatement.findFirst({ where: { id: live.id } });
    expect(liveRow?.isDefault).toBe(true);
  });

  it("a link-free kind (material): renaming a soft-deleted row 404s and stores nothing", async () => {
    const { id } = await createReference("material", { name: "4140" });
    await deleteReference("material", id);

    await expect(updateReference("material", id, { name: "4340" }))
      .rejects.toMatchObject({ status: 404, message: "Material not found" });

    const row = await prisma.material.findFirst({ where: { id } });
    expect(row?.name).toBe("4140");
  });

  it("a hard-missing id presents the same 404, not a different failure class", async () => {
    await expect(updateReference("material", "no-such-id", { name: "4340" }))
      .rejects.toMatchObject({ status: 404, message: "Material not found" });
  });
});

// Task 4: Terms carries netDays (required going forward, default 30) and an optional
// discountPercent/discountDays early-pay-discount pair that is all-or-nothing.
describe("terms: netDays + early-pay discount", () => {
  beforeEach(async () => await truncateAll());

  it("defaults netDays to 30 when the create omits it", async () => {
    const { id } = await createReference("terms", { name: "Net 30 (default)" });
    const row = (await listReference("terms")).find((r) => r.id === id);
    expect(row?.netDays).toBe(30);
  });

  it("rejects a negative netDays", async () => {
    await expect(createReference("terms", { name: "Bad days", netDays: -1 })).rejects.toThrow();
  });

  it("rejects a non-integer netDays", async () => {
    await expect(createReference("terms", { name: "Fractional days", netDays: 30.5 })).rejects.toThrow();
  });

  it("requires discountPercent and discountDays together, not one alone", async () => {
    await expect(createReference("terms", { name: "Percent only", discountPercent: "2.00" }))
      .rejects.toThrow(/an early-pay discount needs both a percent and a day count/);
    await expect(createReference("terms", { name: "Days only", discountDays: 10 }))
      .rejects.toThrow(/an early-pay discount needs both a percent and a day count/);
  });

  it("round-trips 2/10 net 30 and persists through the audited path", async () => {
    const { id } = await createReference("terms", {
      name: "2/10 Net 30", netDays: 30, discountPercent: "2.00", discountDays: 10,
    });
    const row = (await listReference("terms")).find((r) => r.id === id);
    expect(row?.netDays).toBe(30);
    expect(Number(row?.discountPercent)).toBe(2);
    expect(row?.discountDays).toBe(10);

    const entry = await prisma.auditLog.findFirst({ where: { entity: "terms", entityId: id } });
    expect(entry).not.toBeNull();
    const after = entry!.after as { netDays: number; discountPercent: string; discountDays: number };
    expect(after.netDays).toBe(30);
    expect(Number(after.discountPercent)).toBe(2);
    expect(after.discountDays).toBe(10);
  });

  // Fix round 1, Important #2: guards the exact behavior EXTRA_SCHEMAS.terms's deliberately
  // no-`.default(30)` netDays relies on (reference.ts's comment on that entry). A `.default(30)`
  // fires whenever the key is undefined, including on a partial PATCH that never meant to touch
  // netDays — so a revert toward `.default(30)` would make THIS test fail: an unrelated update
  // (here, just flipping `active`) must never reset an existing non-default netDays back to 30.
  it("an update omitting netDays leaves an existing non-default value untouched", async () => {
    const { id } = await createReference("terms", { name: "Net 45", netDays: 45 });
    await updateReference("terms", id, { active: false });
    // includeInactive: the update just deactivated this row, and the default listReference()
    // call (like the grid's default view) only returns active rows.
    const row = (await listReference("terms", { includeInactive: true })).find((r) => r.id === id);
    expect(row?.active).toBe(false);
    expect(row?.netDays).toBe(45);
  });

  // Fix round 1, Minor: paste.ts's numberColumns conversion (netDays/discountDays cells arrive as
  // plain sheet strings, same as the ReferenceTable Add row) was untested — this exercises it
  // end-to-end through pasteReference rather than createReference directly. Column order matches
  // REFERENCE_EXTRA_FIELDS.terms: name, netDays, discountPercent, discountDays.
  it("paste converts numeric netDays/discountDays cells for a terms row", async () => {
    const result = await pasteReference("terms", "2/10 Net 45\t45\t2.00\t10");
    expect(result).toEqual({ created: 1, errors: [] });
    const row = (await listReference("terms")).find((r) => r.name === "2/10 Net 45");
    expect(row?.netDays).toBe(45);
    expect(row?.discountDays).toBe(10);
    expect(Number(row?.discountPercent)).toBe(2);
  });

  // Codex review Fix #17 (P2): requireDiscountPair validates only the fields PRESENT in a PATCH,
  // not the row that results from applying it. A PATCH clearing exactly one half of an existing
  // pair used to pass (the omitted key looks the same as "never had a pair" from inside the
  // refine) and persist a broken row — discountDays with no discountPercent, or vice versa.
  // updateReference now validates the MERGED row (stored values overlaid by the patch) whenever
  // the patch touches either discount key. Every case here is non-vacuous: each would have passed
  // (and corrupted the stored row) before assertDiscountPairAfterUpdate existed.
  describe("update: discount pair validated against the merged row, not just the patch", () => {
    async function seed210() {
      const { id } = await createReference("terms", {
        name: "2/10 Net 30", netDays: 30, discountPercent: "2.00", discountDays: 10,
      });
      return id;
    }

    it("rejects clearing only discountPercent, leaving discountDays stored", async () => {
      const id = await seed210();
      await expect(updateReference("terms", id, { discountPercent: null }))
        .rejects.toThrow(/an early-pay discount needs both a percent and a day count/);
      // The rejected write must not have partially landed.
      const row = (await listReference("terms")).find((r) => r.id === id);
      expect(Number(row?.discountPercent)).toBe(2);
      expect(row?.discountDays).toBe(10);
    });

    it("rejects clearing only discountDays, leaving discountPercent stored", async () => {
      const id = await seed210();
      await expect(updateReference("terms", id, { discountDays: null }))
        .rejects.toThrow(/an early-pay discount needs both a percent and a day count/);
      const row = (await listReference("terms")).find((r) => r.id === id);
      expect(Number(row?.discountPercent)).toBe(2);
      expect(row?.discountDays).toBe(10);
    });

    // #82. Everything above is the FRIENDLY error, and it is not enough on its own: it reads the
    // stored row before the row-locking update at the default isolation level, so two concurrent
    // PATCHes can each validate against the same stale view — one clearing both halves, the other
    // changing one half against the old other — and whichever commits second leaves exactly the
    // broken pair these checks exist to prevent. The DB CHECK is the layer both transactions share
    // and neither can talk its way past. Exercised the only way a constraint can be: by going AROUND
    // the service, which is what a losing racer effectively does.
    it("refuses a broken discount pair at the DATABASE, not only in the service (#82)", async () => {
      const id = await seed210();
      await expect(prisma.terms.update({ where: { id }, data: { discountPercent: null } }))
        .rejects.toThrow(/Terms_discount_pair_check/);
      await expect(prisma.terms.update({ where: { id }, data: { discountDays: null } }))
        .rejects.toThrow(/Terms_discount_pair_check/);
      // Refused, not half-applied.
      const row = (await listReference("terms")).find((r) => r.id === id);
      expect(Number(row?.discountPercent)).toBe(2);
      expect(row?.discountDays).toBe(10);

      // Clearing BOTH is legal and stays legal — the constraint guards the pairing, not the feature.
      await prisma.terms.update({ where: { id }, data: { discountPercent: null, discountDays: null } });
      // ...and a row cannot be CREATED broken either, which no service check covered.
      await expect(prisma.terms.create({ data: { name: "Half a discount", netDays: 30, discountDays: 10 } }))
        .rejects.toThrow(/Terms_discount_pair_check/);
    });

    // Review round 2: reaching the CHECK means two writers raced past the service validation — the
    // loser's request was not wrong, it lost. That deserves a 409 "try again", not Postgres' raw
    // constraint text escaping as a 500 (`handle` rethrows anything that is not an HttpError).
    it("surfaces a CHECK violation as an explainable 409, not a raw 500 (#82)", async () => {
      const id = await seed210();
      await expect(withDbErrors({ entity: "Terms" }, () =>
        prisma.terms.update({ where: { id }, data: { discountPercent: null } })))
        .rejects.toMatchObject({
          status: 409,
          message: expect.stringMatching(/needs both a percent and a day count/i),
        });
    });

    it("allows clearing both halves of the pair together", async () => {
      const id = await seed210();
      await updateReference("terms", id, { discountPercent: null, discountDays: null });
      const row = (await listReference("terms")).find((r) => r.id === id);
      expect(row?.discountPercent).toBeNull();
      expect(row?.discountDays).toBeNull();
    });

    it("an unrelated field update (netDays or active) on a paired row is unaffected", async () => {
      const id = await seed210();
      await updateReference("terms", id, { netDays: 45 });
      await updateReference("terms", id, { active: false });
      const row = (await listReference("terms", { includeInactive: true })).find((r) => r.id === id);
      expect(row?.netDays).toBe(45);
      expect(row?.active).toBe(false);
      expect(Number(row?.discountPercent)).toBe(2);
      expect(row?.discountDays).toBe(10);
    });
  });

});

// Phase 6 ruling 13: at most one LIVE ending statement carries isDefault — the customer-address
// default precedent, enforced in the SERVICE (reference.ts's endingStatement hooks) so no future
// caller can bypass it (§5.17 discipline). Unlike addresses there is NO auto-promotion: a kind
// with zero defaults is legal (Quote.endingStatementId is nullable — a quote created then simply
// stores no ending statement).
describe("ending statement: at-most-one-live-default normalization", () => {
  beforeEach(async () => await truncateAll());

  const liveDefaults = () =>
    prisma.endingStatement.findMany({
      where: { deletedAt: null, isDefault: true }, orderBy: { name: "asc" },
    });

  it("a create with isDefault demotes the previous default in the same transaction, audited", async () => {
    const first = await createReference("endingStatement", { name: "A", isDefault: true });
    const second = await createReference("endingStatement", { name: "B", isDefault: true });

    expect((await liveDefaults()).map((r) => r.id)).toEqual([second.id]);

    // The demotion must be a real audited write (the customer-address setDefault lesson): without
    // it, A's history keeps claiming isDefault: true forever after the demotion.
    const entries = await readAudit("endingStatement", first.id);
    expect(entries.map((e) => e.action)).toEqual(["update", "create"]);
    expect((entries[0].before as { isDefault: boolean }).isDefault).toBe(true);
    expect((entries[0].after as { isDefault: boolean }).isDefault).toBe(false);
  });

  it("an update promoting a row demotes the previous default", async () => {
    const a = await createReference("endingStatement", { name: "A", isDefault: true });
    const b = await createReference("endingStatement", { name: "B" });

    await updateReference("endingStatement", b.id, { isDefault: true });

    expect((await liveDefaults()).map((r) => r.id)).toEqual([b.id]);
    const aRow = await prisma.endingStatement.findFirst({ where: { id: a.id } });
    expect(aRow?.isDefault).toBe(false);
  });

  it("explicitly clearing the default leaves the kind defaultless — legal, no auto-promotion", async () => {
    const a = await createReference("endingStatement", { name: "A", isDefault: true });
    await createReference("endingStatement", { name: "B" });

    await updateReference("endingStatement", a.id, { isDefault: false });

    expect(await liveDefaults()).toEqual([]);
  });

  it("deactivating the default strips the flag — defaultless, and a later reactivation does not resurrect it", async () => {
    const a = await createReference("endingStatement", { name: "A", isDefault: true });

    await updateReference("endingStatement", a.id, { active: false });
    expect(await liveDefaults()).toEqual([]);
    const stored = (await listReference("endingStatement", { includeInactive: true }))
      .find((r) => r.id === a.id);
    expect(stored?.active).toBe(false);
    expect(stored?.isDefault).toBe(false); // stripped in the same write, not merely hidden

    // Reactivation must not silently restore default status past a newer default.
    const b = await createReference("endingStatement", { name: "B", isDefault: true });
    await updateReference("endingStatement", a.id, { active: true });
    expect((await liveDefaults()).map((r) => r.id)).toEqual([b.id]);
  });

  it("an inactive row cannot be made the default — 400, on create and on update", async () => {
    await expect(createReference("endingStatement", { name: "A", active: false, isDefault: true }))
      .rejects.toMatchObject({ status: 400 });

    const b = await createReference("endingStatement", { name: "B", active: false });
    await expect(updateReference("endingStatement", b.id, { isDefault: true }))
      .rejects.toMatchObject({ status: 400 });

    const c = await createReference("endingStatement", { name: "C" });
    await expect(updateReference("endingStatement", c.id, { active: false, isDefault: true }))
      .rejects.toMatchObject({ status: 400 });

    expect(await liveDefaults()).toEqual([]);
  });

  // Excel writes a boolean cell as TRUE/FALSE, so that is what a copy-paste hands the importer —
  // paste.ts coerces it (case-insensitively) to a real boolean before z.boolean() sees it, the
  // numberColumns shape. Column order matches REFERENCE_EXTRA_FIELDS.endingStatement:
  // name, text, isDefault.
  it("paste coerces TRUE/FALSE cells for the default column and normalizes through the service", async () => {
    const first = await pasteReference("endingStatement", "Standard\tValid 30 days.\tTRUE");
    expect(first).toEqual({ created: 1, errors: [] });

    const second = await pasteReference("endingStatement", "Rush\tValid 10 days.\ttrue\nPlain\tNo terms.\tFALSE");
    expect(second).toEqual({ created: 2, errors: [] });

    // Pasted rows go through createReference, so the last TRUE row won the default.
    const rows = await listReference("endingStatement");
    expect(rows.find((r) => r.name === "Rush")?.isDefault).toBe(true);
    expect(rows.find((r) => r.name === "Standard")?.isDefault).toBe(false);
    expect(rows.find((r) => r.name === "Plain")?.isDefault).toBe(false);
    expect(await liveDefaults()).toHaveLength(1);
  });

  it("paste reports a non-boolean default cell per-row instead of guessing", async () => {
    const result = await pasteReference("endingStatement", "Standard\tValid 30 days.\tmaybe");
    // Ruling 17, PR 5 (T-139, point 12): the paste takes only the two words, and says so.
    expect(result).toEqual({ created: 0, errors: [{ row: 1, message: "Row 1: Default must be TRUE or FALSE." }] });
  });

  it("deleting the default leaves the kind defaultless", async () => {
    const a = await createReference("endingStatement", { name: "A", isDefault: true });
    await createReference("endingStatement", { name: "B" });

    await deleteReference("endingStatement", a.id);

    expect(await liveDefaults()).toEqual([]);
  });

  // The house rule: a passing concurrency test is not evidence unless RED-verified. This one is —
  // remove `lockEndingStatementDefault` from the promote branch of
  // `normalizeEndingStatementDefaultOnUpdate` (reference.ts) and the competitor no longer blocks:
  // its demote-scan runs while the holder's flag write is still uncommitted (invisible at Read
  // Committed), both commit, and TWO live defaults survive — the final assertion fails. Restored,
  // the competitor queues on the advisory lock until the holder commits, its scan then sees the
  // committed flag, and exactly one default remains.
  it("two concurrent make-me-default writes end with exactly ONE live default (advisory-lock claim)", async () => {
    const a = await createReference("endingStatement", { name: "A" });
    const b = await createReference("endingStatement", { name: "B" });

    let holderReady!: () => void;
    const ready = new Promise<void>((r) => { holderReady = r; });
    let releaseHolder!: () => void;
    const release = new Promise<void>((r) => { releaseHolder = r; });

    // HOLDER: hand-scripts the competing "make A the default" caller's critical section — the
    // SAME advisory lock the service takes, the same demote-scan (sees nothing to demote), the
    // same flag write — then holds it all uncommitted. Pinned to READ COMMITTED on purpose (the
    // RED-verification rule): the claim must serialize the two writers at ANY isolation; SSI
    // must never be what saves us.
    const holder = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(4300, 0)`;
      const defaults = await tx.endingStatement.findMany({
        where: { deletedAt: null, isDefault: true }, select: { id: true },
      });
      for (const row of defaults) {
        await tx.endingStatement.update({ where: { id: row.id }, data: { isDefault: false } });
      }
      await tx.endingStatement.update({ where: { id: a.id }, data: { isDefault: true } });
      holderReady();
      await release;
    }, { timeout: 20000, isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });

    await ready;

    // COMPETITOR: the REAL service call promoting B, racing the held write.
    const competitor = updateReference("endingStatement", b.id, { isDefault: true })
      .then(() => "resolved" as const, (e: unknown) => e);
    await new Promise((r) => setTimeout(r, 200)); // let it reach (and block on) the lock
    releaseHolder();
    await holder;

    expect(await competitor).toBe("resolved");
    // Exactly ONE live default, and it is the later writer — the competitor saw the holder's
    // committed flag and demoted it.
    expect((await liveDefaults()).map((r) => r.id)).toEqual([b.id]);
    const aRow = await prisma.endingStatement.findFirst({ where: { id: a.id } });
    expect(aRow?.isDefault).toBe(false);
  });
});

// Weights design §9.4 (2026-10-09): a container type remembers a default tare each, the weight of
// one empty container in pounds. The reference service stores what it is sent and applies the
// figure to nothing: the order screens prefill a container row from the pick-list read.
describe("container type: default tare each", () => {
  beforeEach(async () => await truncateAll());

  /** The stored figure as the database holds it, written as text ("42.5"), or null for none. Read
   *  through the list the admin table reads, inactive rows included. */
  async function storedTare(id: string): Promise<string | null> {
    const row = (await listReference("containerType", { includeInactive: true })).find((r) => r.id === id);
    if (!row) throw new Error(`container type ${id} is not in the list`);
    return row.tareEach === null ? null : String(row.tareEach);
  }

  it("stores a tare each given at create, as text or a number, and 0 is a figure", async () => {
    // "42.50" is text, which is what the Add row and a pasted cell send. 9999999999.99 is the
    // largest figure a Decimal(12,2) column holds.
    const basket = await createReference("containerType", { name: "Steel Basket", tareEach: "42.50" });
    const bin = await createReference("containerType", { name: "Bin", tareEach: 295 });
    const pallet = await createReference("containerType", { name: "Pallet", tareEach: "0" });
    const fixture = await createReference("containerType", { name: "Furnace Fixture", tareEach: "9999999999.99" });
    const wire = await createReference("containerType", { name: "Wire Basket" });

    expect(await storedTare(basket.id)).toBe("42.5");
    expect(await storedTare(bin.id)).toBe("295");
    expect(await storedTare(pallet.id)).toBe("0");
    expect(await storedTare(fixture.id)).toBe("9999999999.99");
    expect(await storedTare(wire.id)).toBeNull();

    // The admin list hands the figure on as the stored decimal, not as a number.
    const row = (await listReference("containerType")).find((r) => r.id === basket.id);
    expect(Prisma.Decimal.isDecimal(row?.tareEach)).toBe(true);
  });

  it("the edit route changes the figure and a null clears it, each as one history entry", async () => {
    const { id } = await createReference("containerType", { name: "Steel Basket", tareEach: "42.50" });
    const cookie = await signInWith(["admin.edit"]);
    const put = (body: unknown) => updateRoute(new Request(`http://t/api/admin/reference/containerType/${id}`, {
      method: "PUT", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body),
    }), { params: Promise.resolve({ kind: "containerType", id }) });

    const changed = await put({ tareEach: "60" });
    expect(changed.status).toBe(200);
    expect(await storedTare(id)).toBe("60");

    const cleared = await put({ tareEach: null });
    expect(cleared.status).toBe(200);
    expect(await storedTare(id)).toBeNull();

    // Newest first. The create entry holds what was sent, parsed to a number. An update entry holds
    // the row before and after, where a decimal is written as text.
    const entries = await readAudit("containerType", id);
    expect(entries.map((e) => e.action)).toEqual(["update", "update", "create"]);
    expect((entries[2].after as { tareEach: number }).tareEach).toBe(42.5);
    expect((entries[1].before as { tareEach: string }).tareEach).toBe("42.5");
    expect((entries[1].after as { tareEach: string }).tareEach).toBe("60");
    expect((entries[0].before as { tareEach: string }).tareEach).toBe("60");
    expect((entries[0].after as { tareEach: string | null }).tareEach).toBeNull();
  });

  // The schema entry is reused through `.partial()` for update. A zod default on it would write
  // null on every update that does not name the key, the Active toggle included.
  it("an update that leaves the key out leaves the figure alone", async () => {
    const { id } = await createReference("containerType", { name: "Steel Basket", tareEach: "42.50" });
    await updateReference("containerType", id, { name: "Steel Basket (large)" });
    await updateReference("containerType", id, { active: false });
    expect(await storedTare(id)).toBe("42.5");
  });

  const TOO_MANY_DECIMALS = "tareEach: use at most 2 digits after the point.";
  const TOO_LARGE = "tareEach: must be less than 10,000,000,000.";
  const NOT_A_NUMBER = "tareEach: enter a number without $ or commas, such as 0.36.";
  it.each([
    { what: "a negative figure", value: "-1", message: "tareEach: cannot be negative." },
    { what: "three decimals", value: "42.505", message: TOO_MANY_DECIMALS },
    { what: "eleven digits before the point", value: "12345678901", message: TOO_LARGE },
    { what: "a word", value: "heavy", message: NOT_A_NUMBER },
  ])("refuses $what with a 400 that names the field, on add and on edit, and stores nothing", async ({ value, message }) => {
    const { id } = await createReference("containerType", { name: "Steel Basket", tareEach: "42.50" });
    const cookie = await signInWith(["admin.create", "admin.edit"]);
    const headers = { cookie, "content-type": "application/json" };

    const add = await createRoute(new Request("http://t/api/admin/reference/containerType", {
      method: "POST", headers, body: JSON.stringify({ name: "Refused", tareEach: value }),
    }), { params: Promise.resolve({ kind: "containerType" }) });
    expect(add.status).toBe(400);
    expect(await add.json()).toEqual({ error: message });

    const edit = await updateRoute(new Request(`http://t/api/admin/reference/containerType/${id}`, {
      method: "PUT", headers, body: JSON.stringify({ tareEach: value }),
    }), { params: Promise.resolve({ kind: "containerType", id }) });
    expect(edit.status).toBe(400);
    expect(await edit.json()).toEqual({ error: message });

    expect((await listReference("containerType")).map((r) => r.name)).toEqual(["Steel Basket"]);
    expect(await storedTare(id)).toBe("42.5");
  });

  // The one entry drives the admin table's column and Add row, Paste from spreadsheet and Export to
  // Excel. "decimal" is what makes a cleared Add-row box save a type with no figure. Matched, not
  // compared whole, so a later flag on the entry does not move this case.
  it("is one extra column, Tare each (lb), of the decimal kind", () => {
    expect(REFERENCE_EXTRA_FIELDS.containerType).toHaveLength(1);
    expect(REFERENCE_EXTRA_FIELDS.containerType[0])
      .toMatchObject({ key: "tareEach", label: "Tare each (lb)", kind: "decimal" });
  });
});

// Owner ruling 17 of the 2026-11-26 screen review, rows T-122 to T-128. The Add row refuses a text
// past its limit before it posts (ReferenceTable's `add`), and each figure is the one this schema
// reads from src/lib/reference-constants.ts. Spelled out here, never read from the leaf.
describe("pick lists: the text limits the Add row states are the schema's (ruling 17)", () => {
  beforeEach(async () => await truncateAll());

  it("states each box once: the first column by its list's own heading, trimmed; Description and Text as typed", () => {
    expect(REFERENCE_NAME_MAX).toBe(100);
    expect(REFERENCE_KINDS.map((kind) => [kind, referenceNameBox(kind)])).toEqual(REFERENCE_KINDS.map((kind) => [kind, {
      label: kind === "glAccount" ? "Account number" : kind === "inspectionCode" ? "Code" : "Name", max: 100, trim: true,
    }]));
    expect(GL_ACCOUNT_DESCRIPTION).toEqual({ label: "Description", max: 200 });
    expect(REFERENCE_TEXT).toEqual({ label: "Text", max: 4000 });
    // Each text column carries its box, and no other column does.
    expect(Object.entries(REFERENCE_EXTRA_FIELDS).flatMap(([kind, fields]) =>
      fields.filter((f) => f.textBox !== undefined).map((f) => [kind, f.key, f.label, f.textBox]))).toEqual([
      ["glAccount", "description", "Description", { label: "Description", max: 200 }],
      ["commentSnippet", "text", "Text", { label: "Text", max: 4000 }],
      ["specification", "text", "Text", { label: "Text", max: 4000 }],
      ["endingStatement", "text", "Text", { label: "Text", max: 4000 }],
    ]);
    expect(Object.values(REFERENCE_EXTRA_FIELDS).flat().filter((f) => f.kind === "text" && f.textBox === undefined)).toEqual([]);
  });

  it("the first column is stored at 100 characters, trimmed, and one more is refused, on every list (T-124)", async () => {
    for (const kind of REFERENCE_KINDS) {
      const { id } = await createReference(kind, { name: `  ${"n".repeat(100)} ` });
      expect((await listReference(kind)).find((r) => r.id === id)?.name, kind).toBe("n".repeat(100));
      await refusedTooBig(() => createReference(kind, { name: "m".repeat(101) }), ["name"], 100);
      expect(await listReference(kind), kind).toHaveLength(1);
    }
  });

  it("a first column never sent, emptied or of spaces alone is refused (T-122, T-123)", async () => {
    await expect(createReference("material", {})).rejects.toMatchObject({ issues: [{ code: "invalid_type", path: ["name"] }] });
    for (const name of ["", "   "]) {
      await expect(createReference("material", { name })).rejects.toMatchObject({ issues: [{ code: "too_small", path: ["name"] }] });
    }
    expect(await listReference("material")).toEqual([]);
  });

  it("a GL account's Description is stored at 200 characters as sent, and one more is refused (T-125)", async () => {
    const description = `${"d".repeat(199)} `;
    const { id } = await createReference("glAccount", { name: "4000", description });
    expect((await listReference("glAccount")).find((r) => r.id === id)?.description).toBe(description);
    await refusedTooBig(() => createReference("glAccount", { name: "4001", description: `${"d".repeat(200)} ` }), ["description"], 200);
    expect(await listReference("glAccount")).toHaveLength(1);
  });

  it.each(["commentSnippet", "specification", "endingStatement"] as const)(
    "%s: Text is stored at 4,000 characters as sent, and one more is refused (T-126)", async (kind) => {
      const text = `${"t".repeat(3999)} `;
      const { id } = await createReference(kind, { name: "Kept", text });
      expect((await listReference(kind)).find((r) => r.id === id)?.text).toBe(text);
      await refusedTooBig(() => createReference(kind, { name: "Refused", text: " ".repeat(4001) }), ["text"], 4000);
      expect(await listReference(kind)).toHaveLength(1);
    });

  // T-127 and T-128. The page's rule and the server's are asked the same question over every
  // combination the two boxes can hold, through the payload the Add row builds (its own
  // `buildPayload`, run from the component's source): the server refuses the pair exactly when the
  // page does, so the page never refuses a row the server would take, nor sends one it would not.
  it("the Add row refuses the discount pair exactly when the server would (T-127, T-128)", async () => {
    const extras = REFERENCE_EXTRA_FIELDS.terms;
    const boxes: (string | undefined)[][] = [];
    for (const discountPercent of [undefined, "", "  ", "0", "2", " 2.5 "]) {
      for (const discountDays of [undefined, "", " ", "10", " 15 "]) boxes.push([discountPercent, discountDays]);
    }
    const seen: [string | undefined, string | undefined, boolean, boolean][] = [];
    for (const [index, [discountPercent, discountDays]] of boxes.entries()) {
      const draft: Record<string, string> = { name: `Terms ${index}` };
      if (discountPercent !== undefined) draft.discountPercent = discountPercent;
      if (discountDays !== undefined) draft.discountDays = discountDays;
      const payload = callback<() => Record<string, unknown>>("components/ReferenceTable.tsx", "ReferenceTable", "buildPayload",
        { draft, extras, readWholeNumber })();
      const server = await createReference("terms", payload).then(() => null, (e: unknown) => e);
      if (server !== null) {
        expect((server as { issues?: { message: string }[] }).issues?.map((i) => i.message), JSON.stringify(draft))
          .toEqual(["an early-pay discount needs both a percent and a day count"]);
      }
      seen.push([discountPercent, discountDays, addDiscountPairRefusal({ discountPercent, discountDays }) !== null, server !== null]);
    }
    expect(seen.filter(([, , page, server]) => page !== server)).toEqual([]);
    // Both answers occur, so the comparison is not empty on either side.
    expect(seen.filter(([, , page]) => page)).toHaveLength(15);
    expect(seen.filter(([, , page]) => !page)).toHaveLength(15);
  });
});
