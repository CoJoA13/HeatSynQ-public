// Ruling 3 of the 2026-11-26 screen review, its second half (part B): after an add the cursor goes
// to the new row's first box (`src/lib/focus-new-row.ts`), or where the owner's answers of
// 2026-11-30 put it (docs/execution/2026-11-30-add-row-cursor/progress.md). This census holds each
// screen to the helper that moves its cursor and, where a new row is found by its key, to the
// `data-row-first` mark its rows carry. PARSED (#188): calls and attributes are read through the
// TypeScript parser, and the census is a literal, so a site that loses its cursor is a red test.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ERP = fileURLToPath(new URL("../", import.meta.url));

const HELPERS = ["focusAddedRow", "focusAddedRowOnceKnown", "focusPanelFirstBox", "focusWhenShown"];

/** How many times a file calls each cursor helper, and how many elements carry `data-row-first`. */
function read(file: string): { calls: Record<string, number>; marks: number } {
  const source = ts.createSourceFile(file, readFileSync(join(ERP, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const calls: Record<string, number> = {}; let marks = 0;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && HELPERS.includes(node.expression.text)) {
      calls[node.expression.text] = (calls[node.expression.text] ?? 0) + 1;
    }
    if (ts.isJsxAttribute(node) && node.name.getText(source) === "data-row-first") marks += 1;
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { calls, marks };
}

// file → [each cursor helper's calls (every one an add site, or a focus that was there before this
// lane, such as a header button that takes the cursor to an Add row, counted so that a removed add
// site still changes the count), how many row elements it marks]
const CENSUS: Record<string, [Record<string, number>, number]> = {
  "src/components/ReferenceTable.tsx": [{ focusAddedRow: 1 }, 1],
  "src/app/admin/part-fields/page.tsx": [{ focusAddedRow: 1, focusWhenShown: 1 }, 1],
  "src/app/admin/roles/page.tsx": [{ focusPanelFirstBox: 1, focusWhenShown: 1 }, 0],
  "src/app/admin/users/page.tsx": [{ focusPanelFirstBox: 1, focusWhenShown: 1 }, 0],
  "src/app/admin/step-codes/page.tsx": [{ focusAddedRow: 1, focusPanelFirstBox: 1, focusWhenShown: 2 }, 1],
  "src/app/admin/surcharges/page.tsx": [{ focusPanelFirstBox: 1, focusWhenShown: 1 }, 0],
  "src/app/admin/templates/page.tsx": [{ focusWhenShown: 1 }, 0],
  "src/app/parts/[id]/SpecsSection.tsx": [{ focusWhenShown: 1 }, 0],
  "src/app/parts/[id]/InspectionsSection.tsx": [{ focusAddedRow: 1 }, 1],
  "src/app/parts/[id]/PricingSection.tsx": [{ focusAddedRow: 2 }, 2],
  "src/app/customers/[id]/page.tsx": [{ focusAddedRowOnceKnown: 2 }, 2],
  "src/app/orders/[id]/LinesSection.tsx": [{ focusAddedRowOnceKnown: 1 }, 1],
  "src/app/orders/[id]/page.tsx": [{ focusWhenShown: 1 }, 0],
  "src/app/orders/[id]/CertificationsSection.tsx": [{ focusWhenShown: 1 }, 0],
  "src/app/orders/[id]/ContainersSection.tsx": [{ focusAddedRow: 1 }, 1],
  "src/app/orders/[id]/ChargesSection.tsx": [{ focusAddedRow: 1 }, 1],
  "src/app/orders/[id]/LoadsSection.tsx": [{ focusAddedRow: 1 }, 1],
  "src/app/receivables/batches/[id]/BatchDetail.tsx": [{ focusWhenShown: 1 }, 0],
  "src/app/quotes/Quotes.tsx": [{ focusWhenShown: 1 }, 0],
  "src/app/quotes/[id]/QuoteDetail.tsx": [{ focusAddedRow: 1, focusWhenShown: 1 }, 2],
  "src/app/shipping/[id]/ShipmentDetail.tsx": [{ focusAddedRowOnceKnown: 1 }, 0],
  "src/app/shipping/[id]/ShipmentOrderPanel.tsx": [{}, 1],
  "src/app/shipping/new/NewShipment.tsx": [{ focusAddedRow: 1, focusWhenShown: 1 }, 1],
  "src/app/shipping/ShipmentGrids.tsx": [{ focusAddedRowOnceKnown: 3 }, 3],
  "src/app/certs/[id]/RequirementBlock.tsx": [{ focusAddedRowOnceKnown: 1 }, 1],
  "src/app/invoicing/[id]/InvoiceDetail.tsx": [{ focusAddedRow: 1 }, 2],
  "src/app/orders/new/page.tsx": [{ focusAddedRow: 3 }, 1],
  "src/app/orders/new/OrderLineCard.tsx": [{}, 1],
  "src/app/orders/new/EntryContainerRow.tsx": [{}, 1],
};

describe("the cursor after an add (ruling 3, part B)", () => {
  it.each(Object.entries(CENSUS))("%s calls each cursor helper as often as it has sites, and marks its rows", (file, [calls, marks]) => {
    const found = read(file);
    expect(found.calls, `${file}'s cursor helper calls`).toEqual(calls);
    expect(found.marks, `${file}'s data-row-first marks`).toBe(marks);
  });
});

// A reading's key counts within its requirement's block, and a certification draws several blocks:
// its mark carries the requirement's id, or Add another reading in a later block would put the
// cursor in an earlier block's reading of the same number (the review of part B, 2026-11-30).
describe("a certification reading's mark is the block's own", () => {
  it("marks each reading with the requirement's id and its key", () => {
    const file = "src/app/certs/[id]/RequirementBlock.tsx";
    const text = readFileSync(join(ERP, file), "utf8");
    expect(text).toContain("const readingMark = (key: number) => `${requirementId}:${key}`;");
    expect(text).toContain("data-row-first={readingMark(row.key)}");
    expect(text).toContain("rowKeysNow.current = rows.map((r) => readingMark(r.key));");
  });
});
