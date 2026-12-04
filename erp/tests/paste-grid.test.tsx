// "Paste from spreadsheet" prints a row's line as the server wrote it (owner ruling 17 of the
// 2026-11-26 screen review, PR 5). The grid used to write `Row <n>: ` in front of every message,
// which could not produce a decimal cell's `Row 3, Each weight (lb): …` and printed the two
// quoted-cell sentences' row twice (`Row 2: Row 2: unterminated quoted cell`).
//
// This repo has no DOM test environment, so the grid is proven in two halves, the BackupBanner
// precedent: its result is a presentational view rendered to static markup, and its `submit` is
// the production function run over an environment the test builds (tests/helpers/lift-callback.ts,
// as tests/unreadable-answer.test.ts runs it for an answer that could not be read).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PasteGrid, PasteOutcome, type PasteShown } from "@/components/PasteGrid";
import { UnreadableAnswerError } from "@/lib/fetcher";
import { pasteTooLong } from "@/lib/paste-entry";
import { callback } from "./helpers/lift-callback";

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../src/${path}`, import.meta.url)), "utf8");
const flat = (text: string) => text.replace(/\s+/g, " ");

const markup = (result: PasteShown) => renderToStaticMarkup(<PasteOutcome result={result} />);
/** Each list item's text, in order, exactly as drawn. */
const items = (html: string) => [...html.matchAll(/<li>(.*?)<\/li>/g)].map((m) => m[1]);
const TOO_LONG = "The paste is too long. Use at most 200,000 characters.";

describe("the grid prints each line as the server wrote it", () => {
  it("a text row, a decimal row, a quoted-cell error and a failed request, each verbatim and once", () => {
    const html = markup({
      created: 1,
      errors: [
        { row: 3, message: "Row 3: Code is required." },
        { row: 3, message: "Row 3, Each weight (lb): must be greater than zero." },
        { row: 2, message: "Row 2: unterminated quoted cell" },
        { row: 0, message: "Request failed (503)" },
      ],
    });
    expect(items(html)).toEqual([
      "Row 3: Code is required.",
      "Row 3, Each weight (lb): must be greater than zero.",
      "Row 2: unterminated quoted cell",
      "Request failed (503)",
    ]);
    expect(html).toContain('<p class="text-success-700">1 row(s) created.</p>');
  });

  // A source pin, not a rendered proof: static markup draws every item whatever its key.
  it("the list is keyed by place, not by row", () => {
    expect(flat(read("components/PasteGrid.tsx"))).toContain("result.errors.map((e, index) => <li key={index}>{e.message}</li>)");
  });

  it("a result with no count shows no count line", () => {
    const html = markup({ created: null, errors: [{ row: 0, message: TOO_LONG }] });
    expect(items(html)).toEqual([TOO_LONG]);
    expect(html).not.toContain("row(s) created.");
  });
});

describe("a paste over the limit is refused before it is sent (T-61, T-109, T-141)", () => {
  /** The grid's own `submit` over a typed `text`. `log` holds each result shown and each call of
   *  the parent's `onDone`, in order. */
  function submit(text: string) {
    const log: unknown[] = [];
    const api = vi.fn(() => Promise.resolve({ created: 1, errors: [] }));
    const handler = callback<() => Promise<void>>("components/PasteGrid.tsx", "PasteGrid", "submit", {
      endpoint: "/api/customers/paste", text, api, UnreadableAnswerError, pasteTooLong, setBusy: vi.fn(),
      setResult: (result: unknown) => { log.push(result); },
      onDone: () => { log.push("onDone"); },
    });
    return { handler, log, api };
  }

  it("200,001 characters: the sentence, no count, nothing sent and the list not read again", async () => {
    const g = submit(`ACME\tAcme\n${" ".repeat(200_001 - 10)}`);
    await g.handler();
    expect(g.api).not.toHaveBeenCalled();
    expect(g.log).toEqual([{ created: null, errors: [{ row: 0, message: TOO_LONG }] }]);
    const html = markup(g.log[0] as PasteShown);
    expect(items(html)).toEqual([TOO_LONG]);
    expect(html).not.toContain("row(s) created.");
  });

  it("exactly 200,000 characters is sent as typed", async () => {
    const text = `ACME\tAcme\n${" ".repeat(200_000 - 10)}`;
    const g = submit(text);
    await g.handler();
    expect(g.api).toHaveBeenCalledTimes(1);
    expect(g.api).toHaveBeenCalledWith("/api/customers/paste", { method: "POST", body: JSON.stringify({ text }) });
    expect(g.log).toEqual([{ created: 1, errors: [] }, "onDone"]);
  });
});

describe("the hint above the grid names the columns by their labels", () => {
  const hint = (columns: string[]) =>
    renderToStaticMarkup(<PasteGrid endpoint="/api/x/paste" columns={columns} onDone={() => {}} />);
  it("draws the labels it is handed, in order", () => {
    expect(hint(["Code", "Name", "Default PO", "Order notes"]))
      .toContain("Columns, in order: <strong>Code · Name · Default PO · Order notes</strong>");
  });
  it("the Customers list, the Parts list and the pick lists each hand it the list the server's sentence reads", () => {
    expect(flat(read("app/customers/page.tsx"))).toContain('<PasteGrid endpoint="/api/customers/paste" columns={[...CUSTOMER_PASTE_LABELS]}');
    expect(flat(read("app/parts/page.tsx"))).toContain('<PasteGrid endpoint="/api/parts/paste" columns={[...PART_PASTE_LABELS]}');
    expect(flat(read("components/ReferenceTable.tsx"))).toContain("columns={referencePasteLabels(kind)}");
    expect(flat(read("server/customers.ts"))).toContain("overflowError(record.fields, CUSTOMER_PASTE_LABELS)");
    expect(flat(read("server/parts.ts"))).toContain("overflowError(record.fields, PART_PASTE_LABELS)");
    expect(flat(read("server/paste.ts"))).toContain("const labels = referencePasteLabels(kind);");
    expect(flat(read("server/paste.ts"))).toContain("overflowError(record.fields, labels)");
  });
});
