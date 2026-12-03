// Ruling 17, PR 7c, Task 2 (WORDING-TABLE.md row T-162; plan.md, "PR 7c tasks"): a saved part
// field's Name KEEPS a text that is too long. Nothing is sent, the text stays in its box marked
// Not saved with `<Row>: Name must be at most 100 characters.` under it, and the row the page
// holds goes on holding the stored name.
//
// WHAT RUNS HERE IS THE PAGE ITSELF: `src/app/admin/part-fields/page.tsx`, mounted by
// tests/helpers/page-mount.ts, which runs the page's own state, refs, effects and handlers (its
// header says what it keeps of React and what it does not). The real hold (src/lib/held-boxes.ts
// over src/lib/held-texts.ts), the real at-focus record (src/lib/focus-record.ts), the real
// `HeldLine` and its registration with the real unsaved registry, the real `RecordTabs` and the
// real modal queue run with it. Only the network is a stand-in: `api` logs each request and
// answers what the case set.
//
// What it does not prove. No browser runs: nothing is laid out, and an event is a call of the
// prop the page put on its own element. The server's limit reads the same constant
// (src/server/part-field-defs.ts; tests/part-fields.test.ts).
import { afterEach, describe, expect, it, vi } from "vitest";

import PartFieldsPage from "@/app/admin/part-fields/page";
import { PART_FIELDS_HELD, ofSurvivingPartFields, partFieldBoxLabel, partFieldBoxName, partFieldNameKey, partFieldRowHeld } from "@/lib/admin-holds";
import { ApiError } from "@/lib/fetcher";
import { heldSentenceId, type HeldStore } from "@/lib/held-boxes";
import { _resetModalsForTests, answerModal, currentModal } from "@/lib/modal";
import { PART_FIELD_NAME } from "@/lib/part-field-boxes";
import { unsavedLabels } from "@/lib/unsaved-guard";
import { deferred, mountPage, screenOf, settle, textOf, userOf, type Host, type Mounted } from "./helpers/page-mount";

type Row = { id: string; name: string; type: string; sort: number; active: boolean };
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
  usePathname: () => "/admin/part-fields", useSearchParams: () => new URLSearchParams(""),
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
    const id = path.split("/")[4]?.split("?")[0] ?? "";
    const rows = h.rows as Row[];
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
    if (path.endsWith("/blockers")) return [];
    return h.get ? h.get() : rows.map((row) => ({ ...row }));
  },
}));

const ROWS: Row[] = [
  { id: "f1", name: "Heat lot", type: "TEXT", sort: 0, active: true },
  { id: "f2", name: "Alloy", type: "TEXT", sort: 1, active: true },
];
const x = (n: number) => "x".repeat(n);
const TOO_LONG = x(PART_FIELD_NAME.max + 1);
const SENTENCE = "Heat lot: Name must be at most 100 characters.";

let page: Mounted | null = null;
afterEach(() => {
  page?.unmount();
  page = null;
  h.rows = []; h.log = []; h.put = null; h.del = null; h.get = null; h.store = null;
  _resetModalsForTests();
  expect(unsavedLabels()).toEqual([]);
});

async function mounted(rows: Row[] = ROWS) {
  h.rows = rows.map((row) => ({ ...row }));
  const m = mountPage(<PartFieldsPage />, { pathname: "/admin/part-fields" });
  page = m;
  await settle(m);
  h.log = [];
  const names = () => m.all((host) => host.type === "input" && host.props["aria-label"] === "Name");
  /** The saved row's Name box, by the row's place in the table. */
  const name = (index: number) => userOf(m, () => names()[index]);
  const control = (test: (host: Host) => boolean, index: number) => userOf(m, () => m.all(test)[index]);
  return {
    m, name, ...screenOf(m),
    store: () => h.store as HeldStore,
    held: (id: string) => (h.store as HeldStore).get().get(partFieldNameKey(id)),
    sort: (index: number) => control((host) => host.type === "input" && host.props["aria-label"] === "Sort", index),
    type: (index: number) => control((host) => host.type === "select" && host.props["aria-label"] !== "Part field", index),
    active: (index: number) => control((host) => host.type === "input" && host.props.type === "checkbox", index),
    remove: (index: number) => control((host) => host.type === "button" && textOf(host).trim() === "delete", index),
    puts: () => h.log.filter((line) => line.startsWith("PUT ")),
    gets: () => h.log.filter((line) => line.startsWith("GET ")),
    settle: () => settle(m),
  };
}
describe("the leaf: a part field's Name in the overlay", () => {
  it("keys a box by its list, its row's id and its field, and names it by the row's stored name", () => {
    expect(partFieldNameKey("f1")).toBe("partFields:f1:name");
    expect(PART_FIELDS_HELD).toBe("partFields:");
    expect(partFieldRowHeld("f1")).toBe("partFields:f1:");
    expect(partFieldBoxLabel("Heat lot")).toBe("Heat lot: Name");
    expect(partFieldBoxName("Heat lot")).toBe("Heat lot Name");
  });
  it("a landed list keeps the entries of the rows it holds, and every entry that is not a part field's", () => {
    const keep = ofSurvivingPartFields(["f1"]);
    expect(keep(partFieldNameKey("f1"))).toBe(true);
    expect(keep(partFieldNameKey("f2"))).toBe(false);
    expect(keep(partFieldNameKey("f10"))).toBe(false);
    expect(keep("surcharges:f2:name")).toBe(true);
  });
});

describe("a saved part field's Name that is too long is held", () => {
  it("on leaving the box: nothing is sent, the text stays, and the row's sentence, Not saved and Restore are under it", async () => {
    const p = await mounted();
    p.name(0).focus();
    p.name(0).type(TOO_LONG);
    p.name(0).blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.name(0).shown()).toBe(TOO_LONG);
    expect(p.held("f1")).toBe(TOO_LONG);
    expect(p.sentences()).toEqual([SENTENCE]);
    expect(p.marks()).toEqual(["Heat lot Name not saved"]);
    expect(p.restore("Heat lot Name").host()).toBeDefined();
    expect(p.banner()).toEqual([]);
    const box = p.name(0).host();
    expect(box.props["aria-invalid"]).toBe(true);
    expect(box.props["aria-describedby"]).toBe(heldSentenceId(partFieldNameKey("f1")));
    expect(p.name(1).host().props["aria-invalid"]).toBeUndefined();
  });

  it("on Enter: the same, with the cursor still in the box", async () => {
    const p = await mounted();
    p.name(0).focus();
    p.name(0).type(TOO_LONG);
    p.name(0).key("Enter");
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.held("f1")).toBe(TOO_LONG);
    expect(p.sentences()).toEqual([SENTENCE]);
    // Leaving it then sends nothing either, and keeps the text and its mark.
    p.name(0).blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.name(0).shown()).toBe(TOO_LONG);
    expect(p.marks()).toEqual(["Heat lot Name not saved"]);
  });

  it("only a held box registers as unsaved work, under a name that carries its row, and badges its tab", async () => {
    const p = await mounted();
    p.name(0).focus();
    p.name(0).type("Heat lot number");
    // Typing registers nothing, and neither does a save that is out.
    expect(unsavedLabels()).toEqual([]);
    const put = deferred();
    h.put = () => put.promise;
    p.name(0).blur();
    expect(unsavedLabels()).toEqual([]);
    expect(p.tab("Field definitions")).toBe("Field definitions");
    put.resolve({ ok: true });
    await p.settle();
    h.put = null;
    p.name(1).focus();
    p.name(1).type(TOO_LONG);
    p.name(1).blur();
    expect(unsavedLabels()).toEqual(["Alloy: Name"]);
    expect(p.tab("Field definitions")).toBe("Field definitionsUnsaved changes");
    expect(p.tab("History")).toBe("History");
    p.restore("Alloy Name").click();
    expect(unsavedLabels()).toEqual([]);
    expect(p.tab("Field definitions")).toBe("Field definitions");
  });

  it("the page's own draft is dropped: Restore shows the stored name, and leaving the box then sends nothing", async () => {
    const p = await mounted();
    p.name(0).focus();
    p.name(0).type(TOO_LONG);
    p.name(0).key("Enter");
    p.restore("Heat lot Name").click();
    expect(p.held("f1")).toBeUndefined();
    expect(p.name(0).shown()).toBe("Heat lot");
    expect(p.sentences()).toEqual([]);
    expect(p.marks()).toEqual([]);
    p.name(0).blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.name(0).shown()).toBe("Heat lot");
  });

  it("typing in a held box writes the overlay, and a text that is still too long stays held with nothing sent", async () => {
    const p = await mounted();
    p.name(0).focus();
    p.name(0).type(TOO_LONG);
    p.name(0).blur();
    p.name(0).focus();
    p.name(0).type(`${TOO_LONG}y`);
    expect(p.held("f1")).toBe(`${TOO_LONG}y`);
    expect(p.name(0).shown()).toBe(`${TOO_LONG}y`);
    p.name(0).blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.held("f1")).toBe(`${TOO_LONG}y`);
    // Restore: had the keystrokes gone to the page's draft, the box would show them still.
    p.restore("Heat lot Name").click();
    expect(p.name(0).shown()).toBe("Heat lot");
  });

  it("tabbing through a held box sends nothing and keeps the text and its mark", async () => {
    const p = await mounted();
    p.name(0).focus();
    p.name(0).type(TOO_LONG);
    p.name(0).blur();
    const before = p.store().get();
    p.name(0).focus();
    p.name(0).blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.store().get()).toBe(before);
    expect(p.name(0).shown()).toBe(TOO_LONG);
    expect(p.marks()).toEqual(["Heat lot Name not saved"]);
  });

  it("a held text that now fits is released and saved through the page's save, with exactly that text", async () => {
    const p = await mounted();
    p.name(0).focus();
    p.name(0).type(TOO_LONG);
    p.name(0).blur();
    const put = deferred();
    h.put = () => put.promise;
    p.name(0).focus();
    p.name(0).type("  Heat lot number ");
    p.name(0).blur();
    expect(p.held("f1")).toBeUndefined();
    expect(p.puts()).toEqual(['PUT /api/admin/part-fields/f1 {"name":"Heat lot number"}']);
    // While its save is out the box shows what was typed, not the stored name.
    expect(p.name(0).shown()).toBe("  Heat lot number ");
    expect(p.sentences()).toEqual([]);
    h.rows = (h.rows as Row[]).map((row) => (row.id === "f1" ? { ...row, name: "Heat lot number" } : row));
    put.resolve({ ok: true });
    await p.settle();
    expect(p.name(0).shown()).toBe("Heat lot number");
    expect(p.saved()).toEqual(["Name saved"]);
    expect(unsavedLabels()).toEqual([]);
  });

  it("Enter on a held text that now fits saves it too", async () => {
    const p = await mounted();
    p.name(0).focus();
    p.name(0).type(TOO_LONG);
    p.name(0).key("Enter");
    p.name(0).type("Lot");
    p.name(0).key("Enter");
    await p.settle();
    expect(p.puts()).toEqual(['PUT /api/admin/part-fields/f1 {"name":"Lot"}']);
    expect(p.held("f1")).toBeUndefined();
    expect(p.name(0).shown()).toBe("Lot");
  });

  it("a held text typed back to the stored name is released, and nothing is sent", async () => {
    const p = await mounted();
    p.name(0).focus();
    p.name(0).type(TOO_LONG);
    p.name(0).blur();
    p.name(0).focus();
    p.name(0).type(" Heat lot ");
    p.name(0).blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.held("f1")).toBeUndefined();
    expect(p.name(0).shown()).toBe("Heat lot");
    expect(p.marks()).toEqual([]);
  });

  it("a text of exactly the limit, measured trimmed as the server measures it, is saved as before", async () => {
    const p = await mounted();
    p.name(0).focus();
    p.name(0).type(` ${x(PART_FIELD_NAME.max)} `);
    p.name(0).blur();
    await p.settle();
    expect(p.puts()).toEqual([`PUT /api/admin/part-fields/f1 {"name":"${x(PART_FIELD_NAME.max)}"}`]);
    expect(p.held("f1")).toBeUndefined();
    expect(p.sentences()).toEqual([]);
  });

  it("the Saved mark is never drawn beside Not saved", async () => {
    const p = await mounted();
    p.name(0).focus();
    p.name(0).type("Lot");
    p.name(0).key("Enter");
    await p.settle();
    expect(p.saved()).toEqual(["Name saved"]);
    // Hold a text, then type the saved value back without leaving the box: still held, so no Saved.
    p.name(0).type(TOO_LONG);
    p.name(0).key("Enter");
    p.name(0).type("Lot ");
    expect(p.marks()).toEqual(["Lot Name not saved"]);
    expect(p.saved()).toEqual([]);
  });
});

describe("every other refusal of a part field's Name is as it was", () => {
  it("a blank Name is refused in the page's own sentence, on the page's line, and the box takes its name back", async () => {
    const p = await mounted();
    p.name(0).focus();
    p.name(0).type("   ");
    p.name(0).blur();
    await p.settle();
    expect(p.puts()).toEqual([]);
    expect(p.banner()).toEqual(["Name is required"]);
    expect(p.name(0).shown()).toBe("Heat lot");
    expect(p.held("f1")).toBeUndefined();
    expect(p.sentences()).toEqual([]);
  });

  it("a held box emptied is answered by the page's own check too: released, refused as blank, nothing sent", async () => {
    const p = await mounted();
    p.name(0).focus();
    p.name(0).type(TOO_LONG);
    p.name(0).blur();
    p.name(0).focus();
    p.name(0).type("  ");
    p.name(0).blur();
    await p.settle();
    expect(p.puts()).toEqual([]);
    expect(p.banner()).toEqual(["Name is required"]);
    expect(p.held("f1")).toBeUndefined();
    expect(p.name(0).shown()).toBe("Heat lot");
    expect(p.marks()).toEqual([]);
  });

  it("a name the server refuses (a duplicate) is reported on the page's line and the box goes back, not held", async () => {
    const p = await mounted();
    h.put = async () => { throw new ApiError("A part field with that name already exists", 409); };
    p.name(0).focus();
    p.name(0).type("Alloy");
    p.name(0).blur();
    await p.settle();
    expect(p.puts()).toEqual(['PUT /api/admin/part-fields/f1 {"name":"Alloy"}']);
    expect(p.banner()).toEqual(["A part field with that name already exists"]);
    expect(p.name(0).shown()).toBe("Heat lot");
    expect(p.held("f1")).toBeUndefined();
    expect(p.marks()).toEqual([]);
    expect(unsavedLabels()).toEqual([]);
  });

  it("a stored name that is itself past the limit (older data) is not held by leaving its box unchanged", async () => {
    const p = await mounted([{ ...ROWS[0], name: TOO_LONG }, ROWS[1]]);
    p.name(0).focus();
    p.name(0).blur();
    p.name(0).focus();
    p.name(0).key("Enter");
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.store().get().size).toBe(0);
    expect(p.sentences()).toEqual([]);
  });

  it("a Sort is not held: a refused one goes back to the stored figure, as before", async () => {
    const p = await mounted();
    p.sort(0).focus();
    p.sort(0).type("1.5");
    p.sort(0).blur();
    await p.settle();
    expect(p.puts()).toEqual([]);
    expect(p.banner()).toEqual(["Sort must be a whole number, 0 or greater"]);
    expect(p.sort(0).shown()).toBe("0");
    expect(p.store().get().size).toBe(0);
  });
});

describe("a held Name and the rows around it", () => {
  async function holding(index = 0) {
    const p = await mounted();
    p.name(index).focus();
    p.name(index).type(TOO_LONG);
    p.name(index).blur();
    return p;
  }

  it("another control's save on the same row sends nothing of the held text, and the landing keeps it", async () => {
    const p = await holding();
    p.type(0).change({ value: "NUMBER" });
    await p.settle();
    p.active(0).change({ checked: false });
    await p.settle();
    p.sort(0).focus();
    p.sort(0).type("4");
    p.sort(0).blur();
    await p.settle();
    expect(p.puts()).toEqual([
      'PUT /api/admin/part-fields/f1 {"type":"NUMBER"}',
      'PUT /api/admin/part-fields/f1 {"active":false}',
      'PUT /api/admin/part-fields/f1 {"sort":4}',
    ]);
    expect(h.log.join("\n")).not.toContain(TOO_LONG);
    expect((h.rows as Row[])[0].name).toBe("Heat lot");
    expect(p.held("f1")).toBe(TOO_LONG);
    expect(p.name(0).shown()).toBe(TOO_LONG);
    expect(p.marks()).toEqual(["Heat lot Name not saved"]);
  });

  it("a landing under a held box keeps the text and takes the new stored name: the sentence and Restore follow it", async () => {
    const p = await holding();
    // Another session renamed the row; this page reads the list again after a sibling's save.
    h.rows = (h.rows as Row[]).map((row) => (row.id === "f1" ? { ...row, name: "Heat number" } : row));
    p.active(1).change({ checked: false });
    await p.settle();
    expect(p.held("f1")).toBe(TOO_LONG);
    expect(p.sentences()).toEqual(["Heat number: Name must be at most 100 characters."]);
    expect(p.marks()).toEqual(["Heat number Name not saved"]);
    expect(unsavedLabels()).toEqual(["Heat number: Name"]);
    // Typed back to the NEW stored name: released, nothing sent.
    h.log = [];
    p.name(0).focus();
    p.name(0).type("Heat number");
    p.name(0).blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.held("f1")).toBeUndefined();
    expect(p.name(0).shown()).toBe("Heat number");
  });

  it("the stored name is the one the page holds NOW: with the cursor still in a held box, a landing's new name is what Restore and the box's commits go by", async () => {
    const p = await holding();
    p.name(0).focus();
    // Another session renamed the row, and a sibling's save reads the list again, the cursor
    // still in the held box.
    h.rows = (h.rows as Row[]).map((row) => (row.id === "f1" ? { ...row, name: "Heat number" } : row));
    p.active(1).change({ checked: false });
    await p.settle();
    h.log = [];
    // The OLD stored name is a change now, not the box's text at focus: it is saved.
    p.name(0).type("Heat lot");
    p.name(0).blur();
    await p.settle();
    expect(p.puts()).toEqual(['PUT /api/admin/part-fields/f1 {"name":"Heat lot"}']);
    expect(p.held("f1")).toBeUndefined();
  });

  it("Restore after a landing under the cursor shows the new stored name, and leaving the box then sends nothing", async () => {
    const p = await holding();
    p.name(0).focus();
    h.rows = (h.rows as Row[]).map((row) => (row.id === "f1" ? { ...row, name: "Heat number" } : row));
    p.active(1).change({ checked: false });
    await p.settle();
    h.log = [];
    p.restore("Heat number Name").click();
    expect(p.name(0).shown()).toBe("Heat number");
    p.name(0).blur();
    await p.settle();
    expect(h.log).toEqual([]);
  });

  it("the exception, as built: a text held while an earlier save of the box is out goes by the text that save sent", async () => {
    const p = await mounted();
    const put = deferred();
    h.put = () => put.promise;
    p.name(0).focus();
    p.name(0).type("Lot");
    p.name(0).key("Enter");
    p.name(0).type(TOO_LONG);
    p.name(0).key("Enter");
    expect(p.held("f1")).toBe(TOO_LONG);
    expect(p.puts()).toEqual(['PUT /api/admin/part-fields/f1 {"name":"Lot"}']);
    // Restore shows the text the save that is out sent, not the row's name from before it.
    p.restore("Heat lot Name").click();
    expect(p.name(0).shown()).toBe("Lot");
    h.rows = (h.rows as Row[]).map((row) => (row.id === "f1" ? { ...row, name: "Lot" } : row));
    put.resolve({ ok: true });
    await p.settle();
    p.name(0).blur();
    await p.settle();
    expect(p.name(0).shown()).toBe("Lot");
    expect(p.puts()).toHaveLength(1);
  });

  it("held while an earlier save is out, that save refused: Restore shows the stored name, and leaving the box then sends nothing", async () => {
    const p = await mounted();
    const put = deferred();
    h.put = () => put.promise;
    p.name(0).focus();
    p.name(0).type("Lot");
    p.name(0).key("Enter");
    p.name(0).type(TOO_LONG);
    p.name(0).key("Enter");
    expect(p.held("f1")).toBe(TOO_LONG);
    put.reject(new ApiError("A part field with that name already exists", 409));
    await p.settle();
    // The refused save's settlement dropped the draft its sent text sat in: under the held text
    // is the row's name again.
    expect(p.marks()).toEqual(["Heat lot Name not saved"]);
    p.restore("Heat lot Name").click();
    expect(p.name(0).shown()).toBe("Heat lot");
    h.put = null;
    p.name(0).blur();
    await p.settle();
    p.name(0).focus();
    p.name(0).blur();
    await p.settle();
    expect(p.puts()).toEqual(['PUT /api/admin/part-fields/f1 {"name":"Lot"}']);
    expect(p.name(0).shown()).toBe("Heat lot");
    // And the stored name typed back over a text held the same way is released and stays.
    const q = deferred();
    h.put = () => q.promise;
    p.name(1).focus();
    p.name(1).type("Steel");
    p.name(1).key("Enter");
    p.name(1).type(TOO_LONG);
    p.name(1).key("Enter");
    q.reject(new ApiError("Refused", 500));
    await p.settle();
    h.put = null; h.log = [];
    p.name(1).type("Alloy");
    p.name(1).blur();
    await p.settle();
    p.name(1).focus();
    p.name(1).blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.name(1).shown()).toBe("Alloy");
    expect(p.store().get().size).toBe(0);
  });

  it("a landing that no longer lists a row drops that row's entry and keeps the others", async () => {
    const p = await holding(0);
    p.name(1).focus();
    p.name(1).type(`${TOO_LONG}2`);
    p.name(1).blur();
    expect([...p.store().get().keys()]).toEqual([partFieldNameKey("f1"), partFieldNameKey("f2")]);
    // Another session deleted the first row; a sibling's save reads the list again.
    h.rows = (h.rows as Row[]).filter((row) => row.id !== "f1");
    h.put = async () => ({ ok: true });
    p.active(1).change({ checked: false });
    await p.settle();
    expect([...p.store().get().keys()]).toEqual([partFieldNameKey("f2")]);
    expect(p.marks()).toEqual(["Alloy Name not saved"]);
    expect(unsavedLabels()).toEqual(["Alloy: Name"]);
  });

  it("a landing that lists every row drops nothing: the same overlay, not a copy", async () => {
    const p = await holding();
    const before = p.store().get();
    p.active(1).change({ checked: false });
    await p.settle();
    expect(p.store().get()).toBe(before);
  });

  it("a Delete that lands drops its row's entry, even when the read after it fails", async () => {
    const p = await holding();
    p.name(1).focus();
    p.name(1).type(`${TOO_LONG}2`);
    p.name(1).blur();
    h.get = async () => { throw new ApiError("The list could not be read", 500); };
    void p.remove(0).click();
    answerModal(currentModal()!.id, true);
    await p.settle();
    expect(h.log.filter((line) => line.startsWith("DELETE "))).toEqual(["DELETE /api/admin/part-fields/f1"]);
    // The read failed, so the row is still drawn: it holds nothing, and its neighbour's text stays.
    expect(p.name(0).shown()).toBe("Heat lot");
    expect([...p.store().get().keys()]).toEqual([partFieldNameKey("f2")]);
    expect(p.marks()).toEqual(["Alloy Name not saved"]);
  });

  it("a Delete the server refuses, or one that is cancelled, drops nothing", async () => {
    const p = await holding();
    void p.remove(0).click();
    answerModal(currentModal()!.id, false);
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.held("f1")).toBe(TOO_LONG);
    h.del = async () => { throw new ApiError("Refused", 500); };
    void p.remove(0).click();
    answerModal(currentModal()!.id, true);
    await p.settle();
    expect(p.held("f1")).toBe(TOO_LONG);
    expect(p.marks()).toEqual(["Heat lot Name not saved"]);
  });
});
