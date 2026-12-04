import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `askDiscard` (spec 2026-10-30 §4.3): the modal form of `confirmDiscard`, for in-page questions
 * whose handlers can await. It resolves true without opening when nothing is unsaved, and
 * otherwise asks through the modal with the same `confirmMessage` sentence.
 */
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
vi.mock("@/lib/draft-session", () => ({ peekBrowserDraftSession: () => null, getBrowserDraftSession: () => null }));
vi.mock("@/lib/use-recoverable-draft", () => ({ useBrowserDraftStore: () => ({ summary: { count: 0 } }) }));

import { askDiscard, askDiscardNamed } from "@/lib/use-unsaved-section";
import { beginWrite } from "@/lib/in-flight-writes";
import { answerModal, currentModal, _resetModalsForTests } from "@/lib/modal";
import { clearUnsaved, confirmMessage, DRAFTS_STAY, markUnsaved } from "@/lib/unsaved-guard";

beforeEach(() => { _resetModalsForTests(); clearUnsaved("k"); clearUnsaved("q"); });

describe("askDiscard", () => {
  it("resolves true without opening when nothing is unsaved", async () => {
    Object.defineProperty(globalThis, "window", { value: { location: { pathname: "/" } }, configurable: true });
    expect(await askDiscard()).toBe(true);
    expect(currentModal()).toBeNull();
  });

  it("asks with confirmMessage's sentence while a section is dirty, and resolves the answer", async () => {
    Object.defineProperty(globalThis, "window", { value: { location: { pathname: "/" } }, configurable: true });
    markUnsaved("k", "Containers");
    const p = askDiscard({ action: "Re-split the loads?" });
    expect(currentModal()).toMatchObject({ kind: "confirm", title: "Re-split the loads?", confirm: "Discard", danger: true, body: confirmMessage(["Containers"], false, "Re-split the loads?") });
    answerModal(currentModal()!.id, false);
    expect(await p).toBe(false);
  });

  // Owner answer 2026-11-04: a call with no `action` is a departure, so it names the kept drafts
  // as the leave prompt does (R24, #704). Mutation: hand `confirmMessage` no recoverable list and
  // the kept section is promised a discard under a Discard button.
  it("with no action, a kept section is told it stays, under a plain Leave button", async () => {
    Object.defineProperty(globalThis, "window", { value: { location: { pathname: "/" } }, configurable: true });
    markUnsaved("q", "Quote details", undefined, true);
    const p = askDiscard();
    expect(currentModal()).toMatchObject({
      kind: "confirm", title: "Leave the page?", confirm: "Leave", danger: false,
      body: `Quote details has unsaved changes. Leave the page? ${DRAFTS_STAY}`,
    });
    answerModal(currentModal()!.id, true);
    expect(await p).toBe(true);
  });

  it("with no action, a plain section beside a kept one is still discarded, under Discard", async () => {
    Object.defineProperty(globalThis, "window", { value: { location: { pathname: "/" } }, configurable: true });
    markUnsaved("k", "Lines");
    markUnsaved("q", "Quote details", undefined, true);
    const p = askDiscard();
    expect(currentModal()).toMatchObject({
      kind: "confirm", title: "Discard unsaved changes?", confirm: "Discard", danger: true,
      body: confirmMessage(["Lines", "Quote details"], false, undefined, ["Quote details"]),
    });
    const body = (currentModal() as { body: string }).body;
    expect(body).toContain("Lines has unsaved changes, and leaving discards them.");
    expect(body).toContain(DRAFTS_STAY);
    answerModal(currentModal()!.id, false);
    expect(await p).toBe(false);
  });

  it("with no action and only plain sections, the question is the discard it always was", async () => {
    Object.defineProperty(globalThis, "window", { value: { location: { pathname: "/" } }, configurable: true });
    markUnsaved("k", "Lines");
    const p = askDiscard();
    expect(currentModal()).toMatchObject({
      kind: "confirm", title: "Discard unsaved changes?", confirm: "Discard", danger: true,
      body: "Lines has unsaved changes. Leave the page and discard them?",
    });
    answerModal(currentModal()!.id, false);
    await p;
  });

  // An `action` names its own loss (the pick lists' list switch leaves no page), so a kept section
  // is not told it stays there.
  it("with an action, no section is named kept", async () => {
    Object.defineProperty(globalThis, "window", { value: { location: { pathname: "/" } }, configurable: true });
    markUnsaved("q", "Terms", undefined, true);
    const p = askDiscard({ action: "Choose another list and discard them?" });
    expect(currentModal()).toMatchObject({
      title: "Choose another list and discard them?", confirm: "Discard", danger: true,
      body: "Terms has unsaved changes. Choose another list and discard them?",
    });
    answerModal(currentModal()!.id, false);
    await p;
  });
});

// Ruling 17, PR 7b (the owner's answers 1 and 4 of 2026-11-29): the ask for a control that would
// stop drawing boxes marked Not saved. The caller names the boxes, from its hold's store; the
// registry is not read, so a box held elsewhere on the page is not promised a discard.
describe("askDiscardNamed", () => {
  const ACTION = "Hide inactive addresses and discard them?";

  it("resolves true without opening when no label is named, whatever the registry holds", async () => {
    markUnsaved("k", "Customer code");
    expect(await askDiscardNamed({ labels: [], action: ACTION })).toBe(true);
    expect(currentModal()).toBeNull();
  });

  it("asks about the labels it is handed and no others, in confirmMessage's sentence, under a red Discard", async () => {
    // The registry holds a header box, and has not heard of the row's box at all.
    markUnsaved("k", "Customer code");
    const p = askDiscardNamed({ labels: ["Address 2: Street"], action: ACTION });
    expect(currentModal()).toEqual({
      id: expect.any(Number), kind: "confirm", title: ACTION, confirm: "Discard", danger: true,
      body: "Address 2: Street has unsaved changes. Hide inactive addresses and discard them?",
    });
    answerModal(currentModal()!.id, true);
    expect(await p).toBe(true);
  });

  it("lists several boxes as the leave prompt lists them, and resolves false on Cancel", async () => {
    const p = askDiscardNamed({ labels: ["Address 2: Street", "Address 2: Zip", "Address 4: Name"], action: ACTION });
    expect((currentModal() as { body: string }).body)
      .toBe("Address 2: Street, Address 2: Zip and Address 4: Name have unsaved changes. Hide inactive addresses and discard them?");
    answerModal(currentModal()!.id, false);
    expect(await p).toBe(false);
  });

  it("says a running request will not be cancelled, as askDiscard's sentence does", async () => {
    const end = beginWrite();
    try {
      const p = askDiscardNamed({ labels: ["Pat Lee: Phone"], action: "Mark Pat Lee inactive and discard them?" });
      expect((currentModal() as { body: string }).body).toBe(confirmMessage(["Pat Lee: Phone"], true, "Mark Pat Lee inactive and discard them?"));
      expect((currentModal() as { body: string }).body).toContain("a request is still running");
      answerModal(currentModal()!.id, false);
      await p;
    } finally { end(); }
  });
});
