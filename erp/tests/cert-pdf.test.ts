import { describe, it, expect, beforeEach, vi } from "vitest";
import { prisma, truncateAll, seedOrderGatePrereqs } from "./helpers/db";
import { expiredAtQuery } from "./helpers/expired-transaction";
import { signInWith } from "./helpers/auth";
import { runWithContext } from "@/server/context";
import { createOrder, voidOrder, removeLine, addLine, type OrderDetail } from "@/server/orders";
import {
  createCert, printCert, readCertPdfData, certPrintSettings, voidCert, updateCert, listCerts, type CertDetail,
} from "@/server/certs";
import { optionsFor } from "@/app/admin/templates/[id]/edit/PreviewPane";
import { replaceReadings } from "@/server/cert-results";
import { readAudit } from "@/server/audit";
import { changedFields } from "@/lib/audit-diff";
import { createShipper, printShippingTickets, reverseShipper } from "@/server/shippers";
import { buildCertDefinition, type CertPdfData } from "@/server/pdf/cert";
import * as pdfRenderer from "@/server/pdf/render";
import { cellTexts, tableHeaded } from "./helpers/definition-text";
import { getDocument, listDocumentsForShipper, VOIDED_PRINT } from "@/server/documents";
import type { Customer, User } from "../prisma/generated/prisma/client";

import { POST as certPrintRoute } from "@/app/api/certs/[id]/print/route";
import { POST as shipperPrintRoute } from "@/app/api/shippers/[id]/print/route";

const asSystem = <T>(fn: () => Promise<T>) =>
  runWithContext({ actor: { id: null, name: "test" }, user: null }, fn);

const withParams = (p: Record<string, string>) => ({ params: Promise.resolve(p) });
const postReq = (url: string, cookie?: string) =>
  new Request(url, { method: "POST", headers: cookie ? { cookie } : {} });

/** Every `text` string anywhere in a document definition, flattened — see bol.test.ts's copy for
 *  why content pins live on the definition (pdfkit writes TTF-subset glyph ids, so rendered bytes
 *  carry no character text to grep; the rendered PDF is pinned structurally instead). */
function allText(node: unknown, out: string[] = []): string[] {
  if (node === null || node === undefined) return out;
  if (typeof node === "string" || typeof node === "number") { out.push(String(node)); return out; }
  if (Array.isArray(node)) { for (const n of node) allText(n, out); return out; }
  if (typeof node === "object") {
    for (const value of Object.values(node as Record<string, unknown>)) allText(value, out);
  }
  return out;
}

// A real 1×1 PNG — pdfkit parses embedded images at render time, so the fixture must be genuine.
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64");

// -------------------------------------------------------------------------------------------
// Fixtures.
// -------------------------------------------------------------------------------------------

let customerSeq = 0;
async function makeCustomer(): Promise<Customer> {
  customerSeq += 1;
  return prisma.customer.create({
    data: { code: `CRT${customerSeq}`, name: `Cert Customer ${customerSeq}` },
  });
}

async function makeBillTo(customerId: string) {
  return prisma.customerAddress.create({
    data: {
      customerId, kind: "BILL_TO", name: "Accounts payable", street: "300 Example Way",
      city: "Exampleton", state: "ZZ", zip: "00122", isDefault: true,
    },
  });
}

async function makeShipTo(customerId: string) {
  return prisma.customerAddress.create({
    data: {
      customerId, kind: "SHIP_TO", name: "Demo Components Corporation", street: "300 Example Way",
      city: "Exampleton", state: "ZZ", zip: "00122", isDefault: true,
    },
  });
}

let partSeq = 0;
/** A part with a material and one inspection requirement (min/max on an HRC scale). */
async function makeInspectedPart(customerId: string, opts: {
  min?: string | null; max?: string | null;
  certRequired?: boolean; certScope?: "ORDER" | "LOAD" | "SHIPMENT";
} = {}) {
  partSeq += 1;
  // Registry names are live-unique (partial @@unique) — suffixed so two parts can coexist in one test.
  const material = await prisma.material.create({ data: { name: `carbon steel ${partSeq}` } });
  const scale = await prisma.inspectionScale.create({ data: { name: `HRC${partSeq}` } });
  const code = await prisma.inspectionCode.create({
    data: { name: `Hardened per customer drawing (${partSeq})`, defaultScaleId: scale.id },
  });
  const part = await prisma.part.create({
    data: {
      customerId, partNumber: `DEMO01-HT-${partSeq}`, name: "Link Plate, Conveyor",
      description: "D-001", eachWeight: "18.5000", materialId: material.id,
      ...(opts.certRequired !== undefined ? { certRequired: opts.certRequired } : {}),
      ...(opts.certScope !== undefined ? { certScope: opts.certScope } : {}),
    },
  });
  await prisma.partInspection.create({
    data: {
      partId: part.id, inspectionCodeId: code.id, scaleId: scale.id,
      min: opts.min === undefined ? "40.0000" : opts.min,
      max: opts.max === undefined ? "45.0000" : opts.max,
      sampleQty: "9", location: "flange OD", sort: 1,
    },
  });
  const stepCode = await prisma.processStepCode.create({ data: { code: `CP-${partSeq}`, name: "Austenitize" } });
  const rev = await prisma.partProcessRevision.create({ data: { partId: part.id, revisionNumber: 1 } });
  await prisma.partProcessStep.create({
    data: { revisionId: rev.id, position: 1, codeId: stepCode.id, instruction: "Austenitize at 1650F." },
  });
  return part;
}

let userSeq = 0;
async function makeSigner(signature: "png" | "bmp" | null): Promise<User> {
  userSeq += 1;
  return prisma.user.create({
    data: {
      username: `quality${userSeq}`, displayName: "Quality Signer", passwordHash: "x",
      ...(signature === "png" ? { signatureImage: TINY_PNG, signatureMimeType: "image/png" } : {}),
      ...(signature === "bmp" ? { signatureImage: TINY_PNG, signatureMimeType: "image/bmp" } : {}),
    },
  });
}

async function certWithReadings(opts: {
  min?: number | null; max?: number | null; readings?: number[];
  internalNotes?: string; freeform?: string; signature?: "png" | "bmp" | null;
} = {}): Promise<{ cert: CertDetail; user: User; order: OrderDetail; customer: Customer }> {
  const customer = await makeCustomer();
  await makeBillTo(customer.id);
  const part = await makeInspectedPart(customer.id, {
    min: opts.min === null ? null : (opts.min ?? 40).toFixed(4),
    max: opts.max === null ? null : (opts.max ?? 45).toFixed(4),
  });
  const { order } = await asSystem(() => createOrder({
    customerId: customer.id, poNumber: "DEMO-PO-60418",
    lines: [{ partId: part.id, qty: 236, weight: "4366.00" }],
  }));
  let cert = await asSystem(() => createCert({ orderId: order.id, scope: "ORDER" }));
  if (opts.readings !== undefined) {
    cert = await asSystem(() => replaceReadings(cert.id, {
      requirements: [{ id: cert.requirements[0].id, readings: opts.readings!.map((value) => ({ value })) }],
    }, { afterPrint: false }));
  }
  if (opts.internalNotes !== undefined || opts.freeform !== undefined) {
    cert = await asSystem(() => updateCert(cert.id, {
      ...(opts.internalNotes !== undefined ? { internalNotes: opts.internalNotes } : {}),
      ...(opts.freeform !== undefined ? { freeform: opts.freeform } : {}),
    }));
  }
  const user = await makeSigner(opts.signature === undefined ? "png" : opts.signature);
  return { cert, user, order, customer };
}

/** A hand-built CertPdfData for the pure-builder assertions. */
function sampleCert(overrides: Partial<CertPdfData> = {}): CertPdfData {
  return {
    company: { name: "Example Heat Treating - Midland, LLC", address: "100 Example Way  Exampleton  ZZ  00112", phone: "202-555-0100" },
    orderLabel: "58217-3",
    printDate: "2026-08-07",
    entryDate: "2026-07-23",
    to: { attn: "", name: "Demo Components Corporation", street: "300 Example Way", city: "Exampleton", state: "ZZ", zip: "00122" },
    poNumber: "DEMO-PO-60418",
    packingListNo: 61744,
    material: "carbon steel",
    parts: [{ qty: 236, partNumber: "DEMO01-HT", partName: "Link Plate, Conveyor", partDescription: "D-001", pounds: 4366 }],
    statement: "We certify that the parts listed were processed to our quality manual and the customer's purchase order:",
    requirements: [{
      lineIdentity: "line-1", linePosition: 1, partNumber: "DEMO01-HT", partName: "Link Plate, Conveyor",
      specification: "Hardened per customer drawing", scale: "HRC",
      readings: [30.4, 31.2, 29.6, 30.8, 31.5, 29.9, 30.2, 31.0, 29.8],
    }],
    serialBlocks: [{ partNumber: "DEMO01-HT", serials: [{ serial: "SN-0001", description: "Heat A1" }] }],
    freeform: "FREEFORM BLOCK UNDER TEST",
    signer: { name: "Alex Example", title: "", company: "Example Heat Treating - Midland, LLC", signatureDataUri: `data:image/png;base64,${TINY_PNG.toString("base64")}` },
    ...overrides,
  };
}

// -------------------------------------------------------------------------------------------
// The builder — pure, plain-JSON, and it says what the sample says (and nothing more, §3.21).
// -------------------------------------------------------------------------------------------

describe("buildCertDefinition", () => {
  it("heads a part with no name by its number alone on a multi-part cert (#1147 item 3)", () => {
    const base = sampleCert();
    const [part] = base.parts; const [req] = base.requirements;
    const twoParts = (name: string) => sampleCert({
      parts: [part, { ...part, partNumber: "DEMO02-HT", partName: name }],
      requirements: [req, { ...req, lineIdentity: "line-2", linePosition: 2, partNumber: "DEMO02-HT", partName: name }],
    });
    const headings = (text: string[]) => text.filter((t) => t.startsWith("DEMO0"));
    expect(headings(allText(buildCertDefinition(twoParts(""))))).toContain("DEMO02-HT");
    expect(headings(allText(buildCertDefinition(twoParts(""))))).not.toContain("DEMO02-HT — ");
    expect(headings(allText(buildCertDefinition(twoParts("Bracket"))))).toContain("DEMO02-HT — Bracket");
  });

  it("returns a plain-JSON definition (the template-as-data contract, spec §10)", () => {
    const def = buildCertDefinition(sampleCert());
    expect(JSON.parse(JSON.stringify(def))).toEqual(def);
  });

  it("prints every block the sample carries", () => {
    const text = allText(buildCertDefinition(sampleCert())).join("\n");
    expect(text).toContain("Certification");
    expect(text).toContain("Example Heat Treating - Midland, LLC");
    expect(text).toContain("Order No.: 58217-3");
    expect(text).toContain("Date: 08/07/2026");
    expect(text).toContain("Entry Date: 07/23/2026");
    expect(text).toContain("To:");
    expect(text).toContain("Demo Components Corporation");
    expect(text).toContain("300 Example Way");
    expect(text).toContain("00122");
    expect(text).toContain("Purchase Order No.:");
    expect(text).toContain("DEMO-PO-60418");
    expect(text).toContain("Packing List No.:");
    expect(text).toContain("061744");                          // zero-padded, the ticket's own style
    expect(text).toContain("Material:");
    expect(text).toContain("carbon steel");
    expect(text).toContain("Quantity");
    expect(text).toContain("Part Number  /  Part Name  /  Part Description");
    // A whole cell, old wording or new: the weight column's heading.
    expect(allText(buildCertDefinition(sampleCert())).filter((t) => t === "Net weight" || t === "Pounds")).toEqual(["Net weight"]);
    expect(text).toContain("DEMO01-HT");
    expect(text).toContain("Link Plate, Conveyor");
    expect(text).toContain("D-001");
    expect(cellTexts(tableHeaded(buildCertDefinition(sampleCert()), "Net weight").body[1][2])).toEqual(["4,366 lb"]);
    expect(text).toContain("We certify that the parts listed");
    expect(text).toContain("Hardened per customer drawing to HRC:");   // spec + scale line
    expect(text).toContain("31.0");                            // readings as bare values (§3.21)
    expect(text).toContain("29.8");
    expect(text).toContain("SN-0001");
    expect(text).toContain("Heat A1");
    expect(text).toContain("FREEFORM BLOCK UNDER TEST");
    expect(text).toContain("Alex Example");
    expect(text).toContain("100 Example Way");         // footer: company address
    expect(text).toContain("Phone: 202-555-0100");
  });

  it("embeds the signature image above the typed block when one is on file", () => {
    const def = buildCertDefinition(sampleCert());
    expect(JSON.stringify(def)).toContain(`data:image/png;base64,${TINY_PNG.toString("base64")}`);
  });

  it("types the display name over the signature rule when no image is on file (§3.11)", () => {
    const def = buildCertDefinition(sampleCert({
      signer: { name: "Alex Example", title: "", company: "Example Heat Treating - Midland, LLC", signatureDataUri: null },
    }));
    expect(JSON.stringify(def)).not.toContain('"image"');
    // The name appears both over the rule and typed beneath it.
    const names = allText(def).filter((t) => t === "Alex Example");
    expect(names.length).toBeGreaterThanOrEqual(2);
  });

  it("prints the signer's title beneath the name when one exists, and omits the line when blank (Phase 6 ruling 14)", () => {
    // Blank title (the pre-Phase-6 state, and any user without one) — no title line, nothing
    // fabricated (CertSigner's own contract; this closes Phase 4 ping #4 the other way too).
    const blank = allText(buildCertDefinition(sampleCert())).join("\n");
    expect(blank).not.toContain("Quality Manager");

    const titled = allText(buildCertDefinition(sampleCert({
      signer: {
        name: "Alex Example", title: "Quality Manager",
        company: "Example Heat Treating - Midland, LLC", signatureDataUri: null,
      },
    }))).join("\n");
    expect(titled).toContain("Quality Manager");
  });

  it("blank packing list for a cert without a shipment, without dropping the field label", () => {
    const text = allText(buildCertDefinition(sampleCert({ packingListNo: null, orderLabel: "58217" }))).join("\n");
    expect(text).toContain("Order No.: 58217");
    expect(text).toContain("Packing List No.:");
    expect(text).not.toContain("061744");
  });
});

// -------------------------------------------------------------------------------------------
// The real data path — §3.21 asserted against the document built from a real cert.
// -------------------------------------------------------------------------------------------

describe("printCert", () => {
  beforeEach(async () => { await truncateAll(); await seedOrderGatePrereqs(); });

  it("prints readings but never min, max, scale column or pass/fail (§3.21)", async () => {
    const { cert, user } = await certWithReadings({ min: 40, max: 45, readings: [42.0, 31.0] });
    const { pdf } = await asSystem(() => printCert(cert.id, user.id));
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");

    // Content asserted on the exact definition the print renders from (bol.test.ts's allText note).
    const settings = await certPrintSettings();
    const signer = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const { data } = await readCertPdfData(prisma, cert.id, settings, signer, "2026-08-05");
    expect(data.to.attn).toBe("Accounts payable"); // R14 (#671): the bill-to row's name, stacked above the customer's
    expect(data.to.name).toBe(cert.customerName);
    const text = allText(buildCertDefinition(data)).join("\n");
    expect(text).toContain("42.0");
    expect(text).toContain("31.0");
    expect(text).not.toMatch(/\bPass\b|\bFail\b/);
    expect(text).not.toContain("Min");            // §3.21 — the sample carries no requirements table
    expect(text).not.toContain("Max");
    expect(text).not.toContain("Override");
    // The computed verdict (31.0 fails the 40–45 band) exists in the model, on screen only.
    const stored = await prisma.certReading.findMany({ where: { requirement: { certId: cert.id } } });
    expect(stored.some((r) => r.passed === false)).toBe(true);
  });

  it("never prints internal notes", async () => {
    const { cert, user } = await certWithReadings({ internalNotes: "SECRET-INTERNAL-STRING", freeform: "PUBLIC-FREEFORM" });
    await asSystem(() => printCert(cert.id, user.id));
    const settings = await certPrintSettings();
    const signer = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const { data } = await readCertPdfData(prisma, cert.id, settings, signer, "2026-08-05");
    const text = allText(buildCertDefinition(data)).join("\n");
    expect(text).not.toContain("SECRET-INTERNAL-STRING");
    expect(text).toContain("PUBLIC-FREEFORM");
    expect(JSON.stringify(data)).not.toContain("SECRET-INTERNAL-STRING");
  });

  it("prints the signer's User.title on the signature block (Phase 6 ruling 14 — Phase 4 ping #4)", async () => {
    const { cert, user } = await certWithReadings();
    await prisma.user.update({ where: { id: user.id }, data: { title: "Quality Manager" } });
    await asSystem(() => printCert(cert.id, user.id));   // the real print renders with the title
    const settings = await certPrintSettings();
    const signer = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const { data } = await readCertPdfData(prisma, cert.id, settings, signer, "2026-08-11");
    expect(data.signer.title).toBe("Quality Manager");
    expect(allText(buildCertDefinition(data)).join("\n")).toContain("Quality Manager");
  });

  it("falls back to the display name when the signer has no signature on file", async () => {
    const { cert, user } = await certWithReadings({ signature: null });
    await asSystem(() => printCert(cert.id, user.id));   // renders without an image, no error
    const settings = await certPrintSettings();
    const signer = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const { data } = await readCertPdfData(prisma, cert.id, settings, signer, "2026-08-05");
    expect(data.signer.signatureDataUri).toBeNull();
    expect(allText(buildCertDefinition(data)).join("\n")).toContain(user.displayName);
  });

  it("treats a non-embeddable (bmp) signature as no image rather than failing the render", async () => {
    const { cert, user } = await certWithReadings({ signature: "bmp" });
    const { pdf } = await asSystem(() => printCert(cert.id, user.id));
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const settings = await certPrintSettings();
    const signer = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const { data } = await readCertPdfData(prisma, cert.id, settings, signer, "2026-08-05");
    expect(data.signer.signatureDataUri).toBeNull();
  });

  it("sets printedAt on the first print only", async () => {
    const { cert, user } = await certWithReadings({});
    await asSystem(() => printCert(cert.id, user.id));
    const first = (await prisma.cert.findUniqueOrThrow({ where: { id: cert.id } })).printedAt;
    expect(first).not.toBeNull();
    await asSystem(() => printCert(cert.id, user.id));
    expect((await prisma.cert.findUniqueOrThrow({ where: { id: cert.id } })).printedAt).toEqual(first);
  });

  // The first-print stamp is a header scalar, so its audit pair is children-free (R5; R26, #711
  // step 5): one cert entry, its diff `printedAt` alone, no requirement tree on either side.
  it("audits the first-print printedAt stamp as a children-free pair", async () => {
    const { cert, user } = await certWithReadings({});
    const prior = (await readAudit("cert", cert.id)).length;
    await asSystem(() => printCert(cert.id, user.id));
    const entries = await readAudit("cert", cert.id);
    expect(entries).toHaveLength(prior + 1);
    const [entry] = entries;
    expect(changedFields(entry.before as Record<string, unknown>, entry.after as Record<string, unknown>)).toEqual(["printedAt"]);
    for (const side of [entry.before, entry.after]) expect(side).not.toHaveProperty("requirements");
  });

  it("archives kind CERT, reprints stored bytes exactly, audits metadata without the bytes", async () => {
    const { cert, user } = await certWithReadings({ readings: [42] });
    const printed = await asSystem(() => printCert(cert.id, user.id));
    const doc = await getDocument(printed.documentId);
    expect(doc.kind).toBe("CERT");
    expect(doc.certId).toBe(cert.id);
    expect(doc.orderId).toBeNull();
    expect(doc.shipperId).toBeNull();
    expect(Buffer.compare(doc.fileData, printed.pdf)).toBe(0);

    const entry = await prisma.auditLog.findFirst({ where: { entity: "storedDocument", entityId: printed.documentId } });
    expect(entry).not.toBeNull();
    expect(JSON.stringify(entry!.after)).not.toContain("fileData");
  });

  it("refuses to print a voided cert but keeps the stored one readable", async () => {
    const { cert, user } = await certWithReadings({});
    const printed = await asSystem(() => printCert(cert.id, user.id));
    await asSystem(() => voidCert(cert.id, "typed against the wrong order"));
    await expect(asSystem(() => printCert(cert.id, user.id))).rejects.toThrow(VOIDED_PRINT);
    expect((await getDocument(printed.documentId)).fileData.length).toBeGreaterThan(0);
  });

  it("keeps a removed line's frozen identity on the parts table (round-5 finding)", async () => {
    const customer = await makeCustomer();
    await makeBillTo(customer.id);
    const lead = await makeInspectedPart(customer.id);
    const rider = await makeInspectedPart(customer.id);
    const { order } = await asSystem(() => createOrder({
      customerId: customer.id, poNumber: "DEMO-PO-60418",
      lines: [{ partId: lead.id, qty: 10, weight: "215.00" }, { partId: rider.id, qty: 5, weight: "107.50" }],
    }));
    const cert = await asSystem(() => createCert({ orderId: order.id, scope: "ORDER" }));
    await asSystem(() => removeLine(order.id, order.lines[1].id)); // unshipped rider — removable

    // The cert stays live with the rider's frozen requirements — the archived paper must still
    // NAME the part those readings belong to, not print orphaned values under a shrunken table.
    const settings = await certPrintSettings();
    const signer = await makeSigner("png");
    const { data } = await readCertPdfData(prisma, cert.id, settings, signer, "2026-08-06");
    const row = data.parts.find((p) => p.partNumber === rider.partNumber);
    expect(row).toBeTruthy();
    expect(row!.partName).toBe(rider.name);
    expect(row!.qty).toBeNull();    // honest blanks — the live line (and its qty) is gone
    expect(row!.pounds).toBeNull();
  });

  it("prints frozen part identity on the parts table and serial blocks after a post-seed rename", async () => {
    const { cert, order, user } = await certWithReadings({});
    const line = await prisma.orderLine.findFirstOrThrow({ where: { orderId: order.id } });
    await prisma.orderSerial.create({
      data: { orderId: order.id, lineId: line.id, position: 1, serial: "SN-FRZ" },
    });
    await prisma.part.update({
      where: { id: line.partId }, data: { partNumber: "RENAMED-77", name: "Renamed Part" },
    });

    const settings = await certPrintSettings();
    const signer = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const { data } = await readCertPdfData(prisma, cert.id, settings, signer, "2026-08-06");
    // The requirement headings already print frozen identity — the parts table and serial block
    // must agree with them on the same permanent sheet (round-6 finding).
    expect(data.parts[0].partNumber).not.toBe("RENAMED-77");
    expect(data.serialBlocks.find((b) => b.serials.some((sr) => sr.serial === "SN-FRZ"))!.partNumber)
      .not.toBe("RENAMED-77");
  });

  it("keeps released parts at their frozen positions among surviving lines", async () => {
    const customer = await makeCustomer();
    await makeBillTo(customer.id);
    const lead = await makeInspectedPart(customer.id);
    const riderA = await makeInspectedPart(customer.id);
    const riderB = await makeInspectedPart(customer.id);
    const { order } = await asSystem(() => createOrder({
      customerId: customer.id, poNumber: "DEMO-PO-60418",
      lines: [
        { partId: lead.id, qty: 10, weight: "215.00" },
        { partId: riderA.id, qty: 5, weight: "107.50" },
        { partId: riderB.id, qty: 2, weight: "43.00" },
      ],
    }));
    const cert = await asSystem(() => createCert({ orderId: order.id, scope: "ORDER" }));
    await asSystem(() => removeLine(order.id, order.lines[1].id)); // the MIDDLE rider

    const settings = await certPrintSettings();
    const signer = await makeSigner("png");
    const { data } = await readCertPdfData(prisma, cert.id, settings, signer, "2026-08-06");
    // Seeded order preserved: lead, released riderA, riderB — matching the requirement blocks,
    // not "survivors first, released appended" (round-6 finding).
    expect(data.parts.map((p) => p.partNumber))
      .toEqual([lead.partNumber, riderA.partNumber, riderB.partNumber]);
  });

  it("renders a part heading per line group when the cert spans multiple parts (ruling 27)", async () => {
    const customer = await makeCustomer();
    await makeBillTo(customer.id);
    const lead = await makeInspectedPart(customer.id);
    const rider = await makeInspectedPart(customer.id);
    const { order } = await asSystem(() => createOrder({
      customerId: customer.id, poNumber: "DEMO-PO-60418",
      lines: [{ partId: lead.id, qty: 10, weight: "215.00" }, { partId: rider.id, qty: 5, weight: "107.50" }],
    }));
    const cert = await asSystem(() => createCert({ orderId: order.id, scope: "ORDER" }));
    const settings = await certPrintSettings();
    const signer = await makeSigner("png");
    const { data } = await readCertPdfData(prisma, cert.id, settings, signer, "2026-08-06");
    const text = allText(buildCertDefinition(data)).join("\n");
    expect(text).toContain(`${lead.partNumber} — ${lead.name}`);
    expect(text).toContain(`${rider.partNumber} — ${rider.name}`);
  });

  it("heads the readings when the CERT spans multiple parts even if only one is inspected (ruling 27)", async () => {
    const customer = await makeCustomer();
    await makeBillTo(customer.id);
    const lead = await makeInspectedPart(customer.id);
    // The rider carries NO inspections — the cert still lists it in the parts table, so the one
    // readings grid needs its heading to say which listed part it certifies.
    const rider = await prisma.part.create({
      data: { customerId: customer.id, partNumber: `PLAIN-${Date.now() % 100000}`, eachWeight: "1.0000" },
    });
    const { order } = await asSystem(() => createOrder({
      customerId: customer.id, poNumber: "DEMO-PO-60418",
      lines: [{ partId: lead.id, qty: 10, weight: "215.00" }, { partId: rider.id, qty: 5, weight: "107.50" }],
    }));
    const cert = await asSystem(() => createCert({ orderId: order.id, scope: "ORDER" }));
    const settings = await certPrintSettings();
    const signer = await makeSigner("png");
    const { data } = await readCertPdfData(prisma, cert.id, settings, signer, "2026-08-06");
    const text = allText(buildCertDefinition(data)).join("\n");
    expect(text).toContain(`${lead.partNumber} — ${lead.name}`);
  });

  it("re-using a freed line position never groups a new part under an old part's heading (K3)", async () => {
    const customer = await makeCustomer();
    await makeBillTo(customer.id);
    const lead = await makeInspectedPart(customer.id);
    const riderA = await makeInspectedPart(customer.id);
    const { order } = await asSystem(() => createOrder({
      customerId: customer.id, poNumber: "DEMO-PO-60418",
      lines: [{ partId: lead.id, qty: 10, weight: "215.00" }, { partId: riderA.id, qty: 5, weight: "107.50" }],
    }));
    const cert = await asSystem(() => createCert({ orderId: order.id, scope: "ORDER" }));
    await asSystem(() => removeLine(order.id, order.lines[1].id));   // frees position 2
    const riderB = await makeInspectedPart(customer.id);
    await asSystem(() => addLine(order.id, { partId: riderB.id, qty: 3, weight: "64.50" })); // takes position 2

    const settings = await certPrintSettings();
    const signer = await makeSigner("png");
    const { data } = await readCertPdfData(prisma, cert.id, settings, signer, "2026-08-06");
    const text = allText(buildCertDefinition(data)).join("\n");
    // BOTH identities head their own groups — riderB's readings must not sit under riderA's
    // heading merely because both froze linePosition 2.
    expect(text).toContain(`${riderA.partNumber} — ${riderA.name}`);
    expect(text).toContain(`${riderB.partNumber} — ${riderB.name}`);
    // And the parts table keeps both rows distinct.
    expect(data.parts.filter((p) => [riderA.partNumber, riderB.partNumber].includes(p.partNumber))).toHaveLength(2);
  });

  it("two incarnations of the SAME part at the same freed position stay distinct rows (K4)", async () => {
    const customer = await makeCustomer();
    await makeBillTo(customer.id);
    const lead = await makeInspectedPart(customer.id);
    const rider = await makeInspectedPart(customer.id);
    const { order } = await asSystem(() => createOrder({
      customerId: customer.id, poNumber: "DEMO-PO-60418",
      lines: [{ partId: lead.id, qty: 10, weight: "215.00" }, { partId: rider.id, qty: 5, weight: "107.50" }],
    }));
    const cert = await asSystem(() => createCert({ orderId: order.id, scope: "ORDER" }));
    await asSystem(() => removeLine(order.id, order.lines[1].id));                     // incarnation 1 released
    const withSecond = await asSystem(() => addLine(order.id, { partId: rider.id, qty: 3, weight: "64.50" }));
    await asSystem(() => removeLine(order.id, withSecond.lines[1].id));                // incarnation 2 released

    const settings = await certPrintSettings();
    const signer = await makeSigner("png");
    const { data } = await readCertPdfData(prisma, cert.id, settings, signer, "2026-08-06");
    // Same part, same freed position, but two distinct certified line incarnations — the paper
    // lists BOTH released rows rather than folding them into one.
    expect(data.parts.filter((p) => p.partNumber === rider.partNumber)).toHaveLength(2);
  });

  it("keeps a single-part cert heading-free — the §3.21 sample shape unchanged (ruling 27)", async () => {
    const { cert, order, user } = await certWithReadings({ readings: [42.0] });
    const settings = await certPrintSettings();
    const signer = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const { data } = await readCertPdfData(prisma, cert.id, settings, signer, "2026-08-06");
    const line = await prisma.orderLine.findFirstOrThrow({
      where: { orderId: order.id }, select: { part: { select: { partNumber: true } } },
    });
    const text = allText(buildCertDefinition(data)).join("\n");
    expect(text).not.toContain(`${line.part.partNumber} — `);
  });

  it("404s a cert that does not exist", async () => {
    const user = await makeSigner("png");
    await expect(asSystem(() => printCert("nope", user.id))).rejects.toThrow(/not found/i);
  });

  it("refuses to print a live cert whose OWNING ORDER is voided, keeping stored prints readable", async () => {
    const { cert, order, user } = await certWithReadings({});
    const printed = await asSystem(() => printCert(cert.id, user.id));
    // voidOrder leaves ORDER/LOAD-scope certs live — but a voided order must produce no NEW
    // paper of any kind (spec §5.6's voided-print rule, the same one the cert's own void gets).
    await asSystem(() => voidOrder(order.id, "customer cancelled"));
    await expect(asSystem(() => printCert(cert.id, user.id))).rejects.toThrow(VOIDED_PRINT);
    expect((await getDocument(printed.documentId)).fileData.length).toBeGreaterThan(0);
  });

  it("prints shipment-scope quantities and the sequenced order label", async () => {
    const customer = await makeCustomer();
    await makeBillTo(customer.id);
    const shipTo = await makeShipTo(customer.id);
    const part = await makeInspectedPart(customer.id, { certRequired: true, certScope: "SHIPMENT" });
    const { order } = await asSystem(() => createOrder({
      customerId: customer.id, poNumber: "DEMO-PO-60418",
      lines: [{ partId: part.id, qty: 236, weight: "4366.00" }],
    }));
    const { shipper } = await asSystem(() => createShipper({
      customerId: customer.id, shipDate: "2026-07-23", shipToAddressId: shipTo.id,
      orders: [{
        orderId: order.id,
        lines: [{ orderLineId: order.lines[0].id, qty: 50, weight: "925.00", lineComplete: false }],
        containers: [], serials: [],
      }],
    }, { canOverrideCreditHold: false }));

    const cert = await prisma.cert.findFirstOrThrow({ where: { orderId: order.id, scope: "SHIPMENT" } });
    expect(cert.shipperId).toBe(shipper.id);

    const settings = await certPrintSettings();
    const signer = await makeSigner("png");
    const signerRow = await prisma.user.findUniqueOrThrow({ where: { id: signer.id } });
    const { data, orderNumber } = await readCertPdfData(prisma, cert.id, settings, signerRow, "2026-08-05");
    expect(orderNumber).toBe(order.orderNumber);
    expect(data.orderLabel).toBe(`${order.orderNumber}-1`);
    expect(data.packingListNo).toBe(shipper.shipperNumber);
    expect(data.parts).toEqual([{
      qty: 50, partNumber: part.partNumber, partName: part.name, partDescription: "D-001", pounds: 925,
    }]);
  });

  it("the Preview picker names a shipment certification by the label its paper prints", async () => {
    // PreviewPane's optionsFor restates readCertPdfData's orderLabel on the client; this holds the two together.
    const customer = await makeCustomer();
    await makeBillTo(customer.id);
    const shipTo = await makeShipTo(customer.id);
    const part = await makeInspectedPart(customer.id, { certRequired: true, certScope: "SHIPMENT" });
    const { order } = await asSystem(() => createOrder({
      customerId: customer.id, poNumber: "DEMO-PO-60419",
      lines: [{ partId: part.id, qty: 236, weight: "4366.00" }],
    }));
    await asSystem(() => createShipper({
      customerId: customer.id, shipDate: "2026-07-23", shipToAddressId: shipTo.id,
      orders: [{
        orderId: order.id,
        lines: [{ orderLineId: order.lines[0].id, qty: 50, weight: "925.00", lineComplete: false }],
        containers: [], serials: [],
      }],
    }, { canOverrideCreditHold: false }));
    const cert = await prisma.cert.findFirstOrThrow({ where: { orderId: order.id, scope: "SHIPMENT" } });
    const signer = await prisma.user.findUniqueOrThrow({ where: { id: (await makeSigner("png")).id } });
    const { data } = await readCertPdfData(prisma, cert.id, await certPrintSettings(), signer, "2026-08-05");
    expect(data.orderLabel).toContain("-");

    const option = optionsFor("cert", await listCerts({})).find((o) => o.id === cert.id);
    expect(option?.recordNumber).toBe(data.orderLabel);
  });
});

// -------------------------------------------------------------------------------------------
// POST /api/certs/[id]/print — gate certs.view (spec §9).
// -------------------------------------------------------------------------------------------

describe("POST /api/certs/[id]/print", () => {
  beforeEach(async () => { await truncateAll(); await seedOrderGatePrereqs(); });

  it("401s without a session", async () => {
    const { cert } = await certWithReadings({});
    const res = await certPrintRoute(
      postReq(`http://t/api/certs/${cert.id}/print`), withParams({ id: cert.id }));
    expect(res.status).toBe(401);
  });

  it("requires certs.view", async () => {
    const { cert } = await certWithReadings({});
    const cookie = await signInWith(["shipping.view"]);
    const res = await certPrintRoute(
      postReq(`http://t/api/certs/${cert.id}/print`, cookie), withParams({ id: cert.id }));
    expect(res.status).toBe(403);
  });

  it("streams the cert PDF with a friendly filename, archives it and sets printedAt", async () => {
    const { cert, order } = await certWithReadings({ readings: [42] });
    const cookie = await signInWith(["certs.view"]);
    const res = await certPrintRoute(
      postReq(`http://t/api/certs/${cert.id}/print`, cookie), withParams({ id: cert.id }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toBe(`inline; filename="cert-${order.orderNumber}.pdf"`);
    const documentId = res.headers.get("x-document-id")!;
    const stored = await getDocument(documentId);
    expect(stored.kind).toBe("CERT");
    expect(Buffer.compare(stored.fileData, Buffer.from(await res.arrayBuffer()))).toBe(0);
    expect((await prisma.cert.findUniqueOrThrow({ where: { id: cert.id } })).printedAt).not.toBeNull();
  });
});

// -------------------------------------------------------------------------------------------
// The cert=1 combined path on the shipment print route (§3.14): each covered order's cert prints
// alongside the tickets, each stored as its own document.
// -------------------------------------------------------------------------------------------

describe("POST /api/shippers/[id]/print?doc=ticket&cert=1", () => {
  beforeEach(async () => { await truncateAll(); await seedOrderGatePrereqs(); });

  async function shipmentScopeShipment() {
    const customer = await makeCustomer();
    await makeBillTo(customer.id);
    const shipTo = await makeShipTo(customer.id);
    const part = await makeInspectedPart(customer.id, { certRequired: true, certScope: "SHIPMENT" });
    const { order } = await asSystem(() => createOrder({
      customerId: customer.id, poNumber: "DEMO-PO-60418",
      lines: [{ partId: part.id, qty: 236, weight: "4366.00" }],
    }));
    const { shipper } = await asSystem(() => createShipper({
      customerId: customer.id, shipDate: "2026-07-23", shipToAddressId: shipTo.id,
      orders: [{
        orderId: order.id,
        lines: [{ orderLineId: order.lines[0].id, qty: 236, weight: "4366.00", lineComplete: true }],
        containers: [], serials: [],
      }],
    }, { canOverrideCreditHold: false }));
    return { customer, order, shipper };
  }

  it("requires certs.view on top of shipping.view when cert=1", async () => {
    const { shipper } = await shipmentScopeShipment();
    const cookie = await signInWith(["shipping.view"]);
    const res = await shipperPrintRoute(
      postReq(`http://t/api/shippers/${shipper.id}/print?doc=ticket&cert=1`, cookie), withParams({ id: shipper.id }));
    expect(res.status).toBe(403);
    expect(await listDocumentsForShipper(shipper.id)).toEqual([]);
  });

  it("resolves the cert bundle inside the ticket print itself, under its claims", async () => {
    // Round-3 finding (2026-08-06): resolving certs in a separate, unlocked read let shipment
    // membership change between resolution and the ticket transaction — the permanent bundle
    // could describe two different shipment states. The resolution now rides printShippingTickets'
    // own claimed transaction and returns with the print.
    const { shipper, order } = await shipmentScopeShipment();
    const printed = await asSystem(() => printShippingTickets(shipper.id, undefined, { withCerts: true }));
    expect(printed.certs).toHaveLength(1);
    expect(printed.certs[0].orderNumber).toBe(order.orderNumber);
    expect(printed.warnings).toEqual([]);
  });

  // #626: the certs are read once for every order on the shipment, then kept per order by the scope
  // it certifies at, so a SHIPMENT cert of the order's other shipment must still never print here.
  it("prints only this shipment's SHIPMENT cert when the order has two shipments, each certified", async () => {
    const customer = await makeCustomer();
    await makeBillTo(customer.id);
    const part = await makeInspectedPart(customer.id, { certRequired: true, certScope: "SHIPMENT" });
    const { order } = await asSystem(() => createOrder({
      customerId: customer.id, lines: [{ partId: part.id, qty: 20, weight: "40.00" }],
    }));
    const ship = (qty: number) => asSystem(() => createShipper({
      customerId: customer.id, shipDate: "2026-07-23",
      orders: [{ orderId: order.id, lines: [{ orderLineId: order.lines[0].id, qty, weight: "20.00", lineComplete: false }] }],
    }, { canOverrideCreditHold: false }));
    const first = (await ship(10)).shipper;
    const second = (await ship(10)).shipper;
    const certOf = async (shipperId: string) =>
      (await prisma.cert.findFirstOrThrow({ where: { orderId: order.id, shipperId, deletedAt: null } })).id;
    const printed = await asSystem(() => printShippingTickets(second.id, undefined, { withCerts: true }));
    expect(printed.certs.map((c) => c.id)).toEqual([await certOf(second.id)]);
    const earlier = await asSystem(() => printShippingTickets(first.id, undefined, { withCerts: true }));
    expect(earlier.certs.map((c) => c.id)).toEqual([await certOf(first.id)]);
  });

  it("keeps each order's certs together, in shipment order, each order's by load", async () => {
    const customer = await makeCustomer();
    await makeBillTo(customer.id);
    const byLoad = await makeInspectedPart(customer.id, { certRequired: true, certScope: "LOAD" });
    await prisma.part.update({ where: { id: byLoad.id }, data: { loadQty: 5 } });
    const byShipment = await makeInspectedPart(customer.id, { certRequired: true, certScope: "SHIPMENT" });
    const loaded = (await asSystem(() => createOrder({
      customerId: customer.id, lines: [{ partId: byLoad.id, qty: 10, weight: "20.00" }],
    }))).order;
    const shipped = (await asSystem(() => createOrder({
      customerId: customer.id, lines: [{ partId: byShipment.id, qty: 10, weight: "20.00" }],
    }))).order;
    expect(loaded.loads).toHaveLength(2);
    // Raised load 2 first, so the read's load order, not its age, has to put load 1 ahead.
    const load2 = await asSystem(() => createCert({ orderId: loaded.id, scope: "LOAD", loadNumber: 2 }));
    const load1 = await asSystem(() => createCert({ orderId: loaded.id, scope: "LOAD", loadNumber: 1 }));
    const { shipper } = await asSystem(() => createShipper({
      customerId: customer.id, shipDate: "2026-07-23",
      orders: [shipped, loaded].map((o) => ({
        orderId: o.id, lines: [{ orderLineId: o.lines[0].id, qty: 10, weight: "20.00", lineComplete: true }],
      })),
    }, { canOverrideCreditHold: false }));
    const shipmentCert = await prisma.cert.findFirstOrThrow({ where: { orderId: shipped.id, shipperId: shipper.id } });
    const printed = await asSystem(() => printShippingTickets(shipper.id, undefined, { withCerts: true }));
    expect(printed.certs).toEqual([
      { id: shipmentCert.id, orderNumber: shipped.orderNumber },
      { id: load1.id, orderNumber: loaded.orderNumber },
      { id: load2.id, orderNumber: loaded.orderNumber },
    ]);
    expect(printed.warnings).toEqual([]);
  });

  it("prints no cert of a scope the order no longer certifies at", async () => {
    const customer = await makeCustomer();
    await makeBillTo(customer.id);
    const part = await makeInspectedPart(customer.id, { certRequired: true, certScope: "LOAD" });
    await prisma.part.update({ where: { id: part.id }, data: { loadQty: 5 } });
    const { order } = await asSystem(() => createOrder({
      customerId: customer.id, lines: [{ partId: part.id, qty: 10, weight: "20.00" }],
    }));
    await asSystem(() => createCert({ orderId: order.id, scope: "LOAD", loadNumber: 1 }));
    // The order is moved to certify by order, and its load cert stays live from before.
    await prisma.order.update({ where: { id: order.id }, data: { certScope: "ORDER" } });
    const { shipper } = await asSystem(() => createShipper({
      customerId: customer.id, shipDate: "2026-07-23",
      orders: [{ orderId: order.id, lines: [{ orderLineId: order.lines[0].id, qty: 10, weight: "20.00", lineComplete: true }] }],
    }, { canOverrideCreditHold: false }));
    const printed = await asSystem(() => printShippingTickets(shipper.id, undefined, { withCerts: true }));
    expect(printed.certs).toEqual([]);
    expect(printed.warnings.join(" ")).toMatch(/requires a certification and none exists/);
  });

  // #183: a reversal cannot be certified — createCert refuses it and the picker omits it — so every
  // surface that would tell the operator "create a cert" is unactionable on a reversal, and any
  // PRE-EXISTING invalid reversal cert (hand-raised before the guard) must never print. The fix
  // refuses at print/read time rather than voiding audited state (Codex round 3), so a legacy cert
  // is left LIVE but never produces paper.
  it("never surfaces or prints a SHIPMENT cert on a REVERSAL, and voids none (#183, Codex rounds 1-3)", async () => {
    const { shipper, order } = await shipmentScopeShipment();
    const { shipper: reversal, warnings: reversalWarnings } =
      await asSystem(() => reverseShipper(shipper.id, { reason: "returned" }));

    // Page view (shipmentWarnings): no "requires a certification ... see /orders/N" on the reversal.
    expect(reversalWarnings.join(" ")).not.toMatch(/requires a certification/i);

    // Combined print (resolveShipmentCerts) with no reversal cert: nothing to print, no warning.
    const clean = await asSystem(() => printShippingTickets(reversal.id, undefined, { withCerts: true }));
    expect(clean.certs).toEqual([]);
    expect(clean.warnings).toEqual([]);

    // A PRE-EXISTING invalid reversal cert (raw-inserted, as the old buggy picker allowed): still
    // never printed — not in the ticket bundle, and refused by the direct print — and left LIVE.
    const legacy = await prisma.cert.create({
      data: { orderId: order.id, scope: "SHIPMENT", shipperId: reversal.id },
    });
    const withLegacy = await asSystem(() => printShippingTickets(reversal.id, undefined, { withCerts: true }));
    expect(withLegacy.certs.map((c) => c.id)).not.toContain(legacy.id);
    expect(withLegacy.warnings).toEqual([]);

    const signer = await makeSigner("png");
    await expect(asSystem(() => printCert(legacy.id, signer.id)))
      .rejects.toMatchObject({ status: 400, message: /reversing shipment/ });
    // ...and the SHARED PDF-data seam refuses it too — the path template-preview.ts takes directly,
    // so the CERT template editor cannot render a legacy reversal cert's negative lines (Codex round 4).
    const settings = await certPrintSettings();
    await expect(readCertPdfData(prisma, legacy.id, settings, signer, "2026-08-06"))
      .rejects.toMatchObject({ status: 400, message: /reversing shipment/ });
    expect((await prisma.cert.findUniqueOrThrow({ where: { id: legacy.id } })).deletedAt).toBeNull();
  });

  it("prints the tickets and each covered order's cert, each stored as its own document", async () => {
    const { shipper, order } = await shipmentScopeShipment();
    const cookie = await signInWith(["shipping.view", "certs.view"]);
    const res = await shipperPrintRoute(
      postReq(`http://t/api/shippers/${shipper.id}/print?doc=ticket&cert=1`, cookie), withParams({ id: shipper.id }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");

    // The response body is the ticket; the certs are their own archived documents, named here.
    const ticketDoc = await getDocument(res.headers.get("x-document-id")!);
    expect(ticketDoc.kind).toBe("SHIPPER");
    const certDocIds = res.headers.get("x-cert-document-ids")!.split(",");
    expect(certDocIds).toHaveLength(1);
    const certDoc = await getDocument(certDocIds[0]);
    expect(certDoc.kind).toBe("CERT");

    const cert = await prisma.cert.findFirstOrThrow({ where: { orderId: order.id, scope: "SHIPMENT" } });
    expect(certDoc.certId).toBe(cert.id);
    expect(cert.printedAt).not.toBeNull();
  });

  it("archives the ticket and warns when a cert print fails, instead of failing the request", async () => {
    const { shipper, order } = await shipmentScopeShipment();
    const cookie = await signInWith(["shipping.view", "certs.view"]);
    // Corrupt signature bytes declared as PNG: the printing user's signature is what embeds
    // (§3.11), so THIS user's cert render throws at pdf time. The ticket has already archived
    // permanently by then — the request must report the cert failure as a warning, not fail a
    // print that half-succeeded (and invite a retry that archives a duplicate ticket).
    await prisma.user.update({
      where: { username: "root" },
      data: { signatureImage: Buffer.from("not a png"), signatureMimeType: "image/png" },
    });

    const res = await shipperPrintRoute(
      postReq(`http://t/api/shippers/${shipper.id}/print?doc=ticket&cert=1`, cookie), withParams({ id: shipper.id }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");

    // The ticket archived; the failed cert archived nothing.
    const docs = await listDocumentsForShipper(shipper.id);
    expect(docs.map((d) => d.kind)).toEqual(["SHIPPER"]);
    expect(await prisma.storedDocument.count({ where: { kind: "CERT" } })).toBe(0);
    expect(res.headers.get("x-cert-document-ids")).toBeNull();

    const warnings = JSON.parse(decodeURIComponent(res.headers.get("x-print-warnings")!)) as string[];
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(`#${order.orderNumber}`);
    expect(warnings[0]).toMatch(/certification.*(fail|could not)/i);
  });

  // #556 (owner ruling 2026-10-18): a ticket print whose claims expire is refused, and the route's
  // certification loop is never reached, so a print that asked for certifications prints none. The
  // expiry is a real runtime error object thrown in place of the render. Without it the same
  // fixture prints and archives this cert ("prints the tickets and each covered order's cert").
  it("refuses a ticket print whose claims expire and prints no certification (#556)", async () => {
    const { shipper, order } = await shipmentScopeShipment();
    const cookie = await signInWith(["shipping.view", "certs.view"]);
    const render = vi.spyOn(pdfRenderer, "renderSheetGroups").mockRejectedValueOnce(await expiredAtQuery());
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await shipperPrintRoute(
        postReq(`http://t/api/shippers/${shipper.id}/print?doc=ticket&cert=1`, cookie), withParams({ id: shipper.id }));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: "These shipping tickets took too long to print, so nothing was stored and no certifications were printed. Print each order's ticket from its own panel.",
      });
      expect(res.headers.get("x-cert-document-ids")).toBeNull();
      expect(await listDocumentsForShipper(shipper.id)).toEqual([]);
      expect(await prisma.storedDocument.count({ where: { kind: "CERT" } })).toBe(0);
      const cert = await prisma.cert.findFirstOrThrow({ where: { orderId: order.id, scope: "SHIPMENT" } });
      expect(cert.printedAt).toBeNull();
      expect(log.mock.calls).toEqual([[expect.stringMatching(new RegExp(
        `^\\[shipping-ticket\\] print refused, took too long: shipment ${shipper.shipperNumber}, orders 1, \\d+\\.\\d s$`))]]);
    } finally {
      log.mockRestore();
      render.mockRestore();
    }
  });

  it("prints an ORDER-scope cert for a covered order whose scope is by order", async () => {
    const customer = await makeCustomer();
    await makeBillTo(customer.id);
    const shipTo = await makeShipTo(customer.id);
    const part = await makeInspectedPart(customer.id, { certRequired: true, certScope: "ORDER" });
    const { order } = await asSystem(() => createOrder({
      customerId: customer.id, poNumber: "DEMO-PO-60418",
      lines: [{ partId: part.id, qty: 236, weight: "4366.00" }],
    }));
    const orderCert = await prisma.cert.findFirstOrThrow({ where: { orderId: order.id, scope: "ORDER" } });
    const { shipper } = await asSystem(() => createShipper({
      customerId: customer.id, shipDate: "2026-07-23", shipToAddressId: shipTo.id,
      orders: [{
        orderId: order.id,
        lines: [{ orderLineId: order.lines[0].id, qty: 236, weight: "4366.00", lineComplete: true }],
        containers: [], serials: [],
      }],
    }, { canOverrideCreditHold: false }));

    const cookie = await signInWith(["shipping.view", "certs.view"]);
    const res = await shipperPrintRoute(
      postReq(`http://t/api/shippers/${shipper.id}/print?doc=ticket&cert=1`, cookie), withParams({ id: shipper.id }));
    expect(res.status).toBe(200);
    const certDocIds = res.headers.get("x-cert-document-ids")!.split(",");
    expect(certDocIds).toHaveLength(1);
    expect((await getDocument(certDocIds[0])).certId).toBe(orderCert.id);
  });

  it("prints the tickets and WARNS when a covered order requires a cert and none exists (§9 amendment 2026-08-05)", async () => {
    const customer = await makeCustomer();
    await makeBillTo(customer.id);
    const shipTo = await makeShipTo(customer.id);
    // LOAD scope: created on demand only (§3.17) — nothing exists yet.
    const part = await makeInspectedPart(customer.id, { certRequired: true, certScope: "LOAD" });
    const { order } = await asSystem(() => createOrder({
      customerId: customer.id, poNumber: "DEMO-PO-60418",
      lines: [{ partId: part.id, qty: 236, weight: "4366.00" }],
    }));
    const { shipper } = await asSystem(() => createShipper({
      customerId: customer.id, shipDate: "2026-07-23", shipToAddressId: shipTo.id,
      orders: [{
        orderId: order.id,
        lines: [{ orderLineId: order.lines[0].id, qty: 236, weight: "4366.00", lineComplete: true }],
        containers: [], serials: [],
      }],
    }, { canOverrideCreditHold: false }));

    const cookie = await signInWith(["shipping.view", "certs.view"]);
    const res = await shipperPrintRoute(
      postReq(`http://t/api/shippers/${shipper.id}/print?doc=ticket&cert=1`, cookie), withParams({ id: shipper.id }));
    // §3.13's "warns and never blocks" honored in the pre-ticked flow: the tickets print and
    // archive exactly as a cert-less print would; no cert is archived; the warning names the order.
    expect(res.status).toBe(200);
    const docs = await listDocumentsForShipper(shipper.id);
    expect(docs.map((d) => d.kind)).toEqual(["SHIPPER"]);
    // A CERT document never carries shipperId (the DB CHECK), so assert its absence directly.
    expect(await prisma.storedDocument.count({ where: { kind: "CERT" } })).toBe(0);
    expect(res.headers.get("x-cert-document-ids")).toBeNull();
    const warnings = JSON.parse(decodeURIComponent(res.headers.get("x-print-warnings")!)) as string[];
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(`#${order.orderNumber}`);
    expect(warnings[0]).toMatch(/requires a certification/i);
  });

  it("prints the covered order that HAS a cert and warns for the one that lacks one, on the same request", async () => {
    const customer = await makeCustomer();
    await makeBillTo(customer.id);
    const shipTo = await makeShipTo(customer.id);
    const partWith = await makeInspectedPart(customer.id, { certRequired: true, certScope: "SHIPMENT" });
    const partWithout = await makeInspectedPart(customer.id, { certRequired: true, certScope: "LOAD" });
    const { order: orderWith } = await asSystem(() => createOrder({
      customerId: customer.id, poNumber: "PO-HAS",
      lines: [{ partId: partWith.id, qty: 236, weight: "4366.00" }],
    }));
    const { order: orderWithout } = await asSystem(() => createOrder({
      customerId: customer.id, poNumber: "PO-LACKS",
      lines: [{ partId: partWithout.id, qty: 8, weight: "96.00" }],
    }));
    const { shipper } = await asSystem(() => createShipper({
      customerId: customer.id, shipDate: "2026-07-23", shipToAddressId: shipTo.id,
      orders: [
        {
          orderId: orderWith.id,
          lines: [{ orderLineId: orderWith.lines[0].id, qty: 236, weight: "4366.00", lineComplete: true }],
          containers: [], serials: [],
        },
        {
          orderId: orderWithout.id,
          lines: [{ orderLineId: orderWithout.lines[0].id, qty: 8, weight: "96.00", lineComplete: true }],
          containers: [], serials: [],
        },
      ],
    }, { canOverrideCreditHold: false }));

    const cookie = await signInWith(["shipping.view", "certs.view"]);
    const res = await shipperPrintRoute(
      postReq(`http://t/api/shippers/${shipper.id}/print?doc=ticket&cert=1`, cookie), withParams({ id: shipper.id }));
    expect(res.status).toBe(200);

    // The first order's SHIPMENT-scope cert printed and archived; the second only warned.
    const certDocIds = res.headers.get("x-cert-document-ids")!.split(",");
    expect(certDocIds).toHaveLength(1);
    const shipmentCert = await prisma.cert.findFirstOrThrow({ where: { orderId: orderWith.id, scope: "SHIPMENT" } });
    expect((await getDocument(certDocIds[0])).certId).toBe(shipmentCert.id);

    const warnings = JSON.parse(decodeURIComponent(res.headers.get("x-print-warnings")!)) as string[];
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(`#${orderWithout.orderNumber}`);
    expect(warnings[0]).not.toContain(`#${orderWith.orderNumber}`);

    // Exactly one CERT archived on the whole request — the covered order that had one.
    expect(await prisma.storedDocument.count({ where: { kind: "CERT" } })).toBe(1);
  });

  it("treats cert=0 as not requested (the honest parse) and refuses other values", async () => {
    const { shipper } = await shipmentScopeShipment();
    const cookie = await signInWith(["shipping.view"]);   // no certs.view needed when not requested

    const zero = await shipperPrintRoute(
      postReq(`http://t/api/shippers/${shipper.id}/print?doc=ticket&cert=0`, cookie), withParams({ id: shipper.id }));
    expect(zero.status).toBe(200);
    expect(zero.headers.get("x-cert-document-ids")).toBeNull();
    const docs = await listDocumentsForShipper(shipper.id);
    expect(docs.map((d) => d.kind)).toEqual(["SHIPPER"]);

    const junk = await shipperPrintRoute(
      postReq(`http://t/api/shippers/${shipper.id}/print?doc=ticket&cert=yes`, cookie), withParams({ id: shipper.id }));
    expect(junk.status).toBe(400);
  });
});
