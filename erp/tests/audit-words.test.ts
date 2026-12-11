// History and the Audit log name an audit row's action and entity in words (#1172, owner go
// 2026-12-10); the stored words stay what the route filters on.
import { describe, expect, it } from "vitest";
import { jsxTags, jsxTexts } from "./helpers/jsx-source";
import { SNAPSHOT_INCLUDE } from "@/server/audit";
import {
  AUDIT_ACTION_LABELS, AUDIT_ENTITY_LABELS, AUDIT_ENTITY_OPTIONS, auditActionLabel, auditEntityLabel,
} from "@/lib/audit-words";

describe("the audit words", () => {
  it("name the three stored actions", () => {
    expect(AUDIT_ACTION_LABELS).toEqual({ create: "Created", update: "Changed", delete: "Deleted" });
  });

  it("name every entity an audit row is written under: each auditable model, and backup", () => {
    expect(Object.keys(AUDIT_ENTITY_LABELS).sort()).toEqual([...Object.keys(SNAPSHOT_INCLUDE), "backup"].sort());
    for (const [entity, label] of Object.entries(AUDIT_ENTITY_LABELS)) {
      expect(label, entity).not.toBe(entity);
      expect(label, entity).toMatch(/^[A-Z]/);
    }
  });

  it("names no two entities alike, so the filter's options are told apart", () => {
    const labels = Object.values(AUDIT_ENTITY_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
    expect(AUDIT_ENTITY_OPTIONS.map((o) => o.label)).toEqual([...labels].sort((a, b) => a.localeCompare(b)));
  });

  it("shows a word it does not hold as stored, and a prototype key as stored", () => {
    expect(auditActionLabel("restore")).toBe("restore");
    expect(auditEntityLabel("shipment")).toBe("shipment");
    expect(auditEntityLabel("toString")).toBe("toString");
    expect(auditActionLabel("customerAddress")).toBe("customerAddress");
    expect(auditEntityLabel("customerAddress")).toBe("Customer address");
  });
});

describe("the screens read them", () => {
  it("History prints the action through auditActionLabel", () => {
    const spans = jsxTexts("src/components/HistoryPanel.tsx", "span").join("\n");
    expect(spans).toContain("{auditActionLabel(e.action)}");
    expect(spans).not.toMatch(/\{e\.action\}/);
  });

  it("the Audit log's Entity and Action cells read the words", () => {
    const cells = jsxTexts("src/app/admin/audit/page.tsx", "td").join("\n");
    expect(cells).toContain("{auditEntityLabel(e.entity)}");
    expect(cells).toContain("{auditActionLabel(e.action)}");
    expect(cells).not.toMatch(/\{e\.(entity|action)\}/);
  });

  it("the Entity filter is a pick list of the entities by name", () => {
    const page = "src/app/admin/audit/page.tsx";
    expect(jsxTags(page).filter((t) => t.name === "input").map((t) => t.attr("placeholder"))).toEqual(["Actor name"]);
    expect(jsxTags(page).find((t) => t.name === "select")?.attr("aria-label")).toBe("Entity");
    expect(jsxTexts(page, "option")).toEqual(["All entities", "{o.label}"]);
  });
});
