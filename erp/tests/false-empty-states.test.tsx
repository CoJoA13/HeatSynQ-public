// A screen never states a result it has not read. Seven sites the 2026-11-26 screen review found
// printing an empty sentence, a zero or a denial before a read landed or after it failed:
//
//   - the Close screen's Closed periods: "No period has been closed yet." after a failed read
//     (its Close button's hold is tests/close-screen.test.ts's);
//   - A/R aging, Statements and Close: "Requires the Receivables view permission." while the permission read is
//     out, and for good after it fails;
//   - a part's Operation prices: "No priced operations yet" before the read and after it fails;
//   - the Orders board: "No orders match these filters." under a failed read (its states are
//     ruling 7's `FilteredList` now, tests/filtered-list-states.test.tsx);
//   - the templates list: "No templates yet" under every type before the read lands;
//   - Attachments: "No attachments." before the read lands and beside a failed one;
//   - Sales, Payments and the scoreboard: totals and six zeros before the first result.
//
// The shared pieces are rendered; each page's wiring is read from its source, as
// tests/read-and-row-slots.test.ts reads its five.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GateNotice } from "@/lib/report-ui";
import { listStatus } from "@/lib/list-status";
import { gate } from "@/lib/permission-ui";

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../src/${path}`, import.meta.url)), "utf8");
const flat = (text: string) => text.replace(/\s+/g, " ");

describe("the three-state gate notice", () => {
  // Ruling 13: the gate carries the state (`unread`), and the shared notice draws it.
  const notice = (held: Parameters<typeof gate>[0]) => renderToStaticMarkup(
    <GateNotice header={<h1>A/R aging</h1>} gate={gate(held, "receivables.view")} />,
  );
  it("says Loading… while the permission read is out, never the denial", () => {
    expect(notice(undefined)).toContain("Loading…");
    expect(notice(undefined)).not.toContain("Requires the Receivables view permission.");
  });
  it("shows a failed permission read with its error, never the denial", () => {
    expect(notice({ failedRead: "Request failed (503)" })).toContain("Your permissions could not be loaded: Request failed (503)");
    expect(notice({ failedRead: "Request failed (503)" })).not.toContain("Requires the Receivables view permission.");
  });
  it("says the denial once the permissions are read and do not allow it", () => {
    expect(notice([])).toContain("Requires the Receivables view permission.");
  });
});

describe("A/R aging, Statements and Close gate through it", () => {
  it.each([
    ["app/receivables/aging/AgingReport.tsx"],
    ["app/receivables/statements/Statements.tsx"],
    ["app/receivables/close/Close.tsx"],
  ])("%s", (path) => {
    const src = flat(read(path));
    // The gate alone decides the three states; no dead "You do not have permission" fallback stays.
    expect(src).toContain("if (!viewGate.allowed) { return ( <GateNotice");
    expect(src).toContain("gate={viewGate}");
    expect(src).not.toContain("You do not have permission");
  });
});

describe("the Close screen's Closed periods list", () => {
  const src = flat(read("app/receivables/close/Close.tsx"));
  it("says nothing is closed only for a read that landed, and shows a failed read on its own line", () => {
    expect(src).toContain("{listLoaded && !listError && closedPeriods.length === 0 && (");
    expect(src).not.toContain("{listLoaded && closedPeriods.length === 0 && (");
    expect(src).toContain('{listError && <p className="text-sm text-red-700">{listError}</p>}');
  });
  it("hands the Close button's title where that read stands", () => {
    expect(src).toContain("periodsRead: periodsRead(listLoaded, listError)");
  });
});

describe("a part's Operation prices", () => {
  it("says there are none only once its read has landed", () => {
    const src = flat(read("app/parts/[id]/PricingSection.tsx"));
    expect(src).toContain("{rowsReady && rows.length === 0 && (");
    expect(src).not.toContain("{rows.length === 0 && (");
  });
});

describe("the Orders board", () => {
  it("says nothing of its rows when the read failed (ruling 7's FilteredList; tests/filtered-list-states.test.tsx)", () => {
    expect(flat(read("app/page.tsx"))).toContain("filteredListState({ landedFor, key: query, failed: error !== null, count: rows.length })");
    expect(flat(read("app/board-parts/BoardTable.tsx"))).not.toContain("No orders match these filters.");
  });
});

describe("the templates list", () => {
  const src = flat(read("app/admin/templates/page.tsx"));
  it("knows where its read stands, and a failed refresh never unsets a read that landed", () => {
    expect(src).toContain('useState<"loading" | "ready" | "failed">("loading")');
    expect(src).toContain('setRows(data); setListRead("ready");');
    expect(src).toContain('setListRead((cur) => (cur === "ready" ? cur : "failed"));');
  });
  it("says a type has no templates only for a read that landed, and Loading… before it", () => {
    expect(src).toContain('{templates.length === 0 && listRead !== "failed" && (');
    expect(src).toContain('{listRead === "ready" ? "No templates yet" : "Loading…"}');
  });
  it("says Loading… for a clicked template whose read is out, and nothing once that read failed", () => {
    expect(src).toContain('{selected === null ? "Select a template to manage its versions." : "Loading…"}');
    expect(src).toContain("detailFailed ? null : <p");
    expect(src).toContain("setDetailFailed(false); if (selected === null) { setDetail(null); return; }");
    expect(src).toContain("{ setError((e as Error).message); setDetailFailed(true); }");
  });
});

describe("Attachments", () => {
  const src = flat(read("components/AttachmentsSection.tsx"));
  it("reads its list through listStatus, keyed by the record the rows were read for", () => {
    expect(src).toContain("const listKey = `${owner}:${ownerId}`;");
    expect(src).toContain("setRows(data); setLoadedFor(listKey);");
    expect(src).toContain('error: loadedFor === listKey ? null : error?.source === "load" ? error.message : null,');
    expect(src).toContain("loadedFor, key: listKey, count: rows.length,");
    expect(src).toContain('<ListStatus status={status} empty="No attachments." />');
    expect(src).not.toContain("{rows.length === 0 ? (");
  });
  it("the status it draws from: loading before the read, error beside a failed one, empty only after", () => {
    const at = (loadedFor: string | null, error: string | null) => listStatus({ allowed: true, error, loadedFor, key: "/a", count: 0 });
    expect(at(null, null)).toBe("loading");
    expect(at(null, "Request failed (503)")).toBe("error");
    expect(at("/a", null)).toBe("empty");
  });
});

describe("Sales, Payments and the scoreboard", () => {
  it.each(["app/reports/sales/SalesReport.tsx", "app/reports/payments/PaymentsReport.tsx"])("%s draws its totals only once a result is on screen", (path) => {
    const src = flat(read(path));
    expect(src).toContain("const { exportable, showingStale } = exportState(appliedQuery, query);");
    expect(src).toContain('{exportable && ( <p className="mb-2 text-sm text-ink-500">');
  });
  it("the scoreboard shows the missing mark in every Value until a result is on screen", () => {
    const src = flat(read("app/reports/scoreboard/Scoreboard.tsx"));
    expect(src).toContain("const { exportable, showingStale } = exportState(appliedQuery, query);");
    expect(src).toContain("const shown = (value: string) => (exportable ? value : MISSING);");
    expect(src.match(/value: shown\(/g)).toHaveLength(6);
    expect(src).not.toMatch(/value: format(?:Number|Money)\(/);
  });
});
