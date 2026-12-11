// A part with no name shows its number alone (#1147 item 3, owner ruling 2026-12-07), through one
// leaf, `partLabel` / `hasPartName` (src/lib/part-label.ts), which states the part pickers' rule.
// The hub's card and the removed-line label are rendered; a site inside a page too large to render
// here is held by a parsed count of its calls to the leaf, so a site written back by hand drops the
// count (each was mutation-checked).
import { readFileSync } from "node:fs";
import ts from "typescript";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hasPartName, partLabel } from "@/lib/part-label";
import { jsxTags } from "./helpers/jsx-source";
import { partOptions } from "@/lib/menu-options";
import { removedLineLabel } from "@/lib/invoice-removed-lines";
import { OrderAtAGlance } from "@/app/orders/[id]/OrderAtAGlance";
import { TravelerProvider } from "@/app/orders/[id]/DocumentsSection";
import { createDraftStore, type DraftStore } from "@/lib/draft-store";
import { EMPTY_DRAFT_SUMMARY } from "@/lib/draft-session";

// The card's print controller reads the app router and the browser draft store: stubbed as
// tests/order-hub-shape.test.ts stubs them.
vi.mock("next/navigation", () => ({
  usePathname: () => "/orders/order-1", useRouter: () => ({ replace: () => {} }),
}));
const drafts = vi.hoisted(() => ({ store: null as DraftStore | null }));
vi.mock("@/lib/use-recoverable-draft", async original => ({
  ...await original<typeof import("@/lib/use-recoverable-draft")>(),
  useDraftIdentity: () => { const s = drafts.store?.getSnapshot() ?? EMPTY_DRAFT_SUMMARY; return { store: drafts.store, owner: s.owner, identityReady: s.identityReady }; },
  useDraftStoreAnswer: <T,>(answer: (store: DraftStore) => T, fallback: T) => (drafts.store ? answer(drafts.store) : fallback),
}));
beforeEach(() => {
  drafts.store = createDraftStore();
  drafts.store.acceptIdentity(drafts.store.beginIdentityCheck(), "traveler-user");
});

describe("partLabel", () => {
  it("joins the number and the name with the screen's separator", () => {
    expect(partLabel("WK-100", "Bolt")).toBe("WK-100 · Bolt");
    expect(partLabel("WK-100", "Bolt", " — ")).toBe("WK-100 — Bolt");
  });

  it.each(["", null, undefined])("shows the number alone for a name of %j", (name) => {
    expect(partLabel("WK-100", name)).toBe("WK-100");
    expect(partLabel("WK-100", name, " — ")).toBe("WK-100");
    expect(hasPartName(name)).toBe(false);
  });

  it("is the part pickers' rule", () => {
    const parts = [{ id: "a", partNumber: "WK-100", name: "" }, { id: "b", partNumber: "WK-200", name: "Bolt" }];
    expect(partOptions(parts).map((o) => o.label)).toEqual(["WK-100", "WK-200 · Bolt"]);
  });
});

describe("the hub's At a glance card", () => {
  const card = (name: string) => {
    const order = {
      orderNumber: 7, customerId: "c1", customer: { code: "ACME", name: "Example Company" }, poNumber: "PO-1",
      status: "OPEN", light: "on_target", voided: false,
      lines: [{ id: "a", position: 1, qty: 10, weight: 16, part: { partNumber: "WK-100", name } }],
      containers: [], loads: [{ id: "load-1", loadNumber: 1, qty: 10, weight: 16 }], serials: [], travelerPrinted: false,
    };
    return renderToStaticMarkup(createElement(TravelerProvider as never,
      { orderId: "order-1", loads: order.loads, voided: false, viewGate: { allowed: true, disabled: false, title: undefined }, autoPrint: false },
      createElement(OrderAtAGlance, { order: order as never })));
  };

  it("Lead part reads the number alone when the part has no name", () => {
    expect(card("")).toMatch(/>Lead part<\/dt><dd><div[^>]*>WK-100<\/div><\/dd>/);
  });

  it("and the number and name when it has one", () => {
    expect(card("Bolt")).toMatch(/>Lead part<\/dt><dd><div[^>]*>WK-100 · Bolt<\/div><\/dd>/);
  });
});

describe("a removed invoice line", () => {
  it("a part line with no words reads its part number alone", () => {
    expect(removedLineLabel({ partNumber: "WK-100", description: "" })).toBe("WK-100");
    expect(removedLineLabel({ partNumber: "WK-100", description: "Harden" })).toBe("WK-100 — Harden");
    expect(removedLineLabel({ partNumber: "", description: "Freight" })).toBe("Freight");
  });
});

/** Calls to `partLabel` or `hasPartName` in a file, parsed. */
function leafCalls(file: string): number {
  const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  let n = 0;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)
      && (node.expression.text === "partLabel" || node.expression.text === "hasPartName")) n += 1;
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return n;
}

describe("every site the ruling names reads the leaf", () => {
  it.each<[file: string, calls: number, site: string]>([
    ["src/components/Shell.tsx", 1, "the global search's part result"],
    ["src/app/orders/new/page.tsx", 1, "New order's lead part, `leadPartLabel`"],
    ["src/app/orders/[id]/LinesSection.tsx", 1, "the hub's Lines table, part cell"],
    ["src/app/quotes/[id]/QuoteDetail.tsx", 1, "a linked quote line's part"],
    ["src/app/invoicing/[id]/InvoiceDetail.tsx", 2, "an invoice draft's and a credit's part sub-line"],
    ["src/lib/shipment-bulk-recovery.ts", 1, "a shipment draft's recovery label"],
    ["src/lib/quote-recovery.ts", 1, "a quote draft's recovery label"],
    ["src/lib/invoice-removed-lines.ts", 1, "Removed lines and Restore's message"],
    ["src/server/pdf/cert.ts", 1, "the certification's part heading"],
    ["src/lib/menu-options.ts", 1, "the part pickers"],
  ])("%s calls it %d times (%s)", (file, calls) => {
    expect(leafCalls(file)).toBe(calls);
  });

  it("New order hands its one label to the plan card and the Process & loads heading", () => {
    const tags = jsxTags("src/app/orders/new/page.tsx").filter((t) => t.name === "OrderSummary" || t.name === "ProcessLoadsPanel");
    expect(tags.map((t) => [t.name, t.attr("leadPartName")])).toEqual([
      ["OrderSummary", "leadPartLabel"], ["ProcessLoadsPanel", "leadPartLabel"],
    ]);
  });
});
