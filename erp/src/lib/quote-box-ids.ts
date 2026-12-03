// The quote page's box ids, for the jump to the first refused box and the `aria-invalid` marks of
// a refused Save quote (owner ruling 7 of 2026-11-27, on ruling 17's first PRs: the quote page
// does what New shipment's refused Save does, R13). The page's Save is one whole-form Save over
// three tabs, so the first refused box may sit on a tab that is not open: `quoteTabForBox` names
// its tab, and the page asks `RecordTabs` to open that tab's section (`QUOTE_TAB_ANCHOR`) before
// it focuses the box. Import-free but for a type; the page, `quote-form.ts` (`linesPayload`) and
// `quote-recovery.ts` (`prepareQuoteSave`) all read it. The labels stay as they are: flows find
// boxes by them.
//
// A row's box is named by the key the form already holds for that row (`LineForm.key`,
// `PriceForm.key`, `BreakForm.key`: the stored row's id, or the `new-N` the draft minted), never by
// its place: the keys are unique across the whole tree, a moved row keeps its id, and the id's
// first word says which kind of row it is, so a line and an operation can never share one.
import type { QuoteTabKey } from "./quote-tabs";

/** The header's boxes a refused Save can name: the three dates and the three texts with a limit. */
export const QUOTE_BOX = {
  quoteDate: "quote-quote-date",
  effectiveDate: "quote-effective-date",
  expiryDate: "quote-expiry-date",
  rfqNumber: "quote-rfq-number",
  notes: "quote-notes",
  internalNotes: "quote-internal-notes",
} as const;

/** A line's refusable boxes. The first four are a free-text line's own (a linked line does not
 *  draw them and is never refused for them); `quotedQty` is every line's. */
export type QuoteLineBox = "partNumber" | "name" | "eachWeight" | "description" | "quotedQty";
export function quoteLineBoxId(lineKey: string, box: QuoteLineBox): string {
  return `quote-line-${lineKey}-${box}`;
}

/** An operation's refusable boxes: its three charges and its Quote notes. */
export type QuoteOperationBox = "setupCharge" | "unitPrice" | "minimumCharge" | "notes";
export function quoteOperationBoxId(priceKey: string, box: QuoteOperationBox): string {
  return `quote-operation-${priceKey}-${box}`;
}

/** A price break's two cells. */
export function quoteBreakBoxId(breakKey: string, box: "threshold" | "price"): string {
  return `quote-break-${breakKey}-${box}`;
}

/** The tabs that hold a refusable box (Documents & history holds none). */
export type QuoteBoxTab = Extract<QuoteTabKey, "parts" | "details">;

/** The tab a refusable box sits on: a line's, an operation's and a break's on Parts & pricing,
 *  everything else (the header's dates and texts) on Details & wording. */
export function quoteTabForBox(id: string): QuoteBoxTab {
  return /^quote-(line|operation|break)-/.test(id) ? "parts" : "details";
}

/** The section `RecordTabs`' `open` is asked for to show a tab: an id that tab already answers to
 *  (`quoteTabs()`'s `ids`, the sections QuoteDetail.tsx mounts), so `quote-tabs.ts` is unchanged. */
export const QUOTE_TAB_ANCHOR: Record<QuoteBoxTab, string> = { parts: "lines", details: "header" };
