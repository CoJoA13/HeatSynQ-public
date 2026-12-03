// Where a page reads and writes one of its refs, from its parsed source: for the refs an ask reads
// AFTER its answer (`mounted`: whether the page that asked is still the page). A run can show that
// the ref is set by the page's own effect and that an ask stops without it; it cannot show that the
// ref is read only after the question's answer and never at the click, where the handler must
// read its own render and the hold's store. tests/pick-list-held-boxes.test.tsx keeps the same
// readers inline for the Pick lists page; this is a helper so the suites since share one copy.
//
// PARSED, never pattern-matched (#188). Not named `*.test.ts`, so vitest never runs it as a suite.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { all } from "./source-lift";

const SRC = fileURLToPath(new URL("../../src/", import.meta.url));
const oneLine = (text: string) => text.replace(/\s+/g, " ");

/** What `file` (a path under `src/`) does with `<ref>.current`. */
export function refUses(file: string, ref: string, ask = "askDiscardNamed") {
  const source = ts.createSourceFile(file, readFileSync(`${SRC}${file}`, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const uses = all(source, ts.isPropertyAccessExpression).filter((node) => node.getText(source) === `${ref}.current`);
  const isWrite = (node: ts.Node) => ts.isBinaryExpression(node.parent) && node.parent.left === node
    && node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
  const within = (node: ts.Node, outer: ts.Node) => node.getStart() >= outer.getStart() && node.getEnd() <= outer.getEnd();
  return {
    /** How the ref is declared: each initializer of a `const <ref> = …`. */
    declared: all(source, ts.isVariableDeclaration)
      .filter((d) => ts.isIdentifier(d.name) && d.name.text === ref && d.initializer)
      .map((d) => oneLine(d.initializer!.getText(source))),
    /** Every `useEffect(…)` call whose callback assigns the ref, as written, on one line. */
    effects: all(source, ts.isCallExpression)
      .filter((call) => ts.isIdentifier(call.expression) && call.expression.text === "useEffect" && call.arguments.length > 0
        && uses.some((node) => isWrite(node) && within(node, call.arguments[0])))
      .map((call) => oneLine(call.getText(source))),
    /** How many assignments the ref takes. */
    writes: uses.filter(isWrite).length,
    /** Every read of the ref: the function it sits in, and whether it comes after that function's
     *  one awaited question. */
    reads: uses.filter((node) => !isWrite(node)).map((node) => {
      let fn: ts.Node | undefined = node.parent;
      while (fn !== undefined && !ts.isFunctionDeclaration(fn)) fn = fn.parent;
      const asks = fn === undefined ? [] : all(fn, ts.isAwaitExpression).filter((awaited) =>
        ts.isCallExpression(awaited.expression) && awaited.expression.expression.getText(source) === ask);
      return {
        in: fn !== undefined && ts.isFunctionDeclaration(fn) ? fn.name?.text : undefined,
        afterItsAnswer: asks.length === 1 && node.getStart() > asks[0].getEnd(),
      };
    }),
  };
}

/** The one effect a `mounted` ref is set by: true from the mount, false from the unmount. */
export const MOUNTED_EFFECT = "useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, [])";
