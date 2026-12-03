// Owner ruling 17 of the 2026-11-26 screen review, rows T-158 to T-161: the Part fields screen's Add
// row refuses a box in its sentence before anything is sent. The leaf is src/lib/part-field-boxes.ts;
// the handler is run from the page's own source (`callback`), over an environment the test builds.
// Every sentence and figure is spelled out here, never read from the leaf.
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/fetcher";
import { oneShotHold } from "@/lib/single-flight";
import {
  PART_FIELD_NAME, PART_FIELD_NAME_REQUIRED, PART_FIELD_SORT_MIN, PART_FIELD_SORT_REFUSAL, addPartFieldRefusal,
} from "@/lib/part-field-boxes";
import { callback } from "./helpers/lift-callback";

const PAGE = "app/admin/part-fields/page.tsx";
const x = (n: number) => "x".repeat(n);

describe("part-field-boxes: the leaf", () => {
  it("states the Name box once, and the screen's own two sentences", () => {
    expect(PART_FIELD_NAME).toEqual({ label: "Name", max: 100, trim: true });
    // No full stop on either: a saved row's boxes have always said them so (the owner's point 15).
    expect(PART_FIELD_NAME_REQUIRED).toBe("Name is required");
    expect(PART_FIELD_SORT_REFUSAL).toBe("Sort must be a whole number, 0 or greater");
  });

  it("states the Sort's floor once, and the kept sentence's own figure is that floor", () => {
    expect(PART_FIELD_SORT_MIN).toBe(0);
    // The sentence stays typed, word for word; this holds its figure to the constant.
    expect(PART_FIELD_SORT_REFUSAL).toBe(`Sort must be a whole number, ${PART_FIELD_SORT_MIN} or greater`);
  });

  describe("the Add row: the first refused box, Name before Sort", () => {
    it.each<[{ name: string; sort: number }, string | null]>([
      [{ name: "", sort: 0 }, "Name is required"],
      [{ name: "   ", sort: 3 }, "Name is required"],
      [{ name: x(101), sort: 0 }, "Name must be at most 100 characters."],
      [{ name: "Heat lot", sort: 1.5 }, "Sort must be a whole number, 0 or greater"],
      [{ name: "Heat lot", sort: -1 }, "Sort must be a whole number, 0 or greater"],
      [{ name: "Heat lot", sort: -0.5 }, "Sort must be a whole number, 0 or greater"],
      [{ name: "Heat lot", sort: Number.POSITIVE_INFINITY }, "Sort must be a whole number, 0 or greater"],
      // One line: the Name's refusal is named before Sort's.
      [{ name: "", sort: -1 }, "Name is required"],
      [{ name: x(101), sort: 1.5 }, "Name must be at most 100 characters."],
      [{ name: x(100), sort: 0 }, null],
      [{ name: "Heat lot", sort: 7 }, null],
      // The schema trims before it measures, so the screen does: spaces either side are not counted.
      [{ name: ` ${x(100)}  `, sort: 2 }, null],
      [{ name: ` ${x(101)} `, sort: 2 }, "Name must be at most 100 characters."],
    ])("%#", (draft, sentence) => {
      expect(addPartFieldRefusal(draft)).toBe(sentence);
    });
  });
});

describe("Part fields: the Add row (T-158 to T-161)", () => {
  type Draft = { name: string; type: string; sort: number };
  function lift(draft: Draft, api: () => Promise<unknown> = () => Promise.resolve({})) {
    const sent = vi.fn(api); const setError = vi.fn(); const setDraft = vi.fn(); const setBlocked = vi.fn();
    const load = vi.fn(async () => undefined); const invalidateHistory = vi.fn();
    const add = callback<() => Promise<void>>(PAGE, "PartFieldsPage", "add", {
      draft, api: sent, addHold: oneShotHold(), invalidateHistory, setDraft, setError, setBlocked, load,
      PART_FIELD_TYPES: ["TEXT", "NUMBER"], addPartFieldRefusal, focusAddedRow: vi.fn(),
    });
    return { add, api: sent, setError, setDraft, setBlocked, load, invalidateHistory };
  }
  const draft = (name: string, sort: number): Draft => ({ name, type: "TEXT", sort });

  it.each([
    [draft("", 0), "Name is required"],
    [draft("  ", 0), "Name is required"],
    [draft(x(101), 0), "Name must be at most 100 characters."],
    [draft("Heat lot", 1.5), "Sort must be a whole number, 0 or greater"],
    [draft("Heat lot", -1), "Sort must be a whole number, 0 or greater"],
    // The banner holds one line: the first refused box in the row's order.
    [draft("", -1), "Name is required"],
  ])("a refused box is named, nothing is sent and the row keeps what was typed: %#", async (typed, sentence) => {
    const t = lift(typed);
    await t.add();
    expect(t.setError.mock.calls).toEqual([[sentence]]);
    expect(t.api).not.toHaveBeenCalled();
    expect(t.setDraft).not.toHaveBeenCalled();
    expect(t.setBlocked).not.toHaveBeenCalled();
    expect(t.load).not.toHaveBeenCalled();
    expect(t.invalidateHistory).not.toHaveBeenCalled();
  });

  it("a name exactly at its limit and a whole Sort are sent as typed", async () => {
    const typed = draft(x(100), 4);
    const t = lift(typed);
    await t.add();
    expect(t.api.mock.calls).toEqual([["/api/admin/part-fields", { method: "POST", body: JSON.stringify(typed) }]]);
    expect(t.setError.mock.calls).toEqual([[null]]);
    expect(t.load).toHaveBeenCalledTimes(1);
  });

  it("a refusal only the server can make still lands on the same line", async () => {
    const t = lift(draft("Heat lot", 0), () => Promise.reject(new ApiError("A part field with that name already exists", 400)));
    await t.add();
    expect(t.api).toHaveBeenCalledTimes(1);
    expect(t.setError.mock.calls).toEqual([["A part field with that name already exists"]]);
    expect(t.setDraft).not.toHaveBeenCalled();
  });

  it("a refused row takes no hold: the next click is free to send", async () => {
    const hold = oneShotHold(); const sent = vi.fn(() => Promise.resolve({}));
    const env = { api: sent, addHold: hold, invalidateHistory: vi.fn(), setDraft: vi.fn(), setError: vi.fn(), setBlocked: vi.fn(),
      load: vi.fn(async () => undefined), PART_FIELD_TYPES: ["TEXT"], addPartFieldRefusal };
    await callback<() => Promise<void>>(PAGE, "PartFieldsPage", "add", { ...env, draft: draft("", 0) })();
    expect(hold.inFlight()).toBe(false);
    await callback<() => Promise<void>>(PAGE, "PartFieldsPage", "add", { ...env, draft: draft("Heat lot", 0) })();
    expect(sent).toHaveBeenCalledTimes(1);
  });
});
