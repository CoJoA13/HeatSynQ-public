import { beforeEach, describe, expect, it } from "vitest";
import { answerModal, askConfirm, askPassword, askPick, askReason, currentModal, makeCloseTracker, sendPassword, splitReasonText, subscribeModal, _resetModalsForTests } from "@/lib/modal";
import { reasonPromptText } from "@/lib/reason-prompt";

/**
 * The one modal's leaf (spec 2026-10-30 §4.3, ruling 5): a queue of requests the host renders one
 * at a time. The reason form takes its words from `reasonPromptText`, split at the blank line;
 * a blank reason holds the dialog open with the caller's own refusal sentence; Cancel resolves
 * `null` exactly as `prompt()` does, so every caller keeps its own null check.
 */
beforeEach(() => _resetModalsForTests());

describe("splitReasonText", () => {
  it("splits the leaf's text at its blank line into the question and the box's label", () => {
    expect(splitReasonText(reasonPromptText("Void order #1001?", "voiding")))
      .toEqual({ title: "Void order #1001?", body: "Reason for voiding (recorded in the audit history):" });
  });
});

describe("the modal queue", () => {
  it("starts empty", () => { expect(currentModal()).toBeNull(); });

  // #1146 (owner ruling 2026-12-08, round 2 §1a, §1e): a list of tick boxes. The answer is the
  // ticked values in the list's own order, whatever order they were ticked in; Cancel and Escape
  // answer null. Mutation: resolve the host's answer as given and the order case reds; drop the
  // filter and the stray value comes through.
  it("a pick list answers its ticked values in the list's order, and null on Cancel", async () => {
    const options = [{ value: "c", label: "#1003" }, { value: "b", label: "#1002" }, { value: "a", label: "#1001" }];
    const picked = askPick({ title: "Ship with this order:", options, confirm: "Ship" });
    expect(currentModal()).toMatchObject({ kind: "pick", title: "Ship with this order:", options, confirm: "Ship" });
    answerModal(currentModal()!.id, ["a", "stray", "c"]);
    expect(await picked).toEqual(["c", "a"]);
    const none = askPick({ title: "Ship with this order:", options, confirm: "Ship" });
    answerModal(currentModal()!.id, []);
    expect(await none).toEqual([]);
    const cancelled = askPick({ title: "Ship with this order:", options, confirm: "Ship" });
    answerModal(currentModal()!.id, null);
    expect(await cancelled).toBeNull();
    expect(currentModal()).toBeNull();
  });

  it("queues: the second request opens when the first is answered", async () => {
    const a = askConfirm({ title: "A", body: "", confirm: "Yes" });
    const b = askConfirm({ title: "B", body: "", confirm: "Yes", danger: true });
    expect(currentModal()).toMatchObject({ kind: "confirm", title: "A", danger: false });
    answerModal(currentModal()!.id, true);
    expect(await a).toBe(true);
    expect(currentModal()).toMatchObject({ kind: "confirm", title: "B", danger: true });
    answerModal(currentModal()!.id, false);
    expect(await b).toBe(false);
    expect(currentModal()).toBeNull();
  });

  it("a blank reason holds the dialog open and marks it; a typed reason resolves", async () => {
    const p = askReason({ question: "Void order #1001?", verb: "voiding", blankRefusal: "A reason is required to void an order." });
    const id = currentModal()!.id;
    expect(currentModal()).toMatchObject({ kind: "reason", title: "Void order #1001?", body: "Reason for voiding (recorded in the audit history):", blank: false });
    answerModal(id, "   ");
    expect(currentModal()).toMatchObject({ id, blank: true, blankRefusal: "A reason is required to void an order." });
    answerModal(id, "Duplicate");
    expect(await p).toBe("Duplicate");
    expect(currentModal()).toBeNull();
  });

  // Ruling 17 (T30): a caller may hand the reason form one check of the typed reason. A reason it
  // refuses holds the dialog open on the caller's sentence, exactly as a blank one does on the
  // blank sentence, and nothing resolves, so the caller sends nothing.
  describe("a reason form with the caller's own check", () => {
    const TOO_LONG = "Reason for reversing must be at most 1,000 characters.";
    const ask = () => {
      const seen: string[] = [];
      let settled: string | null | undefined;
      const promise = askReason({ question: "Reverse shipment?", verb: "reversing", blankRefusal: "A reason is required to reverse a shipment.",
        refusal: (reason) => { seen.push(reason); return reason.length > 1000 ? TOO_LONG : null; } });
      void promise.then((value) => { settled = value; });
      return { promise, seen, settled: () => settled, id: currentModal()!.id };
    };
    const tick = () => new Promise((done) => setTimeout(done, 0));

    it("opens with neither refusal showing", () => {
      const a = ask();
      expect(currentModal()).toMatchObject({ id: a.id, kind: "reason", blank: false, refused: null });
      expect(a.seen).toEqual([]);
    });

    it("a reason the check refuses holds the dialog open on the check's sentence and resolves nothing", async () => {
      const a = ask(); const before = currentModal();
      answerModal(a.id, "r".repeat(1001));
      await tick();
      expect(currentModal()).toMatchObject({ id: a.id, blank: false, refused: TOO_LONG });
      // A new request object, so the host's store read sees a change and draws the sentence.
      expect(currentModal()).not.toBe(before);
      expect(a.settled()).toBeUndefined();
    });

    it("hands the check the reason exactly as typed, and resolves it exactly as typed once it passes", async () => {
      const a = ask(); const typed = `  ${"r".repeat(996)}  `;
      answerModal(a.id, `${typed}x`);
      expect(currentModal()).toMatchObject({ refused: TOO_LONG });
      answerModal(a.id, typed);
      expect(await a.promise).toBe(typed);
      expect(a.seen).toEqual([`${typed}x`, typed]);
      expect(currentModal()).toBeNull();
    });

    it("a blank reason is the blank sentence's, and is never handed to the check; each answer replaces the other's sentence", () => {
      const a = ask();
      answerModal(a.id, "   ");
      expect(currentModal()).toMatchObject({ blank: true, refused: null });
      answerModal(a.id, "r".repeat(1001));
      expect(currentModal()).toMatchObject({ blank: false, refused: TOO_LONG });
      answerModal(a.id, "");
      expect(currentModal()).toMatchObject({ blank: true, refused: null });
      expect(a.seen).toEqual(["r".repeat(1001)]);
    });

    it("Cancel still resolves null, from a refused reason too", async () => {
      const a = ask();
      answerModal(a.id, "r".repeat(1001));
      answerModal(a.id, null);
      expect(await a.promise).toBeNull();
      expect(currentModal()).toBeNull();
    });

    it("a reason form with no check takes any reason that is not blank, as before", async () => {
      const p = askReason({ question: "Void?", verb: "voiding", blankRefusal: "x" });
      expect(currentModal()).toMatchObject({ blank: false, refused: null });
      answerModal(currentModal()!.id, "r".repeat(5000));
      expect(await p).toBe("r".repeat(5000));
    });
  });

  it("Cancel resolves null", async () => {
    const q = askReason({ question: "Void?", verb: "voiding", blankRefusal: "x" });
    answerModal(currentModal()!.id, null);
    expect(await q).toBeNull();
  });

  it("an answer for a request that is not current is ignored", async () => {
    const a = askConfirm({ title: "A", body: "", confirm: "Yes" });
    answerModal(999, true);
    expect(currentModal()).toMatchObject({ title: "A" });
    answerModal(currentModal()!.id, true);
    expect(await a).toBe(true);
  });

  it("tells its subscribers on every change", () => {
    let calls = 0;
    const off = subscribeModal(() => { calls += 1; });
    void askConfirm({ title: "A", body: "", confirm: "Yes" });
    answerModal(currentModal()!.id, true);
    off();
    void askConfirm({ title: "B", body: "", confirm: "Yes" });
    expect(calls).toBe(2);
  });
});

describe("the host's close tracker", () => {
  // A native <dialog> queues its `close` event as a task, so a close the host itself called can
  // fire after the caller's continuation has already asked the next question; that event must not
  // answer the new request. Each host-initiated close yields exactly one event, counted here.
  it("counts the host's own closes so their events answer nothing; a user's close answers", () => {
    const tracker = makeCloseTracker();
    expect(tracker.onClose()).toBe(true);
    tracker.beginHostClose();
    expect(tracker.onClose()).toBe(false);
    expect(tracker.onClose()).toBe(true);
    tracker.beginHostClose(); tracker.beginHostClose();
    expect(tracker.onClose()).toBe(false);
    expect(tracker.onClose()).toBe(false);
    expect(tracker.onClose()).toBe(true);
  });
});

// PR 12 (#827): Set password stays open across the caller's write and shows its refusal.
describe("the password request", () => {
  const ask = (submit: (password: string) => Promise<string | null>) =>
    askPassword({ title: "Set password for pat", label: "New password", confirm: "Set password", submit });

  it("resolves true once the caller's write lands, closing the dialog", async () => {
    const sent: string[] = [];
    const p = ask(async (password) => { sent.push(password); return null; });
    expect(currentModal()).toMatchObject({ kind: "password", title: "Set password for pat", label: "New password", confirm: "Set password", refusal: null, sending: false });
    await sendPassword(currentModal()!.id, "longenough");
    expect(sent).toEqual(["longenough"]);
    expect(await p).toBe(true);
    expect(currentModal()).toBeNull();
  });

  it("stays open with the caller's sentence on a refusal, and a later good one lands", async () => {
    const answers: (string | null)[] = ["Too short", null];
    const p = ask(async () => answers.shift()!);
    const id = currentModal()!.id;
    await sendPassword(id, "x");
    expect(currentModal()).toMatchObject({ id, refusal: "Too short", sending: false });
    await sendPassword(id, "longenough");
    expect(await p).toBe(true);
  });

  it("marks the send, and a second send while one is out does nothing", async () => {
    let release: (v: string | null) => void = () => {};
    const sends: string[] = [];
    const p = ask((password) => { sends.push(password); return new Promise((r) => { release = r; }); });
    const id = currentModal()!.id;
    const first = sendPassword(id, "longenough");
    expect(currentModal()).toMatchObject({ sending: true, refusal: null });
    await sendPassword(id, "again");
    expect(sends).toEqual(["longenough"]);
    release(null);
    await first;
    expect(await p).toBe(true);
  });

  it("Cancel resolves false; a write landing after it resolves nothing and touches the next request", async () => {
    let release: (v: string | null) => void = () => {};
    const p = ask(() => new Promise((r) => { release = r; }));
    const id = currentModal()!.id;
    const out = sendPassword(id, "longenough");
    answerModal(id, null);
    expect(await p).toBe(false);
    const next = askConfirm({ title: "B", body: "", confirm: "Yes" });
    release("Too short");
    await out;
    expect(currentModal()).toMatchObject({ kind: "confirm", title: "B" });
    answerModal(currentModal()!.id, false);
    await next;
  });

  it("a send under an id that is not current does nothing", async () => {
    const sends: string[] = [];
    const p = ask(async (password) => { sends.push(password); return null; });
    await sendPassword(currentModal()!.id + 1, "x");
    expect(sends).toEqual([]);
    answerModal(currentModal()!.id, null);
    await p;
  });
});
