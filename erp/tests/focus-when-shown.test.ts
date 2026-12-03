import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { focusWhenShown, movedToAnotherBox } from "@/lib/focus-when-shown";

// A box in a hidden tab panel has no offsetParent and takes no focus; RecordTabs shows the panel a
// render after `open` lands, so the focus waits a few frames for it, and gives up.
describe("focusWhenShown", () => {
  let frames: (() => void)[] = [];
  beforeEach(() => { frames = []; vi.stubGlobal("requestAnimationFrame", (cb: () => void) => { frames.push(cb); return frames.length; }); });
  afterEach(() => { vi.unstubAllGlobals(); });
  const step = () => { const run = frames; frames = []; run.forEach((cb) => cb()); };
  const box = (shown: () => boolean) => ({ get offsetParent() { return shown() ? {} : null; }, focus: vi.fn(), scrollIntoView: vi.fn() });

  it("focuses once the box's panel shows, and stops", () => {
    let shown = false; const b = box(() => shown);
    focusWhenShown(() => b as unknown as HTMLElement);
    step(); step();
    expect(b.focus).not.toHaveBeenCalled();
    shown = true; step();
    expect(b.focus).toHaveBeenCalledTimes(1);
    expect(frames).toEqual([]);
  });

  it("gives up after its frames", () => {
    const b = box(() => false);
    focusWhenShown(() => b as unknown as HTMLElement);
    for (let i = 0; i < 20; i++) step();
    expect(b.focus).not.toHaveBeenCalled();
    expect(frames).toEqual([]);
  });

  it("survives the box going away", () => {
    focusWhenShown(() => null);
    expect(() => { for (let i = 0; i < 20; i++) step(); }).not.toThrow();
  });

  describe("never takes the cursor out of a box the person went to after asking", () => {
    let active: { tagName: string } | null = null;
    beforeEach(() => { active = { tagName: "BUTTON" }; vi.stubGlobal("document", { get activeElement() { return active; } }); });

    it("does not move when the person is in another box by the time the box shows", () => {
      const b = box(() => true);
      focusWhenShown(() => b as unknown as HTMLElement);
      active = { tagName: "INPUT" };
      step();
      expect(b.focus).not.toHaveBeenCalled();
      expect(frames).toEqual([]);
    });
    it("moves when the cursor stayed where it was asked, or left a box for none", () => {
      const b = box(() => true);
      focusWhenShown(() => b as unknown as HTMLElement);
      step();
      expect(b.focus).toHaveBeenCalledTimes(1);
      active = { tagName: "INPUT" };
      const c = box(() => true);
      focusWhenShown(() => c as unknown as HTMLElement); // asked from a box (Enter on an Add row)
      active = { tagName: "BODY" };                       // the Add button closed, and the cursor left
      step();
      expect(c.focus).toHaveBeenCalledTimes(1);
    });
  });
});

describe("movedToAnotherBox", () => {
  const el = (tagName: string) => ({ tagName }) as unknown as Element;
  it("is a move only to another input, list or multi-line box", () => {
    const asked = el("INPUT");
    expect(movedToAnotherBox(asked, asked)).toBe(false);
    expect(movedToAnotherBox(asked, null)).toBe(false);
    expect(movedToAnotherBox(asked, el("BODY"))).toBe(false);
    expect(movedToAnotherBox(asked, el("BUTTON"))).toBe(false);
    for (const tag of ["INPUT", "SELECT", "TEXTAREA"]) expect(movedToAnotherBox(el("BUTTON"), el(tag))).toBe(true);
  });
});
