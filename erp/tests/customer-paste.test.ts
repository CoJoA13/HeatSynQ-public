import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, expect, beforeEach } from "vitest";
import { truncateAll } from "./helpers/db";
import { signInWith } from "./helpers/auth";
import { readXlsx } from "./helpers/xlsx";
import { createCustomer, updateCustomer, listCustomers, pasteCustomers } from "@/server/customers";
import { GET as exportRoute } from "@/app/api/customers/export/route";
import { POST as pasteRoute } from "@/app/api/customers/paste/route";
import { CUSTOMER_DEFAULT_PO, PASTED_ORDER_NOTES, pastedCustomerRefusal } from "@/lib/customer-boxes";
import { readableMessage } from "@/server/error-message";

const noParams = { params: Promise.resolve({}) };

describe("customer paste", () => {
  beforeEach(async () => await truncateAll());

  it("creates every valid row and reports failures by 1-based line", async () => {
    await createCustomer({ code: "ACME", name: "Acme" });
    const result = await pasteCustomers("ACME\tDup Co\nBETA\tBeta Castings\n\n\tNo code");
    expect(result.created).toBe(1);
    expect(result.errors.map((e) => e.row)).toEqual([1, 4]);
    expect(result.errors).toEqual([
      // A duplicate code is the create's own refusal: today's words after the row.
      { row: 1, message: "Row 1: A customer with that code already exists" },
      { row: 4, message: "Row 4: Code is required." },
    ]);
    expect((await listCustomers()).map((c) => c.code)).toEqual(["ACME", "BETA"]);
  });

  it("handles Excel quoting the same way reference paste does", async () => {
    const r = await pasteCustomers('ACME\t"Acme ""Heat Treat"" Inc"\t\t"line one\nline two"');
    expect(r.errors).toEqual([]);
    const [c] = await listCustomers();
    expect(c.name).toBe('Acme "Heat Treat" Inc');
    expect(c.orderNotes).toBe("line one\nline two");
  });

  it("tolerates a trailing tab but rejects genuine extra columns", async () => {
    expect((await pasteCustomers("ACME\tAcme\t\t\t")).errors).toEqual([]);
    await truncateAll();
    const r = await pasteCustomers("BETA\tBeta\t\t\tEXTRA");
    expect(r.created).toBe(0);
    expect(r.errors).toEqual([
      { row: 1, message: "Row 1: too many columns: expected 4 (Code, Name, Default PO, Order notes) but got 5." },
    ]);
  });

  // Ruling 17, PR 5 (WORDING-TABLE.md T-54 to T-60): each line as the server writes it, whole. The
  // sentences are the table's, copied here as literals.
  describe("a refused row's line (ruling 17, T-54 to T-60)", () => {
    const row = (...cells: string[]) => cells.join("\t");
    it.each([
      ["T-54: a blank Code", row("", "Acme"), "Row 1: Code is required."],
      ["T-55: a blank Name", row("ACME", ""), "Row 1: Name is required."],
      ["T-55: a row of one cell has no Name", "ACME", "Row 1: Name is required."],
      ["T-56: a Code of 31 characters", row("C".repeat(31), "Acme"), "Row 1: Code must be at most 30 characters."],
      ["T-57: a Name of 201 characters", row("ACME", "N".repeat(201)), "Row 1: Name must be at most 200 characters."],
      ["T-58: a Default PO of 201 characters", row("ACME", "Acme", "P".repeat(201)), "Row 1: Default PO must be at most 200 characters."],
      ["T-59: Order notes of 4,001 characters", row("ACME", "Acme", "", "O".repeat(4001)), "Row 1: Order notes must be at most 4,000 characters."],
      ["T-60: a fifth cell", row("ACME", "Acme", "", "", "EXTRA"),
        "Row 1: too many columns: expected 4 (Code, Name, Default PO, Order notes) but got 5."],
      ["T-60: a seventh cell", row("ACME", "Acme", "", "", "", "", "EXTRA"),
        "Row 1: too many columns: expected 4 (Code, Name, Default PO, Order notes) but got 7."],
    ])("%s", async (_name, text, line) => {
      expect(await pasteCustomers(text)).toEqual({ created: 0, errors: [{ row: 1, message: line }] });
      expect(await listCustomers()).toEqual([]);
    });

    it("the two boxes the paste adds are the schema's own limits", async () => {
      expect(CUSTOMER_DEFAULT_PO).toEqual({ label: "Default PO", max: 200 });
      expect(PASTED_ORDER_NOTES).toEqual({ label: "Order notes", max: 4000 });
      const schema = readFileSync(fileURLToPath(new URL("../src/server/customers.ts", import.meta.url)), "utf8");
      expect(schema).toContain("defaultPo: z.string().max(CUSTOMER_DEFAULT_PO.max).optional(),");
      expect(schema).toContain("orderNotes: z.string().max(PASTED_ORDER_NOTES.max).optional(),");
      // A create that bypasses the paste is refused at the same lengths, in the schema's own words.
      const refusal = (input: Record<string, unknown>) => createCustomer(input).then(() => null, readableMessage);
      expect(await refusal({ code: "A", name: "A", defaultPo: "P".repeat(201) }))
        .toBe("defaultPo: Too big: expected string to have <=200 characters");
      expect(await refusal({ code: "B", name: "B", orderNotes: "O".repeat(4001) }))
        .toBe("orderNotes: Too big: expected string to have <=4000 characters");
      expect(await refusal({ code: "C", name: "C", defaultPo: "P".repeat(200), orderNotes: "O".repeat(4000) })).toBeNull();
    });

    it("the row's rule answers one sentence: the first refused cell in column order, or null", () => {
      expect(pastedCustomerRefusal({ code: "ACME", name: "Acme", defaultPo: "", orderNotes: "" })).toBeNull();
      expect(pastedCustomerRefusal({ code: "", name: "", defaultPo: "P".repeat(201), orderNotes: "O".repeat(4001) }))
        .toBe("Code is required.");
      expect(pastedCustomerRefusal({ code: "ACME", name: "Acme", defaultPo: "P".repeat(201), orderNotes: "O".repeat(4001) }))
        .toBe("Default PO must be at most 200 characters.");
      expect(pastedCustomerRefusal({ code: "ACME", name: "Acme", defaultPo: "", orderNotes: "O".repeat(4001) }))
        .toBe("Order notes must be at most 4,000 characters.");
    });

    it("each cell at its limit is created", async () => {
      const text = row("C".repeat(30), "N".repeat(200), "P".repeat(200), "O".repeat(4000));
      expect(await pasteCustomers(text)).toEqual({ created: 1, errors: [] });
    });

    it("a row with two refused cells answers the first column's, one line", async () => {
      const result = await pasteCustomers([
        row("", "N".repeat(201)),                               // Code before Name
        row("C".repeat(31), ""),                                // Code's length before Name's blank
        row("ACME", "", "P".repeat(201)),                       // Name before Default PO
        row("BETA", "Beta", "P".repeat(201), "O".repeat(4001)), // Default PO before Order notes
      ].join("\n"));
      expect(result).toEqual({
        created: 0,
        errors: [
          { row: 1, message: "Row 1: Code is required." },
          { row: 2, message: "Row 2: Code must be at most 30 characters." },
          { row: 3, message: "Row 3: Name is required." },
          { row: 4, message: "Row 4: Default PO must be at most 200 characters." },
        ],
      });
    });

    it("a good row beside a refused one is still created, and the row number counts every line", async () => {
      const result = await pasteCustomers([
        row("ACME", "Acme"), "", row("BETA", "N".repeat(201)), row("GAMMA", "Gamma", "PO-7", "Call ahead"),
      ].join("\n"));
      expect(result).toEqual({ created: 2, errors: [{ row: 3, message: "Row 3: Name must be at most 200 characters." }] });
      expect((await listCustomers()).map((c) => [c.code, c.defaultPo, c.orderNotes]))
        .toEqual([["ACME", "", ""], ["GAMMA", "PO-7", "Call ahead"]]);
    });

    it("a duplicate code, the create's own refusal, reads today's sentence after its row", async () => {
      await createCustomer({ code: "ACME", name: "Acme" });
      expect(await pasteCustomers(`BETA\tBeta\nACME\tDup Co`)).toEqual({
        created: 1, errors: [{ row: 2, message: "Row 2: A customer with that code already exists" }],
      });
    });

    it("a quoted cell left open shows its row once, its words unchanged", async () => {
      expect(await pasteCustomers('ACME\tAcme\nBETA\t"unterminated')).toEqual({
        created: 1, errors: [{ row: 2, message: "Row 2: unterminated quoted cell" }],
      });
      await truncateAll();
      expect(await pasteCustomers('ACME\t"Acme"x')).toEqual({
        created: 0, errors: [{ row: 1, message: "Row 1: malformed quoted cell" }],
      });
    });
  });

  // T-61 (point 8): the paste box has no name, so the route's refusal names the paste. It used to
  // be zod's `text: Too big: expected string to have <=200000 characters`.
  describe("the paste box's limit on the route (T-61)", () => {
    const post = (cookie: string, text: string) => pasteRoute(new Request("http://t/api/customers/paste", {
      method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ text }),
    }), noParams);
    it("refuses 200,001 characters in the approved sentence and creates nothing", async () => {
      const cookie = await signInWith(["customers.create"]);
      const res = await post(cookie, `ACME\tAcme\n${" ".repeat(200_001 - 10)}`);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "The paste is too long. Use at most 200,000 characters." });
      expect(await listCustomers()).toEqual([]);
    });
    it("takes exactly 200,000 characters", async () => {
      const cookie = await signInWith(["customers.create"]);
      const res = await post(cookie, `ACME\tAcme\n${" ".repeat(200_000 - 10)}`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ created: 1, errors: [] });
    });
  });

  it("exports a real workbook whose header matches the paste columns", async () => {
    const cookie = await signInWith(["customers.view"]);
    await createCustomer({ code: "ACME", name: "Acme Foundry" });
    const res = await exportRoute(new Request("http://t/api/customers/export", { headers: { cookie } }), noParams);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(/Customers\.xlsx/);

    const sheet = await readXlsx(res, "Customers");
    expect(sheet.row(1)).toEqual([
      "Code", "Name", "Default PO", "Order notes", "Request days override", "Active",
    ]);
    expect(sheet.cell(2, 1)).toBe("ACME");
  });

  it("a filtered export honours search and includeInactive rather than exporting everything", async () => {
    const cookie = await signInWith(["customers.view"]);
    await createCustomer({ code: "ACME", name: "Acme Foundry" });
    const { id: betaId } = await createCustomer({ code: "BETA", name: "Beta Castings" });
    await createCustomer({ code: "GAMMA", name: "Gamma Inactive" });
    // Make BETA inactive so it's excluded by default, and GAMMA excluded by the search term.
    await updateCustomer(betaId, { active: false });

    const res = await exportRoute(
      new Request("http://t/api/customers/export?search=Acme", { headers: { cookie } }), noParams,
    );
    expect(res.status).toBe(200);
    const sheet = await readXlsx(res, "Customers");
    expect(sheet.column(1).slice(1)).toEqual(["ACME"]);

    // includeInactive=1 with no search should bring BETA back, still excluding nothing else.
    const resAll = await exportRoute(
      new Request("http://t/api/customers/export?includeInactive=1", { headers: { cookie } }), noParams,
    );
    const sheetAll = await readXlsx(resAll, "Customers");
    expect(sheetAll.column(1).slice(1).sort()).toEqual(["ACME", "BETA", "GAMMA"]);
  });

  it("401s and 403s on both routes", async () => {
    expect((await exportRoute(new Request("http://t/api/customers/export"), noParams)).status).toBe(401);
    const viewer = await signInWith(["customers.view"]);
    const denied = await pasteRoute(new Request("http://t/api/customers/paste", {
      method: "POST", headers: { cookie: viewer, "content-type": "application/json" },
      body: JSON.stringify({ text: "ACME\tAcme" }),
    }), noParams);
    expect(denied.status).toBe(403);
  });
});
