import { describe, it, expect, beforeEach } from "vitest";
import { prisma, truncateAll } from "./helpers/db";
import { signInWith } from "./helpers/auth";
import { readXlsx } from "./helpers/xlsx";
import { createPart, pasteParts, listParts } from "@/server/parts";
import { readableMessage } from "@/server/error-message";
import { PART_DESCRIPTION, PART_NAME, PART_PROCESS_NAME } from "@/lib/part-boxes";
import { PART_PASTE_COLUMNS } from "@/lib/part-constants";
import { GET as exportRoute } from "@/app/api/parts/export/route";
import { POST as pasteRoute } from "@/app/api/parts/paste/route";

const noParams = { params: Promise.resolve({}) };

type Cell = (typeof PART_PASTE_COLUMNS)[number];

/** Builds one TSV row in PART_PASTE_COLUMNS order, defaulting every unspecified cell to "". */
function tsvRow(vals: Partial<Record<Cell, string>>): string {
  return PART_PASTE_COLUMNS.map((c) => vals[c] ?? "").join("\t");
}

async function acme() {
  return prisma.customer.create({ data: { code: "ACME", name: "Acme Foundry" } });
}

async function beta() {
  return prisma.customer.create({ data: { code: "BETA", name: "Beta Co" } });
}

async function ductileIron() {
  return prisma.material.create({ data: { name: "Ductile iron" } });
}

describe("parts paste and export", () => {
  beforeEach(async () => await truncateAll());

  it("pastes rows resolving customer by code and material by name", async () => {
    await acme();
    await ductileIron();
    const text = [
      tsvRow({ customerCode: "ACME", partNumber: "100", name: "Widget", materialName: "Ductile iron", eachWeight: "2.5" }),
      tsvRow({ customerCode: "ACME", partNumber: "200", materialName: "Ductile iron", eachWeight: "1" }),
    ].join("\n");

    const result = await pasteParts(text);
    expect(result.errors).toEqual([]);
    expect(result.created).toBe(2);

    const rows = await listParts();
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r.materialName).toBe("Ductile iron");
    expect(rows.map((r) => r.partNumber).sort()).toEqual(["100", "200"]);
  });

  // Ruling 19 (G5-4): Load quantity is read by the whole-number rule, so 1e2 is refused by name (it
  // used to store 100) and 0 is refused here, by the box's sentence, not by the server's zod path.
  it("Load quantity that is not digits, or below 1, is a per-row error in the box's own sentence", async () => {
    await acme();
    const text = [
      tsvRow({ customerCode: "ACME", partNumber: "1", eachWeight: "1", loadQty: "1e2" }),
      tsvRow({ customerCode: "ACME", partNumber: "2", eachWeight: "1", loadQty: "0" }),
      tsvRow({ customerCode: "ACME", partNumber: "3", eachWeight: "1", loadQty: " 24 " }),
    ].join("\n");
    const result = await pasteParts(text);
    expect(result.created).toBe(1);
    expect(result.errors).toEqual([
      { row: 1, message: "Row 1: Load quantity must be a whole number of at least 1." },
      { row: 2, message: "Row 2: Load quantity must be a whole number of at least 1." },
    ]);
    expect((await listParts()).map((r) => [r.partNumber, r.loadQty])).toEqual([["3", 24]]);
  });

  it("unknown customer code and unknown material are per-row errors", async () => {
    await acme();
    await ductileIron();
    const text = [
      tsvRow({ customerCode: "ZZZ", partNumber: "1", eachWeight: "1" }),
      tsvRow({ customerCode: "ACME", partNumber: "2", eachWeight: "1", materialName: "Unobtainium" }),
    ].join("\n");

    const result = await pasteParts(text);
    expect(result.created).toBe(0);
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0].message).toMatch(/Customer "ZZZ" does not exist/);
    expect(result.errors[1].message).toMatch(/Material "Unobtainium" does not exist/);
  });

  it("serialization accepts yes/no (case-insensitive), errors otherwise", async () => {
    await acme();
    const text = [
      tsvRow({ customerCode: "ACME", partNumber: "S1", eachWeight: "1", serializationRequired: "YES" }),
      tsvRow({ customerCode: "ACME", partNumber: "S2", eachWeight: "1", serializationRequired: "no" }),
      tsvRow({ customerCode: "ACME", partNumber: "S3", eachWeight: "1", serializationRequired: "maybe" }),
    ].join("\n");

    const result = await pasteParts(text);
    expect(result.created).toBe(2);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toMatch(/must be Yes or No/i);

    const rows = await listParts();
    const s1 = rows.find((r) => r.partNumber === "S1")!;
    const s2 = rows.find((r) => r.partNumber === "S2")!;
    expect(s1.serializationRequired).toBe(true);
    expect(s2.serializationRequired).toBe(false);
  });

  it("one bad row does not discard the rest; blank rows skipped; row numbers are 1-based lines", async () => {
    await acme();
    await beta();
    const text = [
      tsvRow({ customerCode: "ACME", partNumber: "A1", eachWeight: "1" }),
      tsvRow({ customerCode: "ZZZP", partNumber: "A2", eachWeight: "1" }),
      "",
      tsvRow({ customerCode: "BETA", partNumber: "B1", eachWeight: "1" }),
    ].join("\n");

    const result = await pasteParts(text);
    expect(result.created).toBe(2);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].row).toBe(2);
    expect(result.errors[0].message).toMatch(/Customer "ZZZP" does not exist/);
    expect((await listParts()).map((r) => r.partNumber).sort()).toEqual(["A1", "B1"]);
  });

  it("eachWeight ≤ 0 is a per-row error", async () => {
    await acme();
    const text = tsvRow({ customerCode: "ACME", partNumber: "Z1", eachWeight: "0" });

    expect(await pasteParts(text)).toEqual({
      created: 0, errors: [{ row: 1, message: "Row 1, Each weight (lb): must be greater than zero." }],
    });
  });

  it("export writes names not cuids and includes Active", async () => {
    const customer = await acme();
    const material = await ductileIron();
    await pasteParts(tsvRow({
      customerCode: "ACME", partNumber: "E1", eachWeight: "1", materialName: "Ductile iron",
    }));

    const anon = await exportRoute(new Request("http://t/api/parts/export"), noParams);
    expect(anon.status).toBe(401);

    const wrong = await signInWith(["customers.view"], "export-wrong-1");
    const denied = await exportRoute(new Request("http://t/api/parts/export", { headers: { cookie: wrong } }), noParams);
    expect(denied.status).toBe(403);

    const cookie = await signInWith(["parts.view"]);
    const res = await exportRoute(new Request("http://t/api/parts/export", { headers: { cookie } }), noParams);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(/Parts\.xlsx/);

    const sheet = await readXlsx(res, "Parts");
    expect(sheet.row(1)).toEqual([
      "Customer code", "Customer name", "Part number", "Name", "Description", "Process name",
      "Material", "Each weight (lb)", "Load quantity", "Load weight (lb)", "Request days override", "Serialization", "Active",
    ]);
    const dataRow = sheet.row(2);
    expect(dataRow).toContain("Ductile iron");
    expect(dataRow).not.toContain(customer.id);
    expect(dataRow).not.toContain(material.id);
    expect(dataRow).toContain("yes"); // Active
  });

  // Phase 7 Task 15: processName (spec §5.7 ruling 4) joins BOTH the paste-accepted columns and
  // the export columns, in the same relative position (after Description) — so a part pasted with
  // a process name survives export → edit → paste back. Do not let export emit a column paste
  // rejects (the HANDOFF "Export/paste round-trip" contract).
  it("paste accepts processName, and it round-trips out through export", async () => {
    await acme();
    expect(PART_PASTE_COLUMNS).toContain("processName");

    const result = await pasteParts(tsvRow({
      customerCode: "ACME", partNumber: "P1", eachWeight: "1", processName: "Austemper",
    }));
    expect(result.errors).toEqual([]);
    expect(result.created).toBe(1);

    const rows = await listParts();
    expect(rows.find((r) => r.partNumber === "P1")!.processName).toBe("Austemper");

    const cookie = await signInWith(["parts.view"], "pn-export");
    const res = await exportRoute(new Request("http://t/api/parts/export", { headers: { cookie } }), noParams);
    expect(res.status).toBe(200);
    const sheet = await readXlsx(res, "Parts");
    // "Process name" is column 6, after Description.
    expect(sheet.cell(1, 6)).toBe("Process name");
    expect(sheet.cell(2, 6)).toBe("Austemper");
  });

  // Phase 5A removed pricing from the paste contract entirely (design spec §4.1) — price rows
  // are keyed per process step code and edited on their own grid — so the route's only gate is
  // parts.create, and change_prices no longer has anything to say about a paste.
  it("paste route: parts.create required", async () => {
    await acme();
    const body = JSON.stringify({ text: tsvRow({ customerCode: "ACME", partNumber: "R1", eachWeight: "1" }) });

    const anon = await pasteRoute(new Request("http://t/api/parts/paste", {
      method: "POST", headers: { "content-type": "application/json" }, body,
    }), noParams);
    expect(anon.status).toBe(401);

    const viewer = await signInWith(["parts.view"], "viewer");
    const denied = await pasteRoute(new Request("http://t/api/parts/paste", {
      method: "POST", headers: { cookie: viewer, "content-type": "application/json" }, body,
    }), noParams);
    expect(denied.status).toBe(403);

    const creator = await signInWith(["parts.create"], "creator");
    const res = await pasteRoute(new Request("http://t/api/parts/paste", {
      method: "POST", headers: { cookie: creator, "content-type": "application/json" }, body,
    }), noParams);
    expect(res.status).toBe(200);
    const result = await res.json();
    expect(result.errors).toEqual([]);
    expect(result.created).toBe(1);
  });

  // Ruling 17, PR 5: a row's line is written whole by the server. This block is the frame: the
  // too-many-columns sentence (T-108) names the columns by their labels, and the sentences that
  // come ahead of the schema keep today's words after their row. The cells the schema would refuse
  // (T-95 to T-107) are the next block's.
  describe("a refused row's line (ruling 17, PR 5)", () => {
    it("T-108: an 11th cell names the ten columns by their labels", async () => {
      await acme();
      const text = `${tsvRow({ customerCode: "ACME", partNumber: "P1", eachWeight: "1" })}\tEXTRA`;
      expect(await pasteParts(text)).toEqual({
        created: 0,
        errors: [{
          row: 1,
          message: "Row 1: too many columns: expected 10 (Customer code, Part number, Name, Description, Process name, "
            + "Material, Each weight (lb), Load quantity, Load weight (lb), Serialization required) but got 11.",
        }],
      });
      expect(await listParts()).toEqual([]);
    });

    it("the sentences that come ahead of the schema keep their words, after the row", async () => {
      await acme();
      const result = await pasteParts([
        tsvRow({ customerCode: "ZZZ", partNumber: "1", eachWeight: "1" }),
        "",
        tsvRow({ customerCode: "ACME", partNumber: "2", eachWeight: "1", materialName: "Unobtainium" }),
        tsvRow({ customerCode: "ACME", partNumber: "3", eachWeight: "1", serializationRequired: "maybe" }),
        tsvRow({ customerCode: "ACME", partNumber: "4", eachWeight: "1" }),
        `${tsvRow({ customerCode: "ACME", partNumber: "5", eachWeight: "1" }).replace("5", '"5')}`,
      ].join("\n"));
      expect(result).toEqual({
        created: 1,
        errors: [
          { row: 1, message: 'Row 1: Customer "ZZZ" does not exist' },
          { row: 3, message: 'Row 3: Material "Unobtainium" does not exist' },
          { row: 4, message: "Row 4: Serialization must be Yes or No" },
          { row: 6, message: "Row 6: unterminated quoted cell" },
        ],
      });
    });

    it("T-109: the route refuses a paste over 200,000 characters in the approved sentence", async () => {
      await acme();
      const creator = await signInWith(["parts.create"], "creator");
      const post = (text: string) => pasteRoute(new Request("http://t/api/parts/paste", {
        method: "POST", headers: { cookie: creator, "content-type": "application/json" }, body: JSON.stringify({ text }),
      }), noParams);
      const line = tsvRow({ customerCode: "ACME", partNumber: "R1", eachWeight: "1" });
      const over = await post(`${line}\n${" ".repeat(200_001 - line.length - 1)}`);
      expect(over.status).toBe(400);
      expect(await over.json()).toEqual({ error: "The paste is too long. Use at most 200,000 characters." });
      expect(await listParts()).toEqual([]);
      const at = await post(`${line}\n${" ".repeat(200_000 - line.length - 1)}`);
      expect(at.status).toBe(200);
      expect(await at.json()).toEqual({ created: 1, errors: [] });
    });
  });

  // Ruling 17, PR 5, Task 2 (WORDING-TABLE.md rows T-95 to T-107): a refused cell is named by its
  // row and its column's label. A text cell's sentence follows the row and a colon; a weight cell
  // names itself after the row and a comma, and keeps the sentence the server's schema already
  // said for that cell. Every literal below is copied from the table.
  describe("a refused cell names its column (ruling 17, T-95 to T-107)", () => {
    const fits = { customerCode: "ACME", partNumber: "P1", eachWeight: "1" } as const;
    const NOT_A_FIGURE = "enter a number without $ or commas, such as 0.36.";

    it.each<[string, Partial<Record<Cell, string>>, string]>([
      ["T-95: a blank Part number", { partNumber: "" }, "Row 1: Part number is required."],
      ["T-96: a Part number of 61 characters", { partNumber: "9".repeat(61) },
        "Row 1: Part number must be at most 60 characters."],
      ["T-97: a Name of 201 characters", { name: "n".repeat(201) }, "Row 1: Name must be at most 200 characters."],
      ["T-98: a Description of 4,001 characters", { description: "d".repeat(4001) },
        "Row 1: Description must be at most 4,000 characters."],
      ["T-99: a Process name of 201 characters", { processName: "p".repeat(201) },
        "Row 1: Process name must be at most 200 characters."],
      ["T-100: a blank Each weight", { eachWeight: "" }, `Row 1, Each weight (lb): ${NOT_A_FIGURE}`],
      ["T-100: an Each weight that is not a figure", { eachWeight: "abc" }, `Row 1, Each weight (lb): ${NOT_A_FIGURE}`],
      ["T-101: an Each weight of zero", { eachWeight: "0" }, "Row 1, Each weight (lb): must be greater than zero."],
      ["T-101: an Each weight below zero", { eachWeight: "-1" }, "Row 1, Each weight (lb): must be greater than zero."],
      ["T-102: an Each weight with 5 decimals", { eachWeight: "0.12345" },
        "Row 1, Each weight (lb): use at most 4 digits after the point."],
      ["T-103: an Each weight of 1,000,000", { eachWeight: "1000000" },
        "Row 1, Each weight (lb): must be less than 1,000,000."],
      ["T-104: a Load weight that is not a figure", { loadWeight: "abc" }, `Row 1, Load weight (lb): ${NOT_A_FIGURE}`],
      ["T-105: a Load weight of zero", { loadWeight: "0" }, "Row 1, Load weight (lb): must be greater than zero."],
      ["T-105: a Load weight below zero", { loadWeight: "-1" }, "Row 1, Load weight (lb): must be greater than zero."],
      ["T-106: a Load weight with 3 decimals", { loadWeight: "1.234" },
        "Row 1, Load weight (lb): use at most 2 digits after the point."],
      ["T-107: a Load weight of 100,000,000", { loadWeight: "100000000" },
        "Row 1, Load weight (lb): must be less than 100,000,000."],
    ])("%s", async (_name, cells, message) => {
      await acme();
      expect(await pasteParts(tsvRow({ ...fits, ...cells }))).toEqual({ created: 0, errors: [{ row: 1, message }] });
      expect(await listParts()).toEqual([]);
    });

    it("the sentence names the row the cell is on", async () => {
      await acme();
      const result = await pasteParts([
        tsvRow(fits),
        "",
        tsvRow({ ...fits, partNumber: "" }),
        tsvRow({ ...fits, partNumber: "P4", loadWeight: "0" }),
      ].join("\n"));
      expect(result).toEqual({
        created: 1,
        errors: [
          { row: 3, message: "Row 3: Part number is required." },
          { row: 4, message: "Row 4, Load weight (lb): must be greater than zero." },
        ],
      });
    });

    it("every cell at its limit is taken, and a blank Load weight is no refusal", async () => {
      await acme();
      const result = await pasteParts([
        tsvRow({
          customerCode: "ACME", partNumber: "9".repeat(60), name: "n".repeat(200), description: "d".repeat(4000),
          processName: "p".repeat(200), eachWeight: "999999.9999", loadWeight: "99999999.99",
        }),
        tsvRow({ ...fits, loadWeight: "" }),
      ].join("\n"));
      expect(result).toEqual({ created: 2, errors: [] });
      const rows = await listParts();
      const full = rows.find((r) => r.partNumber === "9".repeat(60))!;
      expect([full.name.length, full.description.length, full.processName.length, full.eachWeight, full.loadWeight])
        .toEqual([200, 4000, 200, 999999.9999, 99999999.99]);
      expect(rows.find((r) => r.partNumber === "P1")!.loadWeight).toBeNull();
    });

    // The TRAP: a pasted figure keeps the sentence the schema says today, so the expected tail is
    // read from the schema itself, through the real createPart, never retyped. A blank Each weight
    // is the case the page's own rule would answer differently ("must be greater than zero.").
    describe("a weight cell's sentence is the schema's own, byte for byte", () => {
      const CELLS = ["", "abc", "0", "-1", "0.12345", "1000000000", "1e2", "$5", "1,000"];

      /** What the part schema says of `cell` in `key` today: `<key>: <tail>`, the key taken off. */
      async function schemaTail(customerId: string, key: "eachWeight" | "loadWeight", cell: string): Promise<string> {
        const input = { customerId, partNumber: "SCHEMA", eachWeight: "1", [key]: cell };
        const said = await createPart(input).then(
          () => { throw new Error(`the schema took ${JSON.stringify(cell)}`); },
          (err: unknown) => readableMessage(err),
        );
        expect(said.startsWith(`${key}: `)).toBe(true);
        return said.slice(key.length + 2);
      }

      it.each(CELLS)("Each weight %j", async (cell) => {
        const { id } = await acme();
        const tail = await schemaTail(id, "eachWeight", cell);
        expect(await pasteParts(tsvRow({ ...fits, eachWeight: cell }))).toEqual({
          created: 0, errors: [{ row: 1, message: `Row 1, Each weight (lb): ${tail}` }],
        });
      });

      // A blank Load weight is left out: the paste sends none, so the schema never reads it.
      it.each(CELLS.filter((cell) => cell !== ""))("Load weight %j", async (cell) => {
        const { id } = await acme();
        const tail = await schemaTail(id, "loadWeight", cell);
        expect(await pasteParts(tsvRow({ ...fits, loadWeight: cell }))).toEqual({
          created: 0, errors: [{ row: 1, message: `Row 1, Load weight (lb): ${tail}` }],
        });
      });
    });

    // One line per row. The four sentences that came ahead of the schema still do, in their own
    // order and words; then the cells in the order the columns are pasted.
    describe("rank: one line per row", () => {
      const longName = "n".repeat(201);
      it.each<[string, Partial<Record<Cell, string>>, string]>([
        ["a customer that does not exist, beside a Name that is too long",
          { customerCode: "ZZZ", name: longName }, 'Row 1: Customer "ZZZ" does not exist'],
        ["a material that does not exist, beside a blank Part number",
          { materialName: "Unobtainium", partNumber: "" }, 'Row 1: Material "Unobtainium" does not exist'],
        ["a Load quantity that is no whole number, beside a blank Part number",
          { loadQty: "1e2", partNumber: "" }, "Row 1: Load quantity must be a whole number of at least 1."],
        ["a Serialization cell that is neither Yes nor No, beside a blank Part number",
          { serializationRequired: "maybe", partNumber: "" }, "Row 1: Serialization must be Yes or No"],
        ["a Serialization cell that is neither, beside an Each weight that is no figure",
          { serializationRequired: "maybe", eachWeight: "abc" }, "Row 1: Serialization must be Yes or No"],
        ["a blank Part number beside an Each weight that is no figure",
          { partNumber: "", eachWeight: "abc" }, "Row 1: Part number is required."],
        ["a Part number that is too long beside a Name that is too long",
          { partNumber: "9".repeat(61), name: longName }, "Row 1: Part number must be at most 60 characters."],
        ["a Name beside a Description, both too long",
          { name: longName, description: "d".repeat(4001) }, "Row 1: Name must be at most 200 characters."],
        ["a Description beside a Process name, both too long",
          { description: "d".repeat(4001), processName: "p".repeat(201) },
          "Row 1: Description must be at most 4,000 characters."],
        ["a Process name that is too long beside a blank Each weight",
          { processName: "p".repeat(201), eachWeight: "" }, "Row 1: Process name must be at most 200 characters."],
        ["an Each weight of zero beside a Load weight of zero",
          { eachWeight: "0", loadWeight: "0" }, "Row 1, Each weight (lb): must be greater than zero."],
      ])("%s", async (_name, cells, message) => {
        await acme();
        expect(await pasteParts(tsvRow({ ...fits, ...cells }))).toEqual({ created: 0, errors: [{ row: 1, message }] });
        expect(await listParts()).toEqual([]);
      });
    });

    it("a good row beside a refused one is still created", async () => {
      await acme();
      const result = await pasteParts([
        tsvRow({ ...fits, partNumber: "BAD", eachWeight: "0" }),
        tsvRow({ ...fits, partNumber: "GOOD" }),
      ].join("\n"));
      expect(result).toEqual({
        created: 1, errors: [{ row: 1, message: "Row 1, Each weight (lb): must be greater than zero." }],
      });
      expect((await listParts()).map((r) => r.partNumber)).toEqual(["GOOD"]);
    });

    // A refusal the cell check does not cover is the create's own, in today's words after the row.
    it("a duplicate part number, the create's own refusal, reads today's sentence after its row", async () => {
      await acme();
      const result = await pasteParts([tsvRow(fits), tsvRow(fits)].join("\n"));
      expect(result).toEqual({
        created: 1,
        errors: [{ row: 2, message: "Row 2: A part with that part number already exists for that customer" }],
      });
    });

    // The paste's check now stands in front of the schema, so the schema's own limit is asked
    // directly: each of the three texts is taken at its box's limit and refused one character past.
    it.each([
      ["Name", PART_NAME, "name", 200], ["Description", PART_DESCRIPTION, "description", 4000],
      ["Process name", PART_PROCESS_NAME, "processName", 200],
    ] as const)("the part schema reads %s's limit", async (_label, box, key, max) => {
      expect(box.max).toBe(max);
      const { id: customerId } = await acme();
      await createPart({ customerId, partNumber: "AT", eachWeight: "1", [key]: "x".repeat(max) });
      await expect(createPart({ customerId, partNumber: "OVER", eachWeight: "1", [key]: "x".repeat(max + 1) })
        .catch((err: unknown) => readableMessage(err)))
        .resolves.toBe(`${key}: Too big: expected string to have <=${max} characters`);
      expect((await listParts()).map((r) => r.partNumber)).toEqual(["AT"]);
    });
  });
});
