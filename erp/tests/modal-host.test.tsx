import { beforeEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ModalHost } from "@/components/ModalHost";
import { answerModal, askConfirm, askPassword, askPick, askReason, currentModal, sendPassword, _resetModalsForTests } from "@/lib/modal";
import { BUTTON_DANGER_FILL, BUTTON_NEUTRAL, BUTTON_PRIMARY, NOTICE } from "@/lib/ui-classes";

/**
 * ModalHost's markup (spec 2026-10-30 §4.3), rendered statically: `useSyncExternalStore` gives the
 * server snapshot under `renderToStaticMarkup`, and the host hands it the live request too, so the
 * markup test sees what the browser would. The `showModal()`/`close()` effect is browser-only.
 */
beforeEach(() => _resetModalsForTests());

describe("ModalHost", () => {
  it("renders an empty dialog while nothing is asked", () => {
    expect(renderToStaticMarkup(<ModalHost />)).toMatch(/^<dialog [^>]*><\/dialog>$/);
  });

  it("a confirm request: title, body, Cancel and the confirm button in the primary or danger fill", () => {
    void askConfirm({ title: "Re-split the loads?", body: "Containers has unsaved changes.", confirm: "Re-split" });
    const html = renderToStaticMarkup(<ModalHost />);
    expect(html).toContain("<h2");
    expect(html).toContain("Re-split the loads?");
    expect(html).toContain("Containers has unsaved changes.");
    expect(html).toContain(`class="${BUTTON_NEUTRAL}">Cancel</button>`);
    expect(html).toContain(`class="${BUTTON_PRIMARY}">Re-split</button>`);
    answerModal(currentModal()!.id, false);
    void askConfirm({ title: "Discard?", body: "", confirm: "Discard", danger: true });
    expect(renderToStaticMarkup(<ModalHost />)).toContain(`class="${BUTTON_DANGER_FILL}">Discard</button>`);
  });

  it("a reason request: the leaf's title, the box labelled with its body, and the refusal only after a blank answer", () => {
    void askReason({ question: "Void order #1001?", verb: "voiding", blankRefusal: "A reason is required to void an order." });
    const fresh = renderToStaticMarkup(<ModalHost />);
    expect(fresh).toContain("Void order #1001?");
    expect(fresh).toContain("Reason for voiding (recorded in the audit history):");
    expect(fresh).toContain('aria-invalid="false"');
    expect(fresh).not.toContain("A reason is required");
    expect(fresh).toContain(`class="${BUTTON_PRIMARY}">Continue</button>`);
    answerModal(currentModal()!.id, "  ");
    const blank = renderToStaticMarkup(<ModalHost />);
    expect(blank).toContain('aria-invalid="true"');
    expect(blank).toContain(`<div role="alert" class="${NOTICE.refusal} mt-2">A reason is required to void an order.</div>`);
  });

  // Ruling 17 (T30): the caller's own check of a typed reason. Its sentence shows where the blank
  // sentence shows, in the dialog, which is still open.
  it("a reason the caller's check refuses: the dialog stays, the box is marked and the check's sentence shows; the blank sentence takes its place for a blank", () => {
    const TOO_LONG = "Reason for reversing must be at most 1,000 characters.";
    void askReason({ question: "Reverse shipment (Packing list #42)?", verb: "reversing", blankRefusal: "A reason is required to reverse a shipment.",
      refusal: (reason) => (reason.length > 1000 ? TOO_LONG : null) });
    const fresh = renderToStaticMarkup(<ModalHost />);
    expect(fresh).toContain('aria-invalid="false"');
    expect(fresh).not.toContain('role="alert"');
    answerModal(currentModal()!.id, "r".repeat(1001));
    const refused = renderToStaticMarkup(<ModalHost />);
    expect(refused).toContain("Reverse shipment (Packing list #42)?");
    expect(refused).toContain("Reason for reversing (recorded in the audit history):");
    expect(refused).toContain('aria-invalid="true"');
    expect(refused).toContain(`<div role="alert" class="${NOTICE.refusal} mt-2">${TOO_LONG}</div>`);
    expect(refused).not.toContain("A reason is required");
    answerModal(currentModal()!.id, " ");
    const blank = renderToStaticMarkup(<ModalHost />);
    expect(blank).toContain(`<div role="alert" class="${NOTICE.refusal} mt-2">A reason is required to reverse a shipment.</div>`);
    expect(blank).not.toContain(TOO_LONG);
  });

  // #1146 round 2 §1e: one tick box per option, each named by its label, none ticked when it
  // opens; Cancel and the caller's confirm word in the primary fill.
  it("a pick request: the title, an unticked box per option, Cancel and the confirm button", () => {
    void askPick({ title: "Ship with this order:", options: [{ value: "o1", label: "#1003 · PO PO-3" }, { value: "o2", label: "#1001" }], confirm: "Ship" });
    const html = renderToStaticMarkup(<ModalHost />);
    expect(html).toContain("Ship with this order:</h2>");
    expect(html.match(/<input [^>]*type="checkbox"/g)).toHaveLength(2);
    expect(html).not.toMatch(/checked=""/);
    expect(html).toMatch(/<label[^>]*><input [^>]*type="checkbox"[^>]*\/>#1003 · PO PO-3<\/label>/);
    expect(html).toMatch(/<label[^>]*><input [^>]*type="checkbox"[^>]*\/>#1001<\/label>/);
    expect(html).toContain(`class="${BUTTON_NEUTRAL}">Cancel</button>`);
    expect(html).toContain(`class="${BUTTON_PRIMARY}">Ship</button>`);
  });

  it("a password request: a password box, the caller's button, and the refusal under the box", async () => {
    void askPassword({ title: "Set password for pat", label: "New password", confirm: "Set password", submit: async () => "Too short" });
    const fresh = renderToStaticMarkup(<ModalHost />);
    expect(fresh).toContain("Set password for pat");
    expect(fresh).toContain("New password");
    expect(fresh).toContain('type="password"');
    expect(fresh).toContain('autoComplete="new-password"');
    expect(fresh).toContain(`class="${BUTTON_PRIMARY}">Set password</button>`);
    expect(fresh).not.toContain("Too short");
    await sendPassword(currentModal()!.id, "x");
    expect(renderToStaticMarkup(<ModalHost />)).toContain(`<div role="alert" class="${NOTICE.refusal} mt-2">Too short</div>`);
  });

  it("a confirm's and a reason's box stay as they were: no password box", () => {
    void askReason({ question: "Void?", verb: "voiding", blankRefusal: "No." });
    expect(renderToStaticMarkup(<ModalHost />)).toContain('type="text"');
  });
});
