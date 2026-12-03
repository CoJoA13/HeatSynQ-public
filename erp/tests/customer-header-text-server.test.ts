// Ruling 17, PR 7b, Task 1: the customer page now refuses a Customer code, Customer name, Phone,
// Standing note, Default PO or Invoice folder past its limit before anything is sent
// (tests/customer-header-held-boxes.test.ts). That check is true of the server only while
// `updateCustomer`'s schema holds the same limit and measures the same way, so each bound is run
// here: a text exactly at the limit is stored, one character over is refused by zod for that one
// reason, and each is measured as its box says (trimmed where the schema trims, as sent
// otherwise). The figures are spelled out, so a limit moved in the leaf the schema reads reds a
// case.
//
// The Invoice folder is checked through the office share after the schema has read it, and no
// share is set up here (tests/helpers/setup.ts unsets both deploy values). So a folder at the
// limit is shown to have PASSED the schema by the refusal that answers instead, the share's own;
// one character more never reaches the share.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma, truncateAll } from "./helpers/db";
import { refusedTooBig } from "./helpers/zod-too-big";
import { createCustomer, getCustomer, updateCustomer } from "@/server/customers";
import { HttpError } from "@/server/errors";
import { CUSTOMER_HEADER_TEXTS, PASTED_ORDER_NOTES, type CustomerHeaderText } from "@/lib/customer-boxes";
import { SHARE_NOT_SET_UP } from "@/lib/customer-folder-words";
import { normalizeInvoiceFolder } from "@/lib/invoice-folder-entry";
import { textRefusal } from "@/lib/text-entry";

const customer = async (): Promise<string> => (await createCustomer({ code: "ACME", name: "Acme Foundry" })).id;
const x = (n: number) => "x".repeat(n);

/** The seven boxes the schema alone judges. `trims` is whether the schema trims before it measures. */
const BOUNDS: { field: Exclude<CustomerHeaderText, "invoiceFolder">; max: number; trims: boolean }[] = [
  { field: "code", max: 30, trims: true },
  { field: "name", max: 200, trims: true },
  { field: "phone", max: 50, trims: true },
  { field: "orderNotes", max: 4000, trims: false },
  { field: "shippingNotes", max: 4000, trims: false },
  { field: "invoiceNotes", max: 4000, trims: false },
  { field: "defaultPo", max: 200, trims: false },
];

describe("updateCustomer holds each header text to the limit its box states", () => {
  beforeEach(async () => { await truncateAll(); });

  it.each(BOUNDS)("$field: $max characters are stored, and one more is refused", async ({ field, max, trims }) => {
    const { box } = CUSTOMER_HEADER_TEXTS[field];
    expect(box.max).toBe(max);
    expect(box.trim === true).toBe(trims);
    const id = await customer();
    const atLimit = x(max);
    await updateCustomer(id, { [field]: atLimit });
    expect((await getCustomer(id))[field]).toBe(atLimit);
    // The page's check agrees at both edges.
    expect(textRefusal(atLimit, box)).toBeNull();
    expect(textRefusal(`${atLimit}x`, box)).not.toBeNull();
    await refusedTooBig(() => updateCustomer(id, { [field]: `${atLimit}x` }), [field], max);
    const row = await prisma.customer.findUniqueOrThrow({ where: { id } });
    expect(row[field]).toBe(atLimit);
  });

  it.each(BOUNDS.filter((b) => b.trims))("$field is measured trimmed: spaces around a text at the limit are not counted, on the server as on the page", async ({ field, max }) => {
    const { box } = CUSTOMER_HEADER_TEXTS[field];
    const id = await customer();
    const padded = `  ${x(max)}  `;
    expect(textRefusal(padded, box)).toBeNull();
    await updateCustomer(id, { [field]: padded });
    expect((await getCustomer(id))[field]).toBe(x(max));
    expect(textRefusal(` ${x(max + 1)} `, box)).not.toBeNull();
    await refusedTooBig(() => updateCustomer(id, { [field]: ` ${x(max + 1)} ` }), [field], max);
  });

  it.each(BOUNDS.filter((b) => !b.trims))("$field is measured as sent: a trailing space counts, on the server as on the page", async ({ field, max }) => {
    const { box } = CUSTOMER_HEADER_TEXTS[field];
    const id = await customer();
    const padded = `${x(max)} `;
    expect(textRefusal(padded, box)).not.toBeNull();
    await refusedTooBig(() => updateCustomer(id, { [field]: padded }), [field], max);
    // And spaces inside the limit are stored as sent, untrimmed.
    const spaced = ` ${x(max - 2)} `;
    await updateCustomer(id, { [field]: spaced });
    expect((await getCustomer(id))[field]).toBe(spaced);
  });

  it("the three Standing notes share one limit, and At order entry's is the pasted Order notes column's", () => {
    expect(CUSTOMER_HEADER_TEXTS.orderNotes.box.max).toBe(PASTED_ORDER_NOTES.max);
    expect(PASTED_ORDER_NOTES.max).toBe(4000);
  });

  describe("the Invoice folder: 1,000 characters of what is sent", () => {
    const { box } = CUSTOMER_HEADER_TEXTS.invoiceFolder;
    /** A folder path of exactly `n` characters that normalising leaves as it is. */
    const folder = (n: number) => `Z:\\${x(n - 3)}`;

    it("a folder at the limit passes the schema (the share's check is what answers), and one character more is the schema's refusal", async () => {
      expect(box).toEqual({ label: "Invoice folder", max: 1000 });
      const id = await customer();
      const atLimit = folder(1000);
      expect(atLimit).toHaveLength(1000);
      expect(normalizeInvoiceFolder(atLimit)).toBe(atLimit);
      expect(textRefusal(atLimit, box)).toBeNull();
      const answered = await updateCustomer(id, { invoiceFolder: atLimit }).then(() => null, (e: unknown) => e);
      expect(answered).toBeInstanceOf(HttpError);
      expect(answered).toMatchObject({ status: 400, message: SHARE_NOT_SET_UP });
      expect(textRefusal(folder(1001), box)).not.toBeNull();
      await refusedTooBig(() => updateCustomer(id, { invoiceFolder: folder(1001) }), ["invoiceFolder"], 1000);
      expect((await getCustomer(id)).invoiceFolder).toBe("");
    });

    it("is measured as sent, before the share's check normalises it: the page sends it normalised, so the page measures it normalised", async () => {
      const id = await customer();
      // 1,002 characters as pasted, 1,000 once its quotes are gone.
      const quoted = `"${folder(1000)}"`;
      expect(normalizeInvoiceFolder(quoted)).toHaveLength(1000);
      // Sent as pasted (no page does this), the schema counts the quotes.
      await refusedTooBig(() => updateCustomer(id, { invoiceFolder: quoted }), ["invoiceFolder"], 1000);
      // Sent as the page sends it, the schema passes it.
      const answered = await updateCustomer(id, { invoiceFolder: normalizeInvoiceFolder(quoted) }).then(() => null, (e: unknown) => e);
      expect(answered).toMatchObject({ status: 400, message: SHARE_NOT_SET_UP });
    });
  });

  it("the schema reads the limits from the boxes and states none of them", () => {
    const text = readFileSync(fileURLToPath(new URL("../src/server/customers.ts", import.meta.url)), "utf8");
    expect(text).toContain("code: z.string().trim().min(1).max(CUSTOMER_CODE.max),");
    expect(text).toContain("name: z.string().trim().min(1).max(CUSTOMER_NAME.max),");
    expect(text).toContain("phone: z.string().trim().max(CUSTOMER_PHONE.max).optional(),");
    expect(text).toContain("defaultPo: z.string().max(CUSTOMER_DEFAULT_PO.max).optional(),");
    expect(text).toContain("orderNotes: z.string().max(PASTED_ORDER_NOTES.max).optional(),");
    expect(text).toContain("shippingNotes: z.string().max(STANDING_SHIPPING_NOTES.max).optional(),");
    expect(text).toContain("invoiceNotes: z.string().max(STANDING_INVOICE_NOTES.max).optional(),");
    expect(text).toContain("invoiceFolder: z.string().max(CUSTOMER_INVOICE_FOLDER.max).optional(),");
    expect(text).not.toMatch(/(?:code|name|phone|defaultPo|orderNotes|shippingNotes|invoiceNotes|invoiceFolder): z\.string\(\)(?:\.trim\(\))?(?:\.min\(1\))?\.max\(\d/);
  });
});
