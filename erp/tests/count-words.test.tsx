// One of a thing reads in the singular (#1147 item 2, owner ruling 2026-12-07): "Save & Print 1
// traveler", "1 traveler selected. …", the Travelers list's "The 1 load", "1 piece", "1 piece / load"
// and "Canvas (1 item)". Every count reads through `countOf` (src/lib/count-words.ts), and each
// screen site is rendered here at one and at two.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { allLoadsOption, countOf, savePrintLabel } from "../src/lib/count-words";
import { OrderSummary, loadLimitsLabel } from "../src/app/orders/new/OrderSummary";
import { ProcessLoadsPanel } from "../src/app/orders/new/ProcessLoadsPanel";
import { blankLoadAdjustment } from "../src/app/orders/new/order-draft";
import type { EntryPlanPreview } from "../src/lib/order-entry-plan";
import type { TravelerSelection } from "../src/lib/traveler-selection";

describe("countOf", () => {
  it.each<[number, string]>([[0, "0 travelers"], [1, "1 traveler"], [2, "2 travelers"], [1000, "1,000 travelers"]])(
    "reads %d as %s", (n, text) => {
      expect(countOf(n, "traveler", "travelers")).toBe(text);
    });
});

describe("the ruled phrases", () => {
  it("Save & Print names one traveler in the singular, and none while the plan is unread", () => {
    expect(savePrintLabel(null)).toBe("Save & Print");
    expect(savePrintLabel(1)).toBe("Save & Print 1 traveler");
    expect(savePrintLabel(4)).toBe("Save & Print 4 travelers");
  });

  it("the Travelers list's first option reads The 1 load for one, All N loads for more", () => {
    expect(allLoadsOption(1)).toBe("The 1 load");
    expect(allLoadsOption(2)).toBe("All 2 loads");
    expect(allLoadsOption(1200)).toBe("All 1,200 loads");
  });

  it("a load limit of one piece reads 1 piece / load", () => {
    expect(loadLimitsLabel({ loadQty: 1, loadWeight: null })).toBe("1 piece / load");
    expect(loadLimitsLabel({ loadQty: 15, loadWeight: 2000 })).toBe("15 pieces and 2,000.00 lb / load");
  });

  it("New order's page reads its Save & Print label through savePrintLabel", () => {
    const src = readFileSync(new URL("../src/app/orders/new/page.tsx", import.meta.url), "utf8");
    expect(src).toContain("{savePrintLabel(travelerCount)}");
    expect(src).not.toMatch(/travelers`\}/);
  });
});

const plan = (loads: number): EntryPlanPreview => ({
  fingerprint: "a".repeat(64), leadPartId: "fictional-part", revisionNumber: 16, source: "part",
  defaults: { loadQty: 1, loadWeight: null }, effective: { loadQty: 1, loadWeight: null },
  totalQty: loads, totalWeightCents: "1000",
  loads: Array.from({ length: loads }, (_, i) => ({ loadNumber: i + 1, qty: 1, weight: 10 })),
  process: { recipeNumber: "DEMO-24001", steps: [] },
} as unknown as EntryPlanPreview);

function panel(loads: number, selection: TravelerSelection) {
  return renderToStaticMarkup(<ProcessLoadsPanel leadPartName="DEMO-008 — Tow bracket"
    processesGate={{ allowed: false, disabled: true, title: "Requires the Processes view permission." }}
    preview={plan(loads)} availability="ready" error={null}
    adjustment={blankLoadAdjustment()} onAdjustmentChange={() => {}}
    selection={selection} onSelectionChange={() => {}} onRefresh={() => {}} />);
}

describe("Process & loads", () => {
  it("one load: The 1 load, and 1 traveler selected", () => {
    const html = panel(1, { mode: "all" });
    expect(html).toMatch(/<option value="all"[^>]*>The 1 load<\/option>/);
    expect(html).toContain(">1 traveler selected. Keep at least one load selected;");
  });

  it("two loads: All 2 loads, and 2 travelers selected", () => {
    const html = panel(2, { mode: "all" });
    expect(html).toMatch(/<option value="all"[^>]*>All 2 loads<\/option>/);
    expect(html).toContain(">2 travelers selected. Keep at least one load selected;");
  });

  it("two loads with one picked: 1 traveler selected", () => {
    expect(panel(2, { mode: "loads", loadNumbers: [2] })).toContain(">1 traveler selected. ");
  });

  // #1147 (owner ruling 2026-12-07): the word follows the total, the plan's one figure the line reads.
  const allocated = (html: string) => /Allocated [^<]*(?:<!-- -->[^<]*)*/.exec(html)![0].replaceAll("<!-- -->", "");
  it("one piece: Allocated 1 / 1 piece", () => {
    expect(allocated(panel(1, { mode: "all" }))).toBe("Allocated 1 / 1 piece · 10.00 / 10.00 lb");
  });

  it("two pieces: Allocated 2 / 2 pieces", () => {
    expect(allocated(panel(2, { mode: "all" }))).toBe("Allocated 2 / 2 pieces · 10.00 / 10.00 lb");
  });
});

describe("the order summary", () => {
  const summary = (totalQty: number) => renderToStaticMarkup(
    <OrderSummary customerName="Fictional Co" poNumber="" customerJobNo="" leadPartName={null}
      totalQty={totalQty} totalWeight={null} eachWeight={null} containerCount={null}
      preview={plan(1)} availability="ready" travelerCount={1} />);

  it("a quantity of one reads 1 piece, and its load limit 1 piece / load", () => {
    const html = summary(1);
    expect(html).toMatch(/>Quantity<\/dt><dd[^>]*>1 piece<\/dd>/);
    expect(html).toMatch(/>Load limits<\/dt><dd[^>]*>1 piece \/ load<\/dd>/);
  });

  it("a quantity of two reads 2 pieces", () => {
    expect(summary(2)).toMatch(/>Quantity<\/dt><dd[^>]*>2 pieces<\/dd>/);
  });
});
