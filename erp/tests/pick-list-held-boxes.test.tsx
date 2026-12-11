// Ruling 17, PR 7c, Task 1 (WORDING-TABLE.md rows T-129 to T-131; plan.md, "PR 7c tasks"): the Pick
// lists page's saved rows KEEP a text that is too long. A row's first box (Name, Account number or
// Code), GL accounts' Description and the three lists' Text send nothing for such a text, keep it
// in the box marked Not saved, and say the box's sentence under it. A row that holds a text takes
// it with it when it is deleted or a reload no longer lists it; choosing another list, hiding
// inactive rows and marking a row inactive ask first when they would stop drawing a held box.
//
// WHAT RUNS HERE IS THE PAGE ITSELF. `src/app/admin/reference/page.tsx` is rendered whole, over the
// real `ReferenceTable`, the real `InlineTextBox` and `useInlineBox`, the real hold
// (src/lib/held-boxes.ts over src/lib/held-texts.ts), the real `askDiscardNamed`, the real modal
// queue (src/lib/modal.ts), which a case answers as the dialog would, and the real unsaved
// registry. Only the network is a stand-in: `api` logs each request and answers what the case set.
//
// vitest runs in node with no DOM, so a render is `renderToStaticMarkup` and nothing is clicked.
// The seams, each on the precedent of tests/reference-table-inline-edit.test.tsx:
//
// - `useState`: the states a case must hand in or read back are answered from the case's own mount
//   (`M`), with setters that apply at once: the page's list, the table's rows, its Show inactive
//   flag, its page line and row message, its discount texts, and, inside one inline box, the box's
//   typed text and its landed save. Every other state is React's own.
// - `useRef` and `useEffect`, for the page's and the table's own bodies alone (not their
//   children's): a static render keeps no ref from one render to the next and runs no effect, so
//   here a mount keeps each body ref by its place, and after every render the body effects are run
//   as React runs them (the first time, when a dependency changed, or every time for one with no
//   dependency list; their cleanups on a change and on `unmount`). One kind of effect is left out:
//   one keyed on a callback, which is the table's read on mount (rows come through the state seam
//   here). So `mounted` and `rowsNow`, the refs an ask reads after its answer, are set by the
//   page's and the table's OWN effects and by nothing in this file: take either effect out of the
//   source and the cases that agree to an ask go red. The last describe pins the same from the
//   parsed source.
// - Wrappers round the real table and the real box record the element each returned, so a case
//   reads a box's handlers and what it was drawn with, and the Show inactive box, a row's Active
//   box, its delete button and the list buttons out of the tree. The real components render.
//
// - A held box's registration as unsaved work is its mark's effect (`useUnsavedSection` inside
//   `HeldMark`), a child's, so it is not run after a render: the registry hears of a held box an
//   effect later, and the cases that read the hold's store at a click rest on that. `heard()` runs
//   the registrations of the last render, the marks' own, when a case wants the registry caught up.
//
// - An inline box's own effects (the hook's) are recorded while that box renders and run when a
//   case takes the box (`box(label)`), as after the commit that drew it; `goes()` runs their
//   cleanups, which is the box leaving the screen. So the hook's own cleanup says the box is gone.
//
// What it does not prove. No browser runs: the mark and Restore themselves are
// tests/held-mark.test.tsx. An inline box's own refs (`pending`, `hasCursor`, `later`) live for
// one render, as in the suite above, so a sequence on one box is run on one render's handlers. The
// server's limits read the same constants (src/server/reference.ts; tests/reference-tables.test.ts).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import ReferencePage from "@/app/admin/reference/page";
import { HeldLine } from "@/components/HeldMark";
import { InlineDecimalBox } from "@/components/InlineDecimalBox";
import { InlinePairBox } from "@/components/InlinePairBox";
import { SavedMark } from "@/components/SavedMark";
import { ApiError } from "@/lib/fetcher";
import { heldSentenceId, makeHeldStore, type HeldStore } from "@/lib/held-boxes";
import { NONE_HELD, heldKey } from "@/lib/held-texts";
import { _resetModalsForTests, answerModal, currentModal } from "@/lib/modal";
import {
  CHOOSE_ANOTHER_LIST, HIDE_INACTIVE_ROWS, heldPickListBoxes, markRowInactiveQuestion, namedOnce, ofSurvivingPickListRows,
  pickListBoxLabel, pickListHeld, pickListKey, pickListRowHeld, pickListTexts,
} from "@/lib/pick-list-holds";
import {
  GL_ACCOUNT_DESCRIPTION, REFERENCE_EXTRA_FIELDS, REFERENCE_KINDS, REFERENCE_LABELS, REFERENCE_NAME_MAX, REFERENCE_TEXT,
  type ReferenceKind,
} from "@/lib/reference-constants";
import { unsavedLabels } from "@/lib/unsaved-guard";
import { all } from "./helpers/source-lift";
import { declared, jsxTags, mentions } from "./helpers/jsx-source";

type Row = { id: string; name: string; active: boolean } & Record<string, unknown>;
type Effect = { fn: () => unknown; deps: readonly unknown[] | undefined };
type Ran = { deps: readonly unknown[] | undefined; cleanup: (() => void) | undefined } | undefined;
type RowMessage = { rowId: string; message: string } | null;
/** One mount of the page: the states a case hands in and reads back, and what a render left. */
type Mount = {
  linked: string | null;
  kind: string | undefined; kindSets: string[];
  rows: Row[]; showInactive: boolean; showInactiveSets: boolean[];
  error: string | null; rowMessage: RowMessage; rowMessages: RowMessage[];
  pair: Record<string, unknown>;
  text: Record<string, string | null>; textWrites: [string, string | null][];
  landed: Record<string, string | null>;
  store: HeldStore;
  // One render's counters, and what it left.
  falses: number; nulls: number; objects: number; box: string | null; boxNulls: number;
  refs: { current: unknown }[]; refIndex: number; pageRefs: number;
  effects: Effect[]; ran: Ran[]; pageEffects: number; tableKind: string | undefined;
  // The children's registrations with the unsaved registry in this render, and the ones run.
  marks: Effect[]; marksRan: (() => void)[];
  // Each inline box's own effects in this render, by the box's label.
  boxEffects: Record<string, Effect[]>;
  tree: unknown; boxes: { props: Record<string, unknown>; element: unknown }[];
  changed: boolean;
};

const h = vi.hoisted(() => ({
  mount: null as unknown,
  phase: "off" as "off" | "bodies" | "children",
  log: [] as string[],
  put: (async () => ({ ok: true })) as () => Promise<unknown>,
  del: (async () => ({ ok: true })) as () => Promise<unknown>,
  get: null as null | (() => Promise<unknown>),
  registering: 0,
}));
const M = () => h.mount as Mount;

vi.mock("react", async (original) => {
  const real = await original<typeof import("react")>();
  const applied = <T,>(next: unknown, before: T): T => (typeof next === "function" ? (next as (b: T) => T)(before) : next as T);
  return {
    ...real,
    useState: (initial: unknown) => {
      const state = real.useState(initial);
      const m = h.mount as Mount | null;
      if (m === null) return state;
      // A setter that applies at once. A value that is the one held is no change, as in React.
      const set = <K extends keyof Mount>(key: K, also?: (value: Mount[K]) => void) => (next: unknown) => {
        const value = applied(next, m[key]);
        if (Object.is(value, m[key])) return;
        m[key] = value; m.changed = true; also?.(value);
      };
      if (h.phase === "bodies") {
        if (typeof initial === "function" && initial.name === "makeHeldStore") return [m.store, () => {}];
        if (typeof initial === "string") { m.kind ??= initial; return [m.kind, set("kind", (kind) => { m.kindSets.push(kind!); })]; }
        if (Array.isArray(initial)) return [m.rows, set("rows")];
        if (initial === false && ++m.falses === 1) return [m.showInactive, set("showInactive", (show) => { m.showInactiveSets.push(show); })];
        if (initial === null) {
          const nth = ++m.nulls;
          if (nth === 2) return [m.error, set("error")];
          if (nth === 5) return [m.rowMessage, set("rowMessage", (message) => { m.rowMessages.push(message); })];
        }
        if (initial !== null && typeof initial === "object" && !Array.isArray(initial) && ++m.objects === 2) return [m.pair, set("pair")];
      }
      if (h.phase === "children" && m.box !== null && initial === null) {
        const box = m.box; const nth = ++m.boxNulls;
        if (nth === 1) return [m.text[box] ?? null, (next: string | null) => { m.text[box] = next; m.textWrites.push([box, next]); }];
        if (nth === 2) return [m.landed[box] ?? null, (next: string | null) => { m.landed[box] = next; }];
      }
      return state;
    },
    useRef: (initial: unknown) => {
      const ref = real.useRef(initial);
      const m = h.mount as Mount | null;
      if (m === null || h.phase !== "bodies") return ref;
      const at = m.refIndex++;
      return (m.refs[at] ??= { current: initial });
    },
    useEffect: (fn: () => unknown, deps?: readonly unknown[]) => {
      real.useEffect(fn as () => void, deps);
      const m = h.mount as Mount | null;
      if (m === null) return;
      if (h.phase === "bodies") m.effects.push({ fn, deps });
      else if (h.phase === "children" && h.registering > 0) m.marks.push({ fn, deps });
      else if (h.phase === "children" && m.box !== null) (m.boxEffects[m.box] ??= []).push({ fn, deps });
    },
  };
});
vi.mock("next/navigation", async (importOriginal) => ({
  ...await importOriginal<typeof import("next/navigation")>(),
  usePathname: () => "/admin/reference",
  useSearchParams: () => ({ get: (name: string) => (name === "kind" ? (h.mount as Mount | null)?.linked ?? null : null) }),
}));
vi.mock("@/lib/draft-session", () => ({ peekBrowserDraftSession: () => null, getBrowserDraftSession: () => null }));
vi.mock("@/lib/use-recoverable-draft", () => ({ useBrowserDraftStore: () => ({ summary: { count: 0 } }), useDraftStoreAnswer: () => false }));
// The real registration, marked while it runs so its effect can be told from a child's others.
vi.mock("@/lib/use-unsaved-section", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-unsaved-section")>();
  return { ...real, useUnsavedSection: (...args: Parameters<typeof real.useUnsavedSection>) => {
    h.registering += 1;
    try { real.useUnsavedSection(...args); } finally { h.registering -= 1; }
  } };
});
vi.mock("@/lib/use-permissions", () => ({
  usePermissions: () => ({ permissions: ["admin.view", "admin.create", "admin.edit", "admin.delete"], error: null }),
}));
vi.mock("@/lib/fetcher", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/fetcher")>(),
  api: async (path: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    h.log.push(`${method} ${path}${typeof init?.body === "string" ? ` ${init.body}` : ""}`);
    if (method === "PUT") return h.put();
    if (method === "DELETE") return h.del();
    return h.get ? h.get() : (h.mount as Mount).rows;
  },
}));
vi.mock("@/components/HistoryPanel", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/components/HistoryPanel")>(),
  invalidateHistory: () => {},
}));
// The real table and the real box render. Each wrapper records what it was handed and returned; the
// table's also marks where the two bodies end, and a list that changed is another mount of the table.
vi.mock("@/components/ReferenceTable", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/components/ReferenceTable")>();
  return { ...real, ReferenceTable: (props: Parameters<typeof real.ReferenceTable>[0]) => {
    const m = h.mount as Mount | null;
    if (m === null) return real.ReferenceTable(props);
    m.pageRefs = m.refIndex; m.pageEffects = m.effects.length;
    if (m.tableKind !== undefined && m.tableKind !== props.kind) {
      for (const ran of m.ran.splice(m.pageEffects)) ran?.cleanup?.();
      m.refs.length = m.pageRefs;
    }
    m.tableKind = props.kind;
    const element = real.ReferenceTable(props);
    m.tree = element;
    h.phase = "children";
    return element;
  } };
});
vi.mock("@/components/InlineTextBox", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/components/InlineTextBox")>();
  return { ...real, InlineTextBox: (props: Parameters<typeof real.InlineTextBox>[0]) => {
    const m = h.mount as Mount | null;
    if (m === null) return real.InlineTextBox(props);
    m.box = props.label; m.boxNulls = 0;
    const element = real.InlineTextBox(props);
    m.box = null;
    m.boxes.push({ props: props as unknown as Record<string, unknown>, element });
    return element;
  } };
});

afterEach(() => {
  if (h.mount !== null) unmount();
  h.mount = null; h.phase = "off"; h.log = [];
  h.put = async () => ({ ok: true }); h.del = async () => ({ ok: true }); h.get = null;
  _resetModalsForTests();
  expect(unsavedLabels()).toEqual([]);
});

/** One turn of the event loop: every promise a handler was waiting on has been answered. */
const settle = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

type TreeNode = { type?: unknown; key?: string | null; props?: Record<string, unknown> & { children?: unknown } };
/** Every element of the tree that passes `test`, in the order the page draws them. */
function findNodes(node: unknown, test: (element: TreeNode) => boolean): TreeNode[] {
  if (Array.isArray(node)) return node.flatMap((child) => findNodes(child, test));
  if (typeof node !== "object" || node === null) return [];
  const element = node as TreeNode;
  return [...(test(element) ? [element] : []), ...findNodes(element.props?.children, test)];
}
const call = (node: TreeNode, handler: string, event: unknown): unknown =>
  (node.props![handler] as ((event: unknown) => unknown) | undefined)?.(event);

function mount(kind: ReferenceKind, rows: Row[], over: Partial<Pick<Mount, "showInactive" | "pair">> = {}) {
  h.mount = {
    linked: kind, kind: undefined, kindSets: [], rows, showInactive: false, showInactiveSets: [],
    error: null, rowMessage: null, rowMessages: [], pair: {}, text: {}, textWrites: [], landed: {},
    store: makeHeldStore(),
    falses: 0, nulls: 0, objects: 0, box: null, boxNulls: 0, refs: [], refIndex: 0, pageRefs: 0,
    effects: [], ran: [], pageEffects: 0, tableKind: undefined, marks: [], marksRan: [], boxEffects: {}, tree: null, boxes: [], changed: false,
    ...over,
  } satisfies Mount;
  const page = render();
  // What the mount itself read (a list with a link column reads that column's options) is not a
  // case's subject: the log starts empty.
  h.log = [];
  return page;
}
/** The page with Show inactive ticked as an operator ticks it: through the box's own handler, so
 *  the table's own record of the setting is the handler's, and the read it starts has landed. */
async function mountShowingInactive(kind: ReferenceKind, rows: Row[]) {
  mount(kind, rows).showInactive.set(true);
  await settle();
  h.log = []; M().showInactiveSets = [];
  return render();
}
/** Runs this render's body effects as React would after it committed. */
function commitEffects(m: Mount) {
  m.effects.forEach((effect, at) => {
    // The table's read on mount is keyed on its `load` callback, which a static render builds anew
    // every time: rows come through the state seam instead.
    if (effect.deps?.some((dep) => typeof dep === "function")) return;
    const before = m.ran[at];
    const same = before !== undefined && effect.deps !== undefined && before.deps !== undefined
      && effect.deps.length === before.deps.length && effect.deps.every((dep, i) => Object.is(dep, before.deps![i]));
    if (same) return;
    before?.cleanup?.();
    const cleanup = effect.fn();
    m.ran[at] = { deps: effect.deps, cleanup: typeof cleanup === "function" ? cleanup as () => void : undefined };
  });
}
/** The page leaves the screen: every effect's cleanup runs. */
function unmount() {
  const m = M();
  for (const cleanup of m.marksRan.splice(0)) cleanup();
  for (const ran of m.ran.splice(0)) ran?.cleanup?.();
}
/** The marks' effects of the last render have run: the unsaved registry has heard of every box
 *  that render drew as held, and has let go of every one it did not. */
function heard() {
  const m = M();
  for (const cleanup of m.marksRan.splice(0)) cleanup();
  for (const mark of m.marks) {
    const cleanup = mark.fn();
    if (typeof cleanup === "function") m.marksRan.push(cleanup as () => void);
  }
}
/** Renders the page as it stands, runs its effects, and renders again while an effect set a state. */
function render() {
  const m = M();
  let html = "";
  for (let pass = 0; pass < 5; pass++) {
    m.refIndex = 0; m.effects = []; m.marks = []; m.boxEffects = {}; m.falses = 0; m.nulls = 0; m.objects = 0; m.boxes = []; m.tree = null; m.changed = false;
    h.phase = "bodies";
    try { html = renderToStaticMarkup(<ReferencePage />); } finally { h.phase = "off"; }
    commitEffects(m);
    if (!m.changed) break;
  }
  return drawn(m, html);
}

type Host = TreeNode;
/** What one render drew, and its handlers. */
function drawn(m: Mount, html: string) {
  const tree = m.tree;
  /** An inline text box by its accessible name. */
  const box = (label: string) => {
    const found = m.boxes.filter((b) => b.props.label === label);
    expect(found.map((b) => b.props.label), label).toHaveLength(1);
    const hosts = findNodes(found[0].element, (n) => n.type === "input" || n.type === "textarea");
    expect(hosts, `${label}: one input or textarea`).toHaveLength(1);
    const host: Host = hosts[0];
    const line = findNodes(found[0].element, (n) => n.type === HeldLine).map((n) => n.props as {
      id: string; label: string; boxName: string; sentence: string | null; onRestore: () => void;
    })[0] ?? null;
    const saved = findNodes(found[0].element, (n) => n.type === SavedMark).map((n) => n.props as { show: boolean })[0];
    // The box is on screen: its own effects have run, as after the commit that drew it. They are
    // the hook's, recorded while this box rendered, and `goes()` runs their cleanups, as React does
    // when the box leaves the screen. Nothing of the hook's is set by hand.
    const cleanups = (m.boxEffects[label] ?? []).map((effect) => effect.fn());
    return {
      goes: () => { for (const cleanup of cleanups) if (typeof cleanup === "function") (cleanup as () => void)(); },
      props: found[0].props, host, line,
      tag: host.type as string,
      shows: host.props!.value as string,
      invalid: host.props!["aria-invalid"], describedBy: host.props!["aria-describedby"],
      saved: saved.show,
      focus: () => { call(host, "onFocus", {}); },
      type: (value: string) => { call(host, "onChange", { target: { value } }); },
      leave: (value: string) => { call(host, "onBlur", { target: { value } }); },
      press: (key: string, value: string) => { call(host, "onKeyDown", { key, currentTarget: { value } }); },
      takesEnter: host.props!.onKeyDown !== undefined,
      restore: () => { line!.onRestore(); },
    };
  };
  const rowOf = (rowId: string) => {
    const rows = findNodes(tree, (n) => n.type === "tr" && n.key === rowId);
    expect(rows, `the row ${rowId}`).toHaveLength(1);
    return rows[0];
  };
  const checkboxes = (node: unknown) => findNodes(node, (n) => n.type === "input" && n.props?.type === "checkbox");
  const label = findNodes(tree, (n) => n.type === "label" && Array.isArray(n.props?.children) && n.props.children.includes("Show inactive"));
  expect(label).toHaveLength(1);
  const toggle = checkboxes(label[0])[0];
  return {
    html, box,
    labels: () => m.boxes.map((b) => b.props.label as string),
    /** The Show inactive box. */
    showInactive: { checked: toggle.props!.checked as boolean, set: (checked: boolean) => { call(toggle, "onChange", { target: { checked } }); } },
    /** A row's Active box: the last checkbox of its row. */
    active: (rowId: string) => {
      const node = checkboxes(rowOf(rowId)).at(-1)!;
      return { checked: node.props!.checked as boolean, toggle: () => call(node, "onChange", {}) as Promise<void> };
    },
    remove: (rowId: string) => call(findNodes(rowOf(rowId), (n) => n.type === "button" && n.props?.children === "Delete")[0], "onClick", {}) as Promise<void>,
    /** A list's button in the selector. */
    list: (kind: ReferenceKind) => {
      const found = findNodes(tree, (n) => n.type === "button" && n.props?.children === REFERENCE_LABELS[kind].plural);
      expect(found, `the ${kind} button`).toHaveLength(1);
      return { current: found[0].props!["aria-current"], click: () => { call(found[0], "onClick", {}); } };
    },
    rowIds: () => findNodes(tree, (n) => n.type === "tr" && typeof n.key === "string").map((n) => n.key),
  };
}
type Question = { id: number; title: string; body: string; confirm: string; danger: boolean };
const question = () => currentModal() as Question | null;
/** Answers the open question as the dialog would. */
async function answer(agree: boolean) {
  const open = currentModal();
  expect(open, "a question is open").not.toBeNull();
  answerModal(open!.id, agree);
  await settle();
}
const puts = () => h.log.filter((line) => line.startsWith("PUT "));
const sends = () => h.log.filter((line) => !line.startsWith("GET "));
const heldNow = () => Object.fromEntries(M().store.get());
const long = (n: number, with_ = "x") => with_.repeat(n);

const BASKETS: Row[] = [
  { id: "ct-1", name: "Steel Basket", active: true, tareEach: "42.5" },
  { id: "ct-2", name: "Wire Basket", active: true, tareEach: null },
  { id: "ct-3", name: "Old Crate", active: false, tareEach: null },
];
const ACCOUNTS: Row[] = [
  { id: "g-1", name: "4000", active: true, description: "Sales" },
  { id: "g-2", name: "4100", active: true, description: null },
];
const CODES: Row[] = [{ id: "ic-1", name: "Hardness", active: true, defaultScaleId: null }];
const SPECS: Row[] = [{ id: "s-1", name: "AMS 2750", active: true, text: "Two\nlines" }];
const TERMS: Row[] = [{ id: "t-1", name: "Net 30", active: true, netDays: 30, discountPercent: null, discountDays: null }];
const copy = (rows: Row[]) => rows.map((row) => ({ ...row }));

/** The five kinds of held box, each on a list that has it. */
const BOXES = [
  { what: "a row's Name", kind: "containerType", rows: BASKETS, id: "ct-1", field: "name", label: "Name for Steel Basket",
    max: 100, stored: "Steel Basket", sentence: "Steel Basket: Name must be at most 100 characters.", registers: "Steel Basket: Name" },
  { what: "a GL account's Account number", kind: "glAccount", rows: ACCOUNTS, id: "g-1", field: "name", label: "Account number for 4000",
    max: 100, stored: "4000", sentence: "4000: Account number must be at most 100 characters.", registers: "4000: Account number" },
  { what: "an inspection code's Code", kind: "inspectionCode", rows: CODES, id: "ic-1", field: "name", label: "Code for Hardness",
    max: 100, stored: "Hardness", sentence: "Hardness: Code must be at most 100 characters.", registers: "Hardness: Code" },
  { what: "a GL account's Description", kind: "glAccount", rows: ACCOUNTS, id: "g-1", field: "description", label: "Description for 4000",
    max: 200, stored: "Sales", sentence: "4000: Description must be at most 200 characters.", registers: "4000: Description" },
  { what: "a specification's Text", kind: "specification", rows: SPECS, id: "s-1", field: "text", label: "Text for AMS 2750",
    max: 4000, stored: "Two\nlines", sentence: "AMS 2750: Text must be at most 4,000 characters.", registers: "AMS 2750: Text" },
] as const satisfies readonly { kind: ReferenceKind; [key: string]: unknown }[];

describe("the leaf: which boxes are held, how each is keyed and named", () => {
  it("every list's first box, and each list's text column, by the box its schema reads", () => {
    const boxes = Object.fromEntries(REFERENCE_KINDS.map((kind) => [kind, pickListTexts(kind).map(({ field, box }) => [field, box.label, box.max, box.trim === true])]));
    const first = (label: string) => ["name", label, 100, true];
    expect(boxes).toEqual({
      glAccount: [first("Account number"), ["description", "Description", 200, false]],
      material: [first("Name")], inspectionScale: [first("Name")], inspectionCode: [first("Code")],
      containerType: [first("Name")], carrier: [first("Name")], terms: [first("Name")], paymentType: [first("Name")],
      commentSnippet: [first("Name"), ["text", "Text", 4000, false]],
      specification: [first("Name"), ["text", "Text", 4000, false]],
      endingStatement: [first("Name"), ["text", "Text", 4000, false]],
    });
    // Each limit is the constant the server's schema reads, never a figure of this leaf's.
    expect(pickListTexts("glAccount")[1].box).toBe(GL_ACCOUNT_DESCRIPTION);
    expect(pickListTexts("specification")[1].box).toBe(REFERENCE_TEXT);
    expect(pickListTexts("carrier")[0].box.max).toBe(REFERENCE_NAME_MAX);
    // A text column is held exactly where it is an editable text column with a box of its own.
    for (const kind of REFERENCE_KINDS) {
      expect(pickListTexts(kind).slice(1).map((t) => t.field))
        .toEqual(REFERENCE_EXTRA_FIELDS[kind].filter((f) => f.kind === "text" && f.editable && f.textBox).map((f) => f.key));
    }
  });

  it("a key is the list, the row and the field; a row's and a list's prefixes take no other row or list", () => {
    expect(pickListKey("glAccount", "g-1", "description")).toBe("glAccount:g-1:description");
    expect(pickListRowHeld("glAccount", "g-1")).toBe("glAccount:g-1:");
    expect(pickListHeld("glAccount")).toBe("glAccount:");
    expect(pickListKey("glAccount", "g-10", "name").startsWith(pickListRowHeld("glAccount", "g-1"))).toBe(false);
  });

  it("a box registers under its row's name and its label; the questions are the approved words", () => {
    expect(pickListBoxLabel("Steel Basket", pickListTexts("containerType")[0].box)).toBe("Steel Basket: Name");
    expect(CHOOSE_ANOTHER_LIST).toBe("Choose another list and discard them?");
    expect(HIDE_INACTIVE_ROWS).toBe("Hide inactive rows and discard them?");
    expect(markRowInactiveQuestion("Old Crate")).toBe("Mark Old Crate inactive and discard them?");
  });

  it("the held boxes of some rows, in the order drawn, each by its key and its registered name", () => {
    const held = new Map([
      [pickListKey("glAccount", "g-2", "name"), "a"], [pickListKey("glAccount", "g-1", "description"), "b"],
      [pickListKey("glAccount", "g-1", "name"), "c"], [pickListKey("specification", "g-1", "name"), "d"],
    ]);
    expect(heldPickListBoxes(held, "glAccount", ACCOUNTS)).toEqual([
      { key: "glAccount:g-1:name", label: "4000: Account number" },
      { key: "glAccount:g-1:description", label: "4000: Description" },
      { key: "glAccount:g-2:name", label: "4100: Account number" },
    ]);
    expect(heldPickListBoxes(held, "glAccount", [ACCOUNTS[1]])).toEqual([{ key: "glAccount:g-2:name", label: "4100: Account number" }]);
    expect(heldPickListBoxes(NONE_HELD, "glAccount", ACCOUNTS)).toEqual([]);
  });

  it("a landed list keeps the entries of the rows it holds, and every entry that is not this list's", () => {
    const keep = ofSurvivingPickListRows("glAccount", ["g-1"]);
    expect(["glAccount:g-1:name", "glAccount:g-1:description", "glAccount:g-2:name", "glAccount:g-10:name", "terms:g-2:name"].map(keep))
      .toEqual([true, true, false, false, true]);
  });

  it("each label is named once: the registry's that no held box has, then the held boxes' as drawn", () => {
    expect(namedOnce(["Terms"], [])).toEqual(["Terms"]);
    expect(namedOnce([], ["B: Name", "A: Name"])).toEqual(["B: Name", "A: Name"]);
    // The same answer whether or not the registry has heard of the held boxes yet.
    expect(namedOnce(["Terms"], ["B: Name", "A: Name"])).toEqual(["Terms", "B: Name", "A: Name"]);
    expect(namedOnce(["A: Name", "B: Name", "Terms"], ["B: Name", "A: Name"])).toEqual(["Terms", "B: Name", "A: Name"]);
  });
});

describe.each(BOXES)("$what keeps a text that is too long", ({ kind, rows, id, field, label, max, stored, sentence, registers }) => {
  const key = heldKey(kind, id, field);
  const tooLong = long(max + 1);

  it("is held: nothing is sent, the text stays in the box, and the sentence names the row", () => {
    const first = mount(kind, copy(rows)).box(label);
    expect(first.shows).toBe(stored);
    first.focus(); first.type(tooLong); first.leave(tooLong);
    expect(h.log).toEqual([]);
    expect(heldNow()).toEqual({ [key]: tooLong });
    // The box's own typed text is dropped: the overlay is the one place the text lives.
    expect(M().textWrites).toEqual([[label, tooLong], [label, null]]);
    expect(M().rowMessages).toEqual([]);

    const after = render().box(label);
    expect(after.shows).toBe(tooLong);
    expect(after.line).toMatchObject({ id: heldSentenceId(key), label: registers, boxName: label, sentence });
    expect(after.invalid).toBe(true);
    expect(after.describedBy).toBe(heldSentenceId(key));
    expect(after.saved).toBe(false);
    // The row the table holds still has the stored value.
    expect(M().rows.find((row) => row.id === id)![field]).toBe(stored);
  });

  it("a text of exactly the limit fits, and is saved as it always was", async () => {
    const box = mount(kind, copy(rows)).box(label);
    box.focus(); box.type(long(max)); box.leave(long(max));
    await settle();
    expect(puts()).toEqual([`PUT /api/admin/reference/${kind}/${id} ${JSON.stringify({ [field]: long(max) })}`]);
    expect(heldNow()).toEqual({});
  });

  it("typing in a held box writes the overlay, and a text that is still too long stays held with it", () => {
    mount(kind, copy(rows));
    M().store.set(new Map([[key, tooLong]]));
    const box = render().box(label);
    const longer = `${tooLong}yz`;
    box.focus(); box.type(longer);
    expect(heldNow()).toEqual({ [key]: longer });
    expect(M().textWrites).toEqual([]);
    box.leave(longer);
    expect(heldNow()).toEqual({ [key]: longer });
    expect(h.log).toEqual([]);
    expect(render().box(label).line!.sentence).toBe(sentence);
  });

  it("a text that now fits is released and saved through the row's own save, with exactly that text", async () => {
    mount(kind, copy(rows));
    M().store.set(new Map([[key, tooLong]]));
    const box = render().box(label);
    const fits = long(max, "y");
    box.focus(); box.type(fits); box.leave(fits);
    // Released at once, and the text is the box's own again while the save is out.
    expect(heldNow()).toEqual({});
    expect(M().textWrites).toEqual([[label, fits]]);
    await settle();
    expect(sends()).toEqual([`PUT /api/admin/reference/${kind}/${id} ${JSON.stringify({ [field]: fits })}`]);
    expect(M().rows.find((row) => row.id === id)![field]).toBe(fits);
    expect(M().textWrites).toEqual([[label, fits], [label, null]]);
    // A renamed row's boxes are named for its new name.
    const renamed = field === "name" ? label.replace(stored, fits) : label;
    M().landed[renamed] = M().landed[label];
    expect(render().box(renamed)).toMatchObject({ shows: fits, saved: true, line: { sentence: null } });
  });

  it("typed back to the stored value: released, and nothing is sent", () => {
    mount(kind, copy(rows));
    M().store.set(new Map([[key, tooLong]]));
    const box = render().box(label);
    box.focus(); box.type(stored); box.leave(stored);
    expect(heldNow()).toEqual({});
    expect(h.log).toEqual([]);
    expect(render().box(label)).toMatchObject({ shows: stored, line: { sentence: null } });
  });

  it("tabbing through a held box sends nothing and keeps the text and its mark: the same overlay, not a copy", () => {
    mount(kind, copy(rows));
    const held = new Map([[key, tooLong]]);
    M().store.set(held);
    const box = render().box(label);
    box.focus(); box.leave(box.shows);
    expect(M().store.get()).toBe(held);
    expect(h.log).toEqual([]);
    expect(render().box(label).line!.sentence).toBe(sentence);
  });

  it("Restore drops the text and sends nothing, and leaving the box afterwards sends nothing either", () => {
    mount(kind, copy(rows));
    M().store.set(new Map([[key, tooLong]]));
    const box = render().box(label);
    box.focus(); box.restore();
    expect(heldNow()).toEqual({});
    expect(h.log).toEqual([]);
    const after = render().box(label);
    expect(after).toMatchObject({ shows: stored, line: { sentence: null } });
    expect(after.invalid).toBeUndefined();
    after.focus(); after.leave(after.shows);
    expect(h.log).toEqual([]);
    expect(heldNow()).toEqual({});
  });

  it("a landing under a held box keeps its text, and the box is then compared with the new stored value", () => {
    mount(kind, copy(rows));
    M().store.set(new Map([[key, tooLong]]));
    // Another admin's change lands: the stored value under the held text is now this.
    const landed = field === "name" ? "Renamed" : "Changed elsewhere";
    M().rows = M().rows.map((row) => (row.id === id ? { ...row, [field]: landed } : row));
    const newLabel = field === "name" ? label.replace(stored, landed) : label;
    const box = render().box(newLabel);
    expect(box.shows).toBe(tooLong);
    // Typed back to what is stored NOW: released, nothing sent.
    box.focus(); box.type(landed); box.leave(landed);
    expect(heldNow()).toEqual({});
    expect(h.log).toEqual([]);
  });

  it("the Saved mark is never drawn beside Not saved: a held box whose text is the value saved earlier reads Not saved alone", () => {
    mount(kind, copy(rows));
    M().landed[label] = tooLong;
    expect(render().box(label).saved).toBe(false);
    M().store.set(new Map([[key, tooLong]]));
    const box = render().box(label);
    expect(box.shows).toBe(tooLong);
    expect(box.saved).toBe(false);
    // And without the hold the mark's own rule is untouched.
    M().store.set(NONE_HELD);
    M().landed[label] = stored;
    expect(render().box(label).saved).toBe(true);
  });
});

describe("Enter", () => {
  it.each(BOXES.filter((b) => b.field !== "text"))("$what: Enter holds a text that is too long, and saves one that fits", async ({ kind, rows, id, field, label, max }) => {
    const key = heldKey(kind, id, field);
    const box = mount(kind, copy(rows)).box(label);
    expect(box.tag).toBe("input");
    box.focus(); box.type(long(max + 1)); box.press("Enter", long(max + 1));
    expect(heldNow()).toEqual({ [key]: long(max + 1) });
    expect(h.log).toEqual([]);
    // The blur that follows, with the held text still in the box, sends nothing.
    box.leave(long(max + 1));
    expect(h.log).toEqual([]);
    const held = render().box(label);
    held.focus(); held.type("Short"); held.press("Enter", "Short");
    await settle();
    expect(puts()).toEqual([`PUT /api/admin/reference/${kind}/${id} ${JSON.stringify({ [field]: "Short" })}`]);
    expect(heldNow()).toEqual({});
  });

  it("held and released on the one render: whether the box is held is read from the store, never from the render's copy", async () => {
    const label = "Name for Steel Basket";
    const box = mount("containerType", copy(BASKETS)).box(label);
    box.focus(); box.type(long(101)); box.press("Enter", long(101));
    // The render that drew this box saw no held text. The store holds one now, and typing goes to it.
    box.type("Tote");
    expect(heldNow()).toEqual({ "containerType:ct-1:name": "Tote" });
    box.press("Enter", "Tote");
    expect(heldNow()).toEqual({});
    // Released, so the text is the box's own again while its save is out.
    expect(M().textWrites).toEqual([[label, long(101)], [label, null], [label, "Tote"]]);
    await settle();
    expect(puts()).toEqual(['PUT /api/admin/reference/containerType/ct-1 {"name":"Tote"}']);
  });

  it("a Text box is a textarea and takes no Enter: a new line is a new line", () => {
    const box = mount("specification", copy(SPECS)).box("Text for AMS 2750");
    expect(box.tag).toBe("textarea");
    expect(box.takesEnter).toBe(false);
  });
});

describe("what the page draws under a held box", () => {
  it("the sentence, Not saved and Restore, after the box and outside any label, and the row's own message slot stays empty", () => {
    mount("containerType", copy(BASKETS));
    M().store.set(new Map([[pickListKey("containerType", "ct-1", "name"), long(101)]]));
    const { html } = render();
    const id = heldSentenceId("containerType:ct-1:name");
    expect(html).toContain(`<p id="${id}" class="mt-1 inline-block text-xs text-red-700">Steel Basket: Name must be at most 100 characters.</p>`);
    expect(html).toContain('aria-label="Name for Steel Basket not saved"');
    expect(html).toContain('aria-label="Restore Name for Steel Basket"');
    const input = (html.match(/<input\b[^>]*>/g) ?? []).filter((tag) => tag.includes('aria-label="Name for Steel Basket"'));
    expect(input).toHaveLength(1);
    expect(input[0]).toContain('aria-invalid="true"');
    expect(input[0]).toContain(`aria-describedby="${id}"`);
    expect(input[0]).toContain(`value="${long(101)}"`);
    expect(html.indexOf(input[0])).toBeLessThan(html.indexOf(`<p id="${id}"`));
    // Nothing of the hold is inside a label: the only label of the body is Show inactive's.
    for (const label of html.match(/<label\b.*?<\/label>/g) ?? []) expect(label).not.toMatch(/Not saved|Restore|must be at most/);
    expect(html).not.toContain('role="alert" class="mt-1'); // no PanelMessage is drawn
    // A row that holds nothing draws none of it.
    expect(html).not.toContain("Wire Basket: Name must be");
    expect(html).not.toContain('aria-label="Name for Wire Basket not saved"');
  });

  it("a box that is not held carries neither attribute, and a textarea that is held carries both", () => {
    const plain = mount("specification", copy(SPECS)).box("Text for AMS 2750");
    expect(plain.invalid).toBeUndefined();
    expect(plain.describedBy).toBeUndefined();
    expect(plain.line!.sentence).toBeNull();
    M().store.set(new Map([[pickListKey("specification", "s-1", "text"), long(4001)]]));
    const html = render().html;
    const area = (html.match(/<textarea\b[^>]*>/g) ?? []).filter((tag) => tag.includes('aria-label="Text for AMS 2750"'));
    expect(area).toHaveLength(1);
    expect(area[0]).toContain('aria-invalid="true"');
    expect(area[0]).toContain(`aria-describedby="${heldSentenceId("specification:s-1:text")}"`);
    expect(html).toContain("AMS 2750: Text must be at most 4,000 characters.");
  });

  it("the three Text lists hold their Text, each in its own sentence", () => {
    for (const kind of ["commentSnippet", "specification", "endingStatement"] as const) {
      const box = mount(kind, [{ id: "r-1", name: "Standard", active: true, text: "", isDefault: false }]).box("Text for Standard");
      box.focus(); box.type(long(4001)); box.leave(long(4001));
      expect(heldNow()).toEqual({ [`${kind}:r-1:text`]: long(4001) });
      expect(render().box("Text for Standard").line!.sentence).toBe("Standard: Text must be at most 4,000 characters.");
      expect(h.log).toEqual([]);
      unmount();
    }
  });

  it("a held first box is named by the STORED name, never by the text it holds; a text column follows a rename", () => {
    mount("glAccount", copy(ACCOUNTS));
    M().store.set(new Map([[pickListKey("glAccount", "g-1", "name"), long(101, "9")], [pickListKey("glAccount", "g-1", "description"), long(201)]]));
    const first = render();
    expect(first.box("Account number for 4000").line).toMatchObject({ label: "4000: Account number", sentence: "4000: Account number must be at most 100 characters." });
    expect(first.box("Description for 4000").line).toMatchObject({ label: "4000: Description", sentence: "4000: Description must be at most 200 characters." });
    // The account is renamed elsewhere and a read lands: both are worded from the new stored name.
    M().rows = M().rows.map((row) => (row.id === "g-1" ? { ...row, name: "4001" } : row));
    const renamed = render();
    expect(renamed.box("Account number for 4001").line!.sentence).toBe("4001: Account number must be at most 100 characters.");
    expect(renamed.box("Description for 4001").line).toMatchObject({ label: "4001: Description", boxName: "Description for 4001" });
  });

  it("two rows hold the same field apart", () => {
    mount("glAccount", copy(ACCOUNTS));
    const page = render();
    const one = page.box("Description for 4000"); const two = page.box("Description for 4100");
    one.focus(); one.type(long(201, "a")); one.leave(long(201, "a"));
    two.focus(); two.type(long(202, "b")); two.leave(long(202, "b"));
    expect(heldNow()).toEqual({ "glAccount:g-1:description": long(201, "a"), "glAccount:g-2:description": long(202, "b") });
    const after = render();
    after.box("Description for 4000").restore();
    expect(heldNow()).toEqual({ "glAccount:g-2:description": long(202, "b") });
  });
});

describe("a held box is unsaved work, under a name that carries its row", () => {
  it("only a held box registers: typing registers nothing, a held text registers its row and label, and a release lets go", async () => {
    const label = "Description for 4000";
    const page = mount("glAccount", copy(ACCOUNTS));
    heard();
    expect(unsavedLabels()).toEqual([]);
    const box = page.box(label);
    box.focus(); box.type("Revenue");
    render(); heard();
    expect(unsavedLabels()).toEqual([]);
    box.type(long(201)); box.leave(long(201));
    // The registry hears an effect later, never with the hold itself.
    expect(unsavedLabels()).toEqual([]);
    render(); heard();
    expect(unsavedLabels()).toEqual(["4000: Description"]);
    // A second row's box, and the first box of the same row.
    M().store.set(new Map([...M().store.get(), ["glAccount:g-2:name", long(101)], ["glAccount:g-1:name", long(101)]]));
    render(); heard();
    expect(unsavedLabels()).toEqual(["4000: Account number", "4000: Description", "4100: Account number"]);
    // Released by a text that fits: the save is out and nothing of that box is registered.
    M().store.set(new Map([["glAccount:g-1:description", long(201)]]));
    const held = render().box(label);
    let stored: (value: unknown) => void = () => {};
    h.put = () => new Promise((resolve) => { stored = resolve; });
    held.focus(); held.type("Revenue"); held.leave("Revenue");
    render(); heard();
    expect(unsavedLabels()).toEqual([]);
    stored({ ok: true });
    await settle();
  });

  it("the page reads the unsaved registry in one place, the list switch, and registers nothing of its own for a held box", () => {
    expect(mentions("src/app/admin/reference/page.tsx", "currentUnsavedLabels")).toBe(2); // the import and the one read
    expect(mentions("src/components/ReferenceTable.tsx", "currentUnsavedLabels")).toBe(0);
    // The table's one registration is the discount pair's, under the list's name, as before the hold.
    expect(mentions("src/components/ReferenceTable.tsx", "useUnsavedSection")).toBe(2);
    expect(mentions("src/components/InlineTextBox.tsx", "useUnsavedSection")).toBe(0);
    expect(mentions("src/lib/use-inline-box.ts", "useUnsavedSection")).toBe(0);
  });
});

describe("the page's own answers come ahead of the hold, and every other refusal is as it was", () => {
  it("a blank first box sends nothing and takes its name back, however many spaces it holds: a name is measured trimmed", () => {
    for (const typed of ["", "   ", long(150, " ")]) {
      const box = mount("containerType", copy(BASKETS)).box("Name for Steel Basket");
      box.focus(); box.type(typed); box.leave(typed);
      expect(heldNow()).toEqual({});
      expect(h.log).toEqual([]);
      expect(M().rowMessages).toEqual([]);
      expect(M().textWrites).toEqual([["Name for Steel Basket", typed], ["Name for Steel Basket", null]]);
      unmount();
    }
  });

  it("a name that fits once its spaces are trimmed is sent trimmed, not held", async () => {
    const box = mount("containerType", copy(BASKETS)).box("Name for Steel Basket");
    const padded = `  ${long(100)}   `;
    box.focus(); box.type(padded); box.leave(padded);
    await settle();
    expect(puts()).toEqual([`PUT /api/admin/reference/containerType/ct-1 ${JSON.stringify({ name: long(100) })}`]);
    expect(heldNow()).toEqual({});
  });

  it("a Description is measured as typed: 200 characters and a space are too long", () => {
    const box = mount("glAccount", copy(ACCOUNTS)).box("Description for 4000");
    box.focus(); box.type(`${long(200)} `); box.leave(`${long(200)} `);
    expect(heldNow()).toEqual({ "glAccount:g-1:description": `${long(200)} ` });
    expect(h.log).toEqual([]);
  });

  it("a held first box emptied is released and takes its name back, however many spaces it holds: nothing is sent and nothing is said", () => {
    for (const typed of ["", "  ", long(150, " ")]) {
      mount("containerType", copy(BASKETS));
      M().store.set(new Map([[pickListKey("containerType", "ct-1", "name"), long(101)]]));
      const box = render().box("Name for Steel Basket");
      box.focus(); box.type(typed); box.leave(typed);
      expect(heldNow()).toEqual({});
      expect(h.log).toEqual([]);
      expect(M().rowMessages).toEqual([]);
      expect(render().box("Name for Steel Basket").shows).toBe("Steel Basket");
      unmount();
    }
  });

  it("a stored value that is itself past the limit (older data) is not held by leaving its box unchanged, or by Restore then leaving", () => {
    const old = long(201, "o");
    const label = "Description for 4000";
    const rows = () => [{ ...ACCOUNTS[0], description: old }];
    const box = mount("glAccount", rows()).box(label);
    box.focus(); box.leave(old);
    box.focus(); box.press("Enter", old);
    expect(heldNow()).toEqual({});
    expect(h.log).toEqual([]);
    expect(M().rowMessages).toEqual([]);
    // A change that is still too long is held, and Restore puts the old stored value back.
    box.focus(); box.type(`${old}!`); box.leave(`${old}!`);
    expect(heldNow()).toEqual({ "glAccount:g-1:description": `${old}!` });
    const held = render().box(label);
    held.focus(); held.restore();
    const restored = render().box(label);
    expect(restored.shows).toBe(old);
    restored.focus(); restored.leave(old);
    expect(heldNow()).toEqual({});
    // And a held box typed back to that stored value is released.
    M().store.set(new Map([["glAccount:g-1:description", `${old}!`]]));
    const again = render().box(label);
    again.focus(); again.type(old); again.leave(old);
    expect(heldNow()).toEqual({});
    expect(h.log).toEqual([]);
  });

  it("a duplicate name is the server's refusal, under its row, and the text is dropped as before", async () => {
    const box = mount("containerType", copy(BASKETS)).box("Name for Steel Basket");
    h.put = async () => { throw new ApiError("A container type with that Name already exists.", 409); };
    box.focus(); box.type("Wire Basket"); box.leave("Wire Basket");
    await settle();
    expect(sends()).toEqual(['PUT /api/admin/reference/containerType/ct-1 {"name":"Wire Basket"}']);
    expect(M().rowMessages).toEqual([{ rowId: "ct-1", message: "A container type with that Name already exists." }]);
    expect(M().textWrites.at(-1)).toEqual(["Name for Steel Basket", null]);
    expect(heldNow()).toEqual({});
    const after = render();
    expect(after.box("Name for Steel Basket")).toMatchObject({ shows: "Steel Basket", line: { sentence: null } });
    expect(after.html).toContain("A container type with that Name already exists.");
  });

  it("a held text retyped to one that fits and is then refused by the server: released, dropped, the server's sentence under the row", async () => {
    mount("containerType", copy(BASKETS));
    M().store.set(new Map([[pickListKey("containerType", "ct-1", "name"), long(101)]]));
    const box = render().box("Name for Steel Basket");
    h.put = async () => { throw new ApiError("A container type with that Name already exists.", 409); };
    box.focus(); box.type("Wire Basket"); box.press("Enter", "Wire Basket");
    await settle();
    expect(heldNow()).toEqual({});
    expect(M().rowMessages).toEqual([{ rowId: "ct-1", message: "A container type with that Name already exists." }]);
    expect(M().textWrites).toEqual([["Name for Steel Basket", "Wire Basket"], ["Name for Steel Basket", null]]);
    expect(render().box("Name for Steel Basket").shows).toBe("Steel Basket");
  });

  it("a save with no answer reads the list again and drops the text, as before", async () => {
    const box = mount("glAccount", copy(ACCOUNTS)).box("Description for 4000");
    h.put = async () => { throw new ApiError("Request failed (500)", 500); };
    box.focus(); box.type("Revenue"); box.leave("Revenue");
    await settle();
    expect(h.log).toEqual(['PUT /api/admin/reference/glAccount/g-1 {"description":"Revenue"}', "GET /api/admin/reference/glAccount"]);
    expect(M().rowMessages).toEqual([{ rowId: "g-1", message: "Request failed (500)" }]);
    expect(M().textWrites.at(-1)).toEqual(["Description for 4000", null]);
    expect(heldNow()).toEqual({});
  });

  it("a text left in the box while a save is out is held once that save was stored, over the value it stored", async () => {
    let stored: (value: unknown) => void = () => {};
    const box = mount("glAccount", copy(ACCOUNTS)).box("Description for 4000");
    h.put = () => new Promise((resolve) => { stored = resolve; });
    box.focus(); box.type("Revenue"); box.press("Enter", "Revenue");
    box.type(long(201)); box.leave(long(201));
    await settle();
    expect(heldNow()).toEqual({});
    stored({ ok: true });
    await settle();
    expect(puts()).toEqual(['PUT /api/admin/reference/glAccount/g-1 {"description":"Revenue"}']);
    expect(heldNow()).toEqual({ "glAccount:g-1:description": long(201) });
    expect(M().textWrites.at(-1)).toEqual(["Description for 4000", null]);
    expect(render().box("Description for 4000")).toMatchObject({ shows: long(201), line: { sentence: "4000: Description must be at most 200 characters." } });
    // And the value that save stored is what the held box is now compared with.
    const held = render().box("Description for 4000");
    held.focus(); held.type("Revenue"); held.leave("Revenue");
    expect(heldNow()).toEqual({});
    expect(puts()).toHaveLength(1);
  });
});

describe("a text left in a box while that box's save is out (the hook's `later` path)", () => {
  const label = "Description for 4000";
  const FIRST = 'PUT /api/admin/reference/glAccount/g-1 {"description":"Revenue"}';
  /** Enter on a text that fits, whose save stays out until the case answers it, then `left` typed
   *  and the box left with it. */
  function leftWhileOut(left: string) {
    let answerSave: (value: unknown) => void = () => {}; let failSave: (error: unknown) => void = () => {};
    const page = mount("glAccount", copy(ACCOUNTS));
    const box = page.box(label);
    h.put = () => new Promise((resolve, reject) => { answerSave = resolve; failSave = reject; });
    box.focus(); box.type("Revenue"); box.press("Enter", "Revenue");
    box.type(left); box.leave(left);
    return { page, box, stored: async () => { answerSave({ ok: true }); await settle(); }, refused: async (error: unknown) => { failSave(error); await settle(); } };
  }

  it("a box that is gone holds nothing and sends nothing: its text was too long, and the list was switched before the save answered", async () => {
    const { page, box, stored } = leftWhileOut(long(201));
    // Nothing is held or registered yet, so choosing another list asks nothing, and the box goes.
    page.list("material").click();
    expect(question()).toBeNull();
    expect(M().kindSets).toEqual(["material"]);
    box.goes();
    await stored();
    // No entry without a mark, and the too-long text is not sent from the box that is gone.
    expect(heldNow()).toEqual({});
    expect(puts()).toEqual([FIRST]);
  });

  it("the same for a row hidden or deleted under the save: the box that is gone writes no entry", async () => {
    const { box, stored } = leftWhileOut(long(201));
    box.goes();
    await stored();
    expect(heldNow()).toEqual({});
    expect(puts()).toEqual([FIRST]);
  });

  it("a box that is still drawn holds that text, as before; and a text that fits is still sent from a box that has gone, as before the hold", async () => {
    const drawn = leftWhileOut(long(201));
    await drawn.stored();
    expect(heldNow()).toEqual({ "glAccount:g-1:description": long(201) });
    unmount();
    const fits = leftWhileOut("Revenue 2");
    fits.box.goes();
    await fits.stored();
    expect(puts()).toEqual([FIRST, 'PUT /api/admin/reference/glAccount/g-1 {"description":"Revenue 2"}']);
    expect(heldNow()).toEqual({});
  });

  // The owner's answer 5 of 2026-11-29 (PR 7c's last review, Minor 1). The overlay is the page's
  // and is keyed by list, row and field, so the SAME row's box, mounted again, shares its key with
  // the box that went. Before this a gone box's queued commit read that entry as its own: a text
  // that fits released it (`commitHeld`) and was then sent, so the live box lost its marked text
  // with no question.
  /** The same row's box, mounted again while the first box's save is still out (list A, then B,
   *  then A inside one round trip), holding a text that is too long. A new mount has no typed text
   *  and no landed save: this harness keeps both by the box's label, so the case clears them. */
  function mountedAgainAndHeld() {
    M().text = {}; M().landed = {};
    const again = render().box(label);
    again.focus(); again.type(long(201, "n")); again.leave(long(201, "n"));
    expect(heldNow()).toEqual({ "glAccount:g-1:description": long(201, "n") });
    M().textWrites = [];
    return again;
  }

  it("a box that has gone never touches the held texts: its text that fits is still sent, once, and the same row's new box keeps the text it holds", async () => {
    const { box, stored } = leftWhileOut("Revenue 2");
    box.goes();
    mountedAgainAndHeld();
    const before = M().store.get();
    await stored();
    // The new box's entry is the overlay's still, the very same one: nothing released, nothing written.
    expect(M().store.get()).toBe(before);
    expect(heldNow()).toEqual({ "glAccount:g-1:description": long(201, "n") });
    // And the text left in the box that went is sent as it was before the hold, once.
    expect(puts()).toEqual([FIRST, 'PUT /api/admin/reference/glAccount/g-1 {"description":"Revenue 2"}']);
    // The gone box makes none of the hold's writes of its own text (a released box takes the text
    // as its own: `setText(typed)`). React drops a gone component's updates; here they would show.
    expect(M().textWrites).toEqual([]);
    expect(render().box(label)).toMatchObject({ shows: long(201, "n"), line: { sentence: "4000: Description must be at most 200 characters." } });
  });

  it("the same for a gone box left with the text its save was sending: nothing more is sent, and the new box's text is not released as typed back", async () => {
    const { box, stored } = leftWhileOut("Revenue");
    box.goes();
    mountedAgainAndHeld();
    const before = M().store.get();
    await stored();
    expect(M().store.get()).toBe(before);
    expect(puts()).toEqual([FIRST]);
  });

  it("and for a gone box left with a text that is too long while the new box holds one: neither held over the new box's text nor sent", async () => {
    const { box, stored } = leftWhileOut(long(201, "o"));
    box.goes();
    mountedAgainAndHeld();
    const before = M().store.get();
    await stored();
    expect(M().store.get()).toBe(before);
    expect(puts()).toEqual([FIRST]);
  });

  it("the newer typing wins: back in the box and typing again before the save lands, the text left earlier is neither held nor sent", async () => {
    const { box, stored } = leftWhileOut(long(201));
    box.focus(); box.type("Revenue, net");
    await stored();
    expect(heldNow()).toEqual({});
    expect(puts()).toEqual([FIRST]);
    // The box keeps what the operator is typing: its text is not dropped.
    expect(M().textWrites.at(-1)).toEqual([label, "Revenue, net"]);
    expect(M().text[label]).toBe("Revenue, net");
    // And leaving the box then commits what is in it, over the value the first save stored.
    box.leave("Revenue, net");
    expect(puts()).toEqual([FIRST, 'PUT /api/admin/reference/glAccount/g-1 {"description":"Revenue, net"}']);
  });

  it("newer typing that is itself too long stays the box's own until the box is left, and is held then", async () => {
    const { box, stored } = leftWhileOut(long(201, "a"));
    box.focus(); box.type(long(202, "b"));
    await stored();
    expect(heldNow()).toEqual({});
    expect(M().text[label]).toBe(long(202, "b"));
    box.leave(long(202, "b"));
    expect(heldNow()).toEqual({ "glAccount:g-1:description": long(202, "b") });
    expect(puts()).toEqual([FIRST]);
  });

  it("back in the box with nothing typed since, the text left earlier is held as before", async () => {
    const { box, stored } = leftWhileOut(long(201));
    box.focus();
    await stored();
    expect(heldNow()).toEqual({ "glAccount:g-1:description": long(201) });
    expect(puts()).toEqual([FIRST]);
  });

  it("a text that fits, left while a save is out, is still sent when newer text is being typed, as before the hold", async () => {
    const { box, stored } = leftWhileOut("Revenue 2");
    box.focus(); box.type("Revenue 3");
    await stored();
    expect(puts()).toEqual([FIRST, 'PUT /api/admin/reference/glAccount/g-1 {"description":"Revenue 2"}']);
    expect(M().text[label]).toBe("Revenue 3");
  });

  it("a too-long text left while a save is out is NOT sent when that save fails: it goes with the refusal, as any text left then does", async () => {
    for (const error of [new ApiError("A GL account with that Account number already exists.", 409), new ApiError("Request failed (500)", 500)]) {
      const { stored: _unused, refused } = leftWhileOut(long(201));
      void _unused;
      await refused(error);
      expect(puts()).toEqual([FIRST]);
      expect(heldNow()).toEqual({});
      expect(M().rowMessages).toEqual([{ rowId: "g-1", message: error.message }]);
      expect(M().textWrites.at(-1)).toEqual([label, null]);
      expect(render().box(label)).toMatchObject({ shows: "Sales", line: { sentence: null } });
      unmount();
    }
  });
});

describe("the boxes that are not text are untouched by the hold", () => {
  it("only a first box and a text column with a box of its own are handed the hold", () => {
    const handed = (kind: ReferenceKind, rows: Row[]) => {
      const page = mount(kind, rows);
      const out = page.labels().map((label) => [label, (page.box(label).props.hold as { key: string } | undefined)?.key ?? null]);
      unmount();
      return out;
    };
    expect(handed("terms", copy(TERMS))).toEqual([["Name for Net 30", "terms:t-1:name"], ["Net days for Net 30", null]]);
    expect(handed("glAccount", [ACCOUNTS[0]])).toEqual([["Account number for 4000", "glAccount:g-1:name"], ["Description for 4000", "glAccount:g-1:description"]]);
    expect(handed("containerType", [BASKETS[0]])).toEqual([["Name for Steel Basket", "containerType:ct-1:name"]]);
    // The decimal and the pair boxes take no such prop at all.
    mount("containerType", [BASKETS[0]]);
    expect(findNodes(M().tree, (n) => n.type === InlineDecimalBox).map((n) => Object.keys(n.props!).sort()))
      .toEqual([["disabled", "label", "onSave", "stored", "title"]]);
    unmount();
    mount("terms", copy(TERMS));
    for (const pair of findNodes(M().tree, (n) => n.type === InlinePairBox)) expect(Object.keys(pair.props!)).not.toContain("hold");
  });

  it("Net days: a text of any length is refused in its one sentence under its row, and dropped, as before", async () => {
    for (const typed of ["1e2", long(5000, "9")]) {
      const box = mount("terms", copy(TERMS)).box("Net days for Net 30");
      box.focus(); box.type(typed); box.leave(typed);
      await settle();
      expect(h.log).toEqual([]);
      expect(M().rowMessages).toEqual([{ rowId: "t-1", message: "Net days must be a whole number of at least 0." }]);
      expect(M().textWrites).toEqual([["Net days for Net 30", typed], ["Net days for Net 30", null]]);
      expect(heldNow()).toEqual({});
      expect(box.line).toBeNull();
      unmount();
    }
  });

  it("Net days that fits is sent as a number", async () => {
    const box = mount("terms", copy(TERMS)).box("Net days for Net 30");
    box.focus(); box.type("45"); box.leave("45");
    await settle();
    expect(puts()).toEqual(['PUT /api/admin/reference/terms/t-1 {"netDays":45}']);
  });

  it("Tare each: a refused figure is named under its row and nothing is held", async () => {
    mount("containerType", [BASKETS[0]]);
    const tare = findNodes(M().tree, (n) => n.type === InlineDecimalBox)[0].props as { onSave: (value: string | null) => Promise<boolean> };
    await expect(tare.onSave("-5")).resolves.toBe(false);
    expect(M().rowMessages).toEqual([{ rowId: "ct-1", message: "Steel Basket, Tare each (lb): cannot be negative." }]);
    await expect(tare.onSave("60")).resolves.toBe(true);
    expect(puts()).toEqual(['PUT /api/admin/reference/containerType/ct-1 {"tareEach":"60"}']);
    expect(heldNow()).toEqual({});
  });

  it("Terms' discount pair: one box filled still waits in its own text and registers under the list's name", () => {
    mount("terms", copy(TERMS), { pair: { "t-1": { discountPercent: "2" } } });
    expect(unsavedLabels()).toEqual(["Terms"]);
    expect(heldNow()).toEqual({});
    const percent = findNodes(M().tree, (n) => n.type === InlinePairBox)[0].props as { text: string; hint?: string };
    expect(percent).toMatchObject({ text: "2", hint: "needs Discount days too" });
  });
});

describe("a row that goes takes its held texts, and no one else's", () => {
  const held = () => new Map([
    ["containerType:ct-1:name", long(101, "a")], ["containerType:ct-2:name", long(101, "b")], ["containerType:ct-3:name", long(101, "c")],
  ]);

  it("a read that no longer lists a row drops that row's entries and keeps the others", async () => {
    const page = mount("containerType", copy(BASKETS), { showInactive: true });
    M().store.set(held());
    h.get = async () => [BASKETS[0], BASKETS[2]];
    page.showInactive.set(true);
    await settle();
    expect(M().rows.map((row) => row.id)).toEqual(["ct-1", "ct-3"]);
    expect(Object.keys(heldNow())).toEqual(["containerType:ct-1:name", "containerType:ct-3:name"]);
  });

  it("a read that lists every row drops nothing: the same overlay, not a copy", async () => {
    const page = mount("containerType", copy(BASKETS), { showInactive: true });
    const before = held();
    M().store.set(before);
    page.showInactive.set(true);
    await settle();
    expect(h.log).toEqual(["GET /api/admin/reference/containerType?includeInactive=1"]);
    expect(M().store.get()).toBe(before);
  });

  it("a read that fails drops nothing", async () => {
    const page = mount("containerType", copy(BASKETS), { showInactive: true });
    const before = held();
    M().store.set(before);
    h.get = async () => { throw new Error("Failed to fetch"); };
    page.showInactive.set(true);
    await settle();
    expect(M().error).toBe("Failed to fetch");
    expect(M().store.get()).toBe(before);
  });

  it("a Delete that lands drops its row's entries, even when the read after it fails", async () => {
    const page = mount("containerType", copy(BASKETS), { showInactive: true });
    M().store.set(held());
    h.get = async () => { throw new Error("Failed to fetch"); };
    const removing = page.remove("ct-2");
    expect(question()).toMatchObject({ title: 'Delete container type "Wire Basket"?' });
    await answer(true);
    await removing;
    expect(sends()).toEqual(["DELETE /api/admin/reference/containerType/ct-2"]);
    expect(Object.keys(heldNow())).toEqual(["containerType:ct-1:name", "containerType:ct-3:name"]);
  });

  it("a Delete the server refuses, or one that is cancelled, drops nothing", async () => {
    const page = mount("containerType", copy(BASKETS), { showInactive: true });
    const before = held();
    M().store.set(before);
    h.del = async () => { throw new ApiError("Request failed (500)", 500); };
    const refused = page.remove("ct-2");
    await answer(true);
    await refused;
    expect(M().store.get()).toBe(before);
    const cancelled = page.remove("ct-2");
    await answer(false);
    await cancelled;
    expect(M().store.get()).toBe(before);
    expect(sends()).toEqual(["DELETE /api/admin/reference/containerType/ct-2"]);
  });
});

describe("choosing another list asks before it discards a box marked Not saved", () => {
  const NAME = "containerType:ct-1:name";
  const TWO = "containerType:ct-2:name";

  it("with nothing held and nothing registered there is no question, and the list changes in the click", () => {
    const page = mount("containerType", copy(BASKETS));
    expect(page.list("containerType").current).toBe("true");
    page.list("glAccount").click();
    expect(question()).toBeNull();
    expect(M().kindSets).toEqual(["glAccount"]);
  });

  it("the list shown is not chosen again: nothing is asked and nothing is set", () => {
    const page = mount("containerType", copy(BASKETS));
    M().store.set(new Map([[NAME, long(101)]]));
    render().list("containerType").click();
    expect(question()).toBeNull();
    expect(M().kindSets).toEqual([]);
    expect(page.list("glAccount").current).toBeUndefined();
  });

  it("asks when a box is held, decided from the hold's store at the click: the registry has not heard of the box", async () => {
    mount("containerType", copy(BASKETS));
    M().store.set(new Map([[NAME, long(101)]]));
    const page = render();
    expect(unsavedLabels()).toEqual([]);
    page.list("glAccount").click();
    expect(question()).toEqual(expect.objectContaining({
      title: "Choose another list and discard them?",
      body: "Steel Basket: Name has unsaved changes. Choose another list and discard them?",
      confirm: "Discard", danger: true,
    }));
    expect(M().kindSets).toEqual([]);
    await answer(false);
  });

  it("a box held after the render that drew the button is still asked about: the store is read at the click", async () => {
    const page = mount("containerType", copy(BASKETS));
    const box = page.box("Name for Wire Basket");
    box.focus(); box.type(long(101)); box.leave(long(101));
    page.list("material").click();
    expect(question()?.body).toBe("Wire Basket: Name has unsaved changes. Choose another list and discard them?");
    await answer(false);
  });

  it("Cancel changes nothing: the list stays, and every text is still held", async () => {
    mount("containerType", copy(BASKETS));
    const held = new Map([[NAME, long(101)]]);
    M().store.set(held);
    render().list("glAccount").click();
    await answer(false);
    expect(M().kindSets).toEqual([]);
    expect(M().store.get()).toBe(held);
    expect(render().box("Name for Steel Basket").shows).toBe(long(101));
  });

  it("agreed: the left list's texts are dropped at once, then the list changes", async () => {
    mount("containerType", copy(BASKETS));
    M().store.set(new Map([[NAME, long(101)], [TWO, long(102)]]));
    render().list("glAccount").click();
    expect(question()?.body).toBe("Steel Basket: Name and Wire Basket: Name have unsaved changes. Choose another list and discard them?");
    answerModal(question()!.id, true);
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    // Before any render of the new list: the entries are gone with the answer.
    expect(heldNow()).toEqual({});
    expect(M().kindSets).toEqual(["glAccount"]);
    M().rows = copy(ACCOUNTS);
    const after = render();
    expect(after.list("glAccount").current).toBe("true");
    expect(after.labels()).toContain("Account number for 4000");
  });

  it("names the registry's labels and the held boxes' each once, whether or not the registry has heard of the boxes", async () => {
    mount("terms", copy(TERMS), { pair: { "t-1": { discountPercent: "2" } } });
    M().store.set(new Map([["terms:t-1:name", long(101)]]));
    const body = "Terms and Net 30: Name have unsaved changes. Choose another list and discard them?";
    render().list("material").click();
    expect(question()?.body).toBe(body);
    await answer(false);
    // The mark's effect has now run: the registry lists the held box too.
    const caughtUp = render();
    heard();
    expect(unsavedLabels()).toEqual(["Net 30: Name", "Terms"]);
    caughtUp.list("material").click();
    expect(question()?.body).toBe(body);
    await answer(false);
  });

  it("the registry alone still asks, in the same words as before the hold", async () => {
    const page = mount("terms", copy(TERMS), { pair: { "t-1": { discountPercent: "2" } } });
    page.list("material").click();
    expect(question()).toEqual(expect.objectContaining({
      title: "Choose another list and discard them?", body: "Terms has unsaved changes. Choose another list and discard them?",
      confirm: "Discard", danger: true,
    }));
    await answer(true);
    expect(M().kindSets).toEqual(["material"]);
  });

  it("an answer that lands after the page has gone does nothing", async () => {
    mount("containerType", copy(BASKETS));
    const held = new Map([[NAME, long(101)]]);
    M().store.set(held);
    render().list("glAccount").click();
    unmount();
    await answer(true);
    expect(M().kindSets).toEqual([]);
    expect(M().store.get()).toBe(held);
  });

  it("a list named by the address is another list too: the left list's texts go with it, and the new list's stay", () => {
    mount("containerType", copy(BASKETS));
    M().store.set(new Map([[NAME, long(101)]]));
    render();
    expect(heldNow()).toEqual({ [NAME]: long(101) });
    // The address names another list while the page stays mounted: Back or Forward between two
    // addresses of this page (no link drawn here or in the Shell names a list). No question is
    // asked on that route, before the hold or since; what is pinned is that no entry outlives the
    // boxes that drew it.
    M().linked = "glAccount"; M().rows = copy(ACCOUNTS);
    const page = render();
    expect(M().kindSets).toEqual(["glAccount"]);
    expect(page.list("glAccount").current).toBe("true");
    expect(heldNow()).toEqual({});
    // A text held on the list now shown is not that effect's to drop.
    M().store.set(new Map([["glAccount:g-1:description", long(201)]]));
    render();
    expect(heldNow()).toEqual({ "glAccount:g-1:description": long(201) });
  });
});

describe("a held row that would leave the list without being deleted is asked about first", () => {
  const OLD = "containerType:ct-3:name";
  const STEEL = "containerType:ct-1:name";

  it("unticking Show inactive over an inactive row that holds a text asks, naming that row's boxes alone", async () => {
    await mountShowingInactive("containerType", copy(BASKETS));
    const held = new Map([[STEEL, long(101, "a")], [OLD, long(101, "c")]]);
    M().store.set(held);
    const page = render();
    expect(page.showInactive.checked).toBe(true);
    page.showInactive.set(false);
    expect(question()).toEqual(expect.objectContaining({
      title: "Hide inactive rows and discard them?",
      body: "Old Crate: Name has unsaved changes. Hide inactive rows and discard them?",
      confirm: "Discard", danger: true,
    }));
    // Nothing has changed while the question is open.
    expect(M().showInactiveSets).toEqual([]);
    expect(h.log).toEqual([]);
    await answer(false);
    // Cancel: the box stays ticked, no read is sent, and a later read still asks for inactive rows.
    expect(M().showInactiveSets).toEqual([]);
    expect(h.log).toEqual([]);
    expect(M().store.get()).toBe(held);
    const still = render();
    expect(still.showInactive.checked).toBe(true);
    await still.active("ct-2").toggle();
    expect(h.log.at(-1)).toBe("GET /api/admin/reference/containerType?includeInactive=1");
  });

  it("agreed: the leaving rows' texts are dropped, then the box is unticked and the list read without inactive rows", async () => {
    await mountShowingInactive("containerType", copy(BASKETS));
    M().store.set(new Map([[STEEL, long(101, "a")], [OLD, long(101, "c")]]));
    // What is held as the read is sent: the drop comes with the answer, not with the read's landing.
    let heldAtRead: Record<string, string> | null = null;
    h.get = async () => { heldAtRead = heldNow(); return [BASKETS[0], BASKETS[1]]; };
    render().showInactive.set(false);
    await answer(true);
    expect(M().showInactiveSets).toEqual([false]);
    expect(h.log).toEqual(["GET /api/admin/reference/containerType"]);
    expect(heldAtRead).toEqual({ [STEEL]: long(101, "a") });
    expect(heldNow()).toEqual({ [STEEL]: long(101, "a") });
    expect(render().showInactive.checked).toBe(false);
  });

  it("agreed, and the read then fails: the text stays discarded, as the operator agreed", async () => {
    await mountShowingInactive("containerType", copy(BASKETS));
    M().store.set(new Map([[STEEL, long(101, "a")], [OLD, long(101, "c")]]));
    h.get = async () => { throw new Error("Failed to fetch"); };
    render().showInactive.set(false);
    await answer(true);
    expect(M().error).toBe("Failed to fetch");
    expect(heldNow()).toEqual({ [STEEL]: long(101, "a") });
  });

  it("a row that turned active under the question keeps its text: the rows are read again after the answer", async () => {
    await mountShowingInactive("containerType", copy(BASKETS));
    M().store.set(new Map([[OLD, long(101, "c")]]));
    render().showInactive.set(false);
    // A read lands under the question: another admin made the row active.
    M().rows = M().rows.map((row) => (row.id === "ct-3" ? { ...row, active: true } : row));
    render();
    await answer(true);
    expect(heldNow()).toEqual({ [OLD]: long(101, "c") });
    expect(M().showInactiveSets).toEqual([false]);
  });

  it("an answer that lands after the table has gone does nothing", async () => {
    await mountShowingInactive("containerType", copy(BASKETS));
    const held = new Map([[OLD, long(101, "c")]]);
    M().store.set(held);
    render().showInactive.set(false);
    unmount();
    await answer(true);
    expect(M().showInactiveSets).toEqual([]);
    expect(M().store.get()).toBe(held);
    expect(h.log).toEqual([]);
  });

  it("nothing else about Show inactive asks: ticking it, or unticking it while only active rows hold a text, reads at once", async () => {
    await mountShowingInactive("containerType", copy(BASKETS));
    M().store.set(new Map([[STEEL, long(101, "a")]]));
    render().showInactive.set(false);
    expect(question()).toBeNull();
    expect(h.log).toEqual(["GET /api/admin/reference/containerType"]);
    expect(M().showInactiveSets).toEqual([false]);
    M().store.set(new Map([[STEEL, long(101, "a")], [OLD, long(101, "c")]]));
    render().showInactive.set(true);
    expect(question()).toBeNull();
    expect(h.log.at(-1)).toBe("GET /api/admin/reference/containerType?includeInactive=1");
  });

  it("unticking a row's Active while inactive rows are hidden and the row holds a text asks, naming that row alone", async () => {
    mount("glAccount", copy(ACCOUNTS));
    const held = new Map([["glAccount:g-1:name", long(101, "9")], ["glAccount:g-1:description", long(201)], ["glAccount:g-2:name", long(101, "8")]]);
    M().store.set(held);
    const page = render();
    const toggling = page.active("g-1").toggle();
    expect(question()).toEqual(expect.objectContaining({
      title: "Mark 4000 inactive and discard them?",
      body: "4000: Account number and 4000: Description have unsaved changes. Mark 4000 inactive and discard them?",
      confirm: "Discard", danger: true,
    }));
    expect(h.log).toEqual([]);
    await answer(false);
    await toggling;
    expect(h.log).toEqual([]);
    expect(M().store.get()).toBe(held);
    expect(render().active("g-1").checked).toBe(true);
  });

  it("agreed: that row's texts are dropped before anything is sent, then the row is marked inactive", async () => {
    mount("glAccount", copy(ACCOUNTS));
    M().store.set(new Map([["glAccount:g-1:name", long(101, "9")], ["glAccount:g-1:description", long(201)], ["glAccount:g-2:name", long(101, "8")]]));
    let heldAtSend: Record<string, string> | null = null;
    h.put = async () => { heldAtSend = heldNow(); return { ok: true }; };
    h.get = async () => [ACCOUNTS[1]];
    const toggling = render().active("g-1").toggle();
    await answer(true);
    await toggling;
    expect(h.log).toEqual(['PUT /api/admin/reference/glAccount/g-1 {"active":false}', "GET /api/admin/reference/glAccount"]);
    expect(heldAtSend).toEqual({ "glAccount:g-2:name": long(101, "8") });
    expect(heldNow()).toEqual({ "glAccount:g-2:name": long(101, "8") });
  });

  it("agreed, and the server refuses: the text stays discarded, as the operator agreed", async () => {
    mount("glAccount", copy(ACCOUNTS));
    M().store.set(new Map([["glAccount:g-1:name", long(101, "9")]]));
    h.put = async () => { throw new ApiError("Requires the Admin edit permission.", 403); };
    const toggling = render().active("g-1").toggle();
    await answer(true);
    await toggling;
    expect(heldNow()).toEqual({});
    expect(M().rowMessages).toEqual([{ rowId: "g-1", message: "Requires the Admin edit permission." }]);
  });

  it("a row that is gone by the time the answer lands is not written to, and an answer after the table has gone does nothing", async () => {
    mount("glAccount", copy(ACCOUNTS));
    M().store.set(new Map([["glAccount:g-1:name", long(101, "9")]]));
    const gone = render().active("g-1").toggle();
    M().rows = [ACCOUNTS[1]];
    render();
    await answer(true);
    await gone;
    expect(h.log).toEqual([]);

    M().rows = copy(ACCOUNTS);
    const held = new Map([["glAccount:g-1:name", long(101, "9")]]);
    M().store.set(held);
    const late = render().active("g-1").toggle();
    unmount();
    await answer(true);
    await late;
    expect(h.log).toEqual([]);
    expect(M().store.get()).toBe(held);
  });

  it("nothing else about Active asks: a row that holds nothing, a held row while inactive rows are shown, and ticking a row active", async () => {
    mount("glAccount", copy(ACCOUNTS));
    M().store.set(new Map([["glAccount:g-1:name", long(101, "9")]]));
    // Another row, which holds nothing: sent in the click.
    void render().active("g-2").toggle();
    expect(question()).toBeNull();
    expect(h.log).toEqual(['PUT /api/admin/reference/glAccount/g-2 {"active":false}']);
    await settle();
    // The held row, with inactive rows shown: it stays on screen, so nothing is discarded.
    M().showInactive = true; h.log = [];
    const shown = new Map([["glAccount:g-1:name", long(101, "9")]]);
    M().store.set(shown);
    M().rows = copy(ACCOUNTS);
    void render().active("g-1").toggle();
    expect(question()).toBeNull();
    expect(h.log).toEqual(['PUT /api/admin/reference/glAccount/g-1 {"active":false}']);
    await settle();
    expect(M().store.get()).toBe(shown);
    // An inactive held row ticked active, inactive rows hidden or not: it is not leaving.
    M().showInactive = false; h.log = [];
    M().rows = [{ ...ACCOUNTS[0], active: false }];
    void render().active("g-1").toggle();
    expect(question()).toBeNull();
    expect(h.log).toEqual(['PUT /api/admin/reference/glAccount/g-1 {"active":true}']);
    await settle();
  });
});

// The cases above run the page's and the table's own effects, so they go red when `mounted` or
// `rowsNow` loses its effect. These pins hold the same from the parsed source, with what a run
// cannot see: that each ref is read only AFTER its question's answer, and never at the click.
describe("the effects the asks rest on, and where each ref is read (source pins)", () => {
  const SRC = fileURLToPath(new URL("../src/", import.meta.url));
  const PAGE = "app/admin/reference/page.tsx";
  const TABLE = "components/ReferenceTable.tsx";
  const BOX = "components/InlineTextBox.tsx";
  const parsed = new Map<string, ts.SourceFile>();
  const parse = (file: string) => {
    if (!parsed.has(file)) parsed.set(file, ts.createSourceFile(file, readFileSync(`${SRC}${file}`, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
    return parsed.get(file)!;
  };
  const oneLine = (text: string | undefined) => text?.replace(/\s+/g, " ");
  const isWrite = (node: ts.Node) => ts.isBinaryExpression(node.parent) && node.parent.left === node && node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
  const uses = (file: string, ref: string) => all(parse(file), ts.isPropertyAccessExpression).filter((node) => node.getText(parse(file)) === `${ref}.current`);
  /** Every `useEffect(…)` call of `file` whose callback assigns `<ref>.current`. */
  const effectsWriting = (file: string, ref: string) => all(parse(file), ts.isCallExpression).filter((effect) =>
    ts.isIdentifier(effect.expression) && effect.expression.text === "useEffect" && effect.arguments.length > 0
    && uses(file, ref).some((node) => isWrite(node) && node.getStart() >= effect.arguments[0].getStart() && node.getEnd() <= effect.arguments[0].getEnd()));
  /** Every READ of `<ref>.current` in `file`: the function it sits in, and whether it comes after
   *  that function's one awaited question. */
  const readsOf = (file: string, ref: string) => uses(file, ref).filter((node) => !isWrite(node)).map((node) => {
    let within: ts.Node | undefined = node.parent;
    while (within !== undefined && !ts.isFunctionDeclaration(within)) within = within.parent;
    const asks = within === undefined ? [] : all(within, ts.isAwaitExpression).filter((awaited) =>
      ts.isCallExpression(awaited.expression) && awaited.expression.expression.getText(parse(file)) === "askDiscardNamed");
    return { in: within !== undefined && ts.isFunctionDeclaration(within) ? within.name?.text : undefined, afterItsAnswer: asks.length === 1 && node.getStart() > asks[0].getEnd() };
  });
  const MOUNTED = "useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, [])";

  it("the page: mounted is true from the mount and false from the unmount, and is read after the list question's answer alone", () => {
    expect(declared(`src/${PAGE}`, "mounted")).toEqual(["useRef(false)"]);
    expect(effectsWriting(PAGE, "mounted").map((effect) => oneLine(effect.getText(parse(PAGE))))).toEqual([MOUNTED]);
    expect(uses(PAGE, "mounted").filter(isWrite)).toHaveLength(2);
    expect(readsOf(PAGE, "mounted")).toEqual([{ in: "choose", afterItsAnswer: true }]);
  });

  it("the table: mounted the same way, and rowsNow brought up to date after EVERY render, each read after an answer alone", () => {
    expect(declared(`src/${TABLE}`, "mounted")).toEqual(["useRef(false)"]);
    expect(effectsWriting(TABLE, "mounted").map((effect) => oneLine(effect.getText(parse(TABLE))))).toEqual([MOUNTED]);
    expect(uses(TABLE, "mounted").filter(isWrite)).toHaveLength(2);
    expect(declared(`src/${TABLE}`, "rowsNow")).toEqual(["useRef(rows)"]);
    const effects = effectsWriting(TABLE, "rowsNow");
    expect(effects.map((effect) => oneLine(effect.getText(parse(TABLE))))).toEqual(["useEffect(() => { rowsNow.current = rows; })"]);
    // No second argument: a dependency list would leave the ref on an older render's rows.
    expect(effects[0].arguments).toHaveLength(1);
    expect(uses(TABLE, "rowsNow").filter(isWrite)).toHaveLength(1);
    const afterBoth = [{ in: "showInactiveRows", afterItsAnswer: true }, { in: "agreedToDiscardRow", afterItsAnswer: true }];
    expect(readsOf(TABLE, "rowsNow")).toEqual(afterBoth);
    expect(readsOf(TABLE, "mounted")).toEqual(afterBoth);
  });

  it("the page owns the store and hands it to the table; the list's held labels are the table's own render's, read at the click", () => {
    expect(declared(`src/${PAGE}`, "holds")).toEqual(["useHeldTexts()"]);
    expect(mentions(`src/${TABLE}`, "useHeldTexts")).toBe(0);
    const table = jsxTags(`src/${PAGE}`).filter((tag) => tag.name === "ReferenceTable");
    expect(table).toHaveLength(1);
    expect(table[0].attr("holds")).toBe("holds");
    expect(table[0].attr("key")).toBe("kind");
    expect(oneLine(readFileSync(`${SRC}${TABLE}`, "utf8")))
      .toContain("{selector?.(() => heldPickListBoxes(holds.store.get(), kind, rows).map((box) => box.label))}");
    // The page's question reads no ref and no registry entry for the held boxes: the table's function.
    expect(oneLine(readFileSync(`${SRC}${PAGE}`, "utf8"))).toContain("const labels = namedOnce(currentUnsavedLabels(), heldLabels());");
    // A list named by the address is not `choose`'s: one effect, keyed on the list, drops what is not the shown list's.
    expect(all(parse(PAGE), ts.isCallExpression).filter((effect) => ts.isIdentifier(effect.expression) && effect.expression.text === "useEffect")
      .map((effect) => oneLine(effect.getText(parse(PAGE)))))
      .toContain("useEffect(() => { pruneHeldWhere(holds.store, (key) => key.startsWith(pickListHeld(kind))); }, [kind, holds.store])");
  });

  it("the hook: gone is set by its own effect's cleanup, typedSince by a keystroke and a leave, and both are read in commit alone", () => {
    const HOOK = "lib/use-inline-box.ts";
    /** The function declaration each READ of `<ref>.current` sits in. */
    const readIn = (ref: string) => uses(HOOK, ref).filter((node) => !isWrite(node)).map((node) => {
      let within: ts.Node | undefined = node.parent;
      while (within !== undefined && !ts.isFunctionDeclaration(within)) within = within.parent;
      return within !== undefined && ts.isFunctionDeclaration(within) ? within.name?.text : undefined;
    });
    expect(declared(`src/${HOOK}`, "gone")).toEqual(["useRef(false)"]);
    expect(effectsWriting(HOOK, "gone").map((effect) => oneLine(effect.getText(parse(HOOK)))))
      .toEqual(["useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, [])"]);
    // The effect's two writes and no other: nothing else may say a box is gone, or back.
    expect(uses(HOOK, "gone").filter(isWrite)).toHaveLength(2);
    expect(readIn("gone")).toEqual(["commit"]);
    expect(declared(`src/${HOOK}`, "typedSince")).toEqual(["useRef(false)"]);
    expect(uses(HOOK, "typedSince").filter(isWrite).map((node) => oneLine(node.parent.getText(parse(HOOK)))))
      .toEqual(["typedSince.current = false", "typedSince.current = true"]);
    expect(readIn("typedSince")).toEqual(["commit"]);
    // `gone` is read ONCE, into the overlay as the commit may use it: none for a box that is gone.
    const commit = all(parse(HOOK), ts.isFunctionDeclaration).filter((fn) => fn.name?.text === "commit");
    expect(commit).toHaveLength(1);
    const body = oneLine(commit[0].getText(parse(HOOK)))!;
    expect(body).toContain("const mine = gone.current ? undefined : hold;");
    // That is the commit's one way to the store: it reads, releases and holds through `mine` alone,
    // so a box that is gone cannot touch an entry (the same row's new box may hold one by then).
    expect(body).not.toContain("hold.store");
    expect(body).not.toContain("hold.key");
    expect(body.match(/\.store\b/g)).toEqual([".store", ".store"]);
    expect(body).toContain("const wasHeld = mine !== undefined && isHeld(mine.store.get(), mine.key);");
    expect(body).toContain("const kept = commitHeld(mine.store, mine.key, question, { save: () => true }) === false;");
    // Neither exit is what skips a text that fits: both sit behind the hold's own verdict.
    expect(body).toContain("if (tooLong && (mine === undefined || (queued && typedSince.current))) return;");
  });

  it("the box draws one HeldLine, after its input and outside any label, and only a box handed a hold draws it", () => {
    const lines = jsxTags(`src/${BOX}`).filter((tag) => tag.name === "HeldLine");
    expect(lines).toHaveLength(1);
    expect(lines[0].attr("id")).toBe("heldSentenceId(hold.key)");
    expect(lines[0].attr("label")).toBe("hold.label");
    expect(lines[0].attr("boxName")).toBe("label");
    expect(lines[0].attr("sentence")).toBe("heldSentence(hold.held, hold.key, hold.box, hold.row)");
    expect(lines[0].attr("onRestore")).toBe("() => restoreHeld(hold.store, hold.key)");
    expect(jsxTags(`src/${BOX}`).filter((tag) => tag.name === "label")).toEqual([]);
    // The table hands a hold to its text boxes through one builder, which answers none for a
    // column with no text box of its own.
    expect(mentions(`src/${TABLE}`, "holdOf")).toBe(3);
    expect(jsxTags(`src/${TABLE}`).filter((tag) => tag.name === "InlineTextBox").map((tag) => tag.attr("hold")))
      .toEqual(['holdOf(r, "name")', "holdOf(r, f.key)"]);
    expect(jsxTags(`src/${TABLE}`).filter((tag) => tag.name === "InlineDecimalBox" || tag.name === "InlinePairBox").map((tag) => tag.attr("hold")))
      .toEqual([undefined, undefined]);
  });
});
