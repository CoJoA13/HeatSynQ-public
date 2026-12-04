// The Users page's tabs and words (spec 2026-10-30-ux-redesign-design.md §4.3–§4.4; the UX redesign
// PR 12, owner 2026-11-02 on #827): User list and Selected user, every panel mounted. The page is
// blur-saves and row actions, and registers no unsaved work but for one case: the selected user's
// Display name or Title registers under its own name while it holds a text too long to save
// (ruling 17, PR 7c, for Title; the owner's answer 4 of 2026-11-29 for Display name;
// src/lib/held-texts.ts), and Selected user lists both names, in the order the card draws them, so
// the tab badges. The names are typed here, not imported (the leaf stays plain for a reader under
// plain node), and tests/user-held-boxes.test.tsx holds them to `USER_DISPLAY_NAME` and
// `USER_TITLE` (src/lib/user-boxes.ts). The ids are
// what the page's `open` requests name. Client-safe; the E2E helpers read the tabs under plain
// node.
import type { RecordTab } from "./record-tabs";

export const USER_TAB_LABEL = "User sections";

export function userTabs(): RecordTab[] {
  return [
    { key: "list", label: "User list", sections: [], ids: ["user-list", "new-user"] },
    { key: "selected", label: "Selected user", sections: ["Display name", "Title"], ids: ["selected-user"] },
  ];
}

export const NO_USER_SELECTED = "Select a user to view their details.";

/** The list's Signature cell: the flag only, never the bytes (#160). */
export const signatureText = (hasSignature: boolean): string => (hasSignature ? "Present" : "Not set");
