// Ruling 17, PR 7c, Task 2 (WORDING-TABLE.md row T-146; the owner's ruling 13 of 2026-11-27 and
// the words chosen on 2026-11-29; plan.md, "PR 7c tasks"): a saved suggested parameter's Name
// KEEPS a text that is too long. Nothing is sent, the text stays in its box marked Not saved with
// `Suggested parameter 2: Name must be at most 60 characters.` under it (the number is the row's
// place in the list as drawn), and picking ANOTHER step code asks before it discards the text.
//
// WHAT RUNS HERE IS THE PAGE ITSELF: `src/app/admin/step-codes/page.tsx`, mounted by
// tests/helpers/page-mount.ts, which runs the page's own state, refs, effects and handlers (its
// header says what it keeps of React and what it does not): its save queue, its `codesRef`, the
// whole-array PUT each queued op builds from that ref when its turn comes. The real hold, the real
// at-focus record, the real `HeldLine` and its registration with the real unsaved registry, the
// real `RecordTabs`, the real `askDiscardNamed` and the real modal queue run with it; a case
// answers the modal as the dialog would. Only the network is a stand-in: `api` logs each request
// and answers what the case set.
//
// What it does not prove. No browser runs: nothing is laid out, and an event is a call of the
// prop the page put on its own element. The server's limit reads the same constant
// (src/server/process-step-codes.ts; tests/process-step-codes.test.ts).
import { afterEach, describe, expect, it, vi } from "vitest";

import StepCodesPage from "@/app/admin/step-codes/page";
import {
  CHOOSE_ANOTHER_CODE, STEP_CODES_HELD, heldSuggestionLabels, ofSurvivingSuggestions, stepCodeHeld, suggestionBoxLabel,
  suggestionBoxName, suggestionNameKey, suggestionPlace, suggestionRowHeld,
} from "@/lib/admin-holds";
import { ApiError } from "@/lib/fetcher";
import { heldSentenceId, type HeldStore } from "@/lib/held-boxes";
import { holding as holdingText, NONE_HELD } from "@/lib/held-texts";
import { _resetModalsForTests, answerModal, currentModal } from "@/lib/modal";
import { ADD_SUGGESTION_NAME, SUGGESTION_NAME, SUGGESTION_NAME_MAX } from "@/lib/step-code-boxes";
import { stepCodeTabs } from "@/lib/step-code-tabs";
import { unsavedLabels } from "@/lib/unsaved-guard";
import { deferred, mountPage, screenOf, settle, textOf, type Host, type Mounted } from "./helpers/page-mount";
import { MOUNTED_EFFECT, refUses } from "./helpers/ref-reads";

type Field = { id: string; label: string; type: string; unit: string | null; sort: number };
type Code = {
  id: string; code: string; name: string; glAccountId: string | null; defaultInstruction: string; active: boolean;
  needsGlAccount: boolean; fields: Field[];
};
const h = vi.hoisted(() => ({
  codes: [] as unknown[],
  log: [] as string[],
  put: null as null | ((id: string, body: Record<string, unknown>) => Promise<unknown>),
  del: null as null | ((id: string) => Promise<unknown>),
  get: null as null | (() => Promise<unknown>),
  store: null as unknown,
}));

vi.mock("react", async (original) => {
  const real = await original<typeof import("react")>();
  const { hooksOver } = await import("./helpers/page-mount");
  return { ...real, ...hooksOver(real) };
});
vi.mock("next/navigation", async (original) => ({
  ...await original<typeof import("next/navigation")>(),
  usePathname: () => "/admin/step-codes", useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("@/lib/draft-session", () => ({ peekBrowserDraftSession: () => null, getBrowserDraftSession: () => null }));
vi.mock("@/lib/use-recoverable-draft", () => ({ useBrowserDraftStore: () => ({ summary: { count: 0 } }), useDraftStoreAnswer: () => false }));
vi.mock("@/lib/use-permissions", () => ({
  usePermissions: () => ({ permissions: ["admin.view", "admin.create", "admin.edit", "admin.delete"], error: null }),
}));
vi.mock("@/components/HistoryPanel", () => ({ HistoryPanel: () => null, invalidateHistory: () => {} }));
vi.mock("@/components/SetupBanner", () => ({ invalidateSetupBanner: () => {} }));
// The real hook; the store it built is kept so a case can read the overlay as a handler left it.
vi.mock("@/lib/use-held-texts", async (original) => {
  const real = await original<typeof import("@/lib/use-held-texts")>();
  return { ...real, useHeldTexts: () => { const holds = real.useHeldTexts(); h.store = holds.store; return holds; } };
});
vi.mock("@/lib/fetcher", async (original) => ({
  ...await original<typeof import("@/lib/fetcher")>(),
  api: async (path: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : undefined;
    h.log.push(`${method} ${path}${body === undefined ? "" : ` ${body}`}`);
    if (!path.startsWith("/api/admin/step-codes")) return [];
    const [id, sub] = path.split("?")[0].split("/").slice(4);
    const codes = h.codes as Code[];
    if (method === "PUT") {
      const sent = JSON.parse(body!) as Record<string, unknown>;
      if (h.put) return h.put(id, sent);
      // As the route stores it: a new suggestion is given an id.
      const fields = (sent.fields as Partial<Field>[] | undefined)?.map((field, index) => ({ ...field, id: field.id ?? `new-${index}` }));
      h.codes = codes.map((code) => (code.id === id ? { ...code, ...sent, ...(fields ? { fields } : {}) } : code));
      return { ok: true };
    }
    if (method === "DELETE") {
      if (h.del) return h.del(id);
      h.codes = codes.filter((code) => code.id !== id);
      return { ok: true };
    }
    if (sub === "blockers") return [];
    return h.get ? h.get() : codes.map((code) => ({ ...code, fields: code.fields.map((field) => ({ ...field })) }));
  },
}));

const field = (id: string, label: string, sort: number): Field => ({ id, label, type: "NUMBER", unit: null, sort });
const code = (over: Partial<Code>): Code => ({
  id: "c1", code: "HT", name: "Harden", glAccountId: null, defaultInstruction: "", active: true, needsGlAccount: true,
  fields: [field("f1", "Temp", 0), field("f2", "Time", 1), field("f3", "Atmosphere", 2)], ...over,
});
const CODES = [code({}), code({ id: "c2", code: "TP", name: "Temper", fields: [field("f9", "Temp", 0)] })];
const x = (n: number) => "x".repeat(n);
const TOO_LONG = x(SUGGESTION_NAME_MAX + 1);
/** One turn of the event loop with NO render after it: every promise has been answered. */
const tick = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

let page: Mounted | null = null;
afterEach(() => {
  page?.unmount();
  page = null;
  h.codes = []; h.log = []; h.put = null; h.del = null; h.get = null; h.store = null;
  _resetModalsForTests();
  expect(unsavedLabels()).toEqual([]);
});

async function mounted(codes: Code[] = CODES) {
  h.codes = codes.map((c) => ({ ...c, fields: c.fields.map((f) => ({ ...f })) }));
  const m = mountPage(<StepCodesPage />, { pathname: "/admin/step-codes" });
  page = m;
  await settle(m);
  const screen = screenOf(m);
  // A saved suggestion's Name box has no name of its own (its column's heading names it): it is
  // the row's one text box that saves when it is left.
  // (The GL account picker's input saves nothing when it is left, and is a combobox.)
  const isName = (host: Host) => host.type === "input" && typeof host.props.onBlur === "function"
    && host.props.placeholder === undefined && host.props.role !== "combobox";
  const rowButton = (label: string, index: number) =>
    screen.control((host) => host.type === "button" && (host.props["aria-label"] === label || textOf(host).trim() === label), index);
  return {
    m, ...screen,
    store: () => h.store as HeldStore,
    held: (codeId: string, fieldId: string) => (h.store as HeldStore).get().get(suggestionNameKey(codeId, fieldId)),
    /** The Codes table's row for the code `text`: its one control. */
    pick: (text: string) => screen.control((host) => host.type === "button" && "aria-current" in host.props && textOf(host) === text),
    current: () => m.all((host) => host.type === "button" && host.props["aria-current"] === "true").map(textOf),
    heading: () => m.all((host) => host.type === "h2").map(textOf),
    /** The Name box of the selected code's suggestion at `index` (its place less one). */
    name: (index: number) => screen.control(isName, index),
    names: () => m.all(isName).map((host) => host.props.value),
    up: (index: number) => rowButton("Move suggestion up", index),
    removeRow: (index: number) => rowButton("remove", index),
    active: screen.control((host) => host.type === "input" && host.props.type === "checkbox"),
    removeCode: screen.control((host) => host.type === "button" && textOf(host).trim() === "Delete step code"),
    puts: () => h.log.filter((line) => line.startsWith("PUT ")),
    /** The labels each PUT of a suggestion set carried, in the order sent. */
    sentLabels: () => h.log.filter((line) => line.startsWith("PUT ")).map((line) => JSON.parse(line.slice(line.indexOf("{"))) as { fields?: Field[] })
      .filter((body) => body.fields !== undefined).map((body) => body.fields!.map((f) => f.label)),
    question: () => { const modal = currentModal(); return modal === null ? null : { title: modal.title, body: modal.kind === "confirm" ? modal.body : "" }; },
    answer: (agree: boolean) => answerModal(currentModal()!.id, agree),
    settle: () => settle(m),
  };
}
/** The page with the first code picked and its suggestions drawn. */
async function selected(codes: Code[] = CODES) {
  const p = await mounted(codes);
  void p.pick(codes[0].code).click();
  await p.settle();
  h.log = [];
  return p;
}
/** The same, with a Name that is too long left in the suggestion at `index`. */
async function holding(index = 1) {
  const p = await selected();
  p.name(index).focus();
  p.name(index).type(TOO_LONG);
  p.name(index).blur();
  return p;
}

describe("the leaf: a suggested parameter's Name in the overlay", () => {
  it("keys the box by its code and the suggestion's own id, never its place, and names it by its place as drawn", () => {
    expect(suggestionNameKey("c1", "f2")).toBe("stepCodes:c1:f2:label");
    expect(STEP_CODES_HELD).toBe("stepCodes:");
    expect(stepCodeHeld("c1")).toBe("stepCodes:c1:");
    expect(suggestionRowHeld("c1", "f2")).toBe("stepCodes:c1:f2:");
    expect(suggestionPlace(1)).toBe("Suggested parameter 2");
    expect(suggestionBoxLabel(suggestionPlace(1))).toBe("Suggested parameter 2: Name");
    expect(suggestionBoxName(suggestionPlace(1))).toBe("Suggested parameter 2 Name");
    expect(CHOOSE_ANOTHER_CODE).toBe("Choose another code and discard them?");
  });
  it("names the held boxes of one code in the order drawn, and none of another code's", () => {
    const held = holdingText(holdingText(holdingText(NONE_HELD, suggestionNameKey("c1", "f3"), "x"), suggestionNameKey("c1", "f1"), "y"), suggestionNameKey("c2", "f9"), "z");
    expect(heldSuggestionLabels(held, CODES[0])).toEqual(["Suggested parameter 1: Name", "Suggested parameter 3: Name"]);
    expect(heldSuggestionLabels(held, CODES[1])).toEqual(["Suggested parameter 1: Name"]);
    expect(heldSuggestionLabels(held, null)).toEqual([]);
  });
  it("a landed list keeps an entry while its code still lists its suggestion, and every entry that is not a suggestion's", () => {
    const keep = ofSurvivingSuggestions([{ id: "c1", fields: [{ id: "f1" }] }]);
    expect(keep(suggestionNameKey("c1", "f1"))).toBe(true);
    expect(keep(suggestionNameKey("c1", "f2"))).toBe(false);
    expect(keep(suggestionNameKey("c1", "f10"))).toBe(false);
    expect(keep(suggestionNameKey("c2", "f1"))).toBe(false);
    expect(keep("surcharges:c1:name")).toBe(true);
  });
  it("the saved row's box is the Add row's limit under the column's label, measured trimmed as a rename is sent", () => {
    expect(SUGGESTION_NAME).toEqual({ label: "Name", max: ADD_SUGGESTION_NAME.max, trim: true });
    // No tab leaf can list a name that carries a row's place: the page badges the tab itself.
    expect(stepCodeTabs().every((tab) => tab.sections.length === 0)).toBe(true);
  });
});

describe("a saved suggested parameter's Name that is too long is held", () => {
  it("on leaving the box: nothing is sent, the text stays, and the row's sentence, Not saved and Restore are under it", async () => {
    const p = await selected();
    p.name(1).focus();
    p.name(1).type(TOO_LONG);
    p.name(1).blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.names()).toEqual(["Temp", TOO_LONG, "Atmosphere"]);
    expect(p.held("c1", "f2")).toBe(TOO_LONG);
    expect(p.sentences()).toEqual(["Suggested parameter 2: Name must be at most 60 characters."]);
    expect(p.marks()).toEqual(["Suggested parameter 2 Name not saved"]);
    expect(p.restore("Suggested parameter 2 Name").host()).toBeDefined();
    expect(p.banner()).toEqual([]);
    const box = p.name(1).host();
    expect(box.props["aria-invalid"]).toBe(true);
    expect(box.props["aria-describedby"]).toBe(heldSentenceId(suggestionNameKey("c1", "f2")));
    expect(p.name(0).host().props["aria-invalid"]).toBeUndefined();
  });

  it("on Enter: the same, and leaving the box then sends nothing and keeps the text and its mark", async () => {
    const p = await selected();
    p.name(0).focus();
    p.name(0).type(TOO_LONG);
    p.name(0).key("Enter");
    p.name(0).blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.held("c1", "f1")).toBe(TOO_LONG);
    expect(p.sentences()).toEqual(["Suggested parameter 1: Name must be at most 60 characters."]);
    expect(p.marks()).toEqual(["Suggested parameter 1 Name not saved"]);
  });

  it("only a held box registers as unsaved work, under a name that carries its place, and badges the Selected code tab", async () => {
    const p = await selected();
    p.name(1).focus();
    p.name(1).type("Soak time");
    expect(unsavedLabels()).toEqual([]);
    const put = deferred();
    h.put = () => put.promise;
    p.name(1).blur();
    expect(unsavedLabels()).toEqual([]);
    expect(p.tab("Selected code")).toBe("Selected code");
    put.resolve({ ok: true });
    await p.settle();
    h.put = null;
    p.name(2).focus();
    p.name(2).type(TOO_LONG);
    p.name(2).blur();
    expect(unsavedLabels()).toEqual(["Suggested parameter 3: Name"]);
    expect(p.tab("Selected code")).toBe("Selected codeUnsaved changes");
    expect(p.tab("Codes")).toBe("Codes");
    expect(p.tab("History")).toBe("History");
    p.restore("Suggested parameter 3 Name").click();
    expect(unsavedLabels()).toEqual([]);
    expect(p.tab("Selected code")).toBe("Selected code");
  });

  it("the page's own draft is dropped: Restore shows the stored name, and leaving the box then sends nothing", async () => {
    const p = await selected();
    p.name(1).focus();
    p.name(1).type(TOO_LONG);
    p.name(1).key("Enter");
    p.restore("Suggested parameter 2 Name").click();
    expect(p.store().get().size).toBe(0);
    expect(p.names()).toEqual(["Temp", "Time", "Atmosphere"]);
    p.name(1).blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.names()).toEqual(["Temp", "Time", "Atmosphere"]);
  });

  it("typing in a held box writes the overlay, and a text that is still too long stays held with nothing sent", async () => {
    const p = await holding();
    p.name(1).focus();
    p.name(1).type(`${TOO_LONG}y`);
    expect(p.held("c1", "f2")).toBe(`${TOO_LONG}y`);
    p.name(1).blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.held("c1", "f2")).toBe(`${TOO_LONG}y`);
    p.restore("Suggested parameter 2 Name").click();
    expect(p.names()).toEqual(["Temp", "Time", "Atmosphere"]);
  });

  it("tabbing through a held box sends nothing and keeps the text and its mark", async () => {
    const p = await holding();
    const before = p.store().get();
    p.name(1).focus();
    p.name(1).blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.store().get()).toBe(before);
    expect(p.names()).toEqual(["Temp", TOO_LONG, "Atmosphere"]);
    expect(p.marks()).toEqual(["Suggested parameter 2 Name not saved"]);
  });

  it("a held text that now fits is released and saved through the page's queue, with exactly that text", async () => {
    const p = await holding();
    const put = deferred();
    h.put = () => put.promise;
    p.name(1).focus();
    p.name(1).type("  Soak time ");
    p.name(1).blur();
    expect(p.held("c1", "f2")).toBeUndefined();
    await tick();
    expect(p.sentLabels()).toEqual([["Temp", "Soak time", "Atmosphere"]]);
    // While its save is out the box shows what was typed, not the stored name.
    p.m.flush();
    expect(p.names()).toEqual(["Temp", "  Soak time ", "Atmosphere"]);
    expect(p.sentences()).toEqual([]);
    h.codes = (h.codes as Code[]).map((c) => (c.id === "c1" ? { ...c, fields: c.fields.map((f) => (f.id === "f2" ? { ...f, label: "Soak time" } : f)) } : c));
    put.resolve({ ok: true });
    await p.settle();
    expect(p.names()).toEqual(["Temp", "Soak time", "Atmosphere"]);
    expect(p.saved()).toEqual(["Name saved"]);
  });

  it("a held text typed back to the stored name is released, and nothing is sent", async () => {
    const p = await holding();
    p.name(1).focus();
    p.name(1).type(" Time ");
    p.name(1).blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.store().get().size).toBe(0);
    expect(p.names()).toEqual(["Temp", "Time", "Atmosphere"]);
    expect(p.marks()).toEqual([]);
  });

  it("a text of exactly the limit, measured trimmed as it is sent, is saved as before", async () => {
    const p = await selected();
    p.name(0).focus();
    p.name(0).type(` ${x(SUGGESTION_NAME_MAX)} `);
    p.name(0).key("Enter");
    await p.settle();
    expect(p.sentLabels()).toEqual([[x(SUGGESTION_NAME_MAX), "Time", "Atmosphere"]]);
    expect(p.store().get().size).toBe(0);
  });

  it("the Saved mark is never drawn beside Not saved", async () => {
    const p = await selected();
    p.name(0).focus();
    p.name(0).type("Heat");
    p.name(0).key("Enter");
    await p.settle();
    expect(p.saved()).toEqual(["Name saved"]);
    p.name(0).type(TOO_LONG);
    p.name(0).key("Enter");
    p.name(0).type("Heat ");
    expect(p.marks()).toEqual(["Suggested parameter 1 Name not saved"]);
    expect(p.saved()).toEqual([]);
  });
});

describe("every other refusal of a suggested parameter's Name is as it was", () => {
  it("a blank Name is refused in the page's own sentence, on the page's line, and the box takes its name back", async () => {
    const p = await selected();
    p.name(1).focus();
    p.name(1).type("  ");
    p.name(1).blur();
    await p.settle();
    expect(p.puts()).toEqual([]);
    expect(p.banner()).toEqual(["Parameter name is required"]);
    expect(p.names()).toEqual(["Temp", "Time", "Atmosphere"]);
    expect(p.store().get().size).toBe(0);
  });

  it("a held box emptied is answered by the page's own check too: released, refused as blank, nothing sent", async () => {
    const p = await holding();
    p.name(1).focus();
    p.name(1).type("");
    p.name(1).blur();
    await p.settle();
    expect(p.puts()).toEqual([]);
    expect(p.banner()).toEqual(["Parameter name is required"]);
    expect(p.store().get().size).toBe(0);
    expect(p.names()).toEqual(["Temp", "Time", "Atmosphere"]);
  });

  it("a name the server refuses (a duplicate) is reported on the page's line and the box goes back, not held", async () => {
    const p = await selected();
    h.put = async () => { throw new ApiError("Two suggestions share the name Temp", 400); };
    p.name(1).focus();
    p.name(1).type("Temp");
    p.name(1).blur();
    await p.settle();
    expect(p.sentLabels()).toEqual([["Temp", "Temp", "Atmosphere"]]);
    expect(p.banner()).toEqual(["Two suggestions share the name Temp"]);
    expect(p.names()).toEqual(["Temp", "Time", "Atmosphere"]);
    expect(p.store().get().size).toBe(0);
    expect(unsavedLabels()).toEqual([]);
  });

  it("a stored name that is itself past the limit (older data) is not held by leaving its box unchanged", async () => {
    const p = await selected([code({ fields: [field("f1", TOO_LONG, 0)] }), CODES[1]]);
    p.name(0).focus();
    p.name(0).blur();
    p.name(0).focus();
    p.name(0).key("Enter");
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.store().get().size).toBe(0);
  });
});

describe("a held Name and the suggestions around it", () => {
  it("another control's save of the same code sends the STORED names in its whole-array body, and the landing keeps the text", async () => {
    const p = await holding(1);
    // A rename of another suggestion, the Active box, and a move of the held row itself: each a
    // queued PUT built from the page's ref when its turn comes.
    p.name(0).focus();
    p.name(0).type("Temperature");
    p.name(0).blur();
    await p.settle();
    p.active.change({ checked: false });
    await p.settle();
    void p.up(1).click();
    await p.settle();
    expect(p.sentLabels()).toEqual([["Temperature", "Time", "Atmosphere"], ["Time", "Temperature", "Atmosphere"]]);
    expect(h.log.join("\n")).not.toContain(TOO_LONG);
    // The held row moved up with its text: it is keyed by the suggestion, and named by its place now.
    expect(p.names()).toEqual([TOO_LONG, "Temperature", "Atmosphere"]);
    expect(p.held("c1", "f2")).toBe(TOO_LONG);
    expect(p.sentences()).toEqual(["Suggested parameter 1: Name must be at most 60 characters."]);
    expect(p.marks()).toEqual(["Suggested parameter 1 Name not saved"]);
    expect(unsavedLabels()).toEqual(["Suggested parameter 1: Name"]);
  });

  it("a landing under a held box keeps the text and takes the new stored name: typed back to it, the box is released", async () => {
    const p = await holding(1);
    h.codes = (h.codes as Code[]).map((c) => (c.id === "c1" ? { ...c, fields: c.fields.map((f) => (f.id === "f2" ? { ...f, label: "Soak" } : f)) } : c));
    h.put = async () => ({ ok: true });
    p.active.change({ checked: false });
    await p.settle();
    expect(p.held("c1", "f2")).toBe(TOO_LONG);
    h.log = [];
    p.name(1).focus();
    p.name(1).type("Soak");
    p.name(1).blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.store().get().size).toBe(0);
    expect(p.names()).toEqual(["Temp", "Soak", "Atmosphere"]);
  });

  it("a suggestion that is removed takes its entry with it when the list lands without it, and no other entry goes", async () => {
    const p = await holding(1);
    p.name(2).focus();
    p.name(2).type(`${TOO_LONG}3`);
    p.name(2).blur();
    expect([...p.store().get().keys()]).toEqual([suggestionNameKey("c1", "f2"), suggestionNameKey("c1", "f3")]);
    void p.removeRow(1).click();
    await p.settle();
    expect(p.sentLabels()).toEqual([["Temp", "Atmosphere"]]);
    expect([...p.store().get().keys()]).toEqual([suggestionNameKey("c1", "f3")]);
    // The row that is left moved up a place, and its sentence and its name follow.
    expect(p.sentences()).toEqual(["Suggested parameter 2: Name must be at most 60 characters."]);
    expect(unsavedLabels()).toEqual(["Suggested parameter 2: Name"]);
  });

  it("a landing that lists every suggestion drops nothing: the same overlay, not a copy", async () => {
    const p = await holding(1);
    const before = p.store().get();
    p.active.change({ checked: false });
    await p.settle();
    expect(p.store().get()).toBe(before);
  });

  it("a landing that no longer lists the code drops its entries, with no question", async () => {
    const p = await holding(1);
    h.put = async () => { h.codes = (h.codes as Code[]).filter((c) => c.id !== "c1"); return { ok: true }; };
    p.active.change({ checked: false });
    await p.settle();
    expect(p.question()).toBeNull();
    expect(p.store().get().size).toBe(0);
    expect(unsavedLabels()).toEqual([]);
  });

  it("Delete step code that lands drops the code's entries with no question of the hold's, even when the read after it fails", async () => {
    const p = await holding(1);
    h.get = async () => { throw new ApiError("The list could not be read", 500); };
    void p.removeCode.click();
    expect(p.question()).toEqual({ title: 'Delete step code "HT — Harden"?', body: "" });
    p.answer(true);
    await p.settle();
    expect(h.log.filter((line) => line.startsWith("DELETE "))).toEqual(["DELETE /api/admin/step-codes/c1"]);
    expect(p.question()).toBeNull();
    expect(p.store().get().size).toBe(0);
    expect(unsavedLabels()).toEqual([]);
  });

  it("Delete step code that lands after ANOTHER code was picked leaves that pick, and a text held on it, as they are", async () => {
    const p = await selected();
    const del = deferred();
    h.del = () => del.promise;
    void p.removeCode.click();
    p.answer(true);
    await tick();
    expect(h.log.filter((line) => line.startsWith("DELETE "))).toEqual(["DELETE /api/admin/step-codes/c1"]);
    // While the DELETE is out the operator picks the other code and leaves a text too long in it.
    void p.pick("TP").click();
    expect(p.current()).toEqual(["TP"]);
    p.name(0).focus();
    p.name(0).type(TOO_LONG);
    p.name(0).blur();
    expect(p.held("c2", "f9")).toBe(TOO_LONG);
    h.codes = (h.codes as Code[]).filter((c) => c.id !== "c1");
    del.resolve({ ok: true });
    await p.settle();
    // The landing deselects only the code it deleted: the other is still picked, its card drawn,
    // and its held text still under its mark.
    expect(p.current()).toEqual(["TP"]);
    expect(p.heading()).toEqual(["TP — Temper"]);
    expect(p.held("c2", "f9")).toBe(TOO_LONG);
    expect(p.marks()).toEqual(["Suggested parameter 1 Name not saved"]);
    expect(unsavedLabels()).toEqual(["Suggested parameter 1: Name"]);
    expect(p.tab("Selected code")).toBe("Selected codeUnsaved changes");
  });

  it("Delete step code that lands with its own code still picked deselects it, as before, even when the read after it fails and the list still draws its row", async () => {
    const p = await selected();
    h.get = async () => { throw new ApiError("The list could not be read", 500); };
    void p.removeCode.click();
    p.answer(true);
    await p.settle();
    expect(p.current()).toEqual([]);
    expect(p.heading()).toEqual([]);
  });

  it("a Delete the server refuses, or one that is cancelled, drops nothing", async () => {
    const p = await holding(1);
    void p.removeCode.click();
    p.answer(false);
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.held("c1", "f2")).toBe(TOO_LONG);
    h.del = async () => { throw new ApiError("Refused", 500); };
    void p.removeCode.click();
    p.answer(true);
    await p.settle();
    expect(p.held("c1", "f2")).toBe(TOO_LONG);
    expect(p.marks()).toEqual(["Suggested parameter 2 Name not saved"]);
  });
});

describe("picking another step code while a suggestion's Name is held asks first (ruling 13)", () => {
  const QUESTION = {
    title: "Choose another code and discard them?",
    body: "Suggested parameter 2: Name has unsaved changes. Choose another code and discard them?",
  };
  /** A held Name, and the operator back on Codes, where the rows are. */
  async function onCodes() {
    const p = await holding(1);
    p.tabButton("Codes").click();
    h.log = [];
    return p;
  }

  it("asks in the owner's words, naming the box by its place, and changes nothing until it is answered", async () => {
    const p = await onCodes();
    void p.pick("TP").click();
    expect(p.question()).toEqual(QUESTION);
    expect(p.current()).toEqual(["HT"]);
    expect(p.shownTab()).toBe("Codes");
    expect(p.held("c1", "f2")).toBe(TOO_LONG);
  });

  it("names every held box of the code, in the order drawn", async () => {
    const p = await holding(2);
    p.name(0).focus();
    p.name(0).type(`${TOO_LONG}1`);
    p.name(0).blur();
    void p.pick("TP").click();
    expect(p.question()).toEqual({
      title: "Choose another code and discard them?",
      body: "Suggested parameter 1: Name and Suggested parameter 3: Name have unsaved changes. Choose another code and discard them?",
    });
    p.answer(true);
    await p.settle();
    expect(p.store().get().size).toBe(0);
    expect(p.current()).toEqual(["TP"]);
  });

  it("Cancel changes nothing: no code picked, no tab opened, the text still held, nothing sent", async () => {
    const p = await onCodes();
    const before = p.store().get();
    void p.pick("TP").click();
    p.answer(false);
    await p.settle();
    expect(p.current()).toEqual(["HT"]);
    expect(p.heading()).toEqual(["HT — Harden"]);
    expect(p.shownTab()).toBe("Codes");
    expect(p.store().get()).toBe(before);
    expect(p.names()).toEqual(["Temp", TOO_LONG, "Atmosphere"]);
    expect(p.marks()).toEqual(["Suggested parameter 2 Name not saved"]);
    expect(h.log).toEqual([]);
  });

  it("agreed: the left code's texts are dropped, then the other is picked and its card opened", async () => {
    const p = await onCodes();
    void p.pick("TP").click();
    p.answer(true);
    // The drop is the handler's own, at once: the answer has landed, and nothing has rendered and
    // no effect has run since (this mount renders only when a case asks it to).
    await tick();
    expect(p.store().get().size).toBe(0);
    expect(p.current()).toEqual(["HT"]);
    await p.settle();
    expect(p.current()).toEqual(["TP"]);
    expect(p.heading()).toEqual(["TP — Temper"]);
    expect(p.shownTab()).toBe("Selected code");
    expect(p.names()).toEqual(["Temp"]);
    expect(p.marks()).toEqual([]);
    expect(unsavedLabels()).toEqual([]);
    expect(h.log).toEqual([]);
    // Back on the first one, its boxes show what is stored: the text was discarded, as agreed.
    void p.pick("HT").click();
    await p.settle();
    expect(p.question()).toBeNull();
    expect(p.names()).toEqual(["Temp", "Time", "Atmosphere"]);
  });

  it("the store is read at the click: a text held in the same tick is asked about, with nothing registered yet", async () => {
    const p = await selected();
    p.name(1).focus();
    p.name(1).type(TOO_LONG);
    // The blur and the click with no render between them: the mark has not been drawn, so the
    // unsaved registry has not heard of the box.
    p.name(1).raw.blur();
    void p.pick("TP").raw.click();
    expect(unsavedLabels()).toEqual([]);
    expect(p.question()).toEqual(QUESTION);
    p.answer(false);
    await p.settle();
    expect(p.current()).toEqual(["HT"]);
  });

  it("picking the code already shown does not ask, keeps its text, and opens its card again", async () => {
    const p = await onCodes();
    const before = p.store().get();
    void p.pick("HT").click();
    expect(p.question()).toBeNull();
    expect(p.shownTab()).toBe("Selected code");
    expect(p.store().get()).toBe(before);
    expect(p.names()).toEqual(["Temp", TOO_LONG, "Atmosphere"]);
  });

  it("with nothing held there is no question, and the other code is picked in the click", async () => {
    const p = await selected();
    p.tabButton("Codes").click();
    // No await between the click and the read: the pick is synchronous.
    void p.pick("TP").click();
    expect(p.question()).toBeNull();
    expect(p.current()).toEqual(["TP"]);
    expect(p.shownTab()).toBe("Selected code");
  });

  it("a text typed but not held (still being typed) is not asked about, and is dropped with the selection, as before", async () => {
    const p = await selected();
    p.name(1).focus();
    p.name(1).type("Soak");
    void p.pick("TP").click();
    expect(p.question()).toBeNull();
    expect(p.current()).toEqual(["TP"]);
    void p.pick("HT").click();
    expect(p.names()).toEqual(["Temp", "Time", "Atmosphere"]);
  });

  it("a page that is gone under the question does nothing on a yes", async () => {
    const p = await onCodes();
    const store = p.store();
    void p.pick("TP").click();
    const modal = currentModal()!;
    p.m.unmount();
    page = null;
    answerModal(modal.id, true);
    await tick();
    expect(store.get().get(suggestionNameKey("c1", "f2"))).toBe(TOO_LONG);
  });
});

describe("the effect the ask rests on, and where its ref is read (source pins)", () => {
  it("mounted is true from the mount and false from the unmount, and is read after the question's answer alone", () => {
    const mountedRef = refUses("app/admin/step-codes/page.tsx", "mounted");
    expect(mountedRef.declared).toEqual(["useRef(false)"]);
    expect(mountedRef.effects).toEqual([MOUNTED_EFFECT]);
    expect(mountedRef.writes).toBe(2);
    expect(mountedRef.reads).toEqual([{ in: "openCode", afterItsAnswer: true }]);
  });
});
