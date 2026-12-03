import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { quoteTabs } from "@/lib/quote-tabs";
import { REFUSAL_BANNER } from "@/lib/ui-classes";
import { jsxTags, jsxTexts, mentions } from "./helpers/jsx-source";

// How the quote page is shaped since PR 3 of the UX redesign (spec §4.4; the owner's rulings of
// 2026-10-31 on #818): a PageHeader whose title keeps the status, Expired and Deleted badges inside
// the h1 (the flows read `/^Quote #\d+.*Expired/` as a heading), its actions the Unsaved badge,
// Discard changes, "Save quote" (the one primary), "Print quotation", Close/Reopen in More actions
// and "Delete quote" as the title-row DangerButton; three RecordTabs over the mounted sections from
// `src/lib/quote-tabs.ts`; the At-a-glance card from the loaded record; every reason dialog and the
// basis-change confirm through the modal; the Documents table headed Type / Created with an
// "Open PDF" link. Read as source, the way order-hub-shape.test.ts reads the hub: vitest has no DOM,
// and the editor's behaviour is its own lifted suites' (quote-load-waterfall, quote-save-read-overlap,
// unreadable-answer, …).

const PAGE = "src/app/quotes/[id]/QuoteDetail.tsx";
const src = readFileSync(fileURLToPath(new URL(`../${PAGE}`, import.meta.url)), "utf8");
const tags = jsxTags(PAGE);
const named = (name: string) => tags.filter((t) => t.name === name);
const squash = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ");

describe("the quote page's shape (PR 3)", () => {
  it("mounts one PageHeader whose title holds the number and the badges", () => {
    expect(named("PageHeader").length).toBe(1);
    const title = squash(named("PageHeader")[0].attr("title"));
    expect(title).toContain("Quote #{detail.quoteNumber}");
    expect(title).toContain("QUOTE_EXPIRED_LABEL");
    expect(title).toContain("Deleted");
    expect(named("h1").length).toBe(0);
  });

  it("holds the actions in the header: Save quote first, Print quotation, More actions, Delete quote", () => {
    const actions = squash(named("PageHeader")[0].attr("actions"));
    expect(actions).toContain("<UnsavedBadge dirty={dirty} />");
    expect(actions).toContain("Discard changes");
    expect(actions).toContain("Save quote");
    expect(actions).toContain("Print quotation");
    expect(actions).toContain("<ActionMenu");
    expect(actions).toContain("<DangerButton");
    const save = named("button").find((t) => t.attr("onClick") === "() => void save()");
    expect(save?.attr("className")).toBe("BUTTON_PRIMARY");
    expect(save?.attr("disabled")).toBe("editGate.disabled || !dirty || saving");
    const print = named("button").find((t) => t.attr("onClick") === "() => void printQuote()");
    expect(print?.attr("className")).toBe("BUTTON_NEUTRAL");
    expect(print?.attr("disabled")).toBe("!printGate.allowed || printing");
    expect(print?.attr("title")).toBe("printGate.title");
    const danger = named("DangerButton");
    expect(danger.length).toBe(1);
    expect(danger[0].attr("disabled")).toBe("deleteGate.disabled");
    expect(jsxTexts(PAGE, "DangerButton")).toEqual(["Delete quote"]);
    const menu = squash(named("ActionMenu")[0].attr("items"));
    expect(menu).toContain('label: "Close quote"');
    expect(menu).toContain("disabled: closeGate.disabled");
    expect(menu).toContain('label: "Reopen quote"');
    expect(menu).toContain("disabled: reopenGate.disabled");
    expect(src).not.toContain("Close…");
    expect(src).not.toContain("Reopen…");
    expect(src).not.toContain("Delete…");
  });

  it("mounts the three tabs over every section, once each, with the card beside them", () => {
    const tabs = named("RecordTabs");
    expect(tabs.length).toBe(1);
    expect(tabs[0].attr("label")).toBe("QUOTE_TAB_LABEL");
    expect(tabs[0].attr("tabs")).toBe("quoteTabs()");
    const panels = tabs[0].attr("panels") ?? "";
    const keys = quoteTabs().map((t) => t.key);
    for (const key of keys) expect(panels).toMatch(new RegExp(`(^|[{,\\s])${key}:`));
    for (const component of ["HistoryPanel", "QuoteDocumentsList", "BlockerPanel", "DraftRecoveryNotice", "AtAGlance"]) {
      expect(`${component}: ${named(component).length}`).toBe(`${component}: 1`);
    }
    for (const id of ["lines", "header", "documents", "history"]) {
      expect(tags.some((t) => t.attr("id") === id), id).toBe(true);
    }
    expect(squash(named("AtAGlance")[0].attr("rows"))).toContain('label: "Status"');
  });

  it("asks every reason and the basis change through the modal", () => {
    expect(src).not.toMatch(/\bprompt\(/);
    expect(src).not.toMatch(/\bconfirm\(/);
    expect(mentions(PAGE, "askReason")).toBe(4); // the import and three dialogs
    expect(mentions(PAGE, "askConfirm")).toBe(2); // the import and the basis change
    expect(mentions(PAGE, "reasonPromptText")).toBe(0);
  });

  it("carries the renames and the Documents columns", () => {
    expect(jsxTexts(PAGE, "th")).toEqual(expect.arrayContaining(["Type", "Created"]));
    expect(jsxTexts(PAGE, "th")).not.toContain("Document");
    expect(jsxTexts(PAGE, "th")).not.toContain("Printed");
    expect(jsxTexts(PAGE, "a")).toContain("Open PDF");
    expect(jsxTexts(PAGE, "button")).toContain("Add quote line");
    expect(named("Combobox").map((t) => t.attr("placeholder"))).toContain("Add operation");
    expect(src).not.toContain("Add operation: code…");
    expect(src).not.toContain(">Add line<");
  });

  it("registers its two halves as two sections", () => {
    expect(src).toContain("useUnsavedSection(Object.keys(patch).length > 0, QUOTE_DETAILS_SECTION, undefined, { recoverable: true })");
    expect(src).toContain("useUnsavedSection(linesDirty || breakDraftStarted, QUOTE_LINES_SECTION, undefined, { recoverable: true })");
  });

  // Owner ruling 7 of 2026-11-27: a refused Save quote opens the tab of its first refused box and
  // puts the cursor there. The ids a refusal answers are `src/lib/quote-box-ids.ts`'s; nothing but
  // this proves each id sits on the box that holds that field, and on the tab the leaf names.
  it("asks RecordTabs to open the refused box's tab", () => {
    expect(named("RecordTabs")[0].attr("open")).toBe("refusedOpen");
    expect(src).toContain("const [refusedOpen, setRefusedOpen] = useState<{ id: string; key: string } | null>(null);");
  });

  it("puts each refusable box's id on the box that holds that field, and on no other", () => {
    const boxes = tags.filter((t) => t.attr("id") !== undefined && ["input", "textarea", "select"].includes(t.name))
      .map((t) => `${t.attr("id")} = ${t.name} ${t.attr("value")}`);
    expect(boxes).toEqual([
      // A line's card, in the order the file draws it: the free-text line's four, then every line's quantity.
      'quoteLineBoxId(line.key, "partNumber") = input line.partNumberText',
      'quoteLineBoxId(line.key, "name") = input line.partNameText',
      'quoteLineBoxId(line.key, "eachWeight") = input line.eachWeight',
      'quoteLineBoxId(line.key, "description") = input line.partDescriptionText',
      'quoteLineBoxId(line.key, "quotedQty") = input line.quotedQty',
      // An operation's three charges and its notes, then a break's two cells.
      'quoteOperationBoxId(price.key, "setupCharge") = input price.setupCharge',
      'quoteOperationBoxId(price.key, "unitPrice") = input price.unitPrice',
      'quoteOperationBoxId(price.key, "minimumCharge") = input price.minimumCharge',
      'quoteOperationBoxId(price.key, "notes") = input price.notes',
      'quoteBreakBoxId(b.key, "threshold") = input b.threshold',
      'quoteBreakBoxId(b.key, "price") = input b.price',
      // The header's three dates and three texts.
      "QUOTE_BOX.quoteDate = input header.quoteDate",
      "QUOTE_BOX.effectiveDate = input header.effectiveDate",
      "QUOTE_BOX.expiryDate = input header.expiryDate",
      "QUOTE_BOX.rfqNumber = input header.rfqNumber",
      "QUOTE_BOX.notes = textarea header.notes",
      "QUOTE_BOX.internalNotes = textarea header.internalNotes",
    ]);
  });

  it("draws the header's boxes in the Details & wording panel and the rows' boxes in Parts & pricing", () => {
    const at = (text: string) => { const i = src.indexOf(text); expect(i, text).toBeGreaterThan(-1); expect(src.indexOf(text, i + 1), text).toBe(-1); return i; };
    const [lines, header, documents] = ['<section id="lines"', '<section id="header"', '<section id="documents"'].map(at);
    expect(lines < header && header < documents).toBe(true);
    for (const key of ["quoteDate", "effectiveDate", "expiryDate", "rfqNumber", "notes", "internalNotes"]) {
      const i = at(`id={QUOTE_BOX.${key}}`);
      expect(i > header && i < documents, key).toBe(true);
    }
    // Every row's box is drawn by `lineCard`, which only the Lines section calls.
    const card = at("function lineCard(line: LineForm, index: number) {"); const cardEnd = at("<PageHeader");
    for (const id of ["quoteLineBoxId(line.key,", "quoteOperationBoxId(price.key,", "quoteBreakBoxId(b.key,"]) {
      let i = src.indexOf(`id={${id}`); expect(i, id).toBeGreaterThan(-1);
      for (; i !== -1; i = src.indexOf(`id={${id}`, i + 1)) expect(i > card && i < cardEnd, id).toBe(true);
    }
    const call = at("{lines.map((line, i) => lineCard(line, i))}");
    expect(call > lines && call < header).toBe(true);
  });

  // Owner ruling of 2026-11-28: after a refused Save jumps to its first refused box the banner is
  // still in view, as New shipment's is (R13). Both pages read the one composite
  // (`REFUSAL_BANNER`, pinned in ui-classes.test.ts); this pins the quote page to it.
  it("draws its banner through the shared sticky composite, and only while there is something to show", () => {
    const banners = named("p").filter((t) => t.attr("className") === "REFUSAL_BANNER");
    expect(banners.length).toBe(1);
    // The paragraph is as it was but for its classes: no role, the same text, the same condition.
    expect(banners[0].text).toBe("<p className={REFUSAL_BANNER}>");
    expect(squash(src)).toContain("{(error ?? permsError) && ( <p className={REFUSAL_BANNER}>{error ?? permsError}</p> )}");
    // Nothing else on the page sticks, so with no banner nothing sticky is left behind.
    expect(src).not.toMatch(/\bsticky\b/);
    expect(mentions(PAGE, "REFUSAL_BANNER")).toBe(2); // the import and the banner
  });

  it("keeps the banner where it sat: under the title row and the recovery notice, above the tabs", () => {
    const at = (text: string) => { const i = src.indexOf(text); expect(i, text).toBeGreaterThan(-1); return i; };
    const banner = at("<p className={REFUSAL_BANNER}>");
    expect(at("      {notice}\n") < banner).toBe(true);
    expect(banner < at("{printError && <p")).toBe(true);
    expect(banner < at("<RecordTabs ")).toBe(true);
    expect(at("<PageHeader") < banner).toBe(true);
  });

  it("is still the paragraph the E2E reader finds: `redLine`'s selector matches the composite", () => {
    const reader = readFileSync(fileURLToPath(new URL("../e2e/lib/refusal-lines.mjs", import.meta.url)), "utf8");
    const selector = /export function redLine\(page\) \{\s*return page\.locator\("([^"]+)"\);/.exec(reader)?.[1];
    expect(selector).toBe("p.whitespace-pre-line.bg-red-50");
    const [tag, ...classes] = selector!.split(".");
    const banner = named(tag).filter((t) => t.attr("className") === "REFUSAL_BANNER");
    expect(banner.length).toBe(1);
    expect(classes.length).toBe(2);
    for (const token of classes) expect(REFUSAL_BANNER.split(" "), token).toContain(token);
    // No other paragraph on the page keeps line breaks, so the reader finds the banner alone.
    expect(named("p").filter((t) => (t.attr("className") ?? "").includes("whitespace-pre-line")).map((t) => t.text)).toEqual([]);
  });
});
