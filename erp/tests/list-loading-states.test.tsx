// Ruling 7, PR 3 (owner rulings of 2026-11-26, the sentences of 2026-11-27): a list says
// `Loading…` while its read is out, its empty sentence only once a read has landed with no rows,
// and nothing of either beside a failed read, whose own message says what happened. The census is
// docs/execution/2026-11-26-ux-review/wording/r7-lists.md; this file pins the sites PR 3 built.
// The shared piece is rendered; each page's wiring is read from its source, as
// tests/false-empty-states.test.tsx reads its seven.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LoadedList } from "@/components/PageStatus";
import { CHECKING_ARCHIVES } from "@/app/admin/backups/run-control-state";

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../src/${path}`, import.meta.url)), "utf8");
const flat = (text: string) => text.replace(/\s+/g, " ");

describe("LoadedList", () => {
  const list = (loaded: boolean, failed: boolean, count: number) => renderToStaticMarkup(
    <LoadedList loaded={loaded} failed={failed} count={count} empty="No users yet."><table /></LoadedList>,
  );
  it("says Loading… while the read is out, and never the empty sentence or the table", () => {
    expect(list(false, false, 0)).toContain("Loading…");
    expect(list(false, false, 0)).not.toContain("No users yet.");
    expect(list(false, false, 0)).not.toContain("<table");
  });
  it("says nothing beside a failed first read: the read's own message is the page's", () => {
    expect(list(false, true, 0)).toBe("");
  });
  it("says the empty sentence only once a read landed with no rows", () => {
    expect(list(true, false, 0)).toContain("No users yet.");
    expect(list(true, false, 0)).not.toContain("<table");
  });
  it("draws the list once a read landed with rows, a later failed read included", () => {
    expect(list(true, false, 2)).toBe("<table></table>");
    expect(list(true, true, 2)).toBe("<table></table>");
  });
});

describe("the admin lists draw through LoadedList, flagged by their own read", () => {
  it.each([
    ["app/admin/users/page.tsx", "setUsers(u); setRoles(r); setUsersLoaded(true); setUsersFailed(false);",
      '<LoadedList loaded={usersLoaded} failed={usersFailed} count={users.length} empty="No users yet."'],
    ["app/admin/roles/page.tsx", "setRolesLoaded(true)", 'empty="No roles yet."'],
    ["app/admin/step-codes/page.tsx", "setCodesLoaded(true)", 'empty="No process step codes yet."'],
    ["app/admin/surcharges/page.tsx", "setRowsLoaded(true)", 'empty="No surcharges yet."'],
  ])("%s", (path, landing, list) => {
    const src = flat(read(path));
    expect(src).toContain(landing);
    expect(src).toContain(list);
    // A current read's failure stands the list down, whichever read it was (the mount's, or a write's
    // that superseded it; Codex on #1105); a write's refusal on the page's line does not.
    expect(src).toMatch(/if \(!latest\.isCurrent\(ticket\)\) return(?: false)?; set\w+Failed\(true\); \/\/ a current read failed[^\n]*? throw e;/);
    expect(src).not.toContain("failed={error !== null}");
  });
  it("Suggested parameters says there are none in place of a bare header", () => {
    expect(flat(read("app/admin/step-codes/page.tsx"))).toContain("No suggested parameters yet.");
  });
  it("Surcharges' scope list waits for the codes read", () => {
    expect(flat(read("app/admin/surcharges/page.tsx"))).toContain('{!rowsLoaded ? <p className="text-ink-500">Loading…</p>');
  });
  it("Part fields says it in a row above its Add row", () => {
    const src = flat(read("app/admin/part-fields/page.tsx"));
    expect(src).toContain("(!rowsLoaded && !rowsFailed) || (rowsLoaded && rows.length === 0)");
    expect(src).toContain('{rowsLoaded ? "No part fields yet." : "Loading…"}');
  });
});

describe("a section's list says Loading… until its first read lands, and nothing after it fails", () => {
  it("a part's Specifications", () => {
    const src = flat(read("app/parts/[id]/SpecsSection.tsx"));
    expect(src).toContain('{!linksReady && !linksFailed && <span className="text-sm text-ink-500">Loading…</span>}');
    expect(src).toContain("onError((e as Error).message); setLinksFailed(true);");
  });
  it("a part's Inspection requirements, in a row above its Add row", () => {
    const src = flat(read("app/parts/[id]/InspectionsSection.tsx"));
    expect(src).toContain("(!rowsReady && !rowsFailed) || (rowsReady && rows.length === 0)");
    expect(src).toContain('{rowsReady ? "No inspection requirements yet." : "Loading…"}');
    expect(src).toContain(").catch((e: unknown) => { setRowsFailed(true); throw e; })");
  });
  it.each([
    ["app/parts/[id]/PricingSection.tsx", ").catch((e: unknown) => { setRowsFailed(true); throw e; })"],
    ["app/customers/[id]/SurchargeOverridesSection.tsx", "if (latest.isCurrent(ticket)) setRowsFailed(true); throw e;"],
  ])("%s", (path, failure) => {
    const src = flat(read(path));
    expect(src).toContain("{!rowsReady && !rowsFailed && <p");
    expect(src).toContain(failure);
  });
  it("a customer's Receivables (a failed read sets loaded, beside its refusal)", () => {
    const src = flat(read("app/customers/[id]/ReceivablesSection.tsx"));
    expect(src).toContain('{!loaded && <p className="text-sm text-ink-500">Loading…</p>}');
    expect(src).toContain("setError((e as Error).message); setLoaded(true);");
  });
  it.each(["app/orders/[id]/CertificationsSection.tsx", "app/orders/[id]/InvoicesSection.tsx"])("the hub's %s", (path) => {
    const src = flat(read(path));
    expect(src).toContain('{!loaded ? ( <p className="text-sm text-ink-500">Loading…</p> ) : !loadError && rows.length === 0 ? (');
    expect(src).toContain("setLoadError((e as Error).message); setLoaded(true);");
  });
  it("a receipt batch's apply grid says it through its recovery notice, so the section adds no second line", () => {
    const src = flat(read("app/receivables/batches/[id]/BatchDetail.tsx"));
    expect(src).toContain("{grid.recoveryNotice && <DraftRecoveryNotice {...grid.recoveryNotice} />}");
    expect(src).not.toMatch(/grid\.view\.mode === "loading" &&/);
  });
  it("the Reports index", () => {
    expect(flat(read("app/reports/ReportsIndex.tsx")))
      .toContain('{!loaded ? ( <p className="text-sm text-ink-500">Loading…</p> ) : reports.length === 0 && !error ? (');
  });
});

describe("a read in flight says Loading…, in the one word", () => {
  it("Backups' archive check", () => {
    expect(CHECKING_ARCHIVES).toBe("Loading…");
  });
  it.each(["app/orders/[id]/LinesSection.tsx", "app/orders/new/QuoteLinkPicker.tsx"])("the quote re-pick in %s", (path) => {
    expect(read(path)).not.toContain("Checking quotes…");
  });
});
