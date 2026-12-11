// No internal reference in a text a person reads (#1147 item 1, owner ruling 2026-12-07).
//
// A ruling number, a spec section or a design section is the build's bookkeeping, not something a
// user of the app can look up: the quote page said "…never part prices (ruling 4).", the template
// editor's lock reasons began "Spec §8:" and "Spec §15 Step-fields ruling:", and a rider line's audit
// reason, shown on History, ended "(ruling 28)". The owner ruled that only the reference goes; no other
// word changed.
//
// SCOPE: every `.ts` and `.tsx` file under `src/`, found by walking the tree and never hand-listed.
// Comments are free to cite whatever they like; only texts are read.
//
// PARSED, never pattern-matched (#188): `literalTexts` (tests/helpers/ts-parse.ts) gives every
// string, every piece of a template between its substitutions and every piece of JSX text, and never
// a comment. A reference split across a template's substitution, or built from pieces at run time,
// is not seen.
//
// WHAT COUNTS AS A REFERENCE (`REFERENCE`): "spec §N", "design §N" or "Spec §N" in any capitals, and
// "ruling N" or "Ruling N" with a number. A legal citation ("§ 14706(c)", a space after the mark) and
// a bare "§5.14" are not matched.
//
// ALLOWED is exact: an entry with no finding fails, and a finding that is not listed fails. Its
// entries are the server's internal invariant errors, which no screen can reach (the owner left them).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { literalTexts } from "./helpers/ts-parse";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SRC = join(ROOT, "src");

const REFERENCE = /\b(?:spec|design) §\d|\bruling \d/i;

function referenceFindings(src: string, file: string): string[] {
  return literalTexts(src, file).filter(({ text }) => REFERENCE.test(text)).map(({ text }) => text.replace(/\s+/g, " ").trim());
}

/** The findings that stay, each with its reason. */
const ALLOWED: readonly (readonly [file: string, text: string, why: string])[] = [
  ["src/server/template-assignments.ts", "template exists — the seed invariant (Phase 7 spec §9) is broken",
    "An internal invariant error: every install seeds a default template, so no screen reaches it."],
];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}
const code = walk(SRC).map((full) => relative(ROOT, full).split(sep).join("/"))
  .filter((file) => file.endsWith(".ts") || file.endsWith(".tsx"));
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

function treeFindings(): string[] {
  return code.flatMap((file) => referenceFindings(read(file), file).map((text) => `${file}: ${text}`)).sort();
}

describe("the reference rule", () => {
  it.each<[kind: string, src: string, found: string[]]>([
    ["a ruling number in brackets", 'const s = "never part prices (ruling 4).";', ["never part prices (ruling 4)."]],
    ["a ruling number in JSX text", "const x = <p>No prices (ruling 4).</p>;", ["No prices (ruling 4)."]],
    ["a spec section leading a sentence", 'const s = "Spec §8: the barcode is automatic";', ["Spec §8: the barcode is automatic"]],
    ["a spec section in brackets", 'const s = "prints one (spec §8)";', ["prints one (spec §8)"]],
    ["a design section", 'const s = "above the tables (design §4.5).";', ["above the tables (design §4.5)."]],
    ["a named ruling with a number", 'const s = "Spec §15 Step-fields ruling: fixed";', ["Spec §15 Step-fields ruling: fixed"]],
  ])("finds %s", (_kind, src, found) => {
    expect(referenceFindings(src, "candidate.tsx")).toEqual(found);
  });

  it.each<[kind: string, src: string]>([
    ["a comment", "// ruling 4 (spec §8)\nconst n = 1;"],
    ["a legal citation", 'const s = "49 U.S.C. § 14706(c)(1)(A)";'],
    ["a bare section mark", 'const s = "§5.14 makes this unreachable";'],
    ["the word ruling with no number", 'const s = "the owner\'s ruling";'],
  ])("passes %s", (_kind, src) => {
    expect(referenceFindings(src, "candidate.tsx")).toEqual([]);
  });
});

describe("the tree under src/", () => {
  it("reads every source file", () => {
    expect(code.length).toBeGreaterThan(300);
    expect(code).toContain("src/app/quotes/[id]/QuoteDetail.tsx");
  });

  it("holds no reference outside ALLOWED, and every entry of ALLOWED still finds one", () => {
    const allowed = ALLOWED.map(([file, text]) => `${file}: ${text}`);
    const findings = treeFindings();
    expect(findings.filter((finding) => !allowed.includes(finding))).toEqual([]);
    expect(allowed.filter((entry) => !findings.includes(entry))).toEqual([]);
  });
});
