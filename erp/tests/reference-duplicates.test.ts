import { describe, it, expect, beforeEach } from "vitest";
import { Prisma } from "../prisma/generated/prisma/client";
import { prisma, truncateAll } from "./helpers/db";
import { createReference, updateReference, listReference } from "@/server/reference";
import { pasteReference } from "@/server/paste";
import { createRole } from "@/server/roles";
import { createCustomer } from "@/server/customers";
import { createPartFieldDef } from "@/server/part-field-defs";
import { translatePrisma, type DbErrorOpts } from "@/server/db-errors";
import { HttpError } from "@/server/errors";
import {
  REFERENCE_KINDS, REFERENCE_LABELS, referenceDuplicateSentence, type ReferenceKind,
} from "@/lib/reference-constants";

// Ruling 17 of the 2026-11-26 screen review, WORDING.md section 1.7 row 8: a pick list answers a
// duplicate in the owner's sentence, the eleven written out in wording/table-admin.md section 11.
// They are held here as literals, one per list: the leaf builds each from the list's own subject
// and its first column's label, and this table is what says the build came out as approved.
const SENTENCES: Record<ReferenceKind, string> = {
  glAccount: "A GL account with that Account number already exists.",
  material: "A material with that Name already exists.",
  inspectionScale: "An inspection scale with that Name already exists.",
  inspectionCode: "An inspection code with that Code already exists.",
  containerType: "A container type with that Name already exists.",
  carrier: "A carrier with that Name already exists.",
  terms: "Terms with that Name already exist.",
  paymentType: "A payment type with that Name already exists.",
  commentSnippet: "A comment snippet with that Name already exists.",
  specification: "A specification with that Name already exists.",
  endingStatement: "An ending statement with that Name already exists.",
};

/** The model's table, as Postgres names it: the kind with its first letter in upper case. */
const table = (kind: ReferenceKind) => `"${kind[0].toUpperCase()}${kind.slice(1)}"`;

/** Polls `pg_stat_activity` until another backend is blocked on a lock inside a statement whose
 *  text contains every fragment: the proof that the insert is parked on the unique index, in place
 *  of a blind sleep. tests/invoice-pdf.test.ts's, copied. */
async function waitForLockWaiter(...fragments: string[]): Promise<boolean> {
  for (let i = 0; i < 200; i++) {
    const rows = await prisma.$queryRaw<{ query: string }[]>`
      SELECT query FROM pg_stat_activity
       WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'`;
    if (rows.some((r) => fragments.every((f) => r.query.includes(f)))) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return false;
}

/** What `translatePrisma` answers: its status and its sentence. */
function answer(err: unknown, opts: DbErrorOpts): { status: number; message: string } {
  try { translatePrisma(err, opts); } catch (e) {
    if (e instanceof HttpError) return { status: e.status, message: e.message };
    throw e;
  }
}
const p2002 = (meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "test", meta });
/** The four shapes `uniqueConflictFields` reads, for `model`'s `name` index, and the bare one. */
const shapes = (model: string): [string, Prisma.PrismaClientKnownRequestError][] => [
  ["legacy meta.target", p2002({ modelName: model, target: ["name"] })],
  ["constraint.fields (7.9)", p2002({ modelName: model, driverAdapterError: { cause: { constraint: { fields: ["name"] } } } })],
  ["constraint.index (7.10)", p2002({ modelName: model, driverAdapterError: { cause: { constraint: { index: `${model}_name_key` } } } })],
  ["the driver's message", p2002({ modelName: model, driverAdapterError: { cause: {
    originalCode: "23505", originalMessage: `duplicate key value violates unique constraint "${model}_name_key"` } } })],
  ["no shape at all", p2002()],
];

describe("a pick list's duplicate sentence (ruling 17, WORDING.md 1.7 row 8)", () => {
  beforeEach(async () => await truncateAll());

  it("the leaf states the eleven approved sentences, one per list", () => {
    expect(Object.keys(SENTENCES).sort()).toEqual([...REFERENCE_KINDS].sort());
    expect(Object.fromEntries(REFERENCE_KINDS.map((kind) => [kind, referenceDuplicateSentence(kind)]))).toEqual(SENTENCES);
  });

  it("each sentence names its list by the screen's own singular and its first column by its label", () => {
    for (const kind of REFERENCE_KINDS) {
      const { singular, nameLabel } = REFERENCE_LABELS[kind];
      const [subject, rest] = SENTENCES[kind].split(" with that ");
      expect(subject.toLowerCase().endsWith(singular.toLowerCase()), kind).toBe(true);
      expect(rest === `${nameLabel} already exists.` || rest === `${nameLabel} already exist.`, kind).toBe(true);
    }
  });

  it("Add: a name a live row holds is refused in the list's sentence, on every list", async () => {
    for (const kind of REFERENCE_KINDS) {
      await createReference(kind, { name: "dup" });
      await expect(createReference(kind, { name: "dup" }), kind).rejects.toMatchObject({ status: 400, message: SENTENCES[kind] });
      // The name is measured trimmed, as it is stored.
      await expect(createReference(kind, { name: "  dup  " }), kind).rejects.toMatchObject({ status: 400, message: SENTENCES[kind] });
      expect((await listReference(kind)).map((r) => r.name), kind).toEqual(["dup"]);
    }
  });

  it("a saved row renamed onto another row's name is refused in the same sentence, on every list", async () => {
    // The edit path reads no row first: the unique index answers, through `withDbErrors`.
    for (const kind of REFERENCE_KINDS) {
      await createReference(kind, { name: "dup" });
      const other = await createReference(kind, { name: "other" });
      await expect(updateReference(kind, other.id, { name: "dup" }), kind).rejects.toMatchObject({ status: 400, message: SENTENCES[kind] });
      expect((await listReference(kind)).map((r) => r.name).sort(), kind).toEqual(["dup", "other"]);
    }
  });

  it("Add that loses a race past its own read is answered by the index in the same sentence, on every list", async () => {
    for (const kind of REFERENCE_KINDS) {
      // Another transaction holds the name, not yet committed: the Add's own read sees no row, and
      // its insert waits on the index until that transaction commits.
      let release!: () => void;
      const held = new Promise<void>((done) => { release = done; });
      let inserted!: () => void;
      const ready = new Promise<void>((done) => { inserted = done; });
      const winner = prisma.$transaction(async (tx) => {
        await (tx[kind] as unknown as { create(args: { data: { name: string } }): Promise<unknown> }).create({ data: { name: "raced" } });
        inserted();
        await held;
      });
      await ready;
      const loser = createReference(kind, { name: "raced" }).then(() => null, (e: unknown) => e);
      const parked = await waitForLockWaiter("INSERT", table(kind));
      release();
      await winner;
      expect(parked, `${kind}: the Add's insert never waited on the index`).toBe(true);
      const refusal = await loser;
      expect(refusal, kind).toBeInstanceOf(HttpError);
      expect(refusal, kind).toMatchObject({ status: 400, message: SENTENCES[kind] });
      expect((await listReference(kind)).map((r) => r.name), kind).toEqual(["raced"]);
    }
  });

  it("the unique violation is translated to the list's sentence whatever shape the adapter reports", () => {
    for (const kind of REFERENCE_KINDS) {
      const opts: DbErrorOpts = { entity: REFERENCE_LABELS[kind].singular, duplicate: referenceDuplicateSentence(kind) };
      const model = table(kind).slice(1, -1);
      for (const [shape, err] of shapes(model)) {
        expect(answer(err, opts), `${kind}, ${shape}`).toEqual({ status: 400, message: SENTENCES[kind] });
      }
    }
  });

  it("a paste carries the same sentence for its row", async () => {
    await createReference("glAccount", { name: "4010" });
    await createReference("terms", { name: "Net 30" });
    expect((await pasteReference("glAccount", "4010\tDup")).errors).toEqual([{ row: 1, message: `Row 1: ${SENTENCES.glAccount}` }]);
    expect((await pasteReference("terms", "Net 45\nNet 30")).errors).toEqual([{ row: 2, message: `Row 2: ${SENTENCES.terms}` }]);
  });
});

describe("every other duplicate sentence stays as it is", () => {
  beforeEach(async () => await truncateAll());

  // The generic form, built from the service's name and its own word for the column, or the column
  // the index names: byte for byte what it was (wording/table-admin.md section 11's second table,
  // and every other model). Each row is a service's own call (`grep conflictField src/server`).
  it.each([
    ["Role", "name", "A role with that name already exists"],
    ["Customer", "code", "A customer with that code already exists"],
    ["Saved view", "name", "A saved view with that name already exists"],
    ["Template", "name", "A template with that name already exists"],
    ["Price break", "threshold", "A price break with that threshold already exists"],
    ["User", "username", "A user with that username already exists"],
    ["Process step code", "code", "A process step code with that code already exists"],
    ["Part field", "name", "A part field with that name already exists"],
    ["Surcharge", "name", "A surcharge with that name already exists"],
    ["Shipper", "shipper number", "A shipper with that shipper number already exists"],
  ])("%s: the generic sentence, in every shape", (entity, conflictField, sentence) => {
    for (const [shape, err] of shapes("Anything")) {
      expect(answer(err, { entity, conflictField }), shape).toEqual({ status: 400, message: sentence });
    }
  });

  it("a caller with no word of its own still reads the column the index names, and a composite index lists its columns", () => {
    for (const [shape, err] of shapes("Role").slice(0, 4)) {
      expect(answer(err, { entity: "Role" }), shape).toEqual({ status: 400, message: "A role with that name already exists" });
    }
    expect(answer(p2002(), { entity: "Role" })).toEqual({ status: 400, message: "A role with that value already exists" });
    expect(answer(p2002({ modelName: "ClosePeriod", driverAdapterError: { cause: { constraint: { index: "ClosePeriod_year_month_key" } } } }),
      { entity: "Close period" })).toEqual({ status: 400, message: "A close period with that year, month already exists" });
  });

  it("a role's, a customer's and a part field's duplicate, through their services", async () => {
    await createRole("Office");
    await expect(createRole("Office")).rejects.toMatchObject({ status: 400, message: "A role with that name already exists" });
    await createCustomer({ code: "ACME", name: "Acme Foundry" });
    await expect(createCustomer({ code: "ACME", name: "Another" }))
      .rejects.toMatchObject({ status: 400, message: "A customer with that code already exists" });
    await createPartFieldDef({ name: "Heat lot", type: "TEXT", sort: 0 });
    await expect(createPartFieldDef({ name: "Heat lot", type: "TEXT", sort: 0 }))
      .rejects.toMatchObject({ status: 400, message: "A part field with that name already exists" });
  });

  // The 409's word is the conflict sentence's own (tests/db-errors.test.ts): the GL account's keeps
  // its capitals (the choice delegated on 2026-11-28), and the other ten read as they did.
  it("a pick list's 409 names its record as the conflict sentence does, and its 404 keeps the words it had", () => {
    const p2034 = new Prisma.PrismaClientKnownRequestError("Transaction failed due to a write conflict or a deadlock. Please retry your transaction",
      { code: "P2034", clientVersion: "test" });
    const p2025 = new Prisma.PrismaClientKnownRequestError("Record not found", { code: "P2025", clientVersion: "test" });
    const opts = (kind: ReferenceKind): DbErrorOpts => ({ entity: REFERENCE_LABELS[kind].singular, duplicate: referenceDuplicateSentence(kind) });
    expect(REFERENCE_KINDS.map((kind) => answer(p2034, opts(kind)))).toEqual([
      "GL account", "material", "inspection scale", "inspection code", "container type", "carrier", "terms", "payment type",
      "comment snippet", "specification", "ending statement",
    ].map((word) => ({ status: 409, message: `Another change to that ${word} was saved at the same time — please try again` })));
    expect(REFERENCE_KINDS.map((kind) => answer(p2025, opts(kind)).message)).toEqual([
      "GL account not found", "Material not found", "Inspection scale not found", "Inspection code not found", "Container type not found",
      "Carrier not found", "Terms not found", "Payment type not found", "Comment snippet not found", "Specification not found",
      "Ending statement not found",
    ]);
  });
});
