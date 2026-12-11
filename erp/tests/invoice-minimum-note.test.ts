// #1134 (owner rulings 2026-12-08): the note Save lines shows for each minimum line it added. The
// wording is the owner's, approved word for word; this pins it.
import { describe, expect, it } from "vitest";
import ts from "typescript";
import { minimumAddedNote } from "@/lib/invoice-minimum-line";
import { clearedAtRest, component, panelMessages, stateSlots } from "./helpers/panel-slots";

describe("the minimum-added note (#1134)", () => {
  it("is the owner's sentence, with the step's name in both places", () => {
    expect(minimumAddedNote("Austemper")).toBe(
      "Minimum charge, Austemper added: the lines on Austemper come to less than its minimum. Remove the line to waive it.");
  });
});

// The lines grid's half, read from its source (vitest has no renderer for this page; the
// `tests/money-panel-messages.test.ts` shape). Owner rulings 2026-12-08: one line per added minimum
// line, styled as information and never as a refusal, in a slot of its own that stays until the
// next Save lines; drawn on a draft only (the note tells the reader to remove a line).
const INVOICE = "app/invoicing/[id]/InvoiceDetail.tsx";

function calls(node: ts.Node, file: ts.SourceFile, callee: string): ts.CallExpression[] {
  const out: ts.CallExpression[] = [];
  const walk = (n: ts.Node) => {
    if (ts.isCallExpression(n) && n.expression.getText(file) === callee) out.push(n);
    ts.forEachChild(n, walk);
  };
  walk(node);
  return out;
}

function saveFunction(fn: ts.FunctionDeclaration): ts.FunctionDeclaration {
  let found: ts.FunctionDeclaration | undefined;
  const walk = (n: ts.Node) => { if (ts.isFunctionDeclaration(n) && n.name?.text === "save") found = n; ts.forEachChild(n, walk); };
  walk(fn);
  return found!;
}

/** The JSX element whose only child is `{addedNotes.join("\n")}`, and the `{…}` it is drawn under. */
function noteElement(fn: ts.FunctionDeclaration, file: ts.SourceFile) {
  let element: ts.JsxElement | undefined;
  const walk = (n: ts.Node) => {
    if (ts.isJsxElement(n) && n.children.some((c) => ts.isJsxExpression(c) && c.expression?.getText(file) === 'addedNotes.join("\\n")')) element = n;
    ts.forEachChild(n, walk);
  };
  walk(fn.body!);
  let guard: ts.Node | undefined = element?.parent;
  while (guard && !ts.isJsxExpression(guard)) guard = guard.parent;
  return { element: element!, guard: (guard as ts.JsxExpression | undefined)?.expression?.getText(file) ?? "" };
}

describe("the lines grid draws the note (#1134)", () => {
  const { file, fn } = component(INVOICE, "InvoiceLinesGrid");

  it("holds the notes in a slot of their own: not the grid's message, and not cleared at rest", () => {
    expect(stateSlots(fn, file)).toContainEqual(["addedNotes", "setAddedNotes"]);
    expect(panelMessages(fn, file)).toEqual(["saveMessage"]);
    expect(clearedAtRest(fn, file)).toEqual([["gridAtRest(grid.dirty, grid.canEdit)", "onError"]]);
  });

  it("clears them when Save lines is pressed, first, and sets them from that save's answer alone", () => {
    const save = saveFunction(fn);
    expect(save.body!.statements[0].getText(file)).toBe("setAddedNotes([]);");
    // Every write of the slot is in `save`: nothing else (a Discard, the grid at rest) clears it.
    const all = calls(fn, file, "setAddedNotes").map((c) => c.getText(file));
    expect(all).toEqual(["setAddedNotes([])", "setAddedNotes(response.addedMinimums.map(minimumAddedNote))"]);
    expect(calls(save, file, "setAddedNotes")).toHaveLength(2);
  });

  it("draws them under Save lines as an information note, one line each, on a draft only", () => {
    const { element, guard } = noteElement(fn, file);
    expect(element, "the note is drawn").toBeDefined();
    const attrs = Object.fromEntries(element.openingElement.attributes.properties.flatMap((a) =>
      (ts.isJsxAttribute(a) && a.initializer ? [[a.name.getText(file), a.initializer.getText(file)]] : [])));
    expect(element.openingElement.tagName.getText(file)).toBe("p");
    expect(attrs.role).toBe('"status"');
    expect(attrs.className).toMatch(/^\{`\$\{NOTICE\.info\} [^`]*whitespace-pre-line[^`]*`\}$/);
    expect(guard.startsWith("!readOnly && addedNotes.length > 0 && ")).toBe(true);
  });
});
