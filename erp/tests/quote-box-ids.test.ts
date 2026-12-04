// The quote page's box ids (owner ruling 7 of 2026-11-27 on ruling 17's first PRs): a refused Save
// quote opens the tab of its first refused box and puts the cursor there, as New shipment's does
// (R13). The ids, the tab each sits on and the section `RecordTabs` is asked to open are pure
// leaves; `quote-form-refusals` and `quote-recovery` prove which id each refusal answers, and
// `quote-page-shape` that each id is on its own box.
import { describe, expect, it } from "vitest";
import { openDecision } from "@/lib/record-tabs";
import {
  QUOTE_BOX, QUOTE_TAB_ANCHOR, quoteBreakBoxId, quoteLineBoxId, quoteOperationBoxId, quoteTabForBox,
} from "@/lib/quote-box-ids";
import { quoteTabs } from "@/lib/quote-tabs";

describe("the quote page's box ids", () => {
  it("names the header's six refusable boxes", () => {
    expect(QUOTE_BOX).toEqual({
      quoteDate: "quote-quote-date", effectiveDate: "quote-effective-date", expiryDate: "quote-expiry-date",
      rfqNumber: "quote-rfq-number", notes: "quote-notes", internalNotes: "quote-internal-notes",
    });
  });

  it("names a row's box by the row's own key, never its place, so a reorder keeps the id", () => {
    expect(quoteLineBoxId("line-a", "partNumber")).toBe("quote-line-line-a-partNumber");
    expect(quoteLineBoxId("new-3", "quotedQty")).toBe("quote-line-new-3-quotedQty");
    expect(quoteOperationBoxId("price-a", "notes")).toBe("quote-operation-price-a-notes");
    expect(quoteBreakBoxId("break-a", "threshold")).toBe("quote-break-break-a-threshold");
  });

  it("gives every box of every row a different id, a line, an operation and a break of one key included", () => {
    const ids = [
      ...Object.values(QUOTE_BOX),
      ...(["partNumber", "name", "eachWeight", "description", "quotedQty"] as const).flatMap((b) => [quoteLineBoxId("k1", b), quoteLineBoxId("k2", b)]),
      ...(["setupCharge", "unitPrice", "minimumCharge", "notes"] as const).flatMap((b) => [quoteOperationBoxId("k1", b), quoteOperationBoxId("k2", b)]),
      ...(["threshold", "price"] as const).flatMap((b) => [quoteBreakBoxId("k1", b), quoteBreakBoxId("k2", b)]),
    ];
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(6 + 10 + 8 + 4);
    // None is a section id a tab already answers to, or a tab's or a panel's own id.
    for (const id of ids) expect(["lines", "header", "documents", "history"].includes(id) || /^(tab|panel)-/.test(id), id).toBe(false);
  });

  it("names the tab each box sits on: the header's on Details & wording, every row's on Parts & pricing", () => {
    for (const id of Object.values(QUOTE_BOX)) expect(`${id}: ${quoteTabForBox(id)}`).toBe(`${id}: details`);
    expect(quoteTabForBox(quoteLineBoxId("line-a", "partNumber"))).toBe("parts");
    expect(quoteTabForBox(quoteLineBoxId("new-1", "quotedQty"))).toBe("parts");
    expect(quoteTabForBox(quoteOperationBoxId("price-a", "unitPrice"))).toBe("parts");
    expect(quoteTabForBox(quoteBreakBoxId("new-9", "price"))).toBe("parts");
  });

  it("asks RecordTabs for a section its tab holds, so the real open decision selects that tab", () => {
    const tabs = quoteTabs();
    const open = (boxId: string, key: string) => ({ id: QUOTE_TAB_ANCHOR[quoteTabForBox(boxId)], key });
    expect(openDecision(null, open(QUOTE_BOX.notes, "1"), tabs)).toEqual({ honoured: "1", select: "details" });
    expect(openDecision(null, open(quoteOperationBoxId("price-a", "notes"), "1"), tabs)).toEqual({ honoured: "1", select: "parts" });
    // A second refusal takes a fresh key, so the same tab is opened again after the operator left it.
    expect(openDecision("1", open(QUOTE_BOX.notes, "2"), tabs)).toEqual({ honoured: "2", select: "details" });
    // The same key again selects nothing: the operator's own choice of tab stands.
    expect(openDecision("2", open(QUOTE_BOX.notes, "2"), tabs)).toEqual({ honoured: "2", select: null });
    expect(QUOTE_TAB_ANCHOR).toEqual({ parts: "lines", details: "header" });
  });
});
