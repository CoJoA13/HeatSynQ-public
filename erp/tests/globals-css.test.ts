import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * #212 / #225 — two commitments about src/app/globals.css, pinned as text because no other gate
 * can see them (tsc/eslint don't read CSS, and the failure modes are visual):
 *
 *   - #212: the UI is light-only BY DECISION. The create-next-app scaffold shipped a
 *     `prefers-color-scheme: dark` block that flipped `--foreground` to #ededed on `body` while
 *     every component stayed hardcoded light (`bg-white` cards, zero `dark:` variants repo-wide),
 *     so any OS/browser preferring dark rendered most text at ~1.2:1 on white. A future
 *     scaffold upgrade or well-meaning "add dark mode" half-step would reintroduce exactly that;
 *     dark-mode support, if ever wanted, must arrive as themed components, not a root color flip.
 *
 *   - #225: font utilities must resolve to REAL font stacks. The scaffold's `@theme` block mapped
 *     `--font-sans`/`--font-mono` to `var(--font-geist-sans)`/`var(--font-geist-mono)` after the
 *     Geist `next/font` loading had been removed from layout.tsx — an undefined var() makes the
 *     declaration invalid at computed-value time, so all 40+ `font-mono` sites (part numbers,
 *     serials, order/shipper/BOL numbers) silently fell back to body Arial. With no override,
 *     Tailwind v4's own `--font-sans`/`--font-mono` defaults apply to the utilities.
 */
const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");

/** The stylesheet with its comments taken out, so a rule quoted in prose is not read as a rule. */
const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");
/** The body of the one `@layer base` block ("" when there is none), read by brace depth. */
function baseLayer(text: string): string {
  const start = text.search(/@layer\s+base\s*\{/);
  if (start === -1) return "";
  const open = text.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return text.slice(open + 1, i);
  }
  return "";
}

describe("globals.css commitments (#212, #225)", () => {
  it("carries no prefers-color-scheme override — the UI is light-only by decision (#212)", () => {
    expect(css).not.toMatch(/prefers-color-scheme/);
  });

  it("maps no font token to the removed Geist variables (#225)", () => {
    expect(css).not.toMatch(/--font-geist/);
  });
});

/**
 * Owner ruling 3 of 2026-10-30: one border grey, `--color-line`. Tailwind 4 gives a border utility
 * that names no colour the element's TEXT colour, so every bare `border`, `border-t` and `divide-y`
 * (about 190 class strings when this was written, most of them table row rules) drew near-black
 * beside the `border-line` cards. One base rule makes the line colour the default.
 *
 * It must sit in `@layer base`: there every utility that names a colour still wins. Unlayered, as
 * the `button:disabled` rule beside it is on purpose, a universal selector would beat the selected
 * pill's, the danger button's and the filled buttons' own border colours. What the browser then
 * computes is not visible here; the 2026-11-26 execution record holds those readings.
 */
describe("globals.css: the default border colour (ruling 3)", () => {
  const base = baseLayer(rules);
  const universal = /(?:^|[,}\s])\*\s*[,{]/;

  it("sets every element's default border colour to the line colour, in the base layer", () => {
    const rule = /([^{}]+)\{([^{}]*)\}/.exec(base);
    expect(rule, "an @layer base block holding one rule").not.toBeNull();
    const selectors = rule![1].split(",").map((s) => s.trim());
    expect(selectors).toEqual(["*", "::before", "::after", "::backdrop", "::file-selector-button"]);
    expect(rule![2].trim()).toBe("border-color: var(--color-line);");
  });

  it("declares the token that rule reads", () => {
    expect(rules).toMatch(/--color-line:\s*#dce3e6;/);
  });

  it("states no universal rule outside the base layer, where it would beat every border colour utility", () => {
    const outside = rules.replace(/@layer\s+base\s*\{/, "@layer base {").replace(`@layer base {${base}}`, "");
    expect(outside).not.toBe(rules);
    expect(outside).not.toMatch(universal);
    expect(base).toMatch(universal);
  });
});
