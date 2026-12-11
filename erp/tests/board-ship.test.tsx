import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { BoardTable, type BoardRow } from "@/app/board-parts/BoardTable";
import { BOARD_COLUMNS } from "@/lib/board-columns";
import type { Gate } from "@/lib/permission-ui";

// #1146 (owner ruling 2026-12-08, round 2 §2): Ship at the end of a board row. A fixed last cell
// outside the column chooser, its heading blank on screen and named for a screen reader; the button
// reads "Ship", is named "Ship order #N", and keeps its click from the row's, which opens the order.
// Only Open and Partially shipped rows that are not voided draw it.
const OPEN_GATE: Gate = { allowed: true, disabled: false, title: undefined };
const base: BoardRow = {
  id: "o1", orderNumber: 1042, customerId: "c1", customerCode: "DEMO", customerName: "Demo Shop",
  leadPartNumber: "P-1", poNumber: "PO-1", vsOrderNumber: "", qty: 100, weight: 10, shipped: 40,
  receivedDate: "2026-09-01", requestDate: "2026-09-10", targetDate: null,
  status: "OPEN", voided: false, light: "on_target", loadCount: 0, linked: false,
};
const table = (rows: BoardRow[], ship: { gate: Gate; launching: string | null; onShip: (r: BoardRow) => void } | undefined = { gate: OPEN_GATE, launching: null, onShip: () => {} }) =>
  <BoardTable rows={rows} visibleDefs={BOARD_COLUMNS} sort={{ sort: "orderNumber", dir: "desc" }}
              onToggleSort={() => {}} onOpenOrder={() => {}} ship={ship} />;
const html = (rows: BoardRow[], ship?: Parameters<typeof table>[1]) => renderToStaticMarkup(table(rows, ship));
const lastCell = (markup: string, tag: "td" | "th") => (markup.match(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "g")) ?? []).at(-1) ?? "";

describe("the board's Ship", () => {
  it("adds a last heading, blank on screen and named Ship, after every chosen column", () => {
    const markup = html([base]);
    expect(markup.match(/<th\b/g)).toHaveLength(BOARD_COLUMNS.length + 1);
    expect(lastCell(markup, "th")).toMatch(/<th [^>]*><span class="sr-only">Ship<\/span><\/th>/);
  });

  it.each(["OPEN", "PARTIAL_SHIPPED"] as const)("draws Ship, named for its order, on a %s row", (status) => {
    const cell = lastCell(html([{ ...base, status }]), "td");
    expect(cell).toMatch(/<button type="button" aria-label="Ship order #1042"[^>]*>Ship<\/button>/);
  });

  it("draws nothing on a voided row or one with nothing left to ship", () => {
    for (const row of [{ ...base, voided: true }, { ...base, status: "SHIPPED" as const }, { ...base, status: "INVOICED" as const }, { ...base, status: "REOPENED" as const }]) {
      expect(lastCell(html([row]), "td")).not.toContain("<button");
    }
  });

  it("is closed with the permission gate's title", () => {
    const cell = lastCell(html([base], { gate: { allowed: false, disabled: true, title: "Requires the Shipping create, Customers view and Orders view permissions." }, launching: null, onShip: () => {} }), "td");
    expect(cell).toContain('disabled=""');
    expect(cell).toContain('title="Requires the Shipping create, Customers view and Orders view permissions."');
  });

  it("reads Loading orders… on the row whose list is being read, and every Ship is closed meanwhile", () => {
    const markup = html([base, { ...base, id: "o2", orderNumber: 1043 }], { gate: OPEN_GATE, launching: "o1", onShip: () => {} });
    const buttons = markup.match(/<button type="button" aria-label="Ship order[^>]*>[^<]*<\/button>/g) ?? [];
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toContain(">Loading orders…</button>");
    expect(buttons[1]).toContain(">Ship</button>");
    for (const b of buttons) expect(b).toContain('disabled=""');
  });

  // Mutation: drop the stopPropagation and the row's click runs too.
  it("keeps its click from the row's, and launches its own row", () => {
    const onShip = vi.fn(); const stop = vi.fn();
    const rendered = BoardTable({ rows: [base], visibleDefs: BOARD_COLUMNS, sort: { sort: "orderNumber", dir: "desc" },
      onToggleSort: () => {}, onOpenOrder: () => {}, ship: { gate: OPEN_GATE, launching: null, onShip } });
    const tbody = rendered.props.children.props.children[1];
    const tr = tbody.props.children[0];
    const shipCell = tr.props.children[1];
    shipCell.props.children.props.onClick({ stopPropagation: stop });
    expect(stop).toHaveBeenCalledOnce();
    expect(onShip).toHaveBeenCalledExactlyOnceWith(base);
  });

  it("draws no cell when the board hands it no Ship", () => {
    const markup = renderToStaticMarkup(<BoardTable rows={[base]} visibleDefs={BOARD_COLUMNS} sort={{ sort: "orderNumber", dir: "desc" }}
                                                    onToggleSort={() => {}} onOpenOrder={() => {}} />);
    expect(markup.match(/<th\b/g)).toHaveLength(BOARD_COLUMNS.length);
  });

  it("is wired on the board with the permission gate and the row's own order and customer", () => {
    const page = readFileSync("src/app/page.tsx", "utf8");
    expect(page).toContain("ship={{ gate: shipPermissionGate(perms), launching: shipLaunch.launching,");
    expect(page).toContain("onShip: (row) => shipLaunch.launch({ id: row.id, orderNumber: row.orderNumber, customerId: row.customerId }) }}");
    expect(page).toContain('subtitle="Every order and where it stands: due dates, status, and what was ordered."');
  });
});
