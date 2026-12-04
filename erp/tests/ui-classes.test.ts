import { describe, expect, it } from "vitest";
import { jsxTags } from "./helpers/jsx-source";
import {
  BADGE_DANGER, BADGE_WARNING, BUTTON_DANGER_FILL, BUTTON_NEUTRAL, BUTTON_NEUTRAL_COMPACT, BUTTON_PRIMARY,
  BUTTON_PRIMARY_COMPACT, BUTTON_SELECTED, CARD, CARD_FLUSH, CHIP, INPUT, INPUT_COMPACT, LABEL, LINK,
  NOTICE, PILL_ACTIVE, PILL_IDLE, REFUSAL_BANNER, TABLE_CELL, TABLE_HEAD, TEXT_MUTED,
} from "@/lib/ui-classes";

/**
 * The redesign's control classes, stated once (spec 2026-10-30 §4.3) and pinned here the way
 * tests/tab-nav.test.tsx pins TabNav's pair: a changed string is a decision about every control
 * that reads it. The second block refuses the scaffold palette and the `disabled:` utilities
 * (#642) inside the leaf, so the old look cannot creep back through the one place it is written.
 */
const BASE = "inline-flex h-10 items-center justify-center gap-2 rounded-md px-3 text-sm font-medium whitespace-nowrap";

describe("ui-classes", () => {
  it("buttons", () => {
    expect(BUTTON_PRIMARY).toBe(`${BASE} border border-transparent bg-accent-600 text-white`);
    expect(BUTTON_NEUTRAL).toBe(`${BASE} border border-line bg-surface-0 text-ink-800`);
    expect(BUTTON_SELECTED).toBe(`${BASE} border border-ink-900 bg-ink-900 text-white`);
    expect(BUTTON_DANGER_FILL).toBe(`${BASE} border border-transparent bg-danger-600 text-white`);
  });
  it("every button string carries a border width, so the one disabled rule's border draws on it (ruling 4)", () => {
    // globals.css's `button:disabled` rule sets a border COLOUR and no width: a filled string with no
    // border of its own closed to bare grey text (Finalize invoice, Post batch, a clean grid's Save).
    for (const s of [BUTTON_PRIMARY, BUTTON_NEUTRAL, BUTTON_SELECTED, BUTTON_DANGER_FILL, PILL_ACTIVE, PILL_IDLE,
      BUTTON_PRIMARY_COMPACT, BUTTON_NEUTRAL_COMPACT]) {
      expect(s.split(" ")).toContain("border");
      expect(s).toMatch(/(?:^| )border-(?:line|transparent|ink-900)(?: |$)/);
    }
  });
  it("pills", () => {
    expect(PILL_ACTIVE).toBe(BUTTON_SELECTED);
    expect(PILL_IDLE).toBe(`${BUTTON_NEUTRAL} hover:bg-surface-50`);
  });
  it("chip, card, table, input, label, muted text", () => {
    expect(CHIP).toBe("inline-flex h-[26px] items-center rounded-[5px] bg-link-50 px-2 text-xs font-medium text-link-700");
    expect(CARD).toBe("rounded-lg border border-line bg-surface-0 p-5");
    expect(CARD_FLUSH).toBe("rounded-lg border border-line bg-surface-0");
    expect(TABLE_HEAD).toBe("bg-surface-50 text-[11px] font-medium text-ink-500");
    expect(TABLE_CELL).toBe("px-2.5 py-3 text-xs text-ink-800");
    expect(INPUT).toBe("rounded-lg border border-line bg-surface-0 px-3 py-2 text-sm text-ink-800");
    expect(LABEL).toBe("text-xs font-medium text-ink-500");
    expect(TEXT_MUTED).toBe("text-sm text-ink-500");
  });
  it("compact controls, link and badges (PR 1b: today's control heights for in-row and in-grid controls)", () => {
    expect(BUTTON_PRIMARY_COMPACT).toBe("inline-flex items-center justify-center gap-1 rounded-md border border-transparent bg-accent-600 px-3 py-1.5 text-sm font-medium text-white");
    expect(BUTTON_NEUTRAL_COMPACT).toBe("inline-flex items-center justify-center gap-1 rounded-md border border-line bg-surface-0 px-3 py-1.5 text-sm font-medium text-ink-800");
    expect(INPUT_COMPACT).toBe("rounded-md border border-line bg-surface-0 px-2 py-1 text-sm text-ink-800");
    expect(LINK).toBe("text-link-700 underline");
    expect(BADGE_WARNING).toBe("rounded-[5px] bg-accent-50 px-1.5 py-0.5 text-xs font-medium text-accent-600");
    expect(BADGE_DANGER).toBe("rounded-[5px] bg-red-50 px-1.5 py-0.5 text-xs font-medium text-red-700");
  });
  it("the four notice kinds", () => {
    expect(NOTICE.refusal).toBe("rounded-[5px] bg-red-50 p-3.5 text-xs text-red-700");
    expect(NOTICE.warning).toBe("rounded-[5px] bg-accent-50 p-3.5 text-xs text-accent-600");
    expect(NOTICE.info).toBe("rounded-[5px] bg-link-50 p-3.5 text-xs text-link-700");
    expect(NOTICE.success).toBe("rounded-[5px] bg-success-50 p-3.5 text-xs text-success-700");
  });
  it("the whole-form Save's banner: the refusal notice, stuck to the top of the window and scrolling inside itself", () => {
    // Owner ruling R13 (New shipment) and the ruling of 2026-11-28 (the quote page): the banner stays
    // in view while the cursor's box is centred. Stated once, so the two pages cannot drift.
    expect(REFUSAL_BANNER).toBe(`${NOTICE.refusal} sticky top-0 z-10 mb-3 max-h-[33vh] overflow-y-auto whitespace-pre-line`);
    const classes = REFUSAL_BANNER.split(" ");
    // It sticks at the window's top, is capped at a third of the window and scrolls a long list inside itself.
    for (const token of ["sticky", "top-0", "max-h-[33vh]", "overflow-y-auto"]) expect(classes, token).toContain(token);
    // Its own fill, so the page does not show through it while it is stuck over it.
    expect(classes).toContain("bg-red-50");
    // One sentence a line, as the pages join their refusals.
    expect(classes).toContain("whitespace-pre-line");
    expect(REFUSAL_BANNER).not.toMatch(/\b(?:slate|amber|blue|gray|zinc)-|disabled:/);
  });
  it("the banner's place in the stack: over the page it is stuck above, under an open menu or list", () => {
    // Decided 2026-11-28: the banner sits right under the title row, where More actions opens, so at
    // the menu's own level the banner (later in the page) was drawn over the menu's items. Each level
    // is read from where it is stated, so raising the banner or lowering a popover fails here.
    const level = (className: string | undefined) => {
      const levels = [...(className ?? "").matchAll(/(?:^|[\s`])z-(\d+)(?=[\s`]|$)/g)].map((m) => Number(m[1]));
      expect(levels.length, className).toBeLessThanOrEqual(1);
      return levels[0] ?? null;
    };
    const banner = level(REFUSAL_BANNER);
    const menus = jsxTags("src/components/ActionMenu.tsx").filter((t) => t.attr("role") === "menu");
    expect(menus.length).toBe(1);
    const menu = level(menus[0].attr("className"));
    const lists = jsxTags("src/components/Combobox.tsx").filter((t) => t.attr("role") === "listbox");
    expect(lists.length).toBe(1);
    const list = level(lists[0].attr("className"));
    expect({ banner, menu, list }).toEqual({ banner: 10, menu: 20, list: 50 });
    expect(banner!).toBeLessThan(menu!);
    expect(banner!).toBeLessThan(list!);
    // Over everything with no level of its own: a level above 0 is enough, and the At a glance
    // card, which sticks beside the tabs at 1360 px and wider, has none.
    expect(banner!).toBeGreaterThan(0);
    const card = jsxTags("src/components/AtAGlance.tsx").filter((t) => (t.attr("className") ?? "").includes("sticky"));
    expect(card.length).toBe(1);
    expect(level(card[0].attr("className"))).toBeNull();
    // Neither page that draws the banner states a level of its own, so nothing of theirs sits at
    // the banner's level and later in the page, where it would be drawn over it.
    for (const page of ["src/app/quotes/[id]/QuoteDetail.tsx", "src/app/shipping/new/NewShipment.tsx"]) {
      const stated = jsxTags(page).filter((t) => level(t.attr("className")) !== null).map((t) => t.text);
      expect(stated, page).toEqual([]);
    }
  });
  it("spells no scaffold colour and no disabled: utility; red belongs to the refusal alone", () => {
    const all = [BUTTON_PRIMARY, BUTTON_NEUTRAL, BUTTON_SELECTED, BUTTON_DANGER_FILL, PILL_ACTIVE, PILL_IDLE,
      BUTTON_PRIMARY_COMPACT, BUTTON_NEUTRAL_COMPACT, INPUT_COMPACT, LINK, BADGE_WARNING, BADGE_DANGER,
      CHIP, CARD, CARD_FLUSH, TABLE_HEAD, TABLE_CELL, INPUT, LABEL, TEXT_MUTED, ...Object.values(NOTICE)];
    for (const s of all) expect(s).not.toMatch(/\b(?:slate|amber|blue|gray|zinc)-|disabled:/);
    for (const [kind, s] of Object.entries(NOTICE)) expect(/red-/.test(s)).toBe(kind === "refusal");
    for (const s of all.filter((x) => x !== NOTICE.refusal && x !== BADGE_DANGER)) expect(s).not.toMatch(/red-/);
  });
});
