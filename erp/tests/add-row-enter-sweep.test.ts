// Ruling 3 of the 2026-11-26 screen review, Enter adds (`src/lib/add-row-enter.ts`; the owner's
// answers of 2026-11-30 in docs/execution/2026-11-30-enter-adds/progress.md). Every box of an Add
// row hands its Enter to `addRowEnter(e, closed, add)`, and this sweep holds each call to its row's
// button: the same component (the nearest enclosing function declaration) draws exactly one <button>
// whose `disabled=` is exactly `closed` and whose `onClick=` is exactly `add`, so Enter adds exactly
// when a click would, never past the button's gate.
//
// PARSED, never pattern-matched (#188): every element, attribute and call is read through the
// TypeScript parser. The census is a literal, so
// a site that is lost or added is a decision, not a silent change. A multi-line box takes none
// (the owner's answer 4), which the last case holds.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ERP = fileURLToPath(new URL("../", import.meta.url));
const norm = (text: string) => text.replace(/\s+/g, " ").trim();

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsxFiles(path);
    return path.endsWith(".tsx") ? [relative(ERP, path)] : [];
  });
}

type Button = { onClick: string; disabled: string };
type Site = { file: string; owner: string; tag: string; attr: string; closed: string; add: string; buttons: Button[] };

/** A JSX element's attribute as written: an expression's source without its braces, a string's text. */
function attrText(element: ts.JsxOpeningLikeElement, name: string, source: ts.SourceFile): string | undefined {
  const found = element.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText(source) === name);
  if (found === undefined) return undefined;
  const value = found.initializer;
  if (value === undefined) return "";
  if (ts.isStringLiteral(value)) return value.text;
  if (ts.isJsxExpression(value)) return value.expression?.getText(source) ?? "";
  return value.getText(source);
}

/** The component a node is drawn in: its nearest enclosing function declaration, else the file. */
function ownerOf(node: ts.Node): ts.Node {
  for (let n: ts.Node | undefined = node.parent; n; n = n.parent) if (ts.isFunctionDeclaration(n)) return n;
  return node.getSourceFile();
}

/** Every `addRowEnter(e, closed, add)` call written in a JSX attribute of `file`, each with the
 *  buttons drawn in the same component. */
function sitesIn(file: string): Site[] {
  const source = ts.createSourceFile(file, readFileSync(join(ERP, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const buttonsByOwner = new Map<ts.Node, Button[]>();
  const calls: { owner: ts.Node; tag: string; attr: string; call: ts.CallExpression }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(source);
      if (tag === "button") {
        const owner = ownerOf(node);
        buttonsByOwner.set(owner, [...(buttonsByOwner.get(owner) ?? []),
          { onClick: norm(attrText(node, "onClick", source) ?? ""), disabled: norm(attrText(node, "disabled", source) ?? "") }]);
      }
      for (const prop of node.attributes.properties) {
        if (!ts.isJsxAttribute(prop) || !["onKeyDown", "onEnter"].includes(prop.name.getText(source))) continue;
        const findCalls = (inner: ts.Node): void => {
          if (ts.isCallExpression(inner) && ts.isIdentifier(inner.expression) && inner.expression.text === "addRowEnter") {
            calls.push({ owner: ownerOf(node), tag, attr: prop.name.getText(source), call: inner });
          }
          ts.forEachChild(inner, findCalls);
        };
        findCalls(prop);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return calls.map(({ owner, tag, attr, call }) => {
    expect(call.arguments, `${file}: addRowEnter takes (e, closed, add)`).toHaveLength(3);
    const name = ts.isFunctionDeclaration(owner) ? owner.name?.text ?? "(anonymous)" : "(file)";
    return { file, owner: name, tag, attr, closed: norm(call.arguments[1].getText(source)), add: norm(call.arguments[2].getText(source)),
      buttons: buttonsByOwner.get(owner) ?? [] };
  });
}

const files = tsxFiles(join(ERP, "src"));
const all = files.flatMap((file) => sitesIn(file));

describe("Enter adds exactly when the row's button would (ruling 3)", () => {
  it("finds every site, file by file (a literal census)", () => {
    const counts: Record<string, number> = {};
    for (const site of all) counts[site.file] = (counts[site.file] ?? 0) + 1;
    expect(counts).toEqual({
      "src/app/admin/part-fields/page.tsx": 3,
      "src/app/admin/roles/page.tsx": 1,
      "src/app/admin/step-codes/page.tsx": 5,
      "src/app/admin/surcharges/page.tsx": 3,
      "src/app/admin/templates/page.tsx": 2,
      "src/app/admin/users/page.tsx": 4,
      "src/app/customers/[id]/page.tsx": 9,
      "src/app/customers/page.tsx": 2,
      "src/app/orders/[id]/CertificationsSection.tsx": 1,
      "src/app/orders/[id]/LinesSection.tsx": 3,
      "src/app/orders/[id]/page.tsx": 1,
      "src/app/parts/[id]/InspectionsSection.tsx": 6,
      "src/app/parts/[id]/PricingSection.tsx": 3,
      "src/app/parts/[id]/SpecsSection.tsx": 1,
      "src/app/parts/page.tsx": 3,
      "src/app/quotes/[id]/QuoteDetail.tsx": 2,
      "src/app/quotes/Quotes.tsx": 3,
      "src/app/receivables/batches/[id]/BatchDetail.tsx": 5,
      "src/app/receivables/ReceivablesList.tsx": 2,
      "src/app/shipping/[id]/ShipmentDetail.tsx": 2,
      "src/app/shipping/ShipmentGrids.tsx": 3,
      "src/app/shipping/new/NewShipment.tsx": 1,
      "src/components/ReferenceTable.tsx": 5,
    });
  });

  it.each(all.map((site) => [`${site.file} ${site.owner} ${site.tag}.${site.attr} → ${site.add}`, site] as const))(
    "%s: one button of the same component is closed by the same expression and runs the same add",
    (_name, site) => {
      const buttons = site.buttons.filter((b) => b.onClick === site.add && b.disabled === site.closed);
      expect(buttons, `no <button onClick={${site.add}} disabled={${site.closed}}> in ${site.file}'s ${site.owner}`).toHaveLength(1);
    });

  it("a picker hands its Enter through onEnter, never its own onKeyDown, and a multi-line box takes none", () => {
    for (const site of all) {
      if (site.tag === "Combobox") expect(site.attr).toBe("onEnter");
      expect(site.tag).not.toBe("textarea");
    }
  });
});

// The picker's half: `Combobox` hands Enter to `onEnter` on `enterAction`'s "add" answer alone, so a
// pick and an add are never one keystroke (the leaf's cases are tests/combobox-leaf.test.ts).
describe("Combobox's Enter (parsed)", () => {
  it("calls onEnter only in the branch where enterAction answers add", () => {
    const file = "src/components/Combobox.tsx";
    const source = ts.createSourceFile(file, readFileSync(join(ERP, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const onEnterCalls: string[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "onEnter") {
        let branch: ts.Node | undefined = node.parent;
        while (branch && !ts.isIfStatement(branch)) branch = branch.parent;
        onEnterCalls.push(branch && ts.isIfStatement(branch) ? norm(branch.expression.getText(source)) : "(no condition)");
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    expect(onEnterCalls).toEqual(['action.kind === "add"']);
  });
});
