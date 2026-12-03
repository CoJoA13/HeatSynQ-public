import { describe, it, expect, beforeEach } from "vitest";
import { truncateAll } from "./helpers/db";
import { parseTsv } from "@/server/tsv";
import { pasteReference } from "@/server/paste";
import { listReference, createReference } from "@/server/reference";
import { readableMessage } from "@/server/error-message";
import { pastedBooleanValue, pastedReferenceRefusal } from "@/lib/reference-constants";
import { signInWith } from "./helpers/auth";
import { POST as pasteRoute } from "@/app/api/admin/reference/[kind]/paste/route";

describe("paste entry", () => {
  beforeEach(async () => await truncateAll());

  it("parses tab-separated rows into column-keyed objects", () => {
    const rows = parseTsv("4010\tHeat Treat\n4020\tStraightening", ["name", "description"]);
    expect(rows).toEqual([
      { name: "4010", description: "Heat Treat" },
      { name: "4020", description: "Straightening" },
    ]);
  });

  it("ignores blank lines and trims cells", () => {
    expect(parseTsv("  4010 \t Heat Treat \n\n\n", ["name", "description"]))
      .toEqual([{ name: "4010", description: "Heat Treat" }]);
  });

  it("tolerates short rows by filling missing columns with empty strings", () => {
    expect(parseTsv("4010", ["name", "description"])).toEqual([{ name: "4010", description: "" }]);
  });

  it("bulk-creates and reports the count", async () => {
    const result = await pasteReference("glAccount", "4010\tHeat Treat\n4020\tStraightening");
    expect(result).toEqual({ created: 2, errors: [] });
    expect(await listReference("glAccount")).toHaveLength(2);
  });

  it("reports per-row errors by 1-based row number and still commits the good rows", async () => {
    await createReference("glAccount", { name: "4010" });
    const result = await pasteReference("glAccount", "4010\tDup\n4030\tFine\n\t\tBlank name");
    expect(result.created).toBe(1);
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0].row).toBe(1);
    expect(result.errors[0].message).toMatch(/already exists/i);
    expect(result.errors[1].row).toBe(3);
    const names = (await listReference("glAccount")).map((r) => r.name).sort();
    expect(names).toEqual(["4010", "4030"]);
  });

  it("rejects an unknown kind", async () => {
    await expect(pasteReference("nope", "x")).rejects.toMatchObject({ status: 400 });
  });

  it("reports a readable sentence for a blank name, not a raw ZodError dump", async () => {
    const result = await pasteReference("glAccount", "\tHeat Treat");
    expect(result.created).toBe(0);
    expect(result.errors).toEqual([
      // Ruling 17, PR 5 (T-132): the list's own first column names the cell.
      { row: 1, message: "Row 1: Account number is required." },
    ]);
  });

  it("reports a readable sentence for a duplicate name", async () => {
    await createReference("glAccount", { name: "4010" });
    const result = await pasteReference("glAccount", "4010\tDup");
    expect(result.errors).toEqual([
      { row: 1, message: "Row 1: A GL account with that Account number already exists." },
    ]);
  });

  it("reports a row with more cells than the kind has columns, instead of silently truncating", async () => {
    const result = await pasteReference("glAccount", "9999\tDescription here\tEXTRA_COLUMN_VALUE");
    expect(result.created).toBe(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toEqual({
      row: 1, message: "Row 1: too many columns: expected 2 (Account number, Description) but got 3.",
    });
    expect(await listReference("glAccount")).toHaveLength(0);
  });

  it("accepts a trailing tab on a 2-column kind — Excel's empty trailing cell carries no data", async () => {
    const result = await pasteReference("glAccount", "4010\tHeat Treat\t");
    expect(result).toEqual({ created: 1, errors: [] });
    expect(await listReference("glAccount")).toHaveLength(1);
  });

  it("accepts a trailing tab on a 1-column kind", async () => {
    const result = await pasteReference("carrier", "UPS\t");
    expect(result).toEqual({ created: 1, errors: [] });
    expect(await listReference("carrier")).toHaveLength(1);
  });

  it("accepts multiple trailing tabs", async () => {
    const result = await pasteReference("glAccount", "4010\tDesc\t\t\t");
    expect(result).toEqual({ created: 1, errors: [] });
    expect(await listReference("glAccount")).toHaveLength(1);
  });

  it("still rejects a genuine extra value past the declared columns", async () => {
    const result = await pasteReference("glAccount", "4010\tDesc\tREAL_EXTRA");
    expect(result.created).toBe(0);
    expect(result.errors).toEqual([
      { row: 1, message: "Row 1: too many columns: expected 2 (Account number, Description) but got 3." },
    ]);
    expect(await listReference("glAccount")).toHaveLength(0);
  });

  it("treats a whitespace-only overflow cell as empty, not as genuine content", async () => {
    const result = await pasteReference("glAccount", "4010\tDesc\t   ");
    expect(result).toEqual({ created: 1, errors: [] });
    expect(await listReference("glAccount")).toHaveLength(1);
  });

  it("counts blank lines toward the row number so a failure after one still points at the right line", async () => {
    await createReference("glAccount", { name: "9010" });
    const result = await pasteReference("glAccount", "1111\tFirst\n\n9010\tDup");
    expect(result.created).toBe(1);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].row).toBe(3);
    expect(result.errors[0].message).toMatch(/already exists/i);
  });

  // Weights design §9.4: container types have a second paste column, Tare each (lb). A row with one
  // cell is a type with no figure. Paste only creates rows, so a bad figure costs that row alone.
  it("pastes container types with a tare each column, blank for none, and reports a bad figure by row", async () => {
    const result = await pasteReference("containerType",
      "Steel Basket\t42.50\nWire Basket\nPallet\t0\nBad\t-1\nWorse\t1.234\nWide\t5\textra");
    expect(result).toEqual({
      created: 3,
      errors: [
        // Ruling 17, PR 5 (T-136): the column's label after the row and a comma, the sentence kept.
        { row: 4, message: "Row 4, Tare each (lb): cannot be negative." },
        { row: 5, message: "Row 5, Tare each (lb): use at most 2 digits after the point." },
        { row: 6, message: "Row 6: too many columns: expected 2 (Name, Tare each (lb)) but got 3." },
      ],
    });
    const rows = await listReference("containerType");
    expect(rows.map((r) => [r.name, r.tareEach === null ? null : String(r.tareEach)])).toEqual([
      ["Pallet", "0"], ["Steel Basket", "42.5"], ["Wire Basket", null],
    ]);
  });

  describe("Excel cell quoting", () => {
    it("unescapes a doubled inner quote — Excel's encoding for a literal quote in a cell", () => {
      // Excel wraps `3/4" round` as `"3/4"" round"` when copying — inch marks are everywhere at
      // a heat-treat shop, and a naive split used to leave the quotes in the material's name.
      expect(parseTsv(`"3/4"" round"`, ["name"])).toEqual([{ name: '3/4" round' }]);
    });

    it("keeps a multi-line quoted cell as ONE record with the embedded newline preserved", () => {
      const rows = parseTsv('AMS 2759\t"line one\nline two"', ["name", "text"]);
      expect(rows).toEqual([{ name: "AMS 2759", text: "line one\nline two" }]);
    });

    it("bulk-creates a multi-line specification as a single row, not a junk row from the second line", async () => {
      const result = await pasteReference("specification", 'AMS 2759\t"line one\nline two"');
      expect(result).toEqual({ created: 1, errors: [] });
      const [row] = await listReference("specification");
      expect(row.text).toBe("line one\nline two");
    });

    it("treats a raw tab inside a quoted cell as content, not a column delimiter", () => {
      const rows = parseTsv('AMS 2759\t"has\ta tab"', ["name", "text"]);
      expect(rows).toEqual([{ name: "AMS 2759", text: "has\ta tab" }]);
    });

    it("reports an unterminated quoted cell as an error rather than silently accepting it", () => {
      expect(() => parseTsv('AMS 2759\t"unterminated', ["name", "text"])).toThrow(/unterminated/i);
    });

    it("pasteReference reports an unterminated quote as a row error instead of throwing", async () => {
      const result = await pasteReference("specification", '4010\tGood\nAMS 2759\t"unterminated');
      expect(result.created).toBe(1);
      // The parser's sentence already begins with its row: it shows once, its words unchanged.
      expect(result.errors).toEqual([{ row: 2, message: "Row 2: unterminated quoted cell" }]);
    });

    it("reports the correct starting line number for a record that follows a multi-line quoted cell", async () => {
      const result = await pasteReference(
        "specification",
        'AMS 2759\t"line one\nline two"\nAMS 2759\tDuplicate name',
      );
      // First record spans physical lines 1-2 (the quoted cell embeds one newline); the second
      // record starts on line 3, not line 2 — the line the multi-line cell happened to end on.
      expect(result.created).toBe(1);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0].row).toBe(3);
      expect(result.errors[0].message).toMatch(/already exists/i);
    });
  });

  // Ruling 19 (G5-4): Terms' Net days and Discount days are read by the whole-number rule, so a
  // cell that is not digits or is out of bounds is refused per row in the box's own sentence (it
  // used to reach zod as a string, or as 100 for "1e2", and answer "netDays: Too small…").
  it("a terms row's Net days or Discount days that is not a whole number in bounds is a per-row error in the box's sentence", async () => {
    const result = await pasteReference("terms", [
      "Net 1e2\t1e2",           // Net days 1e2: refused
      "Net 30\t30\t2\t0",      // Discount days 0: refused (its floor is 1)
      "Net 45\t 45 ",           // fits, with spaces
    ].join("\n"));
    expect(result.created).toBe(1);
    expect(result.errors).toEqual([
      { row: 1, message: "Row 1: Net days must be a whole number of at least 0." },
      { row: 2, message: "Row 2: Discount days must be a whole number of at least 1." },
    ]);
    const rows = await listReference("terms") as unknown as { name: string; netDays: number }[];
    expect(rows.map((r) => [r.name, r.netDays])).toEqual([["Net 45", 45]]);
  });

  // Ruling 17, PR 5 (WORDING-TABLE.md T-140): the table's two examples, word for word.
  describe("too many columns names the list's columns by their labels (T-140)", () => {
    it("Container types", async () => {
      const result = await pasteReference("containerType", "Steel Basket\t42.50\n\nWide\t5\textra");
      expect(result).toEqual({
        created: 1, errors: [{ row: 3, message: "Row 3: too many columns: expected 2 (Name, Tare each (lb)) but got 3." }],
      });
    });
    it("Terms", async () => {
      const result = await pasteReference("terms", "Net 30\t30\n\nNet 45\t45\t2\t10\textra");
      expect(result).toEqual({
        created: 1,
        errors: [{ row: 3, message: "Row 3: too many columns: expected 4 (Name, Net days, Discount %, Discount days) but got 5." }],
      });
    });
  });

  // T-141 (point 8): the paste box has no name, so the route's refusal names the paste.
  describe("the paste box's limit on the route (T-141)", () => {
    const post = (cookie: string, text: string) => pasteRoute(new Request("http://t/api/admin/reference/material/paste", {
      method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ text }),
    }), { params: Promise.resolve({ kind: "material" }) });
    it("refuses 200,001 characters in the approved sentence and creates nothing", async () => {
      const cookie = await signInWith(["admin.create"]);
      const res = await post(cookie, `4140\n${" ".repeat(200_001 - 5)}`);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "The paste is too long. Use at most 200,000 characters." });
      expect(await listReference("material")).toEqual([]);
    });
    it("takes exactly 200,000 characters", async () => {
      const cookie = await signInWith(["admin.create"]);
      const res = await post(cookie, `4140\n${" ".repeat(200_000 - 5)}`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ created: 1, errors: [] });
    });
  });

  // Ruling 17, PR 5, Task 3 (WORDING-TABLE.md T-132 to T-139 and point 12). A cell the schema would
  // refuse is read before the row is created, and its line names the column by its label. Every
  // line below is the table's, copied word for word, and compared whole with the real
  // `pasteReference`'s answer.
  describe("a refused cell names its column (ruling 17, T-132 to T-139)", () => {
    const NOT_A_FIGURE = "enter a number without $ or commas, such as 0.36.";
    const refused = (row: number, message: string) => ({ created: 0, errors: [{ row, message }] });
    const names = async (kind: string) => (await listReference(kind)).map((r) => r.name).sort();

    describe("T-132: a blank first column", () => {
      it("a Name list (Container types)", async () => {
        expect(await pasteReference("containerType", "\t42.50")).toEqual(refused(1, "Row 1: Name is required."));
      });
      it("a Name list (Comment snippets)", async () => {
        expect(await pasteReference("commentSnippet", "\tSome text")).toEqual(refused(1, "Row 1: Name is required."));
      });
      it("GL accounts", async () => {
        expect(await pasteReference("glAccount", "\tHeat Treat")).toEqual(refused(1, "Row 1: Account number is required."));
      });
      it("Inspection codes", async () => {
        await createReference("inspectionScale", { name: "Rockwell C" });
        expect(await pasteReference("inspectionCode", "\tRockwell C")).toEqual(refused(1, "Row 1: Code is required."));
      });
    });

    describe("T-133: a first column of 101 characters, and 100 taken", () => {
      it("a Name list (Materials)", async () => {
        expect(await pasteReference("material", "M".repeat(101)))
          .toEqual(refused(1, "Row 1: Name must be at most 100 characters."));
        expect(await pasteReference("material", "M".repeat(100))).toEqual({ created: 1, errors: [] });
      });
      it("GL accounts", async () => {
        expect(await pasteReference("glAccount", `${"4".repeat(101)}\tRevenue`))
          .toEqual(refused(1, "Row 1: Account number must be at most 100 characters."));
        expect(await pasteReference("glAccount", `${"4".repeat(100)}\tRevenue`)).toEqual({ created: 1, errors: [] });
      });
      it("Inspection codes", async () => {
        expect(await pasteReference("inspectionCode", "H".repeat(101)))
          .toEqual(refused(1, "Row 1: Code must be at most 100 characters."));
        expect(await pasteReference("inspectionCode", "H".repeat(100))).toEqual({ created: 1, errors: [] });
      });
    });

    it("T-134: a GL account's Description of 201 characters, and 200 taken", async () => {
      expect(await pasteReference("glAccount", `4010\t${"d".repeat(201)}`))
        .toEqual(refused(1, "Row 1: Description must be at most 200 characters."));
      expect(await pasteReference("glAccount", `4010\t${"d".repeat(200)}`)).toEqual({ created: 1, errors: [] });
      // A blank optional cell is no refusal.
      expect(await pasteReference("glAccount", "4020")).toEqual({ created: 1, errors: [] });
    });

    describe("T-135: a Text of 4,001 characters, and 4,000 taken", () => {
      it.each(["commentSnippet", "specification", "endingStatement"])("%s", async (kind) => {
        expect(await pasteReference(kind, `Long\t${"t".repeat(4001)}`))
          .toEqual(refused(1, "Row 1: Text must be at most 4,000 characters."));
        expect(await pasteReference(kind, `Long\t${"t".repeat(4000)}`)).toEqual({ created: 1, errors: [] });
        expect(await pasteReference(kind, "No text")).toEqual({ created: 1, errors: [] });
      });
    });

    describe("T-136: Container types' Tare each (lb), its four sentences", () => {
      it("not a figure", async () => {
        expect(await pasteReference("containerType", "Bin\tabc"))
          .toEqual(refused(1, "Row 1, Tare each (lb): enter a number without $ or commas, such as 0.36."));
      });
      it("below zero", async () => {
        expect(await pasteReference("containerType", "Bin\t-1"))
          .toEqual(refused(1, "Row 1, Tare each (lb): cannot be negative."));
      });
      it("too many digits after the point", async () => {
        expect(await pasteReference("containerType", "Bin\t1.234"))
          .toEqual(refused(1, "Row 1, Tare each (lb): use at most 2 digits after the point."));
      });
      it("too large", async () => {
        expect(await pasteReference("containerType", "Bin\t10000000000"))
          .toEqual(refused(1, "Row 1, Tare each (lb): must be less than 10,000,000,000."));
      });
      it("a blank Tare each is no refusal, and 0 is a figure", async () => {
        expect(await pasteReference("containerType", "Bin\nSkid\t0\nCrate\t9999999999.99")).toEqual({ created: 3, errors: [] });
      });
    });

    describe("T-137: Terms' Discount %, its four sentences", () => {
      // The trap: the screen's box is a percent box, whose not-a-figure sentence names `%` and
      // 7.25. A pasted cell keeps the server's own sentence, `$` and 0.36.
      it("not a figure keeps the plain sentence, never the screen box's percent one", async () => {
        expect(await pasteReference("terms", "2/10\t30\tabc\t10"))
          .toEqual(refused(1, "Row 1, Discount %: enter a number without $ or commas, such as 0.36."));
        expect(await pasteReference("terms", "2/10\t30\t2%\t10"))
          .toEqual(refused(1, "Row 1, Discount %: enter a number without $ or commas, such as 0.36."));
      });
      it("below zero", async () => {
        expect(await pasteReference("terms", "2/10\t30\t-1\t10"))
          .toEqual(refused(1, "Row 1, Discount %: cannot be negative."));
      });
      it("too many digits after the point", async () => {
        expect(await pasteReference("terms", "2/10\t30\t1.234\t10"))
          .toEqual(refused(1, "Row 1, Discount %: use at most 2 digits after the point."));
      });
      it("too large", async () => {
        expect(await pasteReference("terms", "2/10\t30\t1000\t10"))
          .toEqual(refused(1, "Row 1, Discount %: must be less than 1,000."));
      });
      it("a blank pair is no refusal, and a whole pair is taken", async () => {
        expect(await pasteReference("terms", "Net 30\t30\n2/10\t30\t2\t10\nFree\t30\t0\t5\nTop\t30\t999.99\t1"))
          .toEqual({ created: 4, errors: [] });
      });
    });

    // The paste's line for a decimal cell is the schema's own sentence with the column's label in
    // front, whatever the cell: the real `createReference` is asked what it says of the cell, its
    // key is taken off, and the paste must say the same tail after the row and the label.
    describe("a decimal cell's sentence is the schema's own, byte for byte", () => {
      const CELLS = ["abc", "-1", "1.234", "100000000000000", "1e2", "$5", "1,000"];
      const schemaTail = async (kind: string, input: Record<string, unknown>, key: string) => {
        const err = await createReference(kind, input).then(() => null, (e: unknown) => e);
        expect(err, `the schema takes ${JSON.stringify(input)}`).not.toBeNull();
        const message = readableMessage(err);
        expect(message.startsWith(`${key}: `), message).toBe(true);
        return message.slice(key.length + 2);
      };
      it.each(CELLS)("Tare each %j", async (cell) => {
        const tail = await schemaTail("containerType", { name: "Probe", tareEach: cell }, "tareEach");
        expect(await pasteReference("containerType", `Bin\t${cell}`)).toEqual(refused(1, `Row 1, Tare each (lb): ${tail}`));
      });
      // The title spells the column's name out: a percent sign in an `each` title is a format mark.
      it.each(CELLS)("Discount percent %j", async (cell) => {
        const tail = await schemaTail("terms", { name: "Probe", discountPercent: cell, discountDays: 10 }, "discountPercent");
        expect(await pasteReference("terms", `2/10\t30\t${cell}\t10`)).toEqual(refused(1, `Row 1, Discount %: ${tail}`));
      });
      it("every not-a-figure cell above says the one plain sentence", async () => {
        for (const cell of ["abc", "1e2", "$5", "1,000"]) {
          expect(await pasteReference("terms", `2/10\t30\t${cell}\t10`)).toEqual(refused(1, `Row 1, Discount %: ${NOT_A_FIGURE}`));
          expect(await pasteReference("containerType", `Bin\t${cell}`)).toEqual(refused(1, `Row 1, Tare each (lb): ${NOT_A_FIGURE}`));
        }
      });
    });

    describe("T-138: Terms' discount pair", () => {
      const PAIR = "Row 1: an early-pay discount needs both Discount % and Discount days.";
      it("Discount % without Discount days", async () => {
        expect(await pasteReference("terms", "2/10\t30\t2")).toEqual(refused(1, PAIR));
      });
      it("Discount days without Discount %", async () => {
        expect(await pasteReference("terms", "2/10\t30\t\t10")).toEqual(refused(1, PAIR));
      });
      it("0 is a figure: a Discount % of 0 without Discount days", async () => {
        expect(await pasteReference("terms", "2/10\t30\t0")).toEqual(refused(1, PAIR));
      });
      it("is not judged when the Discount % cell is itself refused: that cell's sentence answers", async () => {
        expect(await pasteReference("terms", "2/10\t30\tabc"))
          .toEqual(refused(1, "Row 1, Discount %: enter a number without $ or commas, such as 0.36."));
        expect(await pasteReference("terms", "2/10\t30\t-1"))
          .toEqual(refused(1, "Row 1, Discount %: cannot be negative."));
      });
      it("is not judged when the Discount days cell is itself refused: that cell's sentence answers", async () => {
        expect(await pasteReference("terms", "2/10\t30\t\t0"))
          .toEqual(refused(1, "Row 1: Discount days must be a whole number of at least 1."));
        expect(await pasteReference("terms", "2/10\t30\t\tten"))
          .toEqual(refused(1, "Row 1: Discount days must be a whole number of at least 1."));
      });
      it("neither cell, and both cells, are no refusal", async () => {
        expect(await pasteReference("terms", "Net 30\t30\n2/10\t30\t2\t10")).toEqual({ created: 2, errors: [] });
      });
    });

    describe("T-139: Ending statements' Default cell", () => {
      it.each(["maybe", "yes", "1", "TRUE.", "T"])("%j is neither word", async (cell) => {
        expect(await pasteReference("endingStatement", `Standard\tValid 30 days.\t${cell}`))
          .toEqual(refused(1, "Row 1: Default must be TRUE or FALSE."));
        expect(await names("endingStatement")).toEqual([]);
      });
      it("blank, or TRUE or FALSE in any case, is taken as today", async () => {
        const result = await pasteReference("endingStatement",
          "A\tText\tTRUE\nB\tText\tfalse\nC\tText\nD\tText\tTrue\nE\tText\tFALSE\nF\tText\ttrue");
        expect(result).toEqual({ created: 6, errors: [] });
        const rows = await listReference("endingStatement");
        expect(rows.map((r) => [r.name, r.isDefault])).toEqual([
          ["A", false], ["B", false], ["C", false], ["D", false], ["E", false], ["F", true],
        ]);
      });
    });

    describe("the create's own refusals keep their words after the row", () => {
      it("a duplicate reads the list's sentence (PR 4)", async () => {
        await createReference("inspectionCode", { name: "HRC" });
        expect(await pasteReference("inspectionCode", "HRB\n\nHRC")).toEqual({
          created: 1, errors: [{ row: 3, message: "Row 3: An inspection code with that Code already exists." }],
        });
        await createReference("terms", { name: "Net 30" });
        expect(await pasteReference("terms", "Net 30\t30")).toEqual(refused(1, "Row 1: Terms with that Name already exist."));
      });
      it("a link name that matches nothing reads as today", async () => {
        expect(await pasteReference("inspectionCode", "HRC\tNo such scale"))
          .toEqual(refused(1, 'Row 1: Default scale "No such scale" does not exist'));
        expect(await pasteReference("paymentType", "Check\t9999"))
          .toEqual(refused(1, 'Row 1: GL account "9999" does not exist'));
      });
    });

    describe("rank: one line per row", () => {
      it("too many columns comes first, beside a blank Name", async () => {
        expect(await pasteReference("containerType", "\t-1\textra"))
          .toEqual(refused(1, "Row 1: too many columns: expected 2 (Name, Tare each (lb)) but got 3."));
      });
      it("Net days' whole-number sentence comes ahead of a blank Name", async () => {
        expect(await pasteReference("terms", "\tsoon"))
          .toEqual(refused(1, "Row 1: Net days must be a whole number of at least 0."));
      });
      it("Discount days' whole-number sentence comes ahead of a blank Name and a bad Discount %", async () => {
        expect(await pasteReference("terms", "\t30\tabc\t0"))
          .toEqual(refused(1, "Row 1: Discount days must be a whole number of at least 1."));
      });
      it("a blank Name beside a bad Tare each answers the Name", async () => {
        expect(await pasteReference("containerType", "\t-1")).toEqual(refused(1, "Row 1: Name is required."));
      });
      it("a blank Name beside a bad Discount % answers the Name", async () => {
        expect(await pasteReference("terms", "\t30\tabc\t10")).toEqual(refused(1, "Row 1: Name is required."));
      });
      it("a Name that is too long beside a Text that is too long answers the Name", async () => {
        expect(await pasteReference("specification", `${"S".repeat(101)}\t${"t".repeat(4001)}`))
          .toEqual(refused(1, "Row 1: Name must be at most 100 characters."));
      });
      it("a Text that is too long beside a bad Default answers the Text", async () => {
        expect(await pasteReference("endingStatement", `Standard\t${"t".repeat(4001)}\tmaybe`))
          .toEqual(refused(1, "Row 1: Text must be at most 4,000 characters."));
      });
      it("a bad Discount % beside a missing Discount days answers the Discount %", async () => {
        expect(await pasteReference("terms", "2/10\t30\t1.234"))
          .toEqual(refused(1, "Row 1, Discount %: use at most 2 digits after the point."));
      });
      // A changed order (the plan's "Settled before building"): the create resolves a link name
      // before it parses the row, so this row used to answer the scale. The cells are now read
      // before the create, so the first column answers.
      it("a blank Code beside a scale that does not exist answers the Code", async () => {
        expect(await pasteReference("inspectionCode", "\tNo such scale")).toEqual(refused(1, "Row 1: Code is required."));
      });
      it("a duplicate comes after the cells: a live name beside a bad Tare each answers the cell", async () => {
        await createReference("containerType", { name: "Bin" });
        expect(await pasteReference("containerType", "Bin\t-1")).toEqual(refused(1, "Row 1, Tare each (lb): cannot be negative."));
      });
    });

    it("a good row beside a refused one is still created, and each line names its own row", async () => {
      const result = await pasteReference("terms", [
        "Net 30\t30",              // 1: created
        "",                        // 2: blank, counted
        "\t45",                    // 3: blank Name
        "2/10\t30\t2",             // 4: the pair
        "1/15\t30\t1.234\t15",     // 5: Discount %
        "Net 60\t60\t1\t20",       // 6: created
        "Late\tnever",             // 7: Net days
      ].join("\n"));
      expect(result).toEqual({
        created: 2,
        errors: [
          { row: 3, message: "Row 3: Name is required." },
          { row: 4, message: "Row 4: an early-pay discount needs both Discount % and Discount days." },
          { row: 5, message: "Row 5, Discount %: use at most 2 digits after the point." },
          { row: 7, message: "Row 7: Net days must be a whole number of at least 0." },
        ],
      });
      expect(await names("terms")).toEqual(["Net 30", "Net 60"]);
    });

    // The pure rule the service asks, cell by cell.
    describe("pastedReferenceRefusal", () => {
      it("answers null for a row every cell of which fits", () => {
        expect(pastedReferenceRefusal("material", { name: "4140" })).toBeNull();
        expect(pastedReferenceRefusal("glAccount", { name: "4010", description: "" })).toBeNull();
        expect(pastedReferenceRefusal("containerType", { name: "Bin", tareEach: "" })).toBeNull();
        expect(pastedReferenceRefusal("terms", { name: "Net 30", netDays: "30", discountPercent: "", discountDays: "" })).toBeNull();
        expect(pastedReferenceRefusal("terms", { name: "2/10", netDays: "30", discountPercent: "2", discountDays: "10" })).toBeNull();
        expect(pastedReferenceRefusal("endingStatement", { name: "A", text: "", isDefault: "" })).toBeNull();
        expect(pastedReferenceRefusal("inspectionCode", { name: "HRC", defaultScaleName: "anything at all" })).toBeNull();
      });
      it("tags a text cell a sentence and a decimal cell a cell that names itself", () => {
        expect(pastedReferenceRefusal("glAccount", { name: "", description: "" }))
          .toEqual({ kind: "sentence", text: "Account number is required." });
        expect(pastedReferenceRefusal("containerType", { name: "Bin", tareEach: "-1" }))
          .toEqual({ kind: "cell", text: "Tare each (lb): cannot be negative." });
        expect(pastedReferenceRefusal("terms", { name: "2/10", netDays: "30", discountPercent: "abc", discountDays: "" }))
          .toEqual({ kind: "cell", text: `Discount %: ${NOT_A_FIGURE}` });
        expect(pastedReferenceRefusal("terms", { name: "2/10", netDays: "30", discountPercent: "2", discountDays: "" }))
          .toEqual({ kind: "sentence", text: "an early-pay discount needs both Discount % and Discount days." });
        expect(pastedReferenceRefusal("endingStatement", { name: "A", text: "", isDefault: "maybe" }))
          .toEqual({ kind: "sentence", text: "Default must be TRUE or FALSE." });
      });
      it("reads a missing cell as blank", () => {
        expect(pastedReferenceRefusal("containerType", { name: "Bin" })).toBeNull();
        expect(pastedReferenceRefusal("containerType", {})).toEqual({ kind: "sentence", text: "Name is required." });
      });
    });

    describe("pastedBooleanValue", () => {
      it.each<[string, boolean | null]>([
        ["TRUE", true], ["true", true], ["True", true], [" tRuE ", true],
        ["FALSE", false], ["false", false], ["False", false],
        ["", null], ["yes", null], ["1", null], ["0", null], ["truee", null],
      ])("%j", (cell, value) => {
        expect(pastedBooleanValue(cell)).toBe(value);
      });
    });
  });
});
