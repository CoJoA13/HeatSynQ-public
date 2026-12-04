// The customer page's tabs, subtitle and card words (spec 2026-10-30-ux-redesign-design.md §4.3–
// §4.4; the UX redesign PR 8, owner 2026-11-01 on #823): the file's six tabs over the page's
// mounted sections. The page is blur-saves and row actions, and no section of it registers unsaved
// work but for one case: a text box that holds a text too long to save registers under its own
// name (ruling 17, PR 7b; src/lib/held-texts.ts). For a HEADER box the tab that draws it lists
// that name in `sections`, so the tab badges. The names are typed here, not imported, as the order
// hub's leaf types its own (it stays plain for a reader under plain node);
// tests/customer-header-held-boxes.test.ts holds them to `CUSTOMER_HEADER_TEXTS`
// (src/lib/customer-boxes.ts) and to the tab each box is drawn on. A saved address's or contact's
// box registers under a name that carries its row (`Address 2: Street`), which no list here can
// hold, so Addresses & contacts lists none: the page tells `RecordTabs` itself while a row's box
// holds a text (`alsoUnsaved`, src/components/RecordTabs.tsx). The ids are the sections a hash
// may target. The subtitle reads the code, the active flag and a division's parent ("Main
// account" is a #823 item). Client-safe; the E2E helpers read the tabs under plain node.
import type { RecordTab } from "./record-tabs";
import { formatMoney } from "./format";

export const CUSTOMER_TAB_LABEL = "Customer sections";

export function customerTabs(): RecordTab[] {
  return [
    {
      key: "overview", label: "Overview & notes", ids: ["identity", "standing-notes"],
      sections: ["Customer code", "Customer name", "Phone", "Standing notes: At order entry", "Standing notes: At shipping", "Standing notes: At invoicing"],
    },
    { key: "addresses", label: "Addresses & contacts", sections: [], ids: ["addresses", "contacts"] },
    { key: "terms", label: "Terms & billing", sections: ["Default PO", "Invoice folder"], ids: ["commercial", "surcharge-overrides"] },
    { key: "defaults", label: "Defaults & documents", sections: [], ids: ["order-defaults", "document-templates"] },
    { key: "receivables", label: "Receivables", sections: [], ids: ["receivables"] },
    { key: "history", label: "History", sections: [], ids: ["history"] },
  ];
}

/** The page's subtitle: the code, Active or Inactive, and "Division of <parent>" for a division. */
export function customerSubtitle(c: { code: string; active: boolean; parentCode: string | null }): string {
  return [c.code, c.active ? "Active" : "Inactive", ...(c.parentCode ? [`Division of ${c.parentCode}`] : [])].join(" · ");
}

/** The card's Open balance: the Receivables section's Net once its read has landed, "—" before. */
export function openBalanceText(net: number | null): string {
  return net === null ? "—" : formatMoney(net);
}
