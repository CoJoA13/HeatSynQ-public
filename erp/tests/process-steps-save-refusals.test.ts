import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { createDraftStore } from "../src/lib/draft-store";
import { ApiError } from "../src/lib/fetcher";
import { PROCESS_DOCUMENT_MAX_BYTES, PROCESS_TOO_LONG, moveProcessStep, type ProcessDraftStep } from "../src/lib/process-document";
import { addParameter, removeStepAt, replaceStepAt, updateParameter } from "../src/lib/process-table";
import { processDraftSteps, processStepsRecoveryAdapter, prepareProcessSteps, type ProcessStepsBaseline } from "../src/lib/process-steps-recovery";

// Owner ruling 17 of the 2026-11-26 screen review, WORDING-TABLE.md rows T-1 and T-3: Save process
// steps refuses a document in the owner's sentences, in the section's own message, and sends
// nothing. The section's real `saveProcessAction` runs here, lifted from its source (the
// `task-8-callbacks` technique), over the real `prepareProcessSteps` and a real draft binding, so
// the numbers in a sentence are the places of the rows the table draws.
const SECTION = "../src/app/parts/[id]/ProcessStepsSection.tsx";
function saveProcessAction(environment: Record<string, unknown>): () => Promise<void> {
  const source = ts.createSourceFile(SECTION, readFileSync(new URL(SECTION, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let found: ts.FunctionDeclaration | undefined;
  const visit = (node: ts.Node) => { if (ts.isFunctionDeclaration(node) && node.name?.text === "saveProcessAction") found = node; ts.forEachChild(node, visit); };
  visit(source); expect(found, "saveProcessAction").toBeDefined();
  const code = ts.transpileModule(`return (${found!.getText(source)});`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  return new Function(...Object.keys(environment), code)(...Object.values(environment)) as () => Promise<void>;
}

const KEY = (n: number) => `new:00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** Three saved steps, each with one named parameter, on the current revision. */
function baseline(): ProcessStepsBaseline {
  const step = (id: string) => ({ id, position: 1, codeId: "code", code: "C", codeName: "Code", instruction: id,
    parameters: [{ key: `${id}-temp`, label: "Temperature", type: "TEXT" as const, unit: null, position: 0, value: "" }] });
  const revision = { revisionNumber: 3, lockedAt: null, steps: [step("a"), step("b"), step("c")] };
  const codes = [{ id: "code", code: "C", name: "Code", active: true, defaultInstruction: "", fields: [] }];
  return { partId: "part", permissions: ["processes.view", "processes.edit"], highestRevision: 3, selectedRevision: 3, codesReady: true,
    summaries: [{ revisionNumber: 3, lockedAt: null, stepCount: 3, orderCount: 0, createdAt: "date" }], codes,
    revisions: new Map([[3, revision]]), document: { revision, baselineToken: "token3", codes } };
}
/** The section as it stands after `edit` was made to the rows the table draws. */
function section(edit: (rows: ProcessDraftStep[]) => ProcessDraftStep[]) {
  const store = createDraftStore(); const owner = store.acceptIdentity(store.beginIdentityCheck(), "user")!;
  const binding = store.bind({ owner, record: { kind: "part", id: "part" }, editor: processStepsRecoveryAdapter.kind }, { label: "Process steps", href: "/parts/part" }, processStepsRecoveryAdapter);
  binding.attach("view"); const readId = binding.beginRead();
  binding.acceptRead({ kind: "authorized", readId, baseline: baseline(), editable: true }, { selectedRevision: 3, orderedEdits: new Map(), pendingRekey: null });
  const drawn = () => { const current = binding.getSnapshot().current!; return processDraftSteps(current.data, current.baseline, 3); };
  binding.change(data => ({ ...data, orderedEdits: new Map([[3, edit(drawn())]]) }));
  const api = vi.fn(async () => { throw new Error("A refused document was sent"); });
  const onError = vi.fn(); const setSaveError = vi.fn(); const setPending = vi.fn();
  const dispatched = vi.spyOn(binding, "dispatched");
  const action = saveProcessAction({
    binding, partId: "part", rowDisabled: false, document: { expectedBaselineToken: "token3", steps: drawn() }, pendingRef: { current: false }, setPending, setSaveError,
    prepareProcessSteps, newId: () => "request", api, ApiError, mounted: { current: true }, onError,
    invalidateHistory: vi.fn(), refreshAfter: vi.fn(), clearUndo: vi.fn(), readAgainIfStale: vi.fn(),
  });
  return { binding, drawn, action, api, onError, setSaveError, setPending, dispatched };
}
/** What the refused Save left: the one message, nothing sent, nothing captured, the draft as typed. */
async function refused(s: ReturnType<typeof section>, message: string) {
  const before = s.drawn();
  await s.action();
  expect(s.onError.mock.calls).toEqual([[message]]);
  expect(s.api).not.toHaveBeenCalled(); expect(s.dispatched).not.toHaveBeenCalled();
  expect(s.setSaveError).not.toHaveBeenCalled(); expect(s.setPending).not.toHaveBeenCalled();
  expect(s.binding.getSnapshot().submitted).toBeUndefined();
  expect(s.drawn()).toEqual(before);
}
const unnamed = (step: ProcessDraftStep, key: number) => addParameter(step, KEY(key));

describe("Save process steps refuses in the section's own message and sends nothing (T-1, T-3)", () => {
  it("one unnamed parameter: its step and its place among the step's parameters, counted from 1", async () => {
    await refused(section(rows => replaceStepAt(rows, 1, unnamed(rows[1], 1))), "Step 2, parameter 2 needs a name.");
  });
  it("several: one line each, by step and then by parameter, a name of spaces alone among them", async () => {
    await refused(section(rows => [
      unnamed(unnamed(rows[0], 1), 2),
      rows[1],
      updateParameter(rows[2], 0, { label: "   " }),
    ]), "Step 1, parameter 2 needs a name.\nStep 1, parameter 3 needs a name.\nStep 3, parameter 1 needs a name.");
  });
  it("the numbers follow the table after a step was moved and another removed in the same visit", async () => {
    // Saved order a, b, c. The operator leaves c's parameter with no name and adds one to a, moves
    // c to the top, then removes b: the table now draws c as step 1 and a as step 2.
    await refused(section(rows => {
      const edited = [unnamed(rows[0], 1), rows[1], updateParameter(rows[2], 0, { label: "" })];
      const moved = moveProcessStep(edited, 2, 0);
      expect(moved.map(r => r.clientId)).toEqual(["c", "a", "b"]);
      return removeStepAt(moved, 2).steps;
    }), "Step 1, parameter 1 needs a name.\nStep 2, parameter 2 needs a name.");
  });
  it("a document over 1 MiB of text: the sentence, and nothing of the size or its unit", async () => {
    // 270 full instruction boxes: more than the limit, each within its own box's 4,000 characters.
    const s = section(rows => [...rows.slice(0, 1), ...Array.from({ length: 269 }, (_, i): ProcessDraftStep =>
      ({ clientId: KEY(i + 1), stepId: null, codeId: "code", instruction: "x".repeat(4000), parameters: [] }))]);
    expect(new TextEncoder().encode(JSON.stringify(s.drawn())).byteLength).toBeGreaterThan(PROCESS_DOCUMENT_MAX_BYTES);
    await refused(s, PROCESS_TOO_LONG);
    expect(PROCESS_TOO_LONG).toBe("The process steps are too long to save. Shorten the instructions.");
  });
  it("a named document is sent: the check refuses nothing it should not", async () => {
    const s = section(rows => replaceStepAt(rows, 1, updateParameter(unnamed(rows[1], 1), 1, { label: " Soak " })));
    s.api.mockImplementation(async () => { throw new ApiError("stop here", 400); });
    await s.action();
    expect(s.api).toHaveBeenCalledTimes(1); expect(s.onError).not.toHaveBeenCalled();
    const [, init] = s.api.mock.calls[0] as unknown as [string, { body: string }];
    expect(JSON.parse(init.body).steps[1].parameters.map((p: { label: string }) => p.label)).toEqual(["Temperature", "Soak"]);
  });
});
