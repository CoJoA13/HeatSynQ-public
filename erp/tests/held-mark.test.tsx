// What a held box draws (ruling 17, PR 7a; src/components/HeldMark.tsx): `Not saved` as the saved
// order's Lines draw it, a `Restore` control that names its box and never the stored value, the
// box's sentence under it, and the one registration as unsaved work, under the box's own label.
//
// vitest runs in "node" with no DOM. The markup is read through `renderToStaticMarkup`; the two
// handlers by calling the component and reading the element it returns (static markup carries no
// handlers), which needs the component's one hook, `useUnsavedSection`, replaced: the stand-in
// records what the component registers, and that is what the registration cases read. The real
// hook's effect is `markUnsaved(key, label)` while dirty (src/lib/use-unsaved-section.ts), and what
// a registered label closes is tests/order-hub-held-boxes.test.ts.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const seen = vi.hoisted(() => ({ registered: [] as unknown[][] }));
vi.mock("@/lib/use-unsaved-section", () => ({
  useUnsavedSection: (...args: unknown[]) => { seen.registered.push(args); },
}));

import { HeldLine, HeldMark, HeldSentence } from "@/components/HeldMark";
import { heldBoxAttributes, heldSentenceId } from "@/lib/held-boxes";
import { NONE_HELD, holding } from "@/lib/held-texts";
import { LINK } from "@/lib/ui-classes";
import { FieldMark } from "@/app/orders/[id]/LineFieldStatus";

const SENTENCE = "PO number must be at most 200 characters.";

type ButtonProps = { onClick?: () => void; onPointerDown?: (event: { preventDefault: () => void }) => void; disabled?: boolean };
/** The one `<button>` in what a component returned. */
function restoreButton(node: ReactNode): ReactElement<ButtonProps> {
  const found: ReactElement<ButtonProps>[] = [];
  const walk = (child: ReactNode): void => {
    if (Array.isArray(child)) { child.forEach(walk); return; }
    if (!isValidElement<{ children?: ReactNode }>(child)) return;
    if (child.type === "button") found.push(child as ReactElement<ButtonProps>);
    walk(child.props.children);
  };
  walk(node);
  expect(found).toHaveLength(1);
  return found[0];
}

beforeEach(() => { seen.registered = []; });

describe("HeldMark", () => {
  const markup = (held: boolean, label = "PO number") => renderToStaticMarkup(<HeldMark label={label} held={held} onRestore={() => {}} />);

  it("draws nothing for a box that is not held", () => {
    expect(markup(false)).toBe("");
  });

  it("Not saved is an alert named for its box, in the classes the Lines draw it in", () => {
    const html = markup(true);
    expect(html).toMatch(/^<span role="alert" aria-label="PO number not saved" class="ml-2 whitespace-nowrap text-xs font-medium text-red-700">Not saved<\/span><button/);
    // The same span the saved order's Lines draw, attribute for attribute but for the name.
    const lines = renderToStaticMarkup(<FieldMark fieldLabel="PO number" server="PO-7" onRestore={() => {}}
      view={{ text: "x", mark: "not-saved", message: null, saving: false }} />);
    expect(html.slice(0, html.indexOf("<button"))).toBe(lines.slice(0, lines.indexOf("<button")));
  });

  it("Restore reads Restore and nothing more, and names its box in its label", () => {
    expect(markup(true)).toMatch(new RegExp(`<button type="button" aria-label="Restore PO number" class="${LINK} ml-2 text-xs">Restore</button>$`));
    expect(markup(true, "Order notes")).toContain('aria-label="Restore Order notes"');
    expect(markup(true, "Order notes")).toContain('aria-label="Order notes not saved"');
    // No stored value in it: a held note can be thousands of characters.
    expect(markup(true)).toContain(">Restore</button>");
  });

  it("no permission or void gate can disable Restore: it takes none, and is never disabled or titled", () => {
    const closed = { allowed: false, disabled: true, title: "Order is voided" };
    const gated = { label: "PO number", held: true, onRestore: () => {}, gate: closed, editGate: closed, disabled: true, readOnly: true };
    const html = renderToStaticMarkup(<HeldMark {...gated} />);
    expect(html).not.toContain("disabled");
    expect(html).not.toContain("title=");
    expect(html).not.toContain("Order is voided");
    expect(restoreButton(HeldMark(gated)).props.disabled).toBeUndefined();
  });

  it("the pointer-down on Restore keeps the cursor where it is, and the click restores", () => {
    const onRestore = vi.fn();
    const button = restoreButton(HeldMark({ label: "PO number", held: true, onRestore }));
    const event = { preventDefault: vi.fn() };
    button.props.onPointerDown?.(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(onRestore).not.toHaveBeenCalled();
    button.props.onClick?.();
    expect(onRestore).toHaveBeenCalledOnce();
  });

  it("registers as unsaved work only while held, under the box's own label, with no scope and not recoverable", () => {
    markup(true);
    expect(seen.registered).toEqual([[true, "PO number"]]);
    seen.registered = [];
    markup(false);
    expect(seen.registered).toEqual([[false, "PO number"]]);
    seen.registered = [];
    markup(true, "Order notes");
    expect(seen.registered).toEqual([[true, "Order notes"]]);
  });
});

describe("HeldSentence", () => {
  it("draws the sentence in a paragraph the box can name, and nothing when there is none", () => {
    expect(renderToStaticMarkup(<HeldSentence id="held-poNumber" sentence={SENTENCE} />))
      .toBe(`<p id="held-poNumber" class="mt-1 inline-block text-xs text-red-700">${SENTENCE}</p>`);
    expect(renderToStaticMarkup(<HeldSentence id="held-poNumber" sentence={null} />)).toBe("");
  });
});

/** The one element of component `type` in what a component returned (its children are not run). */
function childOf<P>(node: ReactNode, type: unknown): ReactElement<P> {
  const found: ReactElement<P>[] = [];
  const walk = (child: ReactNode): void => {
    if (Array.isArray(child)) { child.forEach(walk); return; }
    if (!isValidElement<{ children?: ReactNode }>(child)) return;
    if (child.type === type) found.push(child as ReactElement<P>);
    walk(child.props.children);
  };
  walk(node);
  expect(found).toHaveLength(1);
  return found[0];
}

describe("the mark's two names: what the box registers under, and what it is called", () => {
  const markup = (over: { label: string; boxName?: string }) => renderToStaticMarkup(<HeldMark {...over} held onRestore={() => {}} />);

  it("one name does for both where a page has one box of each kind: the output of the hub's call is what it was", () => {
    expect(markup({ label: "PO number" })).toBe(markup({ label: "PO number", boxName: "PO number" }));
    expect(seen.registered).toEqual([[true, "PO number"], [true, "PO number"]]);
  });

  it("a box of a row registers under one name and is called by another, which tells its row apart", () => {
    const html = markup({ label: "Street", boxName: "Address 2 Street" });
    expect(html).toContain('<span role="alert" aria-label="Address 2 Street not saved"');
    expect(html).toContain('<button type="button" aria-label="Restore Address 2 Street"');
    expect(html).not.toContain('aria-label="Street not saved"');
    expect(html).not.toContain('aria-label="Restore Street"');
    // The registered name is the label alone: the accessible name is never what is registered.
    expect(seen.registered).toEqual([[true, "Street"]]);
  });
});

describe("HeldLine", () => {
  const line = (sentence: string | null, over: { label?: string; boxName?: string } = {}) =>
    renderToStaticMarkup(<HeldLine id={heldSentenceId("poNumber")} label={over.label ?? "PO number"} boxName={over.boxName}
      sentence={sentence} onRestore={() => {}} />);

  it("draws nothing for a box that is not held, and still registers it as clean", () => {
    expect(line(null)).toBe("");
    expect(seen.registered).toEqual([[false, "PO number"]]);
  });

  it("draws the sentence, then Not saved and Restore, for a held box, and registers it", () => {
    const html = line(SENTENCE);
    expect(html).toMatch(new RegExp(`^<p id="held-poNumber"[^>]*>${SENTENCE.replace(/\./g, "\\.")}</p><span role="alert" aria-label="PO number not saved"[^>]*>Not saved</span><button type="button" aria-label="Restore PO number"[^>]*>Restore</button>$`));
    expect(seen.registered).toEqual([[true, "PO number"]]);
  });

  it("the box is held exactly while it has a sentence: the page words it, and the line stores none", () => {
    // A row's sentence, worded by the page from the row's place now.
    const html = line("Address 2: Street must be at most 200 characters.", { label: "Street", boxName: "Address 2 Street" });
    expect(html).toContain(">Address 2: Street must be at most 200 characters.</p>");
    expect(html).toContain('aria-label="Address 2 Street not saved"');
    expect(seen.registered).toEqual([[true, "Street"]]);
  });

  it("the registered name is the label it was handed, whatever the sentence says", () => {
    line("Notes must be at most 4,000 characters.", { label: "Order notes" });
    expect(seen.registered).toEqual([[true, "Order notes"]]);
  });

  it("Restore is the caller's: the click on the button the line draws reaches the onRestore the line was handed", () => {
    const onRestore = vi.fn();
    // The line as drawn: its own HeldMark element, with the props the line gave it, run for its button.
    const drawn = HeldLine({ id: "i", label: "Street", boxName: "Address 2 Street", sentence: "s", onRestore });
    const mark = childOf<Parameters<typeof HeldMark>[0]>(drawn, HeldMark);
    expect(mark.props).toEqual({ label: "Street", boxName: "Address 2 Street", held: true, onRestore });
    const button = restoreButton(HeldMark(mark.props));
    expect(onRestore).not.toHaveBeenCalled();
    button.props.onClick?.();
    expect(onRestore).toHaveBeenCalledOnce();
    // And a line with no sentence hands its mark `held: false`, so nothing is drawn or clickable.
    const idle = childOf<Parameters<typeof HeldMark>[0]>(HeldLine({ id: "i", label: "Street", sentence: null, onRestore }), HeldMark);
    expect(idle.props.held).toBe(false);
  });
});

describe("what a held box itself carries, as drawn", () => {
  // The attributes' own rules (the id's shape, the merge with a page's own) are tests/held-boxes.test.ts.
  it("aria-invalid and aria-describedby on the box while it is held, and neither while it is not", () => {
    const held = holding(NONE_HELD, "poNumber", "x".repeat(201));
    expect(renderToStaticMarkup(<input readOnly value="" {...heldBoxAttributes(held, "poNumber")} />))
      .toBe('<input readOnly="" aria-invalid="true" aria-describedby="held-poNumber" value=""/>');
    expect(renderToStaticMarkup(<input readOnly value="" {...heldBoxAttributes(NONE_HELD, "poNumber")} />)).toBe('<input readOnly="" value=""/>');
  });

  it("the id the box names is the id the sentence carries", () => {
    const key = "addresses:a-1:street";
    expect(renderToStaticMarkup(<HeldSentence id={heldSentenceId(key)} sentence="s" />)).toContain(`id="${heldSentenceId(key)}"`);
    expect(heldBoxAttributes(holding(NONE_HELD, key, "t"), key)["aria-describedby"]).toBe(heldSentenceId(key));
  });
});
