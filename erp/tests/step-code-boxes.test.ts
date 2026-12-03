// Owner ruling 17 of the 2026-11-26 screen review, rows T-142 to T-145, T-147 and T-148: Process step
// codes' Add code row refuses a box in its sentence before anything is sent, and the Add parameter
// suggestion row's button is closed with the sentence for a name or a unit past its limit. The leaf
// is src/lib/step-code-boxes.ts; Add code's handler is run from the page's own source (`callback`),
// over an environment the test builds. The Add parameter suggestion row's button and its red line
// are executed from the page's source in tests/admin-screens.test.tsx. Every sentence and figure is
// spelled out here, never read from the leaf.
//
// Two owner rulings of 2026-11-27 on that work are here too. Ruling 2: the suggestion row's reason
// is a red line under the row once the row holds anything (`addSuggestionRowLine`). Ruling 3: Add
// code's Code and Name are trimmed by the schema, so a box of spaces alone is refused as a blank one
// is, and each is measured trimmed.
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/fetcher";
import { oneShotHold } from "@/lib/single-flight";
import {
  ADD_SUGGESTION_NAME, STEP_CODE_CODE, STEP_CODE_NAME, SUGGESTION_NAME_MAX, SUGGESTION_UNIT,
  addStepCodeRefusal, addSuggestionRowLine, addSuggestionRowRefusal,
} from "@/lib/step-code-boxes";
import { callback } from "./helpers/lift-callback";

const PAGE = "app/admin/step-codes/page.tsx";
const x = (n: number) => "x".repeat(n);

describe("step-code-boxes: the leaf", () => {
  it("states each box once: its label, its limit, and whether its schema trims", () => {
    expect(STEP_CODE_CODE).toEqual({ label: "Code", max: 30, trim: true });
    expect(STEP_CODE_NAME).toEqual({ label: "Name", max: 100, trim: true });
    expect(SUGGESTION_NAME_MAX).toBe(60);
    expect(ADD_SUGGESTION_NAME).toEqual({ label: "Parameter name", max: 60 });
    expect(SUGGESTION_UNIT).toEqual({ label: "Unit", max: 20 });
  });

  describe("Add code: the first refused box, Code before Name", () => {
    it.each([
      [{ code: "", name: "" }, "Code is required."],
      [{ code: "", name: "Austenitize" }, "Code is required."],
      [{ code: "HT-01", name: "" }, "Name is required."],
      [{ code: x(31), name: "" }, "Code must be at most 30 characters."],
      [{ code: "HT-01", name: x(101) }, "Name must be at most 100 characters."],
      [{ code: x(31), name: x(101) }, "Code must be at most 30 characters."],
      [{ code: x(30), name: x(100) }, null],
      // Ruling 3 of 2026-11-27: the Add schema trims, so a box of spaces alone is blank, and the
      // spaces either side of a text are not counted.
      [{ code: " ", name: "Austenitize" }, "Code is required."],
      [{ code: "HT-01", name: "   " }, "Name is required."],
      [{ code: "  ", name: " " }, "Code is required."],
      [{ code: ` ${x(30)}  `, name: `  ${x(100)} ` }, null],
      [{ code: ` ${x(31)} `, name: "Austenitize" }, "Code must be at most 30 characters."],
      [{ code: "HT-01", name: ` ${x(101)}` }, "Name must be at most 100 characters."],
    ])("%#", (draft, sentence) => {
      expect(addStepCodeRefusal(draft)).toBe(sentence);
    });
  });

  describe("Add parameter suggestion: the name's own reasons, then each box's limit, Parameter name before Unit", () => {
    it.each<[string, string, string[], string | undefined]>([
      ["", "", [], "Enter a parameter name"],
      ["  ", x(21), [], "Enter a parameter name"],
      ["hold", "", ["Hold"], 'A suggested parameter named "Hold" already exists'],
      [x(61), "", [], "Parameter name must be at most 60 characters."],
      ["Soak", x(21), [], "Unit must be at most 20 characters."],
      [x(61), x(21), [], "Parameter name must be at most 60 characters."],
      [x(60), x(20), [], undefined],
      ["Soak", "", [], undefined],
      // The name is sent trimmed, so it is measured trimmed; the unit is sent as typed.
      [` ${x(60)}  `, "min", [], undefined],
      [` ${x(61)} `, "min", [], "Parameter name must be at most 60 characters."],
      ["Soak", ` ${x(19)}`, [], undefined],
      ["Soak", ` ${x(20)}`, [], "Unit must be at most 20 characters."],
      ["Soak", " ".repeat(21), [], "Unit must be at most 20 characters."],
    ])("%#", (label, unit, names, sentence) => {
      expect(addSuggestionRowRefusal(label, unit, names)).toBe(sentence);
    });
  });
});

// Owner ruling 2 of 2026-11-27. The line says what the closed button's title says, in the same
// words, unless the row is at rest: both boxes empty as typed.
describe("step-code-boxes: the Add parameter suggestion row's red line", () => {
  it.each<[string, string, string[], string | null]>([
    // At rest: never typed in, or typed in and cleared. The button's title still gives the reason.
    ["", "", [], null],
    ["", "", ["Hold"], null],
    // Anything typed and the row refused: each of the row's four reasons, in its existing words.
    ["", "min", [], "Enter a parameter name"],
    ["  ", "", [], "Enter a parameter name"],
    ["", " ", [], "Enter a parameter name"],
    ["hold", "", ["Hold"], 'A suggested parameter named "Hold" already exists'],
    [x(61), "", [], "Parameter name must be at most 60 characters."],
    ["Soak", x(21), [], "Unit must be at most 20 characters."],
    // The order is the button's: the name's own reasons, then Parameter name, then Unit.
    [x(61), x(21), [], "Parameter name must be at most 60 characters."],
    ["", x(21), [], "Enter a parameter name"],
    // A row that can be added draws nothing.
    ["Soak", "", [], null],
    ["Soak", "min", ["Hold"], null],
    [x(60), x(20), [], null],
  ])("%#", (label, unit, names, line) => {
    expect(addSuggestionRowLine(label, unit, names)).toBe(line);
  });

  it("is the button's own reason whenever it shows, so the line and the title cannot disagree", () => {
    const names = ["Hold", "Soak time"];
    for (const label of ["", " ", "hold", "Quench", x(60), x(61)]) for (const unit of ["", " ", "min", x(20), x(21)]) {
      const line = addSuggestionRowLine(label, unit, names);
      const reason = addSuggestionRowRefusal(label, unit, names);
      expect(line, JSON.stringify([label, unit])).toBe(label === "" && unit === "" ? null : reason ?? null);
    }
  });
});

describe("Process step codes: Add code (T-142 to T-145)", () => {
  type Draft = { code: string; name: string; defaultInstruction: string };
  function lift(draft: Draft, api: () => Promise<unknown> = () => Promise.resolve({})) {
    const sent = vi.fn(api); const setError = vi.fn(); const setDraft = vi.fn(); const load = vi.fn(async () => undefined);
    const invalidateSetupBanner = vi.fn();
    const add = callback<() => Promise<void>>(PAGE, "StepCodesPage", "add", {
      draft, api: sent, addHold: oneShotHold(), invalidateSetupBanner, setDraft, setError, load, addStepCodeRefusal,
      openCode: vi.fn(async () => false), focusPanelFirstBox: vi.fn(),
    });
    return { add, api: sent, setError, setDraft, load, invalidateSetupBanner };
  }
  const draft = (code: string, name: string): Draft => ({ code, name, defaultInstruction: "Quench in oil." });

  it.each([
    [draft("", "Austenitize"), "Code is required."],
    [draft("HT-01", ""), "Name is required."],
    [draft(x(31), "Austenitize"), "Code must be at most 30 characters."],
    [draft("HT-01", x(101)), "Name must be at most 100 characters."],
    // The banner holds one line: the first refused box in the row's order.
    [draft("", ""), "Code is required."],
    // Ruling 3 of 2026-11-27: a box of spaces alone is refused as a blank one is.
    [draft("  ", "Austenitize"), "Code is required."],
    [draft("HT-01", " "), "Name is required."],
  ])("a refused box is named, nothing is sent and the row keeps what was typed: %#", async (typed, sentence) => {
    const t = lift(typed);
    await t.add();
    expect(t.setError.mock.calls).toEqual([[sentence]]);
    expect(t.api).not.toHaveBeenCalled();
    expect(t.setDraft).not.toHaveBeenCalled();
    expect(t.load).not.toHaveBeenCalled();
    expect(t.invalidateSetupBanner).not.toHaveBeenCalled();
  });

  it("a code and a name exactly at their limits inside spaces are sent as typed, for the server to trim", async () => {
    const typed = draft(` ${x(30)} `, `  ${x(100)} `);
    const t = lift(typed);
    await t.add();
    expect(t.api.mock.calls).toEqual([["/api/admin/step-codes", { method: "POST", body: JSON.stringify(typed) }]]);
    expect(t.setError.mock.calls).toEqual([[null]]);
    expect(t.setDraft.mock.calls).toEqual([[{ code: "", name: "", defaultInstruction: "" }]]);
  });

  it("a refusal only the server can make still lands on the same line, and the row keeps what was typed", async () => {
    const t = lift(draft("HT-01", "Austenitize"), () => Promise.reject(new ApiError("A process step code with that code already exists", 400)));
    await t.add();
    expect(t.api).toHaveBeenCalledTimes(1);
    expect(t.setError.mock.calls).toEqual([["A process step code with that code already exists"]]);
    expect(t.setDraft).not.toHaveBeenCalled();
  });

  it("a refused row takes no hold: the next click is free to send", async () => {
    const hold = oneShotHold(); const sent = vi.fn(() => Promise.resolve({}));
    const env = { api: sent, addHold: hold, invalidateSetupBanner: vi.fn(), setDraft: vi.fn(), setError: vi.fn(), load: vi.fn(async () => undefined), addStepCodeRefusal };
    await callback<() => Promise<void>>(PAGE, "StepCodesPage", "add", { ...env, draft: draft("", "") })();
    expect(hold.inFlight()).toBe(false);
    await callback<() => Promise<void>>(PAGE, "StepCodesPage", "add", { ...env, draft: draft("HT-01", "Austenitize") })();
    expect(sent).toHaveBeenCalledTimes(1);
  });
});
