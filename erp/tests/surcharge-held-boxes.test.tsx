// Ruling 17, PR 7c, Task 2 (WORDING-TABLE.md row T-153; the owner's ruling 13 of 2026-11-27 and
// the words chosen on 2026-11-29; plan.md, "PR 7c tasks"): the Selected surcharge's Name KEEPS a
// text that is too long. Nothing is sent, the text stays in its box marked Not saved with `Name
// must be at most 60 characters.` under it, and picking ANOTHER surcharge asks before it discards
// the text.
//
// WHAT RUNS HERE IS THE PAGE ITSELF: `src/app/admin/surcharges/page.tsx`, mounted by
// tests/helpers/page-mount.ts, which runs the page's own state, refs, effects and handlers (its
// header says what it keeps of React and what it does not). The real hold, the real at-focus
// record, the real whole-row body builder, the real `HeldLine` and its registration with the real
// unsaved registry, the real `RecordTabs`, the real `askDiscardNamed` and the real modal queue run
// with it; a case answers the modal as the dialog would. Only the network is a stand-in: `api`
// logs each request and answers what the case set.
//
// What it does not prove. No browser runs: nothing is laid out, and an event is a call of the
// prop the page put on its own element. The server's limit reads the same constant
// (src/server/surcharges.ts; tests/surcharges.test.ts).
import { afterEach, describe, expect, it, vi } from "vitest";

import SurchargesPage from "@/app/admin/surcharges/page";
import { CHOOSE_ANOTHER_SURCHARGE, heldSurchargeLabels, ofSurvivingSurcharges, surchargeHeld, surchargeNameKey } from "@/lib/admin-holds";
import { surchargeTabs } from "@/lib/admin-tabs";
import { ApiError } from "@/lib/fetcher";
import { heldSentenceId, type HeldStore } from "@/lib/held-boxes";
import { holding as holdingText, NONE_HELD } from "@/lib/held-texts";
import { _resetModalsForTests, answerModal, currentModal } from "@/lib/modal";
import type { SurchargeRow } from "@/lib/surcharge-body";
import { SURCHARGE_NAME } from "@/lib/surcharge-boxes";
import { unsavedLabels } from "@/lib/unsaved-guard";
import { deferred, mountPage, screenOf, settle, textOf, type Mounted } from "./helpers/page-mount";
import { MOUNTED_EFFECT, refUses } from "./helpers/ref-reads";

const h = vi.hoisted(() => ({
  rows: [] as unknown[],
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
  usePathname: () => "/admin/surcharges", useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("@/lib/draft-session", () => ({ peekBrowserDraftSession: () => null, getBrowserDraftSession: () => null }));
vi.mock("@/lib/use-recoverable-draft", () => ({ useBrowserDraftStore: () => ({ summary: { count: 0 } }), useDraftStoreAnswer: () => false }));
vi.mock("@/lib/use-permissions", () => ({
  usePermissions: () => ({ permissions: ["admin.view", "admin.create", "admin.edit", "admin.delete"], error: null }),
}));
vi.mock("@/components/HistoryPanel", () => ({ HistoryPanel: () => null, invalidateHistory: () => {} }));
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
    if (!path.startsWith("/api/admin/surcharges")) return [];
    const [id, sub] = path.split("?")[0].split("/").slice(4);
    const rows = h.rows as SurchargeRow[];
    if (method === "PUT") {
      if (h.put) return h.put(id, JSON.parse(body!) as Record<string, unknown>);
      h.rows = rows.map((row) => (row.id === id ? { ...row, ...(JSON.parse(body!) as object) } : row));
      return { ok: true };
    }
    if (method === "DELETE") {
      if (h.del) return h.del(id);
      h.rows = rows.filter((row) => row.id !== id);
      return { ok: true };
    }
    if (sub === "blockers") return [];
    return h.get ? h.get() : rows.map((row) => ({ ...row }));
  },
}));

const row = (over: Partial<SurchargeRow>): SurchargeRow => ({
  id: "s1", name: "Energy", kind: "PERCENT", rate: 0.04, amount: null, minimumAmount: null,
  glAccountId: null, glAccountName: null, needsGlAccount: true, scope: "ALL", position: 1, active: true,
  stepCodeIds: [], ...over,
});
const ROWS = [row({}), row({ id: "s2", name: "Expedite", kind: "FLAT", rate: null, amount: 75, position: 2 })];
const x = (n: number) => "x".repeat(n);
/** One turn of the event loop with NO render after it: every promise has been answered. */
const tick = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });
const TOO_LONG = x(SURCHARGE_NAME.max + 1);
const SENTENCE = "Name must be at most 60 characters.";
const QUESTION = {
  title: "Choose another surcharge and discard them?",
  body: "Name has unsaved changes. Choose another surcharge and discard them?",
};

let page: Mounted | null = null;
afterEach(() => {
  page?.unmount();
  page = null;
  h.rows = []; h.log = []; h.put = null; h.del = null; h.get = null; h.store = null;
  _resetModalsForTests();
  expect(unsavedLabels()).toEqual([]);
});

async function mounted(rows: SurchargeRow[] = ROWS) {
  h.rows = rows.map((r) => ({ ...r }));
  const m = mountPage(<SurchargesPage />, { pathname: "/admin/surcharges" });
  page = m;
  await settle(m);
  const screen = screenOf(m);
  const p = {
    m, ...screen,
    store: () => h.store as HeldStore,
    held: (id: string) => (h.store as HeldStore).get().get(surchargeNameKey(id)),
    /** The list's row for the surcharge named `name`: its one control. */
    pick: (name: string) => screen.control((host) => host.type === "button" && "aria-current" in host.props && textOf(host) === name),
    /** The surcharge the list marks as the one shown, and the card's heading. */
    current: () => m.all((host) => host.type === "button" && host.props["aria-current"] === "true").map(textOf),
    heading: () => m.all((host) => host.type === "h2").map(textOf),
    /** The Selected surcharge card's boxes. */
    name: screen.control((host) => host.type === "input" && host.props["aria-label"] === "Name"),
    position: screen.control((host) => host.type === "input" && host.props["aria-label"] === "Position"),
    active: screen.control((host) => host.type === "input" && host.props.type === "checkbox"),
    remove: screen.control((host) => host.type === "button" && textOf(host).trim() === "Delete surcharge"),
    puts: () => h.log.filter((line) => line.startsWith("PUT ")),
    /** Each PUT of a surcharge row, as the body it carried. */
    bodies: () => h.log.filter((line) => line.startsWith("PUT ")).map((line) => JSON.parse(line.slice(line.indexOf("{"))) as Record<string, unknown>),
    question: () => { const modal = currentModal(); return modal === null ? null : { title: modal.title, body: modal.kind === "confirm" ? modal.body : "" }; },
    answer: (agree: boolean) => answerModal(currentModal()!.id, agree),
    settle: () => settle(m),
  };
  return p;
}
/** The page with the first surcharge picked and its card's Name box drawn. */
async function selected(rows: SurchargeRow[] = ROWS) {
  const p = await mounted(rows);
  void p.pick(rows[0].name).click();
  await p.settle();
  h.log = [];
  return p;
}
/** The same, with a Name that is too long left in the box. */
async function holding() {
  const p = await selected();
  p.name.focus();
  p.name.type(TOO_LONG);
  p.name.blur();
  return p;
}

describe("the leaf: a surcharge's Name in the overlay", () => {
  it("keys the box by its list, its surcharge's id and its field, and names it by its bare label", () => {
    expect(surchargeNameKey("s1")).toBe("surcharges:s1:name");
    expect(surchargeHeld("s1")).toBe("surcharges:s1:");
    const held = holdingText(NONE_HELD, surchargeNameKey("s1"), "x");
    expect(heldSurchargeLabels(held, "s1")).toEqual(["Name"]);
    expect(heldSurchargeLabels(held, "s2")).toEqual([]);
    expect(heldSurchargeLabels(held, null)).toEqual([]);
    expect(CHOOSE_ANOTHER_SURCHARGE).toBe(QUESTION.title);
  });
  it("a landed list keeps the entries of the surcharges it holds, and every entry that is not a surcharge's", () => {
    const keep = ofSurvivingSurcharges(["s1"]);
    expect(keep(surchargeNameKey("s1"))).toBe(true);
    expect(keep(surchargeNameKey("s2"))).toBe(false);
    expect(keep(surchargeNameKey("s10"))).toBe(false);
    expect(keep("partFields:s2:name")).toBe(true);
  });
  it("the Selected surcharge tab lists the box's label, so the tab badges while it is held", () => {
    expect(surchargeTabs().map((tab) => [tab.key, tab.sections])).toEqual([["list", []], ["selected", [SURCHARGE_NAME.label]], ["history", []]]);
  });
});

describe("the Selected surcharge's Name that is too long is held", () => {
  it("on leaving the box: nothing is sent, the text stays, and its sentence, Not saved and Restore are under it", async () => {
    const p = await selected();
    p.name.focus();
    p.name.type(TOO_LONG);
    p.name.blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.name.shown()).toBe(TOO_LONG);
    expect(p.held("s1")).toBe(TOO_LONG);
    expect(p.sentences()).toEqual([SENTENCE]);
    expect(p.marks()).toEqual(["Name not saved"]);
    expect(p.restore("Name").host()).toBeDefined();
    expect(p.banner()).toEqual([]);
    // The card's heading and the list go on showing the stored name.
    expect(p.heading()).toEqual(["Energy"]);
    expect(p.current()).toEqual(["Energy"]);
    const box = p.name.host();
    expect(box.props["aria-invalid"]).toBe(true);
    expect(box.props["aria-describedby"]).toBe(heldSentenceId(surchargeNameKey("s1")));
  });

  it("on Enter: the same, and leaving the box then sends nothing and keeps the text and its mark", async () => {
    const p = await selected();
    p.name.focus();
    p.name.type(TOO_LONG);
    p.name.key("Enter");
    p.name.blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.held("s1")).toBe(TOO_LONG);
    expect(p.name.shown()).toBe(TOO_LONG);
    expect(p.sentences()).toEqual([SENTENCE]);
    expect(p.marks()).toEqual(["Name not saved"]);
  });

  it("only a held box registers as unsaved work, under its bare label, and its tab is badged from the leaf", async () => {
    const p = await selected();
    p.name.focus();
    p.name.type("Energy 2");
    expect(unsavedLabels()).toEqual([]);
    const put = deferred();
    h.put = () => put.promise;
    p.name.blur();
    expect(unsavedLabels()).toEqual([]);
    expect(p.tab("Selected surcharge")).toBe("Selected surcharge");
    put.resolve({ ok: true });
    await p.settle();
    h.put = null;
    p.name.focus();
    p.name.type(TOO_LONG);
    p.name.blur();
    expect(unsavedLabels()).toEqual(["Name"]);
    expect(p.tab("Selected surcharge")).toBe("Selected surchargeUnsaved changes");
    expect(p.tab("Surcharge list")).toBe("Surcharge list");
    p.restore("Name").click();
    expect(unsavedLabels()).toEqual([]);
    expect(p.tab("Selected surcharge")).toBe("Selected surcharge");
  });

  it("the page's own draft is dropped: Restore shows the stored name, and leaving the box then sends nothing", async () => {
    const p = await selected();
    p.name.focus();
    p.name.type(TOO_LONG);
    p.name.key("Enter");
    p.restore("Name").click();
    expect(p.held("s1")).toBeUndefined();
    expect(p.name.shown()).toBe("Energy");
    expect(p.sentences()).toEqual([]);
    p.name.blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.name.shown()).toBe("Energy");
  });

  it("typing in a held box writes the overlay, and a text that is still too long stays held with nothing sent", async () => {
    const p = await holding();
    p.name.focus();
    p.name.type(`${TOO_LONG}y`);
    expect(p.held("s1")).toBe(`${TOO_LONG}y`);
    p.name.blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.held("s1")).toBe(`${TOO_LONG}y`);
    p.restore("Name").click();
    expect(p.name.shown()).toBe("Energy");
  });

  it("tabbing through a held box sends nothing and keeps the text and its mark", async () => {
    const p = await holding();
    const before = p.store().get();
    p.name.focus();
    p.name.blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.store().get()).toBe(before);
    expect(p.name.shown()).toBe(TOO_LONG);
    expect(p.marks()).toEqual(["Name not saved"]);
  });

  it("a held text that now fits is released and saved through the page's save, with exactly that text", async () => {
    const p = await holding();
    const put = deferred();
    h.put = () => put.promise;
    p.name.focus();
    p.name.type("  Energy surcharge ");
    p.name.blur();
    expect(p.held("s1")).toBeUndefined();
    await p.settle();
    expect(p.puts()).toHaveLength(1);
    expect(p.bodies()[0]).toEqual({
      name: "Energy surcharge", kind: "PERCENT", rate: 0.04, amount: null, minimumAmount: null, glAccountId: null,
      scope: "ALL", position: 1, active: true,
    });
    // While its save is out the box shows what was typed, not the stored name.
    expect(p.name.shown()).toBe("  Energy surcharge ");
    expect(p.sentences()).toEqual([]);
    h.rows = (h.rows as SurchargeRow[]).map((r) => (r.id === "s1" ? { ...r, name: "Energy surcharge" } : r));
    put.resolve({ ok: true });
    await p.settle();
    expect(p.name.shown()).toBe("Energy surcharge");
    expect(p.saved()).toEqual(["Name saved"]);
  });

  it("a held text typed back to the stored name is released, and nothing is sent", async () => {
    const p = await holding();
    p.name.focus();
    p.name.type(" Energy ");
    p.name.blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.held("s1")).toBeUndefined();
    expect(p.name.shown()).toBe("Energy");
    expect(p.marks()).toEqual([]);
  });

  it("a text of exactly the limit, measured trimmed as the server measures it, is saved as before", async () => {
    const p = await selected();
    p.name.focus();
    p.name.type(` ${x(SURCHARGE_NAME.max)} `);
    p.name.key("Enter");
    await p.settle();
    expect(p.bodies().map((body) => body.name)).toEqual([x(SURCHARGE_NAME.max)]);
    expect(p.held("s1")).toBeUndefined();
  });

  it("the Saved mark is never drawn beside Not saved", async () => {
    const p = await selected();
    p.name.focus();
    p.name.type("Fuel");
    p.name.key("Enter");
    await p.settle();
    expect(p.saved()).toEqual(["Name saved"]);
    p.name.type(TOO_LONG);
    p.name.key("Enter");
    p.name.type("Fuel ");
    expect(p.marks()).toEqual(["Name not saved"]);
    expect(p.saved()).toEqual([]);
  });
});

describe("every other refusal of a surcharge's Name is as it was", () => {
  it("a blank Name is refused in the page's own sentence, on the page's line, and the box takes its name back", async () => {
    const p = await selected();
    p.name.focus();
    p.name.type("  ");
    p.name.blur();
    await p.settle();
    expect(p.puts()).toEqual([]);
    expect(p.banner()).toEqual(["Name is required"]);
    expect(p.name.shown()).toBe("Energy");
    expect(p.store().get().size).toBe(0);
  });

  it("a held box emptied is answered by the page's own check too: released, refused as blank, nothing sent", async () => {
    const p = await holding();
    p.name.focus();
    p.name.type("");
    p.name.blur();
    await p.settle();
    expect(p.puts()).toEqual([]);
    expect(p.banner()).toEqual(["Name is required"]);
    expect(p.held("s1")).toBeUndefined();
    expect(p.name.shown()).toBe("Energy");
  });

  it("a name the server refuses (a duplicate) is reported on the page's line and the box goes back, not held", async () => {
    const p = await selected();
    h.put = async () => { throw new ApiError("A surcharge with that name already exists", 409); };
    p.name.focus();
    p.name.type("Expedite");
    p.name.blur();
    await p.settle();
    expect(p.bodies().map((body) => body.name)).toEqual(["Expedite"]);
    expect(p.banner()).toEqual(["A surcharge with that name already exists"]);
    expect(p.name.shown()).toBe("Energy");
    expect(p.store().get().size).toBe(0);
    expect(unsavedLabels()).toEqual([]);
  });

  it("a stored name that is itself past the limit (older data) is not held by leaving its box unchanged", async () => {
    const p = await selected([row({ name: TOO_LONG }), ROWS[1]]);
    p.name.focus();
    p.name.blur();
    p.name.focus();
    p.name.key("Enter");
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.store().get().size).toBe(0);
  });

  it("a Position is not held: a refused one goes back to the stored figure, as before", async () => {
    const p = await selected();
    p.position.focus();
    p.position.type("1.5");
    p.position.blur();
    await p.settle();
    expect(p.puts()).toEqual([]);
    expect(p.banner()).toEqual(["Position must be a whole number of at least 0."]);
    expect(p.position.shown()).toBe("1");
    expect(p.store().get().size).toBe(0);
  });
});

describe("a held Name and the surcharge around it", () => {
  it("another control's save of the same surcharge sends the STORED name in its whole-row body, and the landing keeps the text", async () => {
    const p = await holding();
    p.active.change({ checked: false });
    await p.settle();
    p.position.focus();
    p.position.type("7");
    p.position.blur();
    await p.settle();
    expect(p.bodies().map((body) => [body.name, body.active, body.position])).toEqual([["Energy", false, 1], ["Energy", false, 7]]);
    expect(h.log.join("\n")).not.toContain(TOO_LONG);
    expect(p.held("s1")).toBe(TOO_LONG);
    expect(p.name.shown()).toBe(TOO_LONG);
    expect(p.marks()).toEqual(["Name not saved"]);
  });

  it("a landing under a held box keeps the text and takes the new stored name: typed back to it, the box is released", async () => {
    const p = await holding();
    h.rows = (h.rows as SurchargeRow[]).map((r) => (r.id === "s1" ? { ...r, name: "Energy fee" } : r));
    h.put = async () => ({ ok: true });
    p.active.change({ checked: false });
    await p.settle();
    expect(p.heading()).toEqual(["Energy fee"]);
    expect(p.held("s1")).toBe(TOO_LONG);
    h.log = [];
    p.name.focus();
    p.name.type("Energy fee");
    p.name.blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.held("s1")).toBeUndefined();
    expect(p.name.shown()).toBe("Energy fee");
  });

  it("a landing that no longer lists the surcharge drops its entry, with no question", async () => {
    const p = await holding();
    // Another session deleted it; this page reads the list again after a write of its own.
    h.put = async () => { h.rows = (h.rows as SurchargeRow[]).filter((r) => r.id !== "s1"); return { ok: true }; };
    p.active.change({ checked: false });
    await p.settle();
    expect(p.question()).toBeNull();
    expect(p.store().get().size).toBe(0);
    expect(p.marks()).toEqual([]);
    expect(unsavedLabels()).toEqual([]);
  });

  it("a landing that lists every surcharge drops nothing: the same overlay, not a copy", async () => {
    const p = await holding();
    const before = p.store().get();
    p.active.change({ checked: false });
    await p.settle();
    expect(p.store().get()).toBe(before);
  });

  it("a Delete that lands drops the surcharge's entry with no question of the hold's, even when the read after it fails", async () => {
    const p = await holding();
    h.get = async () => { throw new ApiError("The list could not be read", 500); };
    void p.remove.click();
    expect(p.question()).toEqual({ title: 'Delete surcharge "Energy"?', body: "" });
    p.answer(true);
    await p.settle();
    expect(h.log.filter((line) => line.startsWith("DELETE "))).toEqual(["DELETE /api/admin/surcharges/s1"]);
    expect(p.question()).toBeNull();
    expect(p.store().get().size).toBe(0);
    expect(unsavedLabels()).toEqual([]);
  });

  it("Delete surcharge that lands after ANOTHER surcharge was picked leaves that pick, and a text held on it, as they are", async () => {
    const p = await selected();
    const del = deferred();
    h.del = () => del.promise;
    void p.remove.click();
    p.answer(true);
    await tick();
    expect(h.log.filter((line) => line.startsWith("DELETE "))).toEqual(["DELETE /api/admin/surcharges/s1"]);
    // While the DELETE is out the operator picks the other surcharge and leaves a text too long in it.
    p.tabButton("Surcharge list").click();
    void p.pick("Expedite").click();
    expect(p.current()).toEqual(["Expedite"]);
    p.name.focus();
    p.name.type(TOO_LONG);
    p.name.blur();
    expect(p.held("s2")).toBe(TOO_LONG);
    h.rows = (h.rows as SurchargeRow[]).filter((r) => r.id !== "s1");
    del.resolve({ ok: true });
    await p.settle();
    // The landing deselects only the surcharge it deleted: the other is still picked, its card
    // drawn, and its held text still under its mark.
    expect(p.current()).toEqual(["Expedite"]);
    expect(p.heading()).toEqual(["Expedite"]);
    expect(p.held("s2")).toBe(TOO_LONG);
    expect(p.marks()).toEqual(["Name not saved"]);
    expect(unsavedLabels()).toEqual(["Name"]);
  });

  it("Delete surcharge that lands with its own surcharge still picked deselects it, as before, even when the read after it fails and the list still draws its row", async () => {
    const p = await selected();
    h.get = async () => { throw new ApiError("The list could not be read", 500); };
    void p.remove.click();
    p.answer(true);
    await p.settle();
    expect(p.current()).toEqual([]);
    expect(p.heading()).toEqual([]);
  });

  it("a Delete the server refuses, or one that is cancelled, drops nothing", async () => {
    const p = await holding();
    void p.remove.click();
    p.answer(false);
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.held("s1")).toBe(TOO_LONG);
    h.del = async () => { throw new ApiError("Refused", 500); };
    void p.remove.click();
    p.answer(true);
    await p.settle();
    expect(p.held("s1")).toBe(TOO_LONG);
    expect(p.marks()).toEqual(["Name not saved"]);
  });
});

describe("picking another surcharge while the Name is held asks first (ruling 13)", () => {
  /** A held Name, and the operator back on the list, where the rows are. */
  async function onTheList() {
    const p = await holding();
    p.tabButton("Surcharge list").click();
    h.log = [];
    return p;
  }

  it("asks in the owner's words, naming the box, and changes nothing until it is answered", async () => {
    const p = await onTheList();
    void p.pick("Expedite").click();
    expect(p.question()).toEqual(QUESTION);
    expect(p.current()).toEqual(["Energy"]);
    expect(p.shownTab()).toBe("Surcharge list");
    expect(p.held("s1")).toBe(TOO_LONG);
  });

  it("Cancel changes nothing: no surcharge picked, no tab opened, the text still held, nothing sent", async () => {
    const p = await onTheList();
    const before = p.store().get();
    void p.pick("Expedite").click();
    p.answer(false);
    await p.settle();
    expect(p.current()).toEqual(["Energy"]);
    expect(p.heading()).toEqual(["Energy"]);
    expect(p.shownTab()).toBe("Surcharge list");
    expect(p.store().get()).toBe(before);
    expect(p.name.shown()).toBe(TOO_LONG);
    expect(p.marks()).toEqual(["Name not saved"]);
    expect(h.log).toEqual([]);
  });

  it("agreed: the left surcharge's text is dropped, then the other is picked and its card opened", async () => {
    const p = await onTheList();
    void p.pick("Expedite").click();
    p.answer(true);
    // The drop is the handler's own, at once: the answer has landed, and nothing has rendered and
    // no effect has run since (this mount renders only when a case asks it to).
    await tick();
    expect(p.store().get().size).toBe(0);
    expect(p.current()).toEqual(["Energy"]);
    await p.settle();
    expect(p.current()).toEqual(["Expedite"]);
    expect(p.heading()).toEqual(["Expedite"]);
    expect(p.shownTab()).toBe("Selected surcharge");
    expect(p.name.shown()).toBe("Expedite");
    expect(p.marks()).toEqual([]);
    expect(unsavedLabels()).toEqual([]);
    expect(h.log).toEqual([]);
    // Back on the first one, its box shows what is stored: the text was discarded, as agreed.
    void p.pick("Energy").click();
    await p.settle();
    expect(p.question()).toBeNull();
    expect(p.name.shown()).toBe("Energy");
  });

  it("the store is read at the click: a text held in the same tick is asked about, with nothing registered yet", async () => {
    const p = await selected();
    p.name.focus();
    p.name.type(TOO_LONG);
    // The blur and the click with no render between them: the mark has not been drawn, so the
    // unsaved registry has not heard of the box.
    p.name.raw.blur();
    void p.pick("Expedite").raw.click();
    expect(unsavedLabels()).toEqual([]);
    expect(p.question()).toEqual(QUESTION);
    p.answer(false);
    await p.settle();
    expect(p.current()).toEqual(["Energy"]);
  });

  it("picking the surcharge already shown does not ask, keeps its text, and opens its card again", async () => {
    const p = await onTheList();
    const before = p.store().get();
    void p.pick("Energy").click();
    expect(p.question()).toBeNull();
    expect(p.shownTab()).toBe("Selected surcharge");
    expect(p.store().get()).toBe(before);
    expect(p.name.shown()).toBe(TOO_LONG);
  });

  it("with nothing held there is no question, and the other surcharge is picked in the click", async () => {
    const p = await selected();
    p.tabButton("Surcharge list").click();
    // No await between the click and the read: the pick is synchronous.
    void p.pick("Expedite").click();
    expect(p.question()).toBeNull();
    expect(p.current()).toEqual(["Expedite"]);
    expect(p.shownTab()).toBe("Selected surcharge");
  });

  it("a text typed but not held (still being typed, or being saved) is not asked about, as before", async () => {
    const p = await selected();
    p.name.focus();
    p.name.type("Energy 2");
    void p.pick("Expedite").click();
    expect(p.question()).toBeNull();
    expect(p.current()).toEqual(["Expedite"]);
  });

  it("a page that is gone under the question does nothing on a yes", async () => {
    const p = await onTheList();
    const store = p.store();
    void p.pick("Expedite").click();
    const modal = currentModal()!;
    p.m.unmount();
    page = null;
    answerModal(modal.id, true);
    await tick();
    expect(store.get().get(surchargeNameKey("s1"))).toBe(TOO_LONG);
  });
});

describe("the effect the ask rests on, and where its ref is read (source pins)", () => {
  it("mounted is true from the mount and false from the unmount, and is read after the question's answer alone", () => {
    const mountedRef = refUses("app/admin/surcharges/page.tsx", "mounted");
    expect(mountedRef.declared).toEqual(["useRef(false)"]);
    expect(mountedRef.effects).toEqual([MOUNTED_EFFECT]);
    expect(mountedRef.writes).toBe(2);
    expect(mountedRef.reads).toEqual([{ in: "openRow", afterItsAnswer: true }]);
  });
});
