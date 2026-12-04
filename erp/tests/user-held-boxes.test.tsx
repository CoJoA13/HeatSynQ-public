// Ruling 17, PR 7c, Task 2 (WORDING-TABLE.md row T-48; the owner's ruling 13 of 2026-11-27 and the
// words chosen on 2026-11-29; plan.md, "PR 7c tasks"): the Selected user's Title KEEPS a text
// that is too long. Nothing is sent, the text stays in its box marked Not saved with `Title must
// be at most 200 characters.` under it, and picking ANOTHER user asks before it discards the text.
// Before the hold a Title the server refused stayed in the box with no mark and was sent again
// each time the box was left; that is still so for every refusal but a text that is too long.
//
// Display name shares the cell. Since the owner's answer 4 of 2026-11-29 (WORDING.md, "Five answers
// after the lane") it takes at most 200 characters and is held exactly as Title is, under
// `Display name must be at most 200 characters.` (PR 7c handed it no hold: it had no limit.) Two
// things are its own. It is measured TRIMMED, as both routes measure it, and the box keeps the
// text as it was typed, outer spaces and all (the cell sends a text as typed and the route trims
// it). And a blank one is still the server's to refuse, as before: the page has no check of its
// own for it, the text stays in the box, and it is never held (a blank is not too long).
//
// WHAT RUNS HERE IS THE PAGE ITSELF: `src/app/admin/users/page.tsx` with its `TextCell`, mounted
// by tests/helpers/page-mount.ts, which runs the page's and the cell's own state, refs, effects
// and handlers (its header says what it keeps of React and what it does not). The cell's adopting
// effect reads its `<input>` through a ref and asks `document.activeElement` whether the cursor
// is in it: the mount stands an object in each ref that holds the value the box was drawn with,
// and its `document` holds the element a case focused. The real hold, the real at-focus record,
// the real `HeldLine` and its registration with the real unsaved registry, the real `RecordTabs`,
// the real `askDiscardNamed` and the real modal queue run with it; a case answers the modal as
// the dialog would. Only the network is a stand-in: `api` logs each request and answers what the
// case set.
//
// What it does not prove. No browser runs: nothing is laid out, and an event is a call of the
// prop the page put on its own element. The route's limit reads the same constant
// (src/app/api/admin/users/[id]/route.ts; tests/users-route.test.ts).
import { afterEach, describe, expect, it, vi } from "vitest";

import UsersPage from "@/app/admin/users/page";
import { adoptUnderHold } from "@/app/admin/users/title-cell";
import { CHOOSE_ANOTHER_USER, heldUserLabels, ofSurvivingUsers, userDisplayNameKey, userHeld, userTitleKey } from "@/lib/admin-holds";
import { ApiError } from "@/lib/fetcher";
import { heldSentenceId, type HeldStore } from "@/lib/held-boxes";
import { holding as holdingText, NONE_HELD } from "@/lib/held-texts";
import { _resetModalsForTests, answerModal, currentModal } from "@/lib/modal";
import { unsavedLabels } from "@/lib/unsaved-guard";
import { USER_DISPLAY_NAME, USER_TITLE } from "@/lib/user-boxes";
import { userTabs } from "@/lib/user-tabs";
import { deferred, mountPage, screenOf, settle, textOf, type Mounted } from "./helpers/page-mount";
import { MOUNTED_EFFECT, refUses } from "./helpers/ref-reads";
import { jsxTags } from "./helpers/jsx-source";

type User = {
  id: string; username: string; displayName: string; title: string; roleId: string | null; roleName: string | null;
  active: boolean; hasSignature: boolean; signatureRev: number | null; overrides: never[];
};
const h = vi.hoisted(() => ({
  users: [] as unknown[],
  log: [] as string[],
  put: null as null | ((id: string, body: Record<string, unknown>) => Promise<unknown>),
  /** A case's own answer to a read of the users, to fail the read after a save. */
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
  usePathname: () => "/admin/users", useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("@/lib/draft-session", () => ({ peekBrowserDraftSession: () => null, getBrowserDraftSession: () => null }));
vi.mock("@/lib/use-recoverable-draft", () => ({ useBrowserDraftStore: () => ({ summary: { count: 0 } }), useDraftStoreAnswer: () => false }));
vi.mock("@/lib/use-permissions", () => ({ usePermissions: () => ({ permissions: ["admin.view", "action.manage_users"], error: null }) }));
vi.mock("@/components/SetupBanner", () => ({ invalidateSetupBanner: () => {} }));
vi.mock("@/components/UserSignatureControl", () => ({ UserSignatureControl: () => null }));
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
    if (path === "/api/admin/roles") return [{ id: "r1", name: "Office" }, { id: "r2", name: "Shop" }];
    const users = h.users as User[];
    if (method === "PUT") {
      const id = path.split("/")[4];
      const sent = JSON.parse(body!) as Record<string, unknown>;
      if (h.put) return h.put(id, sent);
      h.users = users.map((user) => (user.id === id ? { ...user, ...sent } : user));
      return { ok: true };
    }
    if (h.get) return h.get();
    return users.map((user) => ({ ...user }));
  },
}));

const user = (over: Partial<User>): User => ({
  id: "u1", username: "alice", displayName: "Alice Lee", title: "QA", roleId: "r1", roleName: "Office", active: true,
  hasSignature: false, signatureRev: null, overrides: [], ...over,
});
const USERS = [user({}), user({ id: "u2", username: "bob", displayName: "Bob Ray", title: "Shipping" })];
const x = (n: number) => "x".repeat(n);
const TOO_LONG = x(USER_TITLE.max + 1);
const SENTENCE = "Title must be at most 200 characters.";
// The owner's answer 4 of 2026-11-29, word for word.
const NAME_SENTENCE = "Display name must be at most 200 characters.";
const QUESTION = {
  title: "Choose another user and discard them?",
  body: "Title has unsaved changes. Choose another user and discard them?",
};
const NAME_QUESTION = { ...QUESTION, body: "Display name has unsaved changes. Choose another user and discard them?" };
/** Both boxes held: named in the order the card draws them. */
const BOTH_QUESTION = { ...QUESTION, body: "Display name and Title have unsaved changes. Choose another user and discard them?" };
/** One turn of the event loop with NO render after it: every promise has been answered. */
const tick = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

let page: Mounted | null = null;
afterEach(() => {
  page?.unmount();
  page = null;
  h.users = []; h.log = []; h.put = null; h.get = null; h.store = null;
  _resetModalsForTests();
  expect(unsavedLabels()).toEqual([]);
});

async function mounted(users: User[] = USERS) {
  h.users = users.map((u) => ({ ...u }));
  const m = mountPage(<UsersPage />, { pathname: "/admin/users" });
  page = m;
  await settle(m);
  const screen = screenOf(m);
  const labelled = (label: string) => screen.control((host) => host.props["aria-label"] === label);
  return {
    m, ...screen,
    store: () => h.store as HeldStore,
    held: (id: string) => (h.store as HeldStore).get().get(userTitleKey(id)),
    heldName: (id: string) => (h.store as HeldStore).get().get(userDisplayNameKey(id)),
    /** The list's row for the user `username`: its one control. */
    pick: (username: string) => screen.control((host) => host.type === "button" && "aria-current" in host.props && textOf(host) === username),
    current: () => m.all((host) => host.type === "button" && host.props["aria-current"] === "true").map(textOf),
    heading: () => m.all((host) => host.type === "h2" && textOf(host) !== "Add user").map(textOf),
    title: (username = "alice") => labelled(`Title for ${username}`),
    displayName: (username = "alice") => labelled(`Display name for ${username}`),
    role: (username = "alice") => labelled(`Role for ${username}`),
    active: (username = "alice") => labelled(`Active for ${username}`),
    puts: () => h.log.filter((line) => line.startsWith("PUT ")),
    question: () => { const modal = currentModal(); return modal === null ? null : { title: modal.title, body: modal.kind === "confirm" ? modal.body : "" }; },
    answer: (agree: boolean) => answerModal(currentModal()!.id, agree),
    settle: () => settle(m),
  };
}
/** The page with the first user picked and their card drawn. */
async function selected(users: User[] = USERS) {
  const p = await mounted(users);
  void p.pick(users[0].username).click();
  await p.settle();
  h.log = [];
  return p;
}
/** The same, with a Title that is too long left in the box. */
async function holding() {
  const p = await selected();
  p.title().focus();
  p.title().type(TOO_LONG);
  p.title().blur();
  return p;
}

describe("the leaf: a user's Title in the overlay", () => {
  it("keys the box by its list, its user's id and its field, and names it by its bare label", () => {
    expect(userTitleKey("u1")).toBe("users:u1:title");
    expect(userHeld("u1")).toBe("users:u1:");
    const held = holdingText(NONE_HELD, userTitleKey("u1"), "x");
    expect(heldUserLabels(held, "u1")).toEqual(["Title"]);
    expect(heldUserLabels(held, "u2")).toEqual([]);
    expect(heldUserLabels(held, null)).toEqual([]);
    expect(CHOOSE_ANOTHER_USER).toBe(QUESTION.title);
  });
  it("Display name is keyed beside it, under the same user's prefix, and the two are named in the order the card draws them", () => {
    expect(userDisplayNameKey("u1")).toBe("users:u1:displayName");
    expect(userDisplayNameKey("u1").startsWith(userHeld("u1"))).toBe(true);
    const name = holdingText(NONE_HELD, userDisplayNameKey("u1"), "x");
    expect(heldUserLabels(name, "u1")).toEqual(["Display name"]);
    expect(heldUserLabels(name, "u2")).toEqual([]);
    // Held in the other order, they are still named as drawn.
    const both = holdingText(holdingText(NONE_HELD, userTitleKey("u1"), "x"), userDisplayNameKey("u1"), "y");
    expect(heldUserLabels(both, "u1")).toEqual(["Display name", "Title"]);
    const keep = ofSurvivingUsers(["u1"]);
    expect(keep(userDisplayNameKey("u1"))).toBe(true);
    expect(keep(userDisplayNameKey("u2"))).toBe(false);
  });
  it("a landed list keeps the entries of the users it holds, and every entry that is not a user's", () => {
    const keep = ofSurvivingUsers(["u1"]);
    expect(keep(userTitleKey("u1"))).toBe(true);
    expect(keep(userTitleKey("u2"))).toBe(false);
    expect(keep(userTitleKey("u10"))).toBe(false);
    expect(keep("surcharges:u2:name")).toBe(true);
  });
  it("the box is the route's limit under the card's label, measured as typed", () => {
    expect(USER_TITLE).toEqual({ label: "Title", max: 200 });
  });
  it("the Selected user tab lists both boxes' labels, so the tab badges while either is held", () => {
    expect(userTabs().map((tab) => [tab.key, tab.sections])).toEqual([["list", []], ["selected", [USER_DISPLAY_NAME.label, USER_TITLE.label]]]);
  });
  it("what lies under a held Title once the list is read again: the reloaded title, but for a save of the box that is out", () => {
    expect(adoptUnderHold("QA", "Lead", false)).toBe("Lead");
    expect(adoptUnderHold("Sent", "Lead", true)).toBe("Sent");
  });
});

describe("the Selected user's Title that is too long is held", () => {
  it("on leaving the box: nothing is sent, the text stays, and its sentence, Not saved and Restore are under it", async () => {
    const p = await selected();
    p.title().focus();
    p.title().type(TOO_LONG);
    p.title().blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.title().shown()).toBe(TOO_LONG);
    expect(p.held("u1")).toBe(TOO_LONG);
    expect(p.sentences()).toEqual([SENTENCE]);
    expect(p.marks()).toEqual(["Title for alice not saved"]);
    expect(p.restore("Title for alice").host()).toBeDefined();
    expect(p.panelMessages()).toEqual([]);
    const box = p.title().host();
    expect(box.props["aria-invalid"]).toBe(true);
    expect(box.props["aria-describedby"]).toBe(heldSentenceId(userTitleKey("u1")));
    expect(p.displayName().host().props["aria-invalid"]).toBeUndefined();
  });

  it("on Enter: the same, and leaving the box then sends nothing and keeps the text and its mark", async () => {
    const p = await selected();
    p.title().focus();
    p.title().type(TOO_LONG);
    p.title().key("Enter");
    p.title().blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.held("u1")).toBe(TOO_LONG);
    expect(p.title().shown()).toBe(TOO_LONG);
    expect(p.sentences()).toEqual([SENTENCE]);
    expect(p.marks()).toEqual(["Title for alice not saved"]);
  });

  it("it is measured as typed, as the route measures it: a text of exactly the limit is saved, and one space more is held", async () => {
    const p = await selected();
    p.title().focus();
    p.title().type(x(USER_TITLE.max));
    p.title().key("Enter");
    await p.settle();
    expect(p.puts()).toEqual([`PUT /api/admin/users/u1 {"title":"${x(USER_TITLE.max)}"}`]);
    expect(p.store().get().size).toBe(0);
    h.log = [];
    p.title().type(`${x(USER_TITLE.max)} `);
    p.title().key("Enter");
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.held("u1")).toBe(`${x(USER_TITLE.max)} `);
  });

  it("only a held box registers as unsaved work, under its bare label, and its tab is badged from the leaf", async () => {
    const p = await selected();
    p.title().focus();
    p.title().type("QA lead");
    expect(unsavedLabels()).toEqual([]);
    const put = deferred();
    h.put = () => put.promise;
    p.title().blur();
    expect(unsavedLabels()).toEqual([]);
    expect(p.tab("Selected user")).toBe("Selected user");
    put.resolve({ ok: true });
    await p.settle();
    h.put = null;
    p.title().focus();
    p.title().type(TOO_LONG);
    p.title().blur();
    expect(unsavedLabels()).toEqual(["Title"]);
    expect(p.tab("Selected user")).toBe("Selected userUnsaved changes");
    expect(p.tab("User list")).toBe("User list");
    p.restore("Title for alice").click();
    expect(unsavedLabels()).toEqual([]);
    expect(p.tab("Selected user")).toBe("Selected user");
  });

  it("the cell's own draft is dropped: Restore shows the stored title, and leaving the box then sends nothing", async () => {
    const p = await selected();
    p.title().focus();
    p.title().type(TOO_LONG);
    p.title().key("Enter");
    p.restore("Title for alice").click();
    expect(p.held("u1")).toBeUndefined();
    expect(p.title().shown()).toBe("QA");
    expect(p.sentences()).toEqual([]);
    p.title().blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.title().shown()).toBe("QA");
  });

  it("typing in a held box writes the overlay, and a text that is still too long stays held with nothing sent", async () => {
    const p = await holding();
    p.title().focus();
    p.title().type(`${TOO_LONG}y`);
    expect(p.held("u1")).toBe(`${TOO_LONG}y`);
    p.title().blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.held("u1")).toBe(`${TOO_LONG}y`);
    p.restore("Title for alice").click();
    expect(p.title().shown()).toBe("QA");
  });

  it("tabbing through a held box sends nothing and keeps the text and its mark (it was sent again before the hold)", async () => {
    const p = await holding();
    const before = p.store().get();
    p.title().focus();
    p.title().blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.store().get()).toBe(before);
    expect(p.title().shown()).toBe(TOO_LONG);
    expect(p.marks()).toEqual(["Title for alice not saved"]);
  });

  it("a held text that now fits is released and saved through the page's save, with exactly that text", async () => {
    const p = await holding();
    const put = deferred();
    h.put = () => put.promise;
    p.title().focus();
    p.title().type(" Quality lead ");
    p.title().blur();
    expect(p.held("u1")).toBeUndefined();
    expect(p.puts()).toEqual(['PUT /api/admin/users/u1 {"title":" Quality lead "}']);
    // While its save is out the box shows what was typed, not the stored title.
    expect(p.title().shown()).toBe(" Quality lead ");
    expect(p.sentences()).toEqual([]);
    h.users = (h.users as User[]).map((u) => (u.id === "u1" ? { ...u, title: " Quality lead " } : u));
    put.resolve({ ok: true });
    await p.settle();
    expect(p.title().shown()).toBe(" Quality lead ");
    expect(p.saved()).toEqual(["Title saved"]);
  });

  it("a held text typed back to the stored title is released, and nothing is sent", async () => {
    const p = await holding();
    p.title().focus();
    p.title().type("QA");
    p.title().blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.held("u1")).toBeUndefined();
    expect(p.title().shown()).toBe("QA");
    expect(p.marks()).toEqual([]);
  });

  it("a held box emptied is released and saved: a blank Title is legal and clears it", async () => {
    const p = await holding();
    p.title().focus();
    p.title().type("");
    p.title().blur();
    await p.settle();
    expect(p.puts()).toEqual(['PUT /api/admin/users/u1 {"title":""}']);
    expect(p.held("u1")).toBeUndefined();
    expect(p.title().shown()).toBe("");
  });

  it("the Saved mark is never drawn beside Not saved", async () => {
    const p = await selected();
    p.title().focus();
    p.title().type("Lead");
    p.title().key("Enter");
    await p.settle();
    expect(p.saved()).toEqual(["Title saved"]);
    p.title().type(TOO_LONG);
    p.title().key("Enter");
    expect(p.marks()).toEqual(["Title for alice not saved"]);
    expect(p.saved()).toEqual([]);
  });
});

describe("every other refusal of a Title is as it was", () => {
  it("a Title the server refuses stays in the box with the card's message and no mark, and is sent again when the box is left", async () => {
    const p = await selected();
    h.put = async () => { throw new ApiError("The user could not be saved", 500); };
    p.title().focus();
    p.title().type("Lead");
    p.title().blur();
    await p.settle();
    expect(p.puts()).toEqual(['PUT /api/admin/users/u1 {"title":"Lead"}']);
    expect(p.panelMessages()).toEqual(["The user could not be saved"]);
    expect(p.title().shown()).toBe("Lead");
    expect(p.store().get().size).toBe(0);
    expect(p.marks()).toEqual([]);
    expect(unsavedLabels()).toEqual([]);
    p.title().focus();
    p.title().blur();
    await p.settle();
    expect(p.puts()).toHaveLength(2);
  });

  it("a stored title that is itself past the limit (older data) is not held by leaving its box unchanged", async () => {
    const p = await selected([user({ title: TOO_LONG }), USERS[1]]);
    p.title().focus();
    p.title().blur();
    p.title().focus();
    p.title().key("Enter");
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.store().get().size).toBe(0);
  });
});

describe("the Selected user's Display name that is too long is held, as Title is (the owner's answer 4, 2026-11-29)", () => {
  const NAME_TOO_LONG = "n".repeat(USER_DISPLAY_NAME.max + 1);
  const n = (count: number) => "n".repeat(count);
  /** The page with the first user picked and a Display name that is too long left in the box. */
  async function holdingName(text = NAME_TOO_LONG) {
    const p = await selected();
    p.displayName().focus();
    p.displayName().type(text);
    p.displayName().blur();
    return p;
  }

  it("the box is the routes' limit under the card's label, measured trimmed", () => {
    expect(USER_DISPLAY_NAME).toEqual({ label: "Display name", max: 200, trim: true });
  });

  it("on leaving the box: nothing is sent, the text stays, and the owner's sentence, Not saved and Restore are under it", async () => {
    const p = await holdingName();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.displayName().shown()).toBe(NAME_TOO_LONG);
    expect(p.heldName("u1")).toBe(NAME_TOO_LONG);
    expect(p.sentences()).toEqual([NAME_SENTENCE]);
    expect(p.marks()).toEqual(["Display name for alice not saved"]);
    expect(p.restore("Display name for alice").host()).toBeDefined();
    expect(p.panelMessages()).toEqual([]);
    const box = p.displayName().host();
    expect(box.props["aria-invalid"]).toBe(true);
    expect(box.props["aria-describedby"]).toBe(heldSentenceId(userDisplayNameKey("u1")));
    // The Title beside it is its own box: not held, not marked.
    expect(p.title().host().props["aria-invalid"]).toBeUndefined();
    expect(p.held("u1")).toBeUndefined();
    // The card's heading and the list still read the stored name.
    expect(p.heading()).toEqual(["alice — Alice Lee"]);
  });

  it("on Enter: the same, and leaving the box then sends nothing and keeps the text and its mark", async () => {
    const p = await selected();
    p.displayName().focus();
    p.displayName().type(NAME_TOO_LONG);
    p.displayName().key("Enter");
    p.displayName().blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.heldName("u1")).toBe(NAME_TOO_LONG);
    expect(p.sentences()).toEqual([NAME_SENTENCE]);
    expect(p.marks()).toEqual(["Display name for alice not saved"]);
  });

  it("it is measured trimmed, as the routes measure it: 200 characters inside outer spaces are sent as typed, and 201 are held as typed", async () => {
    const p = await selected();
    const fits = `  ${n(USER_DISPLAY_NAME.max)} `;
    p.displayName().focus();
    p.displayName().type(fits);
    p.displayName().key("Enter");
    await p.settle();
    expect(p.puts()).toEqual([`PUT /api/admin/users/u1 {"displayName":"${fits}"}`]);
    expect(p.store().get().size).toBe(0);
    h.log = [];
    // What a held Display name holds is the text as typed, its outer spaces kept: the cell hands
    // its save the typed text, and so the hold.
    const typed = ` ${NAME_TOO_LONG}  `;
    p.displayName().type(typed);
    p.displayName().key("Enter");
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.heldName("u1")).toBe(typed);
    expect(p.displayName().shown()).toBe(typed);
  });

  it("only a held box registers, under its bare label, and the Selected user tab is badged from the leaf", async () => {
    const p = await selected();
    p.displayName().focus();
    p.displayName().type("Alice L.");
    expect(unsavedLabels()).toEqual([]);
    p.displayName().blur();
    await p.settle();
    expect(unsavedLabels()).toEqual([]);
    expect(p.tab("Selected user")).toBe("Selected user");
    p.displayName().focus();
    p.displayName().type(NAME_TOO_LONG);
    p.displayName().blur();
    expect(unsavedLabels()).toEqual(["Display name"]);
    expect(p.tab("Selected user")).toBe("Selected userUnsaved changes");
    expect(p.tab("User list")).toBe("User list");
    p.restore("Display name for alice").click();
    expect(unsavedLabels()).toEqual([]);
    expect(p.tab("Selected user")).toBe("Selected user");
  });

  it("Restore shows the stored name, and leaving the box then sends nothing", async () => {
    const p = await holdingName();
    p.displayName().focus();
    p.restore("Display name for alice").click();
    expect(p.heldName("u1")).toBeUndefined();
    expect(p.displayName().shown()).toBe("Alice Lee");
    expect(p.sentences()).toEqual([]);
    p.displayName().blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.displayName().shown()).toBe("Alice Lee");
  });

  it("typing in a held box writes the overlay; tabbing through it sends nothing and changes nothing", async () => {
    const p = await holdingName();
    p.displayName().focus();
    p.displayName().type(`${NAME_TOO_LONG}y`);
    expect(p.heldName("u1")).toBe(`${NAME_TOO_LONG}y`);
    p.displayName().blur();
    const before = p.store().get();
    p.displayName().focus();
    p.displayName().blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.store().get()).toBe(before);
    expect(p.marks()).toEqual(["Display name for alice not saved"]);
  });

  it("a held text that now fits is released and saved through the page's save, as typed", async () => {
    const p = await holdingName();
    p.displayName().focus();
    p.displayName().type("Alice Lee-Park");
    p.displayName().blur();
    await p.settle();
    expect(p.heldName("u1")).toBeUndefined();
    expect(p.puts()).toEqual(['PUT /api/admin/users/u1 {"displayName":"Alice Lee-Park"}']);
    expect(p.displayName().shown()).toBe("Alice Lee-Park");
    expect(p.saved()).toEqual(["Display name saved"]);
    expect(p.heading()).toEqual(["alice — Alice Lee-Park"]);
  });

  it("a held text typed back to the stored name is released and nothing is sent, outer spaces round it or not", async () => {
    for (const back of ["Alice Lee", "  Alice Lee "]) {
      const p = await holdingName();
      p.displayName().focus();
      p.displayName().type(back);
      p.displayName().blur();
      await p.settle();
      expect(h.log, JSON.stringify(back)).toEqual([]);
      expect(p.heldName("u1")).toBeUndefined();
      expect(p.displayName().shown()).toBe("Alice Lee");
      expect(p.marks()).toEqual([]);
      p.m.unmount();
      page = null;
    }
  });

  it("the Saved mark is never drawn beside Not saved", async () => {
    const p = await selected();
    p.displayName().focus();
    p.displayName().type("Alice L.");
    p.displayName().key("Enter");
    await p.settle();
    expect(p.saved()).toEqual(["Display name saved"]);
    p.displayName().type(NAME_TOO_LONG);
    p.displayName().key("Enter");
    expect(p.marks()).toEqual(["Display name for alice not saved"]);
    expect(p.saved()).toEqual([]);
  });

  // A blank Display name. The page has no check of its own for it, before the hold or after: it
  // goes to the server, whose sentence shows on the card, and the text stays in the box (it is
  // sent again when the box is left, as any refused text of this cell is). A blank is not too
  // long, so the hold never takes it.
  const blankRefused = async () => { throw new ApiError("Display name cannot be blank.", 400); };

  it("a blank Display name goes to the server, whose sentence shows on the card, and the text stays in the box, as before", async () => {
    const p = await selected();
    h.put = blankRefused;
    p.displayName().focus();
    p.displayName().type("");
    p.displayName().key("Enter");
    await p.settle();
    expect(p.puts()).toEqual(['PUT /api/admin/users/u1 {"displayName":""}']);
    expect(p.panelMessages()).toEqual(["Display name cannot be blank."]);
    expect(p.displayName().shown()).toBe("");
    expect(p.store().get().size).toBe(0);
    expect(p.marks()).toEqual([]);
  });

  it("spaces alone are blank however many there are: 201 of them are not held, and go to the server as typed", async () => {
    const p = await selected();
    h.put = blankRefused;
    const spaces = " ".repeat(USER_DISPLAY_NAME.max + 1);
    p.displayName().focus();
    p.displayName().type(spaces);
    p.displayName().blur();
    await p.settle();
    expect(p.puts()).toEqual([`PUT /api/admin/users/u1 {"displayName":"${spaces}"}`]);
    expect(p.panelMessages()).toEqual(["Display name cannot be blank."]);
    expect(p.store().get().size).toBe(0);
    expect(p.sentences()).toEqual([]);
  });

  it("a HELD box emptied is released to the server's blank sentence: nothing is held, and the stored name is untouched", async () => {
    const p = await holdingName();
    h.put = blankRefused;
    p.displayName().focus();
    p.displayName().type("");
    p.displayName().blur();
    await p.settle();
    expect(p.puts()).toEqual(['PUT /api/admin/users/u1 {"displayName":""}']);
    expect(p.panelMessages()).toEqual(["Display name cannot be blank."]);
    expect(p.heldName("u1")).toBeUndefined();
    expect(p.marks()).toEqual([]);
    expect((h.users as User[])[0].displayName).toBe("Alice Lee");
  });

  it("a stored name that is itself past the limit (older data) is not held by leaving its box unchanged; edited and still too long, it is", async () => {
    const stored = n(250);
    const p = await selected([user({ displayName: stored }), USERS[1]]);
    p.displayName().focus();
    p.displayName().blur();
    p.displayName().focus();
    p.displayName().key("Enter");
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.store().get().size).toBe(0);
    p.displayName().type(n(249));
    p.displayName().blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.heldName("u1")).toBe(n(249));
    p.restore("Display name for alice").click();
    expect(p.displayName().shown()).toBe(stored);
  });

  it("the two boxes are held apart: each has its own sentence, mark and Restore, and restoring one leaves the other", async () => {
    const p = await holdingName();
    p.title().focus();
    p.title().type(TOO_LONG);
    p.title().blur();
    expect(p.sentences()).toEqual([NAME_SENTENCE, SENTENCE]);
    expect(p.marks()).toEqual(["Display name for alice not saved", "Title for alice not saved"]);
    expect(unsavedLabels()).toEqual(["Display name", "Title"]);
    p.restore("Display name for alice").click();
    expect(p.heldName("u1")).toBeUndefined();
    expect(p.held("u1")).toBe(TOO_LONG);
    expect(p.sentences()).toEqual([SENTENCE]);
    await p.settle();
    expect(h.log).toEqual([]);
  });

  it("another control's save sends nothing of the held name, and the landing keeps it and takes a new stored name under it", async () => {
    const p = await holdingName();
    h.users = (h.users as User[]).map((u) => (u.id === "u1" ? { ...u, displayName: "Alice Park" } : u));
    p.role().change({ value: "r2" });
    await p.settle();
    expect(p.puts()).toEqual(['PUT /api/admin/users/u1 {"roleId":"r2"}']);
    expect(p.heldName("u1")).toBe(NAME_TOO_LONG);
    expect(p.displayName().shown()).toBe(NAME_TOO_LONG);
    p.restore("Display name for alice").click();
    expect(p.displayName().shown()).toBe("Alice Park");
  });

  it("a landing that no longer lists the user drops both boxes' entries, with no question", async () => {
    const p = await holdingName();
    p.title().focus(); p.title().type(TOO_LONG); p.title().blur();
    h.put = async () => { h.users = (h.users as User[]).filter((u) => u.id !== "u1"); return { ok: true }; };
    p.role().change({ value: "r2" });
    await p.settle();
    expect(p.question()).toBeNull();
    expect(p.store().get().size).toBe(0);
    expect(unsavedLabels()).toEqual([]);
  });

  describe("picking another user asks first, naming it (ruling 13)", () => {
    it("a held Display name alone: asked in the owner's words; Cancel changes nothing", async () => {
      const p = await holdingName();
      p.tabButton("User list").click();
      h.log = [];
      const before = p.store().get();
      void p.pick("bob").click();
      expect(p.question()).toEqual(NAME_QUESTION);
      expect(p.current()).toEqual(["alice"]);
      p.answer(false);
      await p.settle();
      expect(p.current()).toEqual(["alice"]);
      expect(p.store().get()).toBe(before);
      expect(p.displayName().shown()).toBe(NAME_TOO_LONG);
      expect(h.log).toEqual([]);
    });

    it("both boxes held: both are named, in the order the card draws them, whichever was held first; agreed, both texts go", async () => {
      const p = await selected();
      p.title().focus(); p.title().type(TOO_LONG); p.title().blur();
      p.displayName().focus(); p.displayName().type(NAME_TOO_LONG); p.displayName().blur();
      p.tabButton("User list").click();
      h.log = [];
      void p.pick("bob").click();
      expect(p.question()).toEqual(BOTH_QUESTION);
      p.answer(true);
      await tick();
      expect(p.store().get().size).toBe(0);
      await p.settle();
      expect(p.current()).toEqual(["bob"]);
      expect(p.marks()).toEqual([]);
      expect(unsavedLabels()).toEqual([]);
      expect(h.log).toEqual([]);
      void p.pick("alice").click();
      await p.settle();
      expect(p.question()).toBeNull();
      expect(p.displayName().shown()).toBe("Alice Lee");
      expect(p.title().shown()).toBe("QA");
    });

    it("picking the user already shown does not ask and keeps the name held", async () => {
      const p = await holdingName();
      p.tabButton("User list").click();
      const before = p.store().get();
      void p.pick("alice").click();
      expect(p.question()).toBeNull();
      expect(p.store().get()).toBe(before);
      expect(p.displayName().shown()).toBe(NAME_TOO_LONG);
    });
  });

  it("both cells are handed the hold, each under its own key and box, and each line wraps under its box", () => {
    const cells = jsxTags("src/app/admin/users/page.tsx").filter((tag) => tag.name === "TextCell");
    expect(cells.map((tag) => [tag.attr("field"), tag.attr("hold")])).toEqual([
      ["displayName", "{ store: holds.store, held: holds.held, key: userDisplayNameKey(u.id), box: USER_DISPLAY_NAME }"],
      ["title", "{ store: holds.store, held: holds.held, key: userTitleKey(u.id), box: USER_TITLE }"],
    ]);
  });
});

describe("a held Title and the user around it", () => {
  it("another control's save of the same user sends nothing of the held text, and the landing keeps it", async () => {
    const p = await holding();
    p.role().change({ value: "r2" });
    await p.settle();
    p.active().change({ checked: false });
    await p.settle();
    expect(p.puts()).toEqual(['PUT /api/admin/users/u1 {"roleId":"r2"}', 'PUT /api/admin/users/u1 {"active":false}']);
    expect(h.log.join("\n")).not.toContain(TOO_LONG);
    expect((h.users as User[])[0].title).toBe("QA");
    expect(p.held("u1")).toBe(TOO_LONG);
    expect(p.title().shown()).toBe(TOO_LONG);
    expect(p.marks()).toEqual(["Title for alice not saved"]);
  });

  it("a landing under a held box keeps the text and takes the new stored title: Restore shows it, with the cursor in the box or not", async () => {
    for (const cursorInBox of [false, true]) {
      const p = await holding();
      if (cursorInBox) p.title().focus();
      // Another session changed the title; this page reads the list again after a write of its own.
      h.users = (h.users as User[]).map((u) => (u.id === "u1" ? { ...u, title: "Lead" } : u));
      p.role().change({ value: "r2" });
      await p.settle();
      expect(p.held("u1")).toBe(TOO_LONG);
      expect(p.title().shown()).toBe(TOO_LONG);
      p.restore("Title for alice").click();
      expect(p.title().shown()).toBe("Lead");
      h.log = [];
      p.title().blur();
      await p.settle();
      expect(h.log).toEqual([]);
      p.m.unmount();
      page = null;
    }
  });

  it("a held text typed back to a title a landing brought is released, and nothing is sent", async () => {
    const p = await holding();
    h.users = (h.users as User[]).map((u) => (u.id === "u1" ? { ...u, title: "Lead" } : u));
    p.role().change({ value: "r2" });
    await p.settle();
    h.log = [];
    p.title().focus();
    p.title().type("Lead");
    p.title().blur();
    await p.settle();
    expect(h.log).toEqual([]);
    expect(p.held("u1")).toBeUndefined();
    expect(p.title().shown()).toBe("Lead");
  });

  it("the stored title is the one the page holds NOW: with the cursor still in a held box, the OLD title typed after a landing is a change, and is saved", async () => {
    const p = await holding();
    p.title().focus();
    h.users = (h.users as User[]).map((u) => (u.id === "u1" ? { ...u, title: "Lead" } : u));
    p.role().change({ value: "r2" });
    await p.settle();
    h.log = [];
    p.title().type("QA");
    p.title().blur();
    await p.settle();
    expect(p.puts()).toEqual(['PUT /api/admin/users/u1 {"title":"QA"}']);
    expect(p.held("u1")).toBeUndefined();
  });

  // A text held while an earlier save of the box is still out. The first refusal's put-back leaves
  // the text that save SENT under the held text (it is what the box would show while the save is
  // out). The cases below are what must be true once that save settles (the fix round's Important
  // 1: before it, a refused save left its text under the hold, so Restore showed it, unmarked, and
  // the next leave sent it).
  /** `Lead` sent by Enter and still out, then a too-long text held over it. */
  async function heldOverASaveThatIsOut() {
    const p = await selected();
    const put = deferred();
    h.put = () => put.promise;
    p.title().focus();
    p.title().type("Lead");
    p.title().key("Enter");
    p.title().type(TOO_LONG);
    p.title().key("Enter");
    expect(p.held("u1")).toBe(TOO_LONG);
    expect(p.puts()).toEqual(['PUT /api/admin/users/u1 {"title":"Lead"}']);
    return { p, put };
  }
  const refused = () => new ApiError("The user could not be saved", 500);

  it("held while an earlier save is out, that save refused: Restore shows the STORED title, and leaving the box then sends nothing", async () => {
    const { p, put } = await heldOverASaveThatIsOut();
    put.reject(refused());
    await p.settle();
    // The held text and its mark stand, and the card says why the earlier save did not land.
    expect(p.marks()).toEqual(["Title for alice not saved"]);
    expect(p.panelMessages()).toEqual(["The user could not be saved"]);
    p.restore("Title for alice").click();
    expect(p.title().shown()).toBe("QA");
    expect(p.marks()).toEqual([]);
    h.put = null;
    p.title().blur();
    await p.settle();
    p.title().focus();
    p.title().blur();
    await p.settle();
    expect(p.puts()).toEqual(['PUT /api/admin/users/u1 {"title":"Lead"}']);
    expect(p.title().shown()).toBe("QA");
    expect(unsavedLabels()).toEqual([]);
  });

  it("held while an earlier save is out, that save refused: the stored title typed back is released, stays in the box, and nothing is sent then or after", async () => {
    const { p, put } = await heldOverASaveThatIsOut();
    put.reject(refused());
    await p.settle();
    h.put = null;
    p.title().type("QA");
    p.title().blur();
    await p.settle();
    expect(p.held("u1")).toBeUndefined();
    expect(p.title().shown()).toBe("QA");
    expect(p.marks()).toEqual([]);
    p.title().focus();
    p.title().blur();
    await p.settle();
    expect(p.puts()).toEqual(['PUT /api/admin/users/u1 {"title":"Lead"}']);
    expect(p.title().shown()).toBe("QA");
  });

  it("held while an earlier save is out, that save LANDS: Restore shows the title it stored, and leaving the box then sends nothing", async () => {
    const { p, put } = await heldOverASaveThatIsOut();
    h.users = (h.users as User[]).map((u) => (u.id === "u1" ? { ...u, title: "Lead" } : u));
    put.resolve({ ok: true });
    await p.settle();
    expect(p.marks()).toEqual(["Title for alice not saved"]);
    p.restore("Title for alice").click();
    expect(p.title().shown()).toBe("Lead");
    h.put = null;
    p.title().blur();
    await p.settle();
    p.title().focus();
    p.title().blur();
    await p.settle();
    expect(p.puts()).toEqual(['PUT /api/admin/users/u1 {"title":"Lead"}']);
    expect(p.title().shown()).toBe("Lead");
  });

  it("while the save is still out, Restore shows the text it sent (the exception, as built); refused after that, with nothing held, the text stays and is sent again, as a refused Title always was", async () => {
    const { p, put } = await heldOverASaveThatIsOut();
    p.restore("Title for alice").click();
    expect(p.title().shown()).toBe("Lead");
    // The box is no longer held when the save is refused: its text stays, as a refused Title's
    // always did, and leaving the box sends it again.
    put.reject(refused());
    await p.settle();
    expect(p.title().shown()).toBe("Lead");
    h.put = null;
    p.title().blur();
    await p.settle();
    expect(p.puts()).toEqual(['PUT /api/admin/users/u1 {"title":"Lead"}', 'PUT /api/admin/users/u1 {"title":"Lead"}']);
  });

  it("an OLDER save refused while a newer save of the box is out leaves the newer save's text under the held text", async () => {
    const p = await selected();
    const first = deferred(); const second = deferred();
    const answers = [first, second];
    h.put = () => answers.shift()!.promise;
    p.title().focus();
    p.title().type("Lead");
    p.title().key("Enter");
    p.title().type("Boss");
    p.title().key("Enter");
    p.title().type(TOO_LONG);
    p.title().key("Enter");
    expect(p.puts()).toHaveLength(2);
    first.reject(refused());
    await p.settle();
    // `Boss` is still on its way: it is what lies under the held text, not the stored `QA`.
    p.restore("Title for alice").click();
    expect(p.title().shown()).toBe("Boss");
    h.users = (h.users as User[]).map((u) => (u.id === "u1" ? { ...u, title: "Boss" } : u));
    second.resolve({ ok: true });
    await p.settle();
    p.title().blur();
    await p.settle();
    expect(p.title().shown()).toBe("Boss");
    expect(p.puts()).toHaveLength(2);
  });

  it("a landing that no longer lists the user drops its entry, with no question", async () => {
    const p = await holding();
    h.put = async () => { h.users = (h.users as User[]).filter((u) => u.id !== "u1"); return { ok: true }; };
    p.role().change({ value: "r2" });
    await p.settle();
    expect(p.question()).toBeNull();
    expect(p.store().get().size).toBe(0);
    expect(p.marks()).toEqual([]);
    expect(unsavedLabels()).toEqual([]);
  });

  it("a landing that lists every user drops nothing: the same overlay, not a copy", async () => {
    const p = await holding();
    const before = p.store().get();
    p.role().change({ value: "r2" });
    await p.settle();
    expect(p.store().get()).toBe(before);
  });
});

// The owner's answer 5 of 2026-11-29 (PR 7c's last review, Minor 2). A user's PUTs are not queued,
// so two saves of one box can answer out of order. Before this the cell corrected what lies under
// a held text only when the box's NEWEST save settled: with `Lead` and `Boss` both out and a text
// held, `Boss` refused first (the draft took the stored value), then `Lead` LANDED with the read
// after it failing, nothing took `Lead` as the draft. Restore then showed the old value, unmarked,
// over a record noted `Lead`, and the next leave sent the old value over the stored `Lead`. Now,
// whichever save answers last and whether or not the read after it lands, what lies under a held
// box is the value the server now stores. Both boxes share the cell, so each case runs on both.
describe.each([
  { what: "Title", field: "title", stored: "QA", older: "Lead", newer: "Boss", tooLong: TOO_LONG },
  { what: "Display name", field: "displayName", stored: "Alice Lee", older: "Al Lee", newer: "Bo Lee", tooLong: "n".repeat(USER_DISPLAY_NAME.max + 1) },
] as const)("two saves of a held $what that answer out of order", ({ what, field, stored, older, newer, tooLong }) => {
  const refused = () => new ApiError("The user could not be saved", 500);
  const offline = async () => { throw new ApiError("The list could not be read", 500); };
  const put = (text: string) => `PUT /api/admin/users/u1 ${JSON.stringify({ [field]: text })}`;
  /** `older` then `newer` sent by Enter and both still out, then a too-long text held over them. */
  async function heldOverTwoSavesOut() {
    const p = await selected();
    const first = deferred(); const second = deferred();
    const answers = [first, second];
    h.put = () => answers.shift()!.promise;
    const box = () => (field === "title" ? p.title() : p.displayName());
    box().focus();
    box().type(older);
    box().key("Enter");
    box().type(newer);
    box().key("Enter");
    box().type(tooLong);
    box().key("Enter");
    expect(p.puts()).toEqual([put(older), put(newer)]);
    expect(p.store().get().size).toBe(1);
    /** The server takes `text`, answers its save, and the read after it lands or fails. */
    const lands = async (save: typeof first, text: string, read: "lands" | "fails") => {
      h.users = (h.users as User[]).map((u) => (u.id === "u1" ? { ...u, [field]: text } : u));
      h.get = read === "fails" ? offline : null;
      save.resolve({ ok: true });
      await p.settle();
      h.get = null;
    };
    const isRefused = async (save: typeof first) => { save.reject(refused()); await p.settle(); };
    /** Restore, then the box left twice: what it shows, and that nothing more was sent. */
    const restoredShows = async (text: string) => {
      expect(p.marks()).toEqual([`${what} for alice not saved`]);
      p.restore(`${what} for alice`).click();
      expect(box().shown()).toBe(text);
      expect(p.marks()).toEqual([]);
      h.put = null;
      box().blur();
      await p.settle();
      box().focus();
      box().blur();
      await p.settle();
      expect(p.puts()).toEqual([put(older), put(newer)]);
      expect(box().shown()).toBe(text);
      expect(unsavedLabels()).toEqual([]);
    };
    return { p, box, first, second, lands, isRefused, restoredShows };
  }

  it.each(["fails", "lands"] as const)("the NEWER refused first, then the older LANDS and the read after it %s: Restore shows the value it stored, and leaving the box sends nothing", async (read) => {
    const t = await heldOverTwoSavesOut();
    await t.isRefused(t.second);
    await t.lands(t.first, older, read);
    await t.restoredShows(older);
  });

  it("the same, and the stored value typed back in place of Restore: released, it stays in the box, and nothing is sent then or after", async () => {
    const t = await heldOverTwoSavesOut();
    await t.isRefused(t.second);
    await t.lands(t.first, older, "fails");
    h.put = null;
    t.box().type(older);
    t.box().blur();
    await t.p.settle();
    expect(t.p.store().get().size).toBe(0);
    expect(t.box().shown()).toBe(older);
    expect(t.p.marks()).toEqual([]);
    t.box().focus();
    t.box().blur();
    await t.p.settle();
    expect(t.p.puts()).toEqual([put(older), put(newer)]);
    expect(t.box().shown()).toBe(older);
  });

  // The focus record's own older-save branch is what leaves it on the stored value in the case
  // above. A tab-through between the two answers notes the record again, with a newer stamp than
  // the older save's, so that branch no longer runs when the older save lands: the record is then
  // right only because the hold's steps note the stored value again (by Restore, before a commit).
  it("the same with the held box left and entered again between the two answers: Restore still shows the value the older stored, and leaving sends nothing", async () => {
    const t = await heldOverTwoSavesOut();
    await t.isRefused(t.second);
    t.box().blur();
    t.box().focus();
    t.box().blur();
    await t.p.settle();
    expect(t.p.puts()).toEqual([put(older), put(newer)]);
    await t.lands(t.first, older, "fails");
    await t.restoredShows(older);
  });

  it("the same again, and the stored value typed back after the tab-through: released, and nothing is sent then or after", async () => {
    const t = await heldOverTwoSavesOut();
    await t.isRefused(t.second);
    t.box().blur();
    await t.lands(t.first, older, "fails");
    h.put = null;
    t.box().focus();
    t.box().type(older);
    t.box().blur();
    await t.p.settle();
    expect(t.p.store().get().size).toBe(0);
    expect(t.box().shown()).toBe(older);
    t.box().focus();
    t.box().blur();
    await t.p.settle();
    expect(t.p.puts()).toEqual([put(older), put(newer)]);
  });

  it.each(["fails", "lands"] as const)("the older LANDS first (the read after it %s), then the newer is refused: Restore shows the value the older stored", async (read) => {
    const t = await heldOverTwoSavesOut();
    await t.lands(t.first, older, read);
    // The newer save is still out: its text is what lies under the held text until it settles.
    expect(t.p.marks()).toEqual([`${what} for alice not saved`]);
    await t.isRefused(t.second);
    await t.restoredShows(older);
  });

  it("both refused, the newer first: Restore shows the value stored before either", async () => {
    const t = await heldOverTwoSavesOut();
    await t.isRefused(t.second);
    await t.isRefused(t.first);
    await t.restoredShows(stored);
  });

  it("both refused, the older first: the same", async () => {
    const t = await heldOverTwoSavesOut();
    await t.isRefused(t.first);
    await t.isRefused(t.second);
    await t.restoredShows(stored);
  });

  it.each(["fails", "lands"] as const)("the newer LANDS first and the older is refused after it (the read %s): Restore shows the value the newer stored", async (read) => {
    const t = await heldOverTwoSavesOut();
    await t.lands(t.second, newer, read);
    await t.isRefused(t.first);
    await t.restoredShows(newer);
  });

  it("the older refused while the newer is still out leaves the newer save's text under the held text, as before", async () => {
    const t = await heldOverTwoSavesOut();
    await t.isRefused(t.first);
    t.p.restore(`${what} for alice`).click();
    expect(t.box().shown()).toBe(newer);
    await t.lands(t.second, newer, "lands");
    t.box().blur();
    await t.p.settle();
    expect(t.box().shown()).toBe(newer);
    expect(t.p.puts()).toEqual([put(older), put(newer)]);
  });

  it("with nothing held, a save that answers out of order is as it was: the refused newer text stays in the box and is sent again when the box is left", async () => {
    const p = await selected();
    const first = deferred(); const second = deferred();
    const answers = [first, second];
    h.put = () => answers.shift()!.promise;
    const box = () => (field === "title" ? p.title() : p.displayName());
    box().focus(); box().type(older); box().key("Enter"); box().type(newer); box().key("Enter");
    second.reject(refused());
    await p.settle();
    h.users = (h.users as User[]).map((u) => (u.id === "u1" ? { ...u, [field]: older } : u));
    h.get = offline;
    first.resolve({ ok: true });
    await p.settle();
    h.get = null; h.put = null;
    expect(box().shown()).toBe(newer);
    expect(p.store().get().size).toBe(0);
    box().blur();
    await p.settle();
    expect(p.puts()).toEqual([put(older), put(newer), put(newer)]);
  });
});

describe("picking another user while the Title is held asks first (ruling 13)", () => {
  /** A held Title, and the operator back on the list, where the rows are. */
  async function onTheList() {
    const p = await holding();
    p.tabButton("User list").click();
    h.log = [];
    return p;
  }

  it("asks in the owner's words, naming the box, and changes nothing until it is answered", async () => {
    const p = await onTheList();
    void p.pick("bob").click();
    expect(p.question()).toEqual(QUESTION);
    expect(p.current()).toEqual(["alice"]);
    expect(p.shownTab()).toBe("User list");
    expect(p.held("u1")).toBe(TOO_LONG);
  });

  it("Cancel changes nothing: no user picked, no tab opened, the text still held, nothing sent", async () => {
    const p = await onTheList();
    const before = p.store().get();
    void p.pick("bob").click();
    p.answer(false);
    await p.settle();
    expect(p.current()).toEqual(["alice"]);
    expect(p.heading()).toEqual(["alice — Alice Lee"]);
    expect(p.shownTab()).toBe("User list");
    expect(p.store().get()).toBe(before);
    expect(p.title().shown()).toBe(TOO_LONG);
    expect(p.marks()).toEqual(["Title for alice not saved"]);
    expect(h.log).toEqual([]);
  });

  it("agreed: the left user's text is dropped, then the other is picked and their card opened", async () => {
    const p = await onTheList();
    void p.pick("bob").click();
    p.answer(true);
    // The drop is the handler's own, at once: the answer has landed, and nothing has rendered and
    // no effect has run since (this mount renders only when a case asks it to).
    await tick();
    expect(p.store().get().size).toBe(0);
    expect(p.current()).toEqual(["alice"]);
    await p.settle();
    expect(p.current()).toEqual(["bob"]);
    expect(p.heading()).toEqual(["bob — Bob Ray"]);
    expect(p.shownTab()).toBe("Selected user");
    expect(p.title("bob").shown()).toBe("Shipping");
    expect(p.marks()).toEqual([]);
    expect(unsavedLabels()).toEqual([]);
    expect(h.log).toEqual([]);
    // Back on the first one, the box shows what is stored: the text was discarded, as agreed.
    void p.pick("alice").click();
    await p.settle();
    expect(p.question()).toBeNull();
    expect(p.title().shown()).toBe("QA");
  });

  it("the store is read at the click: a text held in the same tick is asked about, with nothing registered yet", async () => {
    const p = await selected();
    p.title().focus();
    p.title().type(TOO_LONG);
    // The blur and the click with no render between them: the mark has not been drawn, so the
    // unsaved registry has not heard of the box.
    p.title().raw.blur();
    void p.pick("bob").raw.click();
    expect(unsavedLabels()).toEqual([]);
    expect(p.question()).toEqual(QUESTION);
    p.answer(false);
    await p.settle();
    expect(p.current()).toEqual(["alice"]);
  });

  it("picking the user already shown does not ask, keeps the text, and opens their card again", async () => {
    const p = await onTheList();
    const before = p.store().get();
    void p.pick("alice").click();
    expect(p.question()).toBeNull();
    expect(p.shownTab()).toBe("Selected user");
    expect(p.store().get()).toBe(before);
    expect(p.title().shown()).toBe(TOO_LONG);
  });

  it("with nothing held there is no question, and the other user is picked in the click", async () => {
    const p = await selected();
    p.tabButton("User list").click();
    // No await between the click and the read: the pick is synchronous.
    void p.pick("bob").click();
    expect(p.question()).toBeNull();
    expect(p.current()).toEqual(["bob"]);
    expect(p.shownTab()).toBe("Selected user");
  });

  it("a Title the server refused, kept in the box with no mark, is not asked about: it goes with the pick, as before", async () => {
    const p = await selected();
    h.put = async () => { throw new ApiError("The user could not be saved", 500); };
    p.title().focus();
    p.title().type("Lead");
    p.title().blur();
    await p.settle();
    void p.pick("bob").click();
    expect(p.question()).toBeNull();
    expect(p.current()).toEqual(["bob"]);
    void p.pick("alice").click();
    expect(p.title().shown()).toBe("QA");
  });

  it("a page that is gone under the question does nothing on a yes", async () => {
    const p = await onTheList();
    const store = p.store();
    void p.pick("bob").click();
    const modal = currentModal()!;
    p.m.unmount();
    page = null;
    answerModal(modal.id, true);
    await tick();
    expect(store.get().get(userTitleKey("u1"))).toBe(TOO_LONG);
  });
});

describe("the effect the ask rests on, and where its ref is read (source pins)", () => {
  it("mounted is true from the mount and false from the unmount, and is read after the question's answer alone", () => {
    const mountedRef = refUses("app/admin/users/page.tsx", "mounted");
    expect(mountedRef.declared).toEqual(["useRef(false)"]);
    expect(mountedRef.effects).toEqual([MOUNTED_EFFECT]);
    expect(mountedRef.writes).toBe(2);
    expect(mountedRef.reads).toEqual([{ in: "openUser", afterItsAnswer: true }]);
  });
});
