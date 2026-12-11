// A button's word starts with a capital (#1147 item 6, owner ruling 2026-12-07): the pick lists'
// History and Delete, and Make default, Close, Change, Reset to auto, Overridden — reset to
// resolved, Clear and Dismiss. Capital first only: the rename of a row's remove to "Remove" is
// ruling 8's lane, and the row removes it names keep their words here.
import { describe, expect, it } from "vitest";
import { jsxTexts } from "./helpers/jsx-source";

const SITES: readonly (readonly [file: string, word: string, count: number])[] = [
  ["src/components/ReferenceTable.tsx", "History", 1],
  ["src/components/ReferenceTable.tsx", "Delete", 1],
  ["src/app/customers/[id]/page.tsx", "Make default", 1],
  ["src/app/orders/[id]/LinesSection.tsx", "Close", 3],
  ["src/app/orders/[id]/LinesSection.tsx", "Change", 1],
  ["src/app/orders/new/QuoteLinkPicker.tsx", "Reset to auto", 2],
  ["src/app/orders/new/page.tsx", "Overridden — reset to resolved", 2],
  ["src/app/parts/[id]/CustomFieldsSection.tsx", "Clear", 1],
  ["src/app/quotes/[id]/QuoteDetail.tsx", "Dismiss", 1],
  ["src/components/BlockerPanel.tsx", "Dismiss", 1],
];

describe("the buttons the ruling names", () => {
  it.each(SITES)("%s draws %s", (file, word, count) => {
    const buttons = jsxTexts(file, "button");
    expect(buttons.filter((text) => text === word)).toHaveLength(count);
    expect(buttons.filter((text) => text === word.toLowerCase())).toEqual([]);
  });
});
