// The Add row's Enter (ruling 3 of the 2026-11-26 screen review): src/lib/add-row-enter.ts.
import { describe, expect, it, vi } from "vitest";
import { addRowEnter, type AddRowKeyEvent } from "@/lib/add-row-enter";

function key(over: Partial<AddRowKeyEvent> = {}): AddRowKeyEvent & { preventDefault: ReturnType<typeof vi.fn> } {
  return { key: "Enter", preventDefault: vi.fn(), ...over } as AddRowKeyEvent & { preventDefault: ReturnType<typeof vi.fn> };
}

describe("addRowEnter", () => {
  it("adds on Enter while the row's button is open, and claims the key", () => {
    const add = vi.fn(); const e = key();
    addRowEnter(e, false, add);
    expect(add).toHaveBeenCalledTimes(1); expect(e.preventDefault).toHaveBeenCalled();
  });
  it("does nothing on another key", () => {
    const add = vi.fn(); const e = key({ key: "a" });
    addRowEnter(e, false, add);
    expect(add).not.toHaveBeenCalled(); expect(e.preventDefault).not.toHaveBeenCalled();
  });
  it("leaves an IME composition's Enter alone", () => {
    const add = vi.fn(); const e = key({ nativeEvent: { isComposing: true } });
    addRowEnter(e, false, add);
    expect(add).not.toHaveBeenCalled(); expect(e.preventDefault).not.toHaveBeenCalled();
  });
  it("adds nothing while the button is closed, a click being refused there too", () => {
    const add = vi.fn(); const e = key();
    addRowEnter(e, true, add);
    expect(add).not.toHaveBeenCalled(); expect(e.preventDefault).toHaveBeenCalled();
  });
  it("adds nothing on a held key's repeat", () => {
    const add = vi.fn();
    addRowEnter(key({ repeat: true }), false, add);
    expect(add).not.toHaveBeenCalled();
  });
  it("adds nothing over a half-typed date, which reads as no date", () => {
    const add = vi.fn();
    addRowEnter(key({ currentTarget: { type: "date", validity: { badInput: true } } }), false, add);
    expect(add).not.toHaveBeenCalled();
    addRowEnter(key({ currentTarget: { type: "date", validity: { badInput: false } } }), false, add);
    expect(add).toHaveBeenCalledTimes(1);
  });
  it("a number box's unreadable text is the add's to judge, as a click's is", () => {
    const add = vi.fn();
    addRowEnter(key({ currentTarget: { type: "number", validity: { badInput: true } } }), false, add);
    expect(add).toHaveBeenCalledTimes(1);
  });
});
