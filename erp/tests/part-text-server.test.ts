// Ruling 17, PR 7b, Task 3: the part page now refuses a Part number, Name, Description or Process
// name past its limit, and a saved inspection row's Sample qty or Location past its, before
// anything is sent (tests/part-identity-held-boxes.test.ts, tests/inspection-held-boxes.test.ts).
// That check is true of the server only while `updatePart`'s and `updatePartInspection`'s schemas
// hold the same limit, so each bound is run here through the UPDATE path the page's saves reach:
// a text exactly at the limit is stored, and one character over is refused by zod for that one
// reason. The figures are spelled out, so a limit moved in the leaf a schema reads reds a case.
//
// The page measures each text as the schema will measure what the PAGE SENDS. The schema trims
// Part number alone. Name and Process name are sent trimmed by the page (the edit guard's trim),
// so the page's box for each says `trim` where the schema's own box does not: both readings are
// pinned below. The create paths' bounds are tests/parts.test.ts and tests/part-inspections.test.ts.
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, truncateAll } from "./helpers/db";
import { refusedTooBig } from "./helpers/zod-too-big";
import { runWithContext } from "@/server/context";
import { createPart, getPart, updatePart } from "@/server/parts";
import { addPartInspection, listPartInspections, updatePartInspection } from "@/server/part-inspections";
import { PART_DESCRIPTION, PART_IDENTITY_TEXTS, PART_NAME, PART_NUMBER, PART_PROCESS_NAME, type PartIdentityText } from "@/lib/part-boxes";
import { INSPECTION_TEXTS, type InspectionText } from "@/lib/inspection-holds";
import { textRefusal, type TextBox } from "@/lib/text-entry";

const asSystem = <T>(fn: () => Promise<T>) => runWithContext({ actor: { id: null, name: "test" }, user: null }, fn);
const x = (n: number) => "x".repeat(n);

async function part(): Promise<string> {
  const customer = await prisma.customer.create({ data: { code: "ACME", name: "Acme Foundry" } });
  return (await asSystem(() => createPart({ customerId: customer.id, partNumber: "12345", eachWeight: 1 }))).id;
}

/** The four Identity texts: the limit, the box the SCHEMA reads, whether the schema trims, and
 *  whether the page sends the text trimmed (the page's box's `trim`). */
const IDENTITY: { field: PartIdentityText; max: number; schema: TextBox; schemaTrims: boolean; pageTrims: boolean }[] = [
  { field: "partNumber", max: 60, schema: PART_NUMBER, schemaTrims: true, pageTrims: true },
  { field: "name", max: 200, schema: PART_NAME, schemaTrims: false, pageTrims: true },
  { field: "description", max: 4000, schema: PART_DESCRIPTION, schemaTrims: false, pageTrims: false },
  { field: "processName", max: 200, schema: PART_PROCESS_NAME, schemaTrims: false, pageTrims: true },
];

describe("updatePart holds each Identity text to the limit its box states", () => {
  beforeEach(async () => { await truncateAll(); });

  it.each(IDENTITY)("$field: $max characters are stored, and one more is refused", async ({ field, max, schema, schemaTrims, pageTrims }) => {
    const box = PART_IDENTITY_TEXTS[field];
    expect(box.max).toBe(max);
    expect(schema.max).toBe(max);
    expect(box.label).toBe(schema.label);
    expect(schema.trim === true).toBe(schemaTrims);
    expect(box.trim === true).toBe(pageTrims);
    const id = await part();
    const atLimit = x(max);
    await asSystem(() => updatePart(id, { [field]: atLimit }));
    expect((await getPart(id))[field]).toBe(atLimit);
    // The page's check agrees at both edges.
    expect(textRefusal(atLimit, box)).toBeNull();
    expect(textRefusal(`${atLimit}x`, box)).not.toBeNull();
    await refusedTooBig(() => asSystem(() => updatePart(id, { [field]: `${atLimit}x` })), [field], max);
    expect((await prisma.part.findUniqueOrThrow({ where: { id } }))[field]).toBe(atLimit);
  });

  it("partNumber is measured trimmed by the schema: spaces around a text at the limit are not counted, on the server as on the page", async () => {
    const id = await part();
    const padded = `  ${x(60)}  `;
    expect(textRefusal(padded, PART_IDENTITY_TEXTS.partNumber)).toBeNull();
    await asSystem(() => updatePart(id, { partNumber: padded }));
    expect((await getPart(id)).partNumber).toBe(x(60));
    await refusedTooBig(() => asSystem(() => updatePart(id, { partNumber: ` ${x(61)} ` })), ["partNumber"], 60);
  });

  it.each(IDENTITY.filter((b) => !b.schemaTrims && b.pageTrims))(
    "$field: the schema measures what it is sent, and the page sends it trimmed, so the page measures it trimmed", async ({ field, max }) => {
      const id = await part();
      const padded = `  ${x(max)}  `;
      // As the page sends it (trimmed), a padded text at the limit fits, on the page and on the server.
      expect(textRefusal(padded, PART_IDENTITY_TEXTS[field])).toBeNull();
      await asSystem(() => updatePart(id, { [field]: padded.trim() }));
      expect((await getPart(id))[field]).toBe(x(max));
      // Sent as typed, which this page never does, the schema counts the spaces.
      await refusedTooBig(() => asSystem(() => updatePart(id, { [field]: padded })), [field], max);
    });

  it("description is measured as sent: a trailing space counts, on the server as on the page", async () => {
    const id = await part();
    const padded = `${x(4000)} `;
    expect(textRefusal(padded, PART_IDENTITY_TEXTS.description)).not.toBeNull();
    await refusedTooBig(() => asSystem(() => updatePart(id, { description: padded })), ["description"], 4000);
    const spaced = ` ${x(3998)} `;
    await asSystem(() => updatePart(id, { description: spaced }));
    expect((await getPart(id)).description).toBe(spaced);
  });
});

describe("updatePartInspection holds a saved row's two texts to the limit their boxes state", () => {
  beforeEach(async () => { await truncateAll(); });

  const BOUNDS: { field: InspectionText; max: number }[] = [{ field: "sampleQty", max: 60 }, { field: "location", max: 200 }];

  it.each(BOUNDS)("$field: $max characters are stored as sent, and one more is refused", async ({ field, max }) => {
    const box = INSPECTION_TEXTS[field];
    expect(box.max).toBe(max);
    expect(box.trim).toBeUndefined();
    const partId = await part();
    const code = await prisma.inspectionCode.create({ data: { name: "Hardness" } });
    const { id } = await asSystem(() => addPartInspection(partId, { inspectionCodeId: code.id, sort: 0 }));
    // Spaces count: the schema does not trim, and the section sends the text as typed.
    const atLimit = ` ${x(max - 2)} `;
    expect(textRefusal(atLimit, box)).toBeNull();
    await asSystem(() => updatePartInspection(partId, id, { [field]: atLimit }));
    expect((await listPartInspections(partId))[0][field]).toBe(atLimit);
    expect(textRefusal(`${x(max)} `, box)).not.toBeNull();
    await refusedTooBig(() => asSystem(() => updatePartInspection(partId, id, { [field]: `${x(max)} ` })), [field], max);
    await refusedTooBig(() => asSystem(() => updatePartInspection(partId, id, { [field]: x(max + 1) })), [field], max);
    expect((await listPartInspections(partId))[0][field]).toBe(atLimit);
  });
});
