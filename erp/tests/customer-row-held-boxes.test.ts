// Ruling 17, PR 7b, Task 2 (WORDING-TABLE.md rows T-72 to T-76, T-83, T-85 and T-86; WORDING.md,
// "Four answers for the hold's rows, 2026-11-29"): the customer page's saved address and contact
// rows KEEP a text that is too long. Nothing is sent, the text stays in its cell marked Not saved,
// and the row the page holds goes on holding the stored value. A row that holds a text takes it
// with it when it is deleted or a reload no longer lists it, and is asked about first when it
// would leave the list without being deleted.
//
// What runs here is the page's own code. Each cell's `onFocus`, `onChange`, `onBlur`, `onKeyDown`
// and `value`, the two Show inactive boxes', each row's Active box's and each row's delete
// button's handlers are read from the page's JSX and run as written; `addressCell`, `contactCell`,
// `putBackCell`, `commitCell`, `cellRefused`, `heldCell`, `cellHold`, `noteFocusCell`,
// `onBlurCell`, `onEnterCell`, `cellShows`, `drawnRows`, `heldInInactiveRows`, `showInactiveRows`,
// `agreedToDiscardRow`, `leavesHeld`, `setAddressActive`, `setContactActive`, `rowsHold`,
// `saveAddressField`, `saveContactField`, `commitContactName`, `commitContactEmail`, `call`,
// `serial`, `fetchDetail`, `applyDetail`, `load` and `rollbackLoad` are lifted from the page's
// source (tests/helpers/source-lift.ts says why); and under them run the real edit guard, the real
// hold (src/lib/held-boxes.ts over src/lib/held-texts.ts), the real save scope, the real
// `askDiscardNamed` (src/lib/use-unsaved-section.ts) and the real modal queue (src/lib/modal.ts),
// which a case answers as the dialog would. Only the network is a stand-in: `api` answers a
// promise the case settles by hand, so a payload lands exactly where the case says.
//
// A "render" here is the scope the handlers close over, rebuilt before every event from the state
// as it then stands: the two lists, the two Show inactive flags, and the overlay's snapshot. That
// is what React hands a handler. Three effects of the page are stood in for by hand, since no
// effect runs in node. `rowsNow` (the lists as the newest render drew them, which a handler reads
// only AFTER an ask's answer) reads the state directly, unless a case makes it lag (`refLags`);
// `mounted` is handed true; and a changed Show inactive flag reads the page again, as the page's
// mount effect does when `load` changes with it. So no case here can go red when the page's own
// `rowsNow` or `mounted` effect is removed: the last describe pins both from the page's source,
// and the `enter-saves` flow drives both asks to an agreed outcome in a browser.
//
// What it does not prove. No browser runs and nothing is drawn: the mark, Restore and the sentence
// are tests/held-mark.test.tsx, the badge itself tests/page-chrome.test.tsx. React's update queue
// is not run either: a state setter here applies at once. The servers' own limits read the same
// boxes (src/server/customer-addresses.ts, customer-contacts.ts; tests/customers.test.ts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
vi.mock("@/lib/draft-session", () => ({ peekBrowserDraftSession: () => null, getBrowserDraftSession: () => null }));
vi.mock("@/lib/use-recoverable-draft", () => ({ useBrowserDraftStore: () => ({ summary: { count: 0 } }), useDraftStoreAnswer: () => false }));

import { all, run } from "./helpers/source-lift";
import { declared, jsxTags, mentions, type JsxTag } from "./helpers/jsx-source";
import { makeEditGuard } from "../src/lib/use-edit-guard";
import {
  heldBoxAttributes, heldBoxes, heldFocus, heldSentenceId, makeHeldStore, pruneHeldUnder, pruneHeldWhere, restoreHeld, typeHeld,
} from "../src/lib/held-boxes";
import { anyHeldUnder, heldKey, heldPrefix, heldSentence, savedUnlessHeld, shownText } from "../src/lib/held-texts";
import {
  ADDRESS_TEXTS, CONTACT_TEXTS, HIDE_INACTIVE_QUESTION, addressPlace, heldRowBoxes, markInactiveQuestion, ofSurvivingRows,
  rowBoxLabel, rowBoxName,
} from "../src/lib/customer-row-holds";
import { CONTACT_EMAIL, savedContactEmailRefusal, savedContactNameRefusal } from "../src/lib/customer-boxes";
import { emailRefusal, emailShapeRefusal } from "../src/lib/email-entry";
import { customerTabs } from "../src/lib/customer-tabs";
import { tabsWithUnsaved } from "../src/lib/record-tabs";
import { makeSaveScope } from "../src/lib/save-scope";
import { percentFromFraction } from "../src/lib/rate-display";
import { ApiError, UnreadableAnswerError, WRITE_ANSWER_UNREADABLE } from "../src/lib/fetcher";
import { recordSaved, savedShows, type SavedRecord } from "../src/lib/saved-mark";
import { askDiscardNamed } from "../src/lib/use-unsaved-section";
import { _resetModalsForTests, answerModal, currentModal } from "../src/lib/modal";
import { clearUnsaved, markUnsaved, unsavedLabels } from "../src/lib/unsaved-guard";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const PAGE = "app/customers/[id]/page.tsx";
const PAGE_FILE = `src/${PAGE}`;

let parsedPage: ts.SourceFile | undefined;
function parse(): ts.SourceFile {
  parsedPage ??= ts.createSourceFile(PAGE, readFileSync(join(SRC, PAGE), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  return parsedPage;
}
/** The one function declaration named `name` in the page's file, run over `environment`. */
function fn<T>(name: string, environment: Record<string, unknown>): T {
  const source = parse();
  const found = all(source, ts.isFunctionDeclaration).filter((f) => f.name?.text === name);
  expect(found, `the page declares function ${name} once`).toHaveLength(1);
  return run<T>(found[0].getText(source), environment);
}
/** The one `const name = …` in the page's file, its initializer run over `environment`. */
function constant<T>(name: string, environment: Record<string, unknown>): T {
  const source = parse();
  const found = all(source, ts.isVariableDeclaration).filter((d) => ts.isIdentifier(d.name) && d.name.text === name && d.initializer);
  expect(found, `the page declares const ${name} once`).toHaveLength(1);
  return run<T>(found[0].initializer!.getText(source), environment);
}
const oneLine = (text: string | undefined) => text?.replace(/\s+/g, " ");

type List = "addresses" | "contacts";
/** How the page's JSX spells a cell of each list: its builder and the row its `map` binds. */
const SPELLED = { addresses: { builder: "addressCell", row: "a" }, contacts: { builder: "contactCell", row: "ct" } } as const;
const cellSource = (list: List, field: string) => `${SPELLED[list].builder}(${SPELLED[list].row}, "${field}")`;

/** The one `<input>` whose `onFocus` registers this cell through the hold. */
function cellTag(list: List, field: string): JsxTag {
  const focus = `noteFocusCell(${cellSource(list, field)})`;
  const found = jsxTags(PAGE_FILE).filter((tag) => tag.name === "input" && tag.attr("onFocus") === focus);
  expect(found.map((tag) => tag.text), `the cell whose onFocus is ${focus}`).toHaveLength(1);
  return found[0];
}
/** The one HeldLine the page draws for a row cell, for whichever cell `cellLine` is handed. */
function cellLineTag(): JsxTag {
  const found = jsxTags(PAGE_FILE).filter((tag) => tag.name === "HeldLine" && tag.attr("id") === "heldSentenceId(cell.key)");
  expect(found, "the row cells' HeldLine").toHaveLength(1);
  return found[0];
}
/** The source of the row's name the page hands `cellLine` for this cell, where the cell is drawn. */
function placeSource(list: List, field: string): string {
  const source = parse();
  const calls = all(source, ts.isCallExpression).filter((call) => ts.isIdentifier(call.expression) && call.expression.text === "cellLine"
    && call.arguments[0]?.getText(source) === cellSource(list, field));
  expect(calls, `the page draws cellLine(${cellSource(list, field)}, …) once`).toHaveLength(1);
  expect(calls[0].arguments).toHaveLength(2);
  return calls[0].arguments[1].getText(source);
}
/** The one tag of `name` that `is` accepts. */
function oneTag(name: string, what: string, is: (tag: JsxTag) => boolean): JsxTag {
  const found = jsxTags(PAGE_FILE).filter((tag) => tag.name === name && is(tag));
  expect(found.map((tag) => tag.text), what).toHaveLength(1);
  return found[0];
}

type Address = { id: string; kind: string; name: string; street: string; city: string; state: string; zip: string; isDefault: boolean; active: boolean; other: string };
type Contact = { id: string; name: string; email: string; phone: string; active: boolean; other: string };
type Rows = { addresses: Address[]; contacts: Contact[] };
const CUSTOMER = { id: "cust-1", code: "ACME", name: "Acme Foundry", invoiceFolder: "", salesTaxRate: null };
const address = (id: string, patch: Partial<Address> = {}): Address =>
  ({ id, kind: "SHIP_TO", name: `Dock ${id}`, street: `${id} Mill Rd`, city: "Tulsa", state: "OK", zip: "74101", isDefault: false, active: true, other: "o0", ...patch });
const contact = (id: string, name: string, patch: Partial<Contact> = {}): Contact =>
  ({ id, name, email: `${id}@example.com`, phone: "555-0100", active: true, other: "o0", ...patch });
/** Three rows of each list as the page holds them with Show inactive ticked: the third inactive. */
const STORED: Rows = {
  addresses: [address("a1"), address("a2"), address("a3", { active: false })],
  contacts: [contact("c1", "Pat Lee"), contact("c2", "Sam Roe"), contact("c3", "Lee Old", { active: false })],
};
const copy = (rows: Rows): Rows => structuredClone(rows);
type Request = { url: string; init?: { method?: string; body?: string }; resolve: (answer: unknown) => void; reject: (error: unknown) => void };

/** Lets every promise the handlers left running settle. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const enterKey = (value: string) => ({ key: "Enter", currentTarget: { value }, preventDefault() {} });
const x = (n: number) => "x".repeat(n);

beforeEach(() => { _resetModalsForTests(); });

function customerPage({ rows = STORED, showInactive = true }: { rows?: Rows; showInactive?: boolean } = {}) {
  const editGuard = makeEditGuard();
  const store = makeHeldStore();
  let { addresses, contacts } = copy(rows);
  /** What the page's `rowsNow` ref holds when its effect has NOT caught up with the newest render
   *  (`refLags`); null while it has. */
  let lagging: Rows | null = null;
  let showInactiveAddresses = showInactive;
  let showInactiveContacts = showInactive;
  const mounted = { current: true };
  const setAddresses = vi.fn((next: Address[] | ((cur: Address[]) => Address[])) => { addresses = typeof next === "function" ? next(addresses) : next; });
  const setContacts = vi.fn((next: Contact[] | ((cur: Contact[]) => Contact[])) => { contacts = typeof next === "function" ? next(contacts) : next; });
  const setError = vi.fn(); const setAddressMessage = vi.fn(); const setContactMessage = vi.fn();
  const requests: Request[] = [];
  /** The overlay as it stood when each request was sent: what "dropped before the request" reads. */
  const heldAtRequest: string[][] = [];
  const api = vi.fn((url: string, init?: Request["init"]) => {
    heldAtRequest.push([...store.get().keys()]);
    return new Promise((resolve, reject) => { requests.push({ url, init, resolve, reject }); });
  });
  let saved: SavedRecord = {};
  const savedMarks = {
    mark: vi.fn((key: string, value: string) => { saved = recordSaved(saved, key, value, false); }),
    shows: (key: string, text: string) => savedShows(saved, key, text),
  };
  const scope = makeSaveScope();
  const saveScope = { begin: vi.fn(scope.begin), reload: vi.fn(scope.reload) };
  const invalidateHistory = vi.fn();
  const page = {
    id: "cust-1", editGuard, setError, setAddressMessage, setContactMessage, api, savedMarks, saveScope, invalidateHistory,
    setC: vi.fn(), setAddresses, setContacts, setFolderFoundFor: vi.fn(), setListsReadFor: vi.fn(), setListsFailed: vi.fn(), percentFromFraction, useCallback: <T>(callback: T) => callback,
    holds: { store }, pruneHeldWhere, ofSurvivingRows, queue: { current: new Map<string, Promise<unknown>>() },
    inFlight: { current: new Set<string>() }, UnreadableAnswerError, savedContactNameRefusal, savedContactEmailRefusal,
  };
  // The page's reads. `fetchDetail` closes over the two Show inactive flags, so each read is built
  // from the flags as they stand when it is asked for, as the page rebuilds `load` when they change.
  const reader = (name: "load" | "rollbackLoad") => vi.fn((): Promise<void> => {
    const flags = { ...page, showInactiveAddresses, showInactiveContacts };
    const reads = { ...flags, fetchDetail: constant("fetchDetail", flags), applyDetail: constant("applyDetail", flags) };
    return constant<() => Promise<void>>(name, reads)();
  });
  const load = reader("load");
  const rollbackLoad = reader("rollbackLoad");
  // The page's mount effect reads again when a flag changes `load`: stood in for here.
  const setShowInactiveAddresses = vi.fn((next: boolean) => {
    if (next === showInactiveAddresses) return;
    showInactiveAddresses = next; void load().catch(() => {});
  });
  const setShowInactiveContacts = vi.fn((next: boolean) => {
    if (next === showInactiveContacts) return;
    showInactiveContacts = next; void load().catch(() => {});
  });
  const serial = vi.fn(fn<(key: string, send: () => Promise<unknown>) => Promise<unknown>>("serial", page));
  const writes = { ...page, serial, load, rollbackLoad };
  const saveAddressField = vi.fn(fn<(a: Address, patch: Partial<Address>) => Promise<boolean>>("saveAddressField", writes));
  const saveContactField = vi.fn(fn<(ct: Contact, patch: Partial<Contact>) => Promise<boolean>>("saveContactField", writes));
  const call = vi.fn(fn<(path: string, init: object, report: (message: string | null) => void) => Promise<boolean>>("call", writes));
  const commits = { ...writes, saveAddressField, saveContactField, call };
  const commitContactName = vi.fn(fn<(ct: Contact, name: string, atFocus: string) => void | false>("commitContactName", commits));
  const commitContactEmail = vi.fn(fn<(ct: Contact, email: string, atFocus: string) => void | false>("commitContactEmail", commits));
  const stable = {
    ...commits, commitContactName, commitContactEmail, mounted, setShowInactiveAddresses, setShowInactiveContacts,
    // `rowsNow`: the lists as the newest render drew them (an effect of the page keeps it so),
    // or an older render's while a case holds the effect back.
    rowsNow: { get current() { return lagging ?? { addresses, contacts }; } },
    heldBoxes, heldFocus, typeHeld, restoreHeld, shownText, heldSentence, savedUnlessHeld, heldBoxAttributes, heldSentenceId,
    heldKey, heldPrefix, anyHeldUnder, pruneHeldUnder, ADDRESS_TEXTS, CONTACT_TEXTS, addressPlace, rowBoxLabel, rowBoxName,
    heldRowBoxes, HIDE_INACTIVE_QUESTION, markInactiveQuestion, askDiscardNamed, ROW_TABS: constant<readonly string[]>("ROW_TABS", {}),
  };

  /** One render's scope: what the handlers of that render close over. */
  const render = () => {
    const base = { ...stable, holds: { store, held: store.get() }, addresses, contacts, showInactiveAddresses, showInactiveContacts };
    const cells = { ...base, addressCell: constant("addressCell", base), contactCell: constant("contactCell", base) };
    const cellWrites = { ...cells, putBackCell: fn("putBackCell", cells), commitCell: fn("commitCell", cells), cellRefused: fn("cellRefused", cells) };
    const half = { ...cellWrites, heldCell: constant("heldCell", cellWrites) };
    const wired = { ...half, cellHold: constant("cellHold", half), noteFocusCell: constant("noteFocusCell", half) };
    const handlers = {
      ...wired, onBlurCell: fn("onBlurCell", wired), onEnterCell: fn("onEnterCell", wired),
      cellShows: constant("cellShows", wired), drawnRows: constant("drawnRows", wired),
    };
    const questions = {
      ...handlers, heldInInactiveRows: constant("heldInInactiveRows", handlers), leavesHeld: constant("leavesHeld", handlers),
      agreedToDiscardRow: fn("agreedToDiscardRow", handlers),
    };
    return {
      ...questions, showInactiveRows: fn("showInactiveRows", questions), setAddressActive: fn("setAddressActive", questions),
      setContactActive: fn("setContactActive", questions), rowsHold: constant<boolean>("rowsHold", questions),
    };
  };
  /** A render's scope with one row bound as the list's `map` binds it (`a` and `index`, or `ct`). */
  const rowScope = (list: List, rowId: string) => {
    const rows: { id: string }[] = list === "addresses" ? addresses : contacts;
    const index = rows.findIndex((row) => row.id === rowId);
    expect(index, `${list} still lists ${rowId}`).not.toBe(-1);
    return { ...render(), [SPELLED[list].row]: rows[index], index };
  };

  function cell(list: List, rowId: string, field: string) {
    const tag = cellTag(list, field);
    const attr = (name: string): string => {
      const text = tag.attr(name);
      expect(text, `${list} ${field}: an ${name}`).toBeDefined();
      return text!;
    };
    const line = cellLineTag();
    const key = heldKey(list, rowId, field);
    const shown = () => run<string>(attr("value"), rowScope(list, rowId));
    /** The scope `cellLine` is called with for this cell: its `cell` and the row's name. */
    const lineScope = () => {
      const scope = rowScope(list, rowId);
      return { ...scope, cell: run<object>(cellSource(list, field), scope), place: run<string>(placeSource(list, field), scope) };
    };
    return {
      key, shown,
      focus: () => run<(e: unknown) => void>(attr("onFocus"), rowScope(list, rowId))({ target: { value: shown() } }),
      type: (text: string) => run<(e: unknown) => void>(attr("onChange"), rowScope(list, rowId))({ target: { value: text } }),
      blur: () => run<(e: unknown) => void>(attr("onBlur"), rowScope(list, rowId))({ target: { value: shown() } }),
      enter: () => run<(e: unknown) => void>(attr("onKeyDown"), rowScope(list, rowId))(enterKey(shown())),
      restore: () => run<() => void>(line.attr("onRestore")!, lineScope())(),
      /** The held text, or undefined for a cell that is not held. */
      held: () => store.get().get(key),
      /** What the page hands the cell's HeldLine in this render: the page's own expressions. */
      sentence: () => run<string | null>(line.attr("sentence")!, lineScope()),
      registersAs: () => run<string>(line.attr("label")!, lineScope()),
      boxName: () => run<string>(line.attr("boxName")!, lineScope()),
      sentenceId: () => run<string>(line.attr("id")!, lineScope()),
      /** The attributes the page spreads on the input while it is held. */
      attributes: () => run<object>(/\{\.\.\.(heldBoxAttributes\([^}]*\))\}/.exec(tag.text)![1], rowScope(list, rowId)),
      /** Whether the cell's Saved mark is shown. */
      savedShown: () => {
        const mark = oneTag("SavedMark", `${list} ${field}: its Saved mark`, (t) => t.attr("show")?.includes(cellSource(list, field)) ?? false);
        return run<boolean>(mark.attr("show")!, rowScope(list, rowId));
      },
    };
  }
  /** Holds `text` in a cell, the cursor then elsewhere. */
  function hold(list: List, rowId: string, field: string, text: string) {
    const box = cell(list, rowId, field);
    box.focus(); box.type(text); box.blur();
    expect(box.held(), `${list} ${rowId} ${field} is held`).toBe(text);
    return box;
  }
  const puts = () => requests.filter((r) => r.init?.method === "PUT");
  const deletes = () => requests.filter((r) => r.init?.method === "DELETE");
  const gets = () => requests.filter((r) => r.init === undefined);
  const showInactiveBox = (list: List) => oneTag("input", `${list}: the Show inactive box`,
    (t) => t.attr("checked") === (list === "addresses" ? "showInactiveAddresses" : "showInactiveContacts"));
  const activeBox = (list: List) => oneTag("input", `${list}: a row's Active box`, (t) => t.attr("checked") === `${SPELLED[list].row}.active`);
  const deleteButton = (list: List) => oneTag("button", `${list}: a row's delete button`,
    (t) => (t.attr("onClick")?.includes(`/${list}/\${${SPELLED[list].row}.id}`) ?? false) && t.attr("onClick")!.includes('method: "DELETE"'));
  return {
    cell, hold, store, mounted, requests, puts, deletes, gets, api, heldAtRequest, savedMarks, saveScope, serial,
    load, rollbackLoad, saveAddressField, saveContactField, commitContactName, commitContactEmail, call,
    setAddresses, setContacts, setError, setAddressMessage, setContactMessage, setShowInactiveAddresses, setShowInactiveContacts,
    rows: (): Rows => ({ addresses, contacts }),
    /** Holds the page's `rowsNow` ref at `stale`, as it stands between a render and the effect
     *  that brings it up to date; `null` lets the effect run. */
    refLags: (stale: Rows | null) => { lagging = stale; },
    /** The Show inactive box's handler and a row's Active box's handler, each as ONE render built
     *  it: the scope is taken now, and the handler is run by the case later. */
    showInactiveHandler: (list: List) => run<(e: unknown) => void>(showInactiveBox(list).attr("onChange")!, render()),
    setActiveHandler: (list: List, rowId: string) => run<(e: unknown) => void>(activeBox(list).attr("onChange")!, rowScope(list, rowId)),
    shows: () => ({ addresses: showInactiveAddresses, contacts: showInactiveContacts }),
    held: () => [...store.get().keys()],
    /** Ticks or unticks a list's Show inactive box, as its `onChange` does. */
    showInactive: (list: List, checked: boolean) =>
      run<(e: unknown) => void>(showInactiveBox(list).attr("onChange")!, render())({ target: { checked } }),
    /** Ticks or unticks a row's Active box. */
    setActive: (list: List, rowId: string, checked: boolean) =>
      run<(e: unknown) => void>(activeBox(list).attr("onChange")!, rowScope(list, rowId))({ target: { checked } }),
    /** Clicks a row's delete. */
    remove: (list: List, rowId: string) => run<() => Promise<void>>(deleteButton(list).attr("onClick")!, rowScope(list, rowId))(),
    /** What the page hands RecordTabs as the further tabs that hold unsaved work, in this render. */
    alsoUnsaved: () => run<readonly string[] | undefined>(
      oneTag("RecordTabs", "the page's RecordTabs", () => true).attr("alsoUnsaved")!, render()),
    /** Answers the newest read of the page (its three GETs: the customer, addresses, contacts). */
    answerRead: async (fresh: Rows) => {
      const [customer, addressRows, contactRows] = gets().slice(-3);
      customer.resolve(CUSTOMER); addressRows.resolve(fresh.addresses); contactRows.resolve(fresh.contacts);
      await settled();
    },
    /** Fails the newest read of the page. */
    failRead: async () => {
      for (const request of gets().slice(-3)) request.reject(new Error("offline"));
      await settled();
    },
    /** Reads the page again and lands `fresh`, through `load` or `rollbackLoad`. */
    reload: async (fresh: Rows, through: "load" | "rollbackLoad" = "load") => {
      const reading = (through === "load" ? load : rollbackLoad)();
      await settled();
      const [customer, addressRows, contactRows] = gets().slice(-3);
      customer.resolve(CUSTOMER); addressRows.resolve(fresh.addresses); contactRows.resolve(fresh.contacts);
      await reading;
    },
  };
}
type Page = ReturnType<typeof customerPage>;

/** Nothing of a save ran: no row save, no queue entry, no request, no registered save, no read,
 *  no message in either card or the banner, and no Saved mark. */
function nothingSent(page: Page) {
  expect(page.saveAddressField).not.toHaveBeenCalled();
  expect(page.saveContactField).not.toHaveBeenCalled();
  expect(page.serial).not.toHaveBeenCalled();
  expect(page.api).not.toHaveBeenCalled();
  expect(page.saveScope.begin).not.toHaveBeenCalled();
  expect(page.rollbackLoad).not.toHaveBeenCalled();
  expect(page.load).not.toHaveBeenCalled();
  expect(page.setError).not.toHaveBeenCalled();
  expect(page.setAddressMessage).not.toHaveBeenCalled();
  expect(page.setContactMessage).not.toHaveBeenCalled();
  expect(page.savedMarks.mark).not.toHaveBeenCalled();
}

/** A well-formed address of exactly `n` characters. */
const emailOf = (n: number) => `${x(n - "@example.com".length)}@example.com`;

/** The eight cells, each on the SECOND row of its list: the field it PUTs, its limit, whether its
 *  schema trims, the row's name as the page draws it, and three literals copied from
 *  WORDING-TABLE.md and WORDING.md: its sentence, the name it registers under, and the name its
 *  mark is named for. `tooLong` is a text past the limit that the page's own checks pass; `atLimit`
 *  one exactly at it. */
type Cell = {
  row: string; list: List; rowId: string; field: string; max: number; trims: boolean; place: string; sentence: string; label: string; name: string;
  tooLong: string; atLimit: string; fits: string;
};
const CELLS: Cell[] = [
  { row: "T-72", list: "addresses", rowId: "a2", field: "name", max: 200, trims: false, place: "Address 2", sentence: "Address 2: Name must be at most 200 characters.", label: "Address 2: Name", name: "Address 2 Name", tooLong: x(201), atLimit: x(200), fits: "Dock B" },
  { row: "T-73", list: "addresses", rowId: "a2", field: "street", max: 200, trims: false, place: "Address 2", sentence: "Address 2: Street must be at most 200 characters.", label: "Address 2: Street", name: "Address 2 Street", tooLong: x(201), atLimit: x(200), fits: "9 Elm St" },
  { row: "T-74", list: "addresses", rowId: "a2", field: "city", max: 100, trims: false, place: "Address 2", sentence: "Address 2: City must be at most 100 characters.", label: "Address 2: City", name: "Address 2 City", tooLong: x(101), atLimit: x(100), fits: "Enid" },
  { row: "T-75", list: "addresses", rowId: "a2", field: "state", max: 50, trims: false, place: "Address 2", sentence: "Address 2: State must be at most 50 characters.", label: "Address 2: State", name: "Address 2 State", tooLong: x(51), atLimit: x(50), fits: "TX" },
  { row: "T-76", list: "addresses", rowId: "a2", field: "zip", max: 20, trims: false, place: "Address 2", sentence: "Address 2: Zip must be at most 20 characters.", label: "Address 2: Zip", name: "Address 2 Zip", tooLong: x(21), atLimit: x(20), fits: "73701" },
  { row: "T-83", list: "contacts", rowId: "c2", field: "name", max: 200, trims: true, place: "Sam Roe", sentence: "Sam Roe: Name must be at most 200 characters.", label: "Sam Roe: Name", name: "Sam Roe Name", tooLong: x(201), atLimit: x(200), fits: "Sam Rowe" },
  { row: "T-85", list: "contacts", rowId: "c2", field: "email", max: 200, trims: false, place: "Sam Roe", sentence: "Sam Roe: Email must be at most 200 characters.", label: "Sam Roe: Email", name: "Sam Roe Email", tooLong: emailOf(201), atLimit: emailOf(200), fits: "sam.roe@example.com" },
  { row: "T-86", list: "contacts", rowId: "c2", field: "phone", max: 50, trims: false, place: "Sam Roe", sentence: "Sam Roe: Phone must be at most 50 characters.", label: "Sam Roe: Phone", name: "Sam Roe Phone", tooLong: x(51), atLimit: x(50), fits: "555-0199" },
];
const storedOf = ({ list, rowId, field }: Cell) =>
  (STORED[list] as unknown as Record<string, string>[]).find((row) => row.id === rowId)![field];
const put = ({ list, rowId }: Pick<Cell, "list" | "rowId">, body: object) => [`/api/customers/cust-1/${list}/${rowId}`, "PUT", JSON.stringify(body)];
const sent = (page: Page) => page.puts().map((r) => [r.url, r.init?.method, r.init?.body]);
/** `rows` with one field of one row changed, and every row marked as a new payload. */
const landed = (rows: Rows, patch: { list: List; rowId: string; field: string; value: string } | null, other = "o1"): Rows => ({
  addresses: rows.addresses.map((row) => ({ ...row, other, ...(patch?.list === "addresses" && patch.rowId === row.id ? { [patch.field]: patch.value } : {}) })),
  contacts: rows.contacts.map((row) => ({ ...row, other, ...(patch?.list === "contacts" && patch.rowId === row.id ? { [patch.field]: patch.value } : {}) })),
});

describe("the fixtures' premise", () => {
  it("the Email held below is a text past 200 characters that IS an address: the shape check passes it, and only its length refuses it", () => {
    expect(emailOf(201)).toHaveLength(201);
    expect(emailShapeRefusal(emailOf(201), CONTACT_EMAIL)).toBeNull();
    expect(savedContactEmailRefusal(emailOf(201), "Sam Roe")).toBeNull();
    expect(emailRefusal(emailOf(201), CONTACT_EMAIL, "Sam Roe")).toBe("Sam Roe: Email must be at most 200 characters.");
    expect(emailRefusal(emailOf(200), CONTACT_EMAIL)).toBeNull();
  });
});

describe.each(CELLS)("$row: a saved row's $list $field, a text past $max characters", (c) => {
  const { list, rowId, field, sentence, tooLong, atLimit, trims, max } = c;

  it(`is held under ${JSON.stringify(sentence)}: nothing is sent, the cell keeps the text, and the row is put back to the stored value`, async () => {
    const page = customerPage(); const box = page.cell(list, rowId, field);
    box.focus(); box.type(tooLong);
    // While it is typed the text is in the row, as every cell's is.
    expect((page.rows()[list] as unknown as Record<string, string>[]).find((row) => row.id === rowId)![field]).toBe(tooLong);
    box.blur();
    await settled();
    nothingSent(page);
    expect(box.held()).toBe(tooLong);
    expect(box.sentence()).toBe(sentence);
    expect(box.shown()).toBe(tooLong);
    expect(page.rows()).toEqual(STORED);
    expect(page.held()).toEqual([`${list}:${rowId}:${field}`]);
  });

  it("a text exactly at the limit is saved as before, through the row's save, and is not held", async () => {
    const page = customerPage(); const box = page.cell(list, rowId, field);
    box.focus(); box.type(atLimit); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(box.sentence()).toBeNull();
    expect(sent(page)).toEqual([put(c, { [field]: atLimit })]);
    expect((list === "addresses" ? page.saveAddressField : page.saveContactField).mock.calls.map((call) => call[1])).toEqual([{ [field]: atLimit }]);
    page.puts()[0].resolve({ ok: true });
    await settled();
    expect(page.savedMarks.mark.mock.calls).toEqual([[`${list === "addresses" ? "address" : "contact"}:${rowId}:${field}`, atLimit]]);
    expect(box.savedShown()).toBe(true);
    expect(page.rollbackLoad).not.toHaveBeenCalled();
  });

  if (field !== "email") {
    it(trims
      ? "the text is measured trimmed, as the server's schema trims it: spaces around a text at the limit are not counted, and it is sent trimmed"
      : "the text is measured as typed: spaces count, as the server's schema counts them", async () => {
      const page = customerPage(); const box = page.cell(list, rowId, field);
      const padded = trims ? `  ${x(max)}  ` : `${x(max)} `;
      box.focus(); box.type(padded); box.blur();
      await settled();
      if (trims) {
        expect(box.held()).toBeUndefined();
        expect(sent(page)).toEqual([put(c, { [field]: x(max) })]);
      } else {
        nothingSent(page);
        expect(box.held()).toBe(padded);
        expect(box.sentence()).toBe(sentence);
      }
    });
  }

  it("a refused Enter holds the text with the cursor still in the cell; shortened and entered it is saved once, and the blur after it sends nothing more", async () => {
    const page = customerPage(); const box = page.cell(list, rowId, field);
    box.focus(); box.type(tooLong); box.enter();
    expect(box.held()).toBe(tooLong);
    expect(box.sentence()).toBe(sentence);
    expect(page.rows()).toEqual(STORED);
    nothingSent(page);
    box.type(c.fits);
    expect(page.rows()).toEqual(STORED);
    box.enter();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(sent(page)).toEqual([put(c, { [field]: c.fits })]);
    box.blur();
    await settled();
    expect(sent(page)).toHaveLength(1);
  });
});

describe.each(CELLS)("$row: $list $field held, visited again", (c) => {
  const { list, rowId, field, sentence, tooLong, fits } = c;
  const setter = (page: Page) => (list === "addresses" ? page.setAddresses : page.setContacts);
  /** A page whose cell already holds a text too long, the cursor elsewhere, with every spy the
   *  cases count cleared. */
  function heldCell(options?: Parameters<typeof customerPage>[0]) {
    const page = customerPage(options); const box = page.hold(list, rowId, field, tooLong);
    for (const spy of [page.setAddresses, page.setContacts, page.commitContactName, page.commitContactEmail]) spy.mockClear();
    return { page, box };
  }
  /** A longer text that the page's own checks still pass. */
  const longer = field === "email" ? `y${tooLong}` : `${tooLong}more`;

  it("typing in it writes the overlay, never the rows, and a second refusal keeps it held with the text now in the cell", async () => {
    const { page, box } = heldCell();
    box.focus(); box.type(longer);
    expect(setter(page)).not.toHaveBeenCalled();
    expect(page.rows()).toEqual(STORED);
    expect(box.shown()).toBe(longer);
    box.blur();
    await settled();
    expect(box.held()).toBe(longer);
    expect(box.sentence()).toBe(sentence);
    // Not one write of the rows across the whole second visit: not the typed text, and not a
    // second put-back either (the commit's at-focus argument is not what decides it).
    expect(page.setAddresses).not.toHaveBeenCalled();
    expect(page.setContacts).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("tabbing through it sends nothing, keeps the text and its mark, and changes nothing at all", async () => {
    const { page, box } = heldCell();
    const before = page.store.get();
    box.focus(); box.blur();
    await settled();
    expect(page.store.get()).toBe(before);
    expect(box.sentence()).toBe(sentence);
    expect(page.setAddresses).not.toHaveBeenCalled();
    expect(page.setContacts).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("typed back to the stored value it is released, and nothing is sent", async () => {
    const { page, box } = heldCell();
    box.focus(); box.type(storedOf(c)); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(box.sentence()).toBeNull();
    expect(box.shown()).toBe(storedOf(c));
    expect(page.rows()).toEqual(STORED);
    nothingSent(page);
  });

  it("shortened to a text that fits, it is released and saved once through the row's own save", async () => {
    const { page, box } = heldCell();
    box.focus(); box.type(fits); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(sent(page)).toEqual([put(c, { [field]: fits })]);
    expect(box.shown()).toBe(fits);
    page.puts()[0].resolve({ ok: true });
    await settled();
    expect(box.savedShown()).toBe(true);
  });

  it("Restore puts the stored value back in the cell and sends nothing, and leaving the cell after it sends nothing either", async () => {
    const { page, box } = heldCell();
    box.focus();
    box.restore();
    expect(box.held()).toBeUndefined();
    expect(box.shown()).toBe(storedOf(c));
    box.blur();
    await settled();
    expect(page.rows()).toEqual(STORED);
    nothingSent(page);
  });

  it("a reload that lands while the cursor is in it lands whole: the row takes the new stored value and the cell keeps its text", async () => {
    const { page, box } = heldCell();
    box.focus(); box.type(longer);
    const fresh = landed(STORED, { list, rowId, field, value: fits });
    await page.reload(fresh);
    expect(page.rows()).toEqual(fresh);
    expect(box.shown()).toBe(longer);
    // A second reload still lands whole: the guard learned the first one's value.
    const again = landed(STORED, null, "o2");
    await page.reload(again);
    expect(page.rows()).toEqual(again);
    expect(box.shown()).toBe(longer);
    box.blur();
    await settled();
    expect(box.held()).toBe(longer);
    expect(page.puts()).toEqual([]);
  });

  it("a reload that lands while the cursor is elsewhere takes the row and leaves the held text, its sentence and its mark", async () => {
    const { page, box } = heldCell();
    const fresh = landed(STORED, { list, rowId, field, value: fits });
    await page.reload(fresh, "rollbackLoad");
    expect(page.rows()).toEqual(fresh);
    expect(box.shown()).toBe(tooLong);
    expect(box.held()).toBe(tooLong);
    // The stored value it is compared with is the one the row holds now.
    box.focus(); box.type(fits); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(page.puts()).toEqual([]);
  });

  it("a sibling cell's refused save rolls the page back under it: the read lands in the rows, the card keeps the save's sentence, and the held text is still in its cell", async () => {
    const { page, box } = heldCell();
    // A cell of the FIRST row of the same list, so the rollback lands the held cell's own list.
    const siblingField = list === "addresses" ? "city" : "phone";
    const siblingRow = list === "addresses" ? "a1" : "c1";
    const sibling = page.cell(list, siblingRow, siblingField);
    sibling.focus(); sibling.type("changed"); sibling.blur();
    await settled();
    expect(sent(page)).toEqual([put({ list, rowId: siblingRow }, { [siblingField]: "changed" })]);
    page.puts()[0].reject(new ApiError("Row not found", 404));
    await settled();
    expect(page.rollbackLoad).toHaveBeenCalledOnce();
    await page.answerRead(landed(STORED, null));
    expect(page.rows()).toEqual(landed(STORED, null));
    expect((list === "addresses" ? page.setAddressMessage : page.setContactMessage).mock.calls).toEqual([["Row not found"]]);
    expect(page.setError).not.toHaveBeenCalled();
    expect(box.shown()).toBe(tooLong);
    expect(box.sentence()).toBe(sentence);
    expect(sibling.held()).toBeUndefined();
  });

  it("a cell that is not held is the guard's, as before: after Restore with the cursor still in it, typing goes to the row again and a reload beside it keeps the keystrokes", async () => {
    const { page, box } = heldCell();
    box.focus();
    box.restore();
    box.type(fits);
    await page.reload(landed(STORED, null));
    expect(page.rows()).toEqual(landed(STORED, { list, rowId, field, value: fits }));
    box.blur();
    await settled();
    expect(sent(page)).toEqual([put(c, { [field]: fits })]);
  });
});

describe("every other refusal of these cells is the row save's, as before", () => {
  it.each(CELLS)("$row $list $field: a text that fits and the server refuses is sent, rolled back by the save's own read, and said in the row's card; nothing is held", async (c) => {
    const page = customerPage(); const box = page.cell(c.list, c.rowId, c.field);
    box.focus(); box.type(c.fits); box.blur();
    await settled();
    expect(sent(page)).toEqual([put(c, { [c.field]: c.fits })]);
    page.puts()[0].reject(new ApiError("The server said no", 400));
    await settled();
    expect(page.rollbackLoad).toHaveBeenCalledOnce();
    await page.answerRead(STORED);
    expect((c.list === "addresses" ? page.setAddressMessage : page.setContactMessage).mock.calls).toEqual([["The server said no"]]);
    expect(page.setError).not.toHaveBeenCalled();
    expect(page.held()).toEqual([]);
    expect(page.rows()).toEqual(STORED);
    expect(box.shown()).toBe(storedOf(c));
    expect(page.savedMarks.mark).not.toHaveBeenCalled();
  });

  it.each(CELLS)("$row $list $field: a cell the operator did not change sends nothing and is never held, whatever it stores", async (c) => {
    // A stored value past the limit (older data) is never refused: the cell was not touched.
    const rows = landed(STORED, { list: c.list, rowId: c.rowId, field: c.field, value: c.tooLong }, "o0");
    const page = customerPage({ rows }); const box = page.cell(c.list, c.rowId, c.field);
    box.focus(); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    nothingSent(page);
  });

  it.each(CELLS)("$row $list $field: typing while a reload lands keeps the keystrokes, since the cell still registers with the guard by list, row and field", async (c) => {
    const page = customerPage(); const box = page.cell(c.list, c.rowId, c.field);
    box.focus(); box.type(c.fits);
    await page.reload(landed(STORED, null));
    expect(page.rows()).toEqual(landed(STORED, { list: c.list, rowId: c.rowId, field: c.field, value: c.fits }));
    box.blur();
    await settled();
    expect(sent(page)).toEqual([put(c, { [c.field]: c.fits })]);
    expect(box.held()).toBeUndefined();
  });
});

describe("PR 6's checks answer ahead of the hold (the owner's answer 3)", () => {
  const NOT_AN_ADDRESS = "Sam Roe: Email must be an email address, such as name@example.com.";

  it("an Email that is too long and NOT an address is answered by the address sentence and put back: it is not held", async () => {
    const page = customerPage(); const box = page.cell("contacts", "c2", "email");
    const text = x(300);
    expect(savedContactEmailRefusal(text, "Sam Roe")).toBe(NOT_AN_ADDRESS);
    box.focus(); box.type(text); box.blur();
    await settled();
    expect(page.setContactMessage.mock.calls).toEqual([[NOT_AN_ADDRESS]]);
    expect(box.held()).toBeUndefined();
    expect(page.held()).toEqual([]);
    expect(box.shown()).toBe("c2@example.com");
    expect(page.rows()).toEqual(STORED);
    expect(page.api).not.toHaveBeenCalled();
    expect(page.saveContactField).not.toHaveBeenCalled();
  });

  it("an Email that is too long and IS an address is held, with the limit's sentence and nothing in the card", async () => {
    const page = customerPage(); const box = page.cell("contacts", "c2", "email");
    box.focus(); box.type(emailOf(201)); box.blur();
    await settled();
    expect(box.held()).toBe(emailOf(201));
    expect(box.sentence()).toBe("Sam Roe: Email must be at most 200 characters.");
    expect(page.setContactMessage).not.toHaveBeenCalled();
    expect(page.commitContactEmail).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("a HELD Email retyped as a text that is not an address is released to the address check: its sentence, the stored address back, nothing kept", async () => {
    const page = customerPage(); const box = page.hold("contacts", "c2", "email", emailOf(201));
    box.focus(); box.type(x(300)); box.blur();
    await settled();
    expect(page.setContactMessage.mock.calls).toEqual([[NOT_AN_ADDRESS]]);
    expect(box.held()).toBeUndefined();
    expect(box.shown()).toBe("c2@example.com");
    expect(page.rows()).toEqual(STORED);
    expect(page.api).not.toHaveBeenCalled();
  });

  it("a short text that is not an address is refused as before, and a blank Email still clears the address", async () => {
    const page = customerPage(); const box = page.cell("contacts", "c2", "email");
    box.focus(); box.type("sam@"); box.blur();
    await settled();
    expect(page.setContactMessage.mock.calls).toEqual([[NOT_AN_ADDRESS]]);
    expect(box.shown()).toBe("c2@example.com");
    expect(page.api).not.toHaveBeenCalled();
    box.focus(); box.type(""); box.blur();
    await settled();
    expect(sent(page)).toEqual([put({ list: "contacts", rowId: "c2" }, { email: "" })]);
  });

  it("a contact's Name left blank is refused as before, in the row's stored name, from a cell that is held or not", async () => {
    const page = customerPage(); const box = page.cell("contacts", "c2", "name");
    box.focus(); box.type("   "); box.blur();
    await settled();
    expect(page.setContactMessage.mock.calls).toEqual([["Sam Roe: Name is required."]]);
    expect(box.shown()).toBe("Sam Roe");
    const held = page.hold("contacts", "c2", "name", x(201));
    held.focus(); held.type(""); held.blur();
    await settled();
    expect(page.setContactMessage.mock.calls).toEqual([["Sam Roe: Name is required."], ["Sam Roe: Name is required."]]);
    expect(held.held()).toBeUndefined();
    expect(held.shown()).toBe("Sam Roe");
    expect(page.rows()).toEqual(STORED);
    expect(page.api).not.toHaveBeenCalled();
  });
});

describe("how a row's cell is named and keyed", () => {
  it.each(CELLS)("$row $list $field registers as $label and its mark is named for $name", (c) => {
    const page = customerPage(); const box = page.hold(c.list, c.rowId, c.field, c.tooLong);
    expect(box.registersAs()).toBe(c.label);
    expect(box.boxName()).toBe(c.name);
    expect(box.sentence()).toBe(`${c.label} must be at most ${c.max} characters.`);
    // The sentence's id is the key's, which the cell names in aria-describedby with aria-invalid.
    expect(box.sentenceId()).toBe(heldSentenceId(box.key));
    expect(box.attributes()).toEqual({ "aria-invalid": true, "aria-describedby": heldSentenceId(box.key) });
  });

  it("a cell that is not held carries neither attribute and draws no sentence", () => {
    const page = customerPage(); const box = page.cell("addresses", "a2", "street");
    expect(box.attributes()).toEqual({});
    expect(box.sentence()).toBeNull();
  });

  it("an address row that MOVES keeps its text and is renamed for its new place: the row above it is deleted", async () => {
    const page = customerPage(); const box = page.hold("addresses", "a2", "street", x(201));
    const other = page.hold("addresses", "a3", "zip", x(21));
    expect([box.sentence(), other.sentence()]).toEqual(["Address 2: Street must be at most 200 characters.", "Address 3: Zip must be at most 20 characters."]);
    const removing = page.remove("addresses", "a1");
    await settled();
    expect(page.deletes().map((r) => r.url)).toEqual(["/api/customers/cust-1/addresses/a1"]);
    page.deletes()[0].resolve({ ok: true });
    await settled();
    await page.answerRead({ ...STORED, addresses: STORED.addresses.slice(1) });
    await removing;
    expect(page.rows().addresses.map((row) => row.id)).toEqual(["a2", "a3"]);
    expect(box.held()).toBe(x(201));
    expect(box.shown()).toBe(x(201));
    expect(box.sentence()).toBe("Address 1: Street must be at most 200 characters.");
    expect(box.registersAs()).toBe("Address 1: Street");
    expect(box.boxName()).toBe("Address 1 Street");
    expect(other.sentence()).toBe("Address 2: Zip must be at most 20 characters.");
    expect(page.held()).toEqual(["addresses:a2:street", "addresses:a3:zip"]);
  });

  it("a row added above it by a reload renames it the other way", async () => {
    const page = customerPage(); const box = page.hold("addresses", "a2", "street", x(201));
    await page.reload({ ...STORED, addresses: [address("a0"), ...STORED.addresses] });
    expect(box.sentence()).toBe("Address 3: Street must be at most 200 characters.");
    expect(box.registersAs()).toBe("Address 3: Street");
  });

  it("a contact's cell is named by the name the row stores, and follows a reload that renames the contact", async () => {
    const page = customerPage(); const box = page.hold("contacts", "c2", "phone", x(51));
    expect(box.sentence()).toBe("Sam Roe: Phone must be at most 50 characters.");
    await page.reload(landed(STORED, { list: "contacts", rowId: "c2", field: "name", value: "Sam Rowe" }));
    expect(box.sentence()).toBe("Sam Rowe: Phone must be at most 50 characters.");
    expect(box.registersAs()).toBe("Sam Rowe: Phone");
    expect(box.held()).toBe(x(51));
  });

  it("a contact's held Name is named by the stored name, never by the text it holds", () => {
    const page = customerPage(); const box = page.hold("contacts", "c2", "name", x(201));
    expect(box.sentence()).toBe("Sam Roe: Name must be at most 200 characters.");
    expect(box.registersAs()).toBe("Sam Roe: Name");
  });

  it("two rows hold the same field apart, and an address and a contact that share an id do too", () => {
    const rows: Rows = { addresses: [address("r1"), address("r2")], contacts: [contact("r1", "Pat Lee"), contact("r2", "Sam Roe")] };
    const page = customerPage({ rows });
    const first = page.hold("addresses", "r1", "name", x(201));
    const second = page.hold("addresses", "r2", "name", `${x(201)}2`);
    const person = page.hold("contacts", "r1", "name", `${x(201)}3`);
    expect(page.held()).toEqual(["addresses:r1:name", "addresses:r2:name", "contacts:r1:name"]);
    expect([first.shown(), second.shown(), person.shown()]).toEqual([x(201), `${x(201)}2`, `${x(201)}3`]);
    second.focus(); second.restore();
    expect(page.held()).toEqual(["addresses:r1:name", "contacts:r1:name"]);
  });
});

describe("a row that goes takes its held texts, and no one else's", () => {
  /** A page holding one header box, a cell of two rows of each list, and what it holds. */
  function crowded() {
    const page = customerPage();
    page.store.set(new Map([["code", x(31)]]));
    page.hold("addresses", "a2", "street", x(201));
    page.hold("addresses", "a2", "zip", x(21));
    page.hold("addresses", "a3", "city", x(101));
    page.hold("contacts", "c2", "phone", x(51));
    page.hold("contacts", "c3", "name", x(201));
    expect(page.held()).toEqual(["code", "addresses:a2:street", "addresses:a2:zip", "addresses:a3:city", "contacts:c2:phone", "contacts:c3:name"]);
    return page;
  }

  it.each(["load", "rollbackLoad"] as const)("a reload through %s that no longer lists an address drops that row's entries and nothing else", async (through) => {
    const page = crowded();
    await page.reload({ ...STORED, addresses: STORED.addresses.filter((row) => row.id !== "a2") }, through);
    expect(page.held()).toEqual(["code", "addresses:a3:city", "contacts:c2:phone", "contacts:c3:name"]);
  });

  it.each(["load", "rollbackLoad"] as const)("a reload through %s that no longer lists a contact drops that row's entries and nothing else", async (through) => {
    const page = crowded();
    await page.reload({ ...STORED, contacts: STORED.contacts.filter((row) => row.id !== "c3") }, through);
    expect(page.held()).toEqual(["code", "addresses:a2:street", "addresses:a2:zip", "addresses:a3:city", "contacts:c2:phone"]);
  });

  it("a reload that lists every row drops nothing: the same overlay, not a copy", async () => {
    const page = crowded();
    const before = page.store.get();
    await page.reload(landed(STORED, null));
    expect(page.store.get()).toBe(before);
  });

  it("a reload that fails drops nothing", async () => {
    const page = crowded();
    const reading = page.load().catch(() => "failed");
    await settled();
    await page.failRead();
    expect(await reading).toBe("failed");
    expect(page.held()).toHaveLength(6);
  });

  it.each([
    ["addresses", "a2", ["code", "addresses:a3:city", "contacts:c2:phone", "contacts:c3:name"]],
    ["contacts", "c2", ["code", "addresses:a2:street", "addresses:a2:zip", "addresses:a3:city", "contacts:c3:name"]],
  ] as const)("a Delete of a row of %s that lands drops its entries though the read after it fails, so the row is still drawn", async (list, rowId, left) => {
    const page = crowded();
    const removing = page.remove(list, rowId);
    await settled();
    page.deletes()[0].resolve({ ok: true });
    await settled();
    // The delete landed and the page's read after it is out: nothing is dropped yet by a landing.
    await page.failRead();
    await removing;
    expect(page.rows()[list].map((row) => row.id)).toContain(rowId);
    expect(page.held()).toEqual(left);
    expect(page.setError.mock.calls.at(-1)?.[0]).toContain("Saved, but the page could not be refreshed");
  });

  it("a Delete whose answer could not be read committed: it drops the row's entries too", async () => {
    const page = crowded();
    const removing = page.remove("addresses", "a2");
    await settled();
    page.deletes()[0].reject(new UnreadableAnswerError(WRITE_ANSWER_UNREADABLE, { cause: new Error("cut off") }));
    await settled();
    await page.failRead();
    await removing;
    expect(page.held()).toEqual(["code", "addresses:a3:city", "contacts:c2:phone", "contacts:c3:name"]);
    expect(page.setAddressMessage.mock.calls.at(-1)).toEqual([WRITE_ANSWER_UNREADABLE]);
  });

  it("a Delete the server refuses drops nothing, and its sentence is in the row's card", async () => {
    const page = crowded();
    const removing = page.remove("contacts", "c2");
    await settled();
    page.deletes()[0].reject(new ApiError("Not allowed", 403));
    await removing;
    expect(page.held()).toHaveLength(6);
    expect(page.setContactMessage.mock.calls).toEqual([["Not allowed"]]);
    expect(page.gets()).toEqual([]);
  });
});

describe("a held row that would leave the list without being deleted is asked about first (the owner's answer 4)", () => {
  type Modal = { id: number; kind: string; title: string; body: string; confirm: string; danger: boolean };
  const question = () => currentModal() as Modal | null;
  const answer = async (agree: boolean) => { answerModal(question()!.id, agree); await settled(); };

  describe("unticking Show inactive", () => {
    it.each([
      ["addresses", "a3", "street", x(201), "Address 3: Street has unsaved changes. Hide inactive addresses and discard them?", "Hide inactive addresses and discard them?"],
      ["contacts", "c3", "phone", x(51), "Lee Old: Phone has unsaved changes. Hide inactive contacts and discard them?", "Hide inactive contacts and discard them?"],
    ] as const)("%s: an inactive row that holds a text is asked about, in the approved words", async (list, rowId, field, text, body, title) => {
      const page = customerPage(); page.hold(list, rowId, field, text);
      page.showInactive(list, false);
      expect(question()).toMatchObject({ kind: "confirm", title, body, confirm: "Discard", danger: true });
      // Nothing has changed while the question is open.
      expect(page.shows()[list]).toBe(true);
      expect(page.held()).toEqual([`${list}:${rowId}:${field}`]);
      expect(page.api).not.toHaveBeenCalled();
      await answer(false);
    });

    it("the owner's own example: the second address, inactive, holding a Street", () => {
      const rows: Rows = { ...copy(STORED), addresses: [address("a1"), address("a2", { active: false })] };
      const page = customerPage({ rows }); page.hold("addresses", "a2", "street", x(201));
      page.showInactive("addresses", false);
      expect(question()?.body).toBe("Address 2: Street has unsaved changes. Hide inactive addresses and discard them?");
    });

    it("it names only the leaving rows' boxes: not a header box, an active row of the list, or a row of the other list", async () => {
      const rows: Rows = { ...copy(STORED), addresses: [address("a1", { active: false }), address("a2"), address("a3", { active: false })] };
      const page = customerPage({ rows });
      page.store.set(new Map([["code", x(31)], ["orderNotes", x(4001)]]));
      page.hold("addresses", "a3", "zip", x(21));
      page.hold("addresses", "a2", "street", x(201));
      page.hold("addresses", "a1", "name", x(201));
      page.hold("addresses", "a3", "street", x(201));
      page.hold("contacts", "c3", "phone", x(51));
      page.showInactive("addresses", false);
      expect(question()?.body).toBe("Address 1: Name, Address 3: Street and Address 3: Zip have unsaved changes. Hide inactive addresses and discard them?");
      await answer(true);
      // Exactly those three are dropped, and the list is then hidden and read again.
      expect(page.held()).toEqual(["code", "orderNotes", "addresses:a2:street", "contacts:c3:phone"]);
      expect(page.shows()).toEqual({ addresses: false, contacts: true });
    });

    // The box is controlled by the flag asserted here; that the drawn box stays ticked is the
    // `enter-saves` flow's to see.
    it("Cancel does nothing: the Show inactive flag is not set, the text stays held, and nothing is read or sent", async () => {
      const page = customerPage(); page.hold("contacts", "c3", "phone", x(51));
      const before = page.store.get();
      page.showInactive("contacts", false);
      await answer(false);
      expect(page.setShowInactiveContacts).not.toHaveBeenCalled();
      expect(page.shows().contacts).toBe(true);
      expect(page.store.get()).toBe(before);
      expect(page.load).not.toHaveBeenCalled();
      expect(page.api).not.toHaveBeenCalled();
    });

    it("an agreed ask drops the entries at once, BEFORE the list is hidden and read again", async () => {
      const page = customerPage(); page.hold("addresses", "a3", "street", x(201));
      const heldWhenHidden: string[][] = [];
      page.setShowInactiveAddresses.mockImplementationOnce(() => { heldWhenHidden.push(page.held()); });
      page.showInactive("addresses", false);
      await answer(true);
      expect(page.setShowInactiveAddresses.mock.calls).toEqual([[false]]);
      expect(heldWhenHidden).toEqual([[]]);
      expect(page.held()).toEqual([]);
    });

    it("an agreed ask then hides the list: the page is read again without the inactive rows, and the row goes", async () => {
      const page = customerPage(); page.hold("addresses", "a3", "street", x(201));
      page.showInactive("addresses", false);
      await answer(true);
      expect(page.shows().addresses).toBe(false);
      expect(page.gets().map((r) => r.url)).toEqual([
        "/api/customers/cust-1", "/api/customers/cust-1/addresses", "/api/customers/cust-1/contacts?includeInactive=1",
      ]);
      // Dropped before that read was sent, not by its landing.
      expect(page.heldAtRequest[0]).toEqual([]);
      await page.answerRead({ ...STORED, addresses: STORED.addresses.slice(0, 2) });
      expect(page.rows().addresses.map((row) => row.id)).toEqual(["a1", "a2"]);
    });

    it("no ask when no leaving row holds a text: the list is hidden at once, in the click", () => {
      const page = customerPage();
      page.store.set(new Map([["code", x(31)]]));
      page.hold("addresses", "a2", "street", x(201)); // an ACTIVE row, which stays
      page.hold("contacts", "c3", "phone", x(51)); // the other list
      page.showInactive("addresses", false);
      expect(question()).toBeNull();
      // Synchronously, as before the hold: no tick between the click and the state change.
      expect(page.setShowInactiveAddresses.mock.calls).toEqual([[false]]);
      expect(page.held()).toEqual(["code", "addresses:a2:street", "contacts:c3:phone"]);
    });

    it("ticking Show inactive never asks, whatever is held", () => {
      const page = customerPage({ showInactive: false });
      page.hold("addresses", "a3", "street", x(201));
      page.showInactive("addresses", true);
      expect(question()).toBeNull();
      expect(page.setShowInactiveAddresses.mock.calls).toEqual([[true]]);
      expect(page.held()).toEqual(["addresses:a3:street"]);
    });

    it("the ask does not need the unsaved registry: a text held in the same tick is asked about with nothing registered", () => {
      const page = customerPage();
      const box = page.cell("contacts", "c3", "phone");
      box.focus(); box.type(x(51)); box.blur();
      // No effect has run: the registry has heard of nothing.
      expect(unsavedLabels()).toEqual([]);
      page.showInactive("contacts", false);
      expect(question()?.body).toBe("Lee Old: Phone has unsaved changes. Hide inactive contacts and discard them?");
    });

    it("the store is read live at the click, not from the render's snapshot: a handler built before the text was held still asks", () => {
      const page = customerPage();
      // The handler of a render in which nothing is held yet: its `holds.held` is empty.
      const click = page.showInactiveHandler("contacts");
      page.hold("contacts", "c3", "phone", x(51));
      click({ target: { checked: false } });
      expect(question()?.body).toBe("Lee Old: Phone has unsaved changes. Hide inactive contacts and discard them?");
      expect(page.setShowInactiveContacts).not.toHaveBeenCalled();
    });

    it("the leaving rows are the clicked render's own: with the rowsNow ref not yet caught up, the question is still asked", async () => {
      const page = customerPage(); page.hold("addresses", "a3", "street", x(201));
      // The ref as it stands before any effect has run: the lists the component mounted with.
      page.refLags({ addresses: [], contacts: [] });
      page.showInactive("addresses", false);
      expect(question()?.body).toBe("Address 3: Street has unsaved changes. Hide inactive addresses and discard them?");
      expect(page.setShowInactiveAddresses).not.toHaveBeenCalled();
      // The effect runs under the question; the answer then reads the newest lists.
      page.refLags(null);
      await answer(true);
      expect(page.held()).toEqual([]);
      expect(page.shows().addresses).toBe(false);
    });

    it("a page that is gone under the question does nothing on a yes", async () => {
      const page = customerPage(); page.hold("addresses", "a3", "street", x(201));
      page.showInactive("addresses", false);
      page.mounted.current = false;
      await answer(true);
      expect(page.setShowInactiveAddresses).not.toHaveBeenCalled();
      expect(page.held()).toEqual(["addresses:a3:street"]);
      expect(page.api).not.toHaveBeenCalled();
    });

    it("the store and the rows are read again after the answer: a row a reload made active under the question keeps its text", async () => {
      const page = customerPage();
      page.hold("addresses", "a3", "street", x(201));
      const rows: Rows = { ...copy(STORED), addresses: [address("a1", { active: false }), address("a2"), address("a3", { active: false })] };
      await page.reload(rows);
      page.hold("addresses", "a1", "name", x(201));
      page.showInactive("addresses", false);
      expect(question()?.body).toBe("Address 1: Name and Address 3: Street have unsaved changes. Hide inactive addresses and discard them?");
      // Under the question another session's change lands: the third address is active again.
      await page.reload({ ...rows, addresses: [rows.addresses[0], rows.addresses[1], address("a3")] });
      await answer(true);
      expect(page.held()).toEqual(["addresses:a3:street"]);
      expect(page.shows().addresses).toBe(false);
    });
  });

  describe("unticking a row's Active box while its list hides inactive rows", () => {
    it.each([
      ["addresses", "a2", "street", x(201), "Address 2: Street has unsaved changes. Mark Address 2 inactive and discard them?", "Mark Address 2 inactive and discard them?"],
      ["contacts", "c2", "phone", x(51), "Sam Roe: Phone has unsaved changes. Mark Sam Roe inactive and discard them?", "Mark Sam Roe inactive and discard them?"],
    ] as const)("%s: a row that holds a text is asked about, in the approved words", async (list, rowId, field, text, body, title) => {
      const page = customerPage({ showInactive: false }); page.hold(list, rowId, field, text);
      page.setActive(list, rowId, false);
      expect(question()).toMatchObject({ kind: "confirm", title, body, confirm: "Discard", danger: true });
      // Nothing has changed while the question is open: the box is still ticked and nothing is sent.
      expect(page.rows()).toEqual(STORED);
      expect(page.api).not.toHaveBeenCalled();
      await answer(false);
    });

    it("it names only that row's boxes, every one of them, in the order the row draws them", async () => {
      const page = customerPage({ showInactive: false });
      page.store.set(new Map([["phone", x(51)]]));
      page.hold("addresses", "a2", "zip", x(21));
      page.hold("addresses", "a1", "street", x(201));
      page.hold("addresses", "a2", "name", x(201));
      page.hold("contacts", "c2", "phone", x(51));
      page.setActive("addresses", "a2", false);
      expect(question()?.body).toBe("Address 2: Name and Address 2: Zip have unsaved changes. Mark Address 2 inactive and discard them?");
      await answer(true);
      expect(page.held()).toEqual(["phone", "addresses:a1:street", "contacts:c2:phone"]);
    });

    // The box is controlled by the row asserted here; that the drawn box stays ticked is the
    // `enter-saves` flow's to see.
    it("Cancel does nothing: the row stays active, the text stays held, and nothing is sent", async () => {
      const page = customerPage({ showInactive: false }); page.hold("contacts", "c2", "phone", x(51));
      const before = page.store.get();
      page.setActive("contacts", "c2", false);
      await answer(false);
      expect(page.rows()).toEqual(STORED);
      expect(page.store.get()).toBe(before);
      expect(page.saveContactField).not.toHaveBeenCalled();
      expect(page.api).not.toHaveBeenCalled();
    });

    it("an agreed ask drops the row's entries BEFORE the request, then marks the address inactive and reads the page again", async () => {
      const page = customerPage({ showInactive: false }); page.hold("addresses", "a2", "street", x(201));
      page.setActive("addresses", "a2", false);
      await answer(true);
      expect(sent(page)).toEqual([put({ list: "addresses", rowId: "a2" }, { active: false })]);
      expect(page.heldAtRequest[0]).toEqual([]);
      expect(page.rows().addresses[1].active).toBe(false);
      page.puts()[0].resolve({ ok: true });
      await settled();
      expect(page.load).toHaveBeenCalledOnce();
    });

    // The owner's answer 2 of 2026-11-29 (WORDING.md, "Five answers after the lane"): the page reads
    // its lists again after a contact's Active box is saved, as it does for an address, so a
    // contact marked inactive while inactive rows are hidden leaves at once. Before it the save
    // read nothing, and the row stayed drawn, inactive, until the next read.
    it("an agreed ask drops the contact's entries BEFORE the request, then marks it inactive and reads the page again: the row goes", async () => {
      const page = customerPage({ showInactive: false }); page.hold("contacts", "c2", "phone", x(51));
      page.setActive("contacts", "c2", false);
      await answer(true);
      expect(sent(page)).toEqual([put({ list: "contacts", rowId: "c2" }, { active: false })]);
      expect(page.heldAtRequest[0]).toEqual([]);
      // Nothing is read until the save has landed.
      expect(page.gets()).toEqual([]);
      page.puts()[0].resolve({ ok: true });
      await settled();
      expect(page.load).toHaveBeenCalledOnce();
      expect(page.rollbackLoad).not.toHaveBeenCalled();
      // The read is the page's own, with inactive contacts left out, and the row goes with it.
      expect(page.gets().map((r) => r.url)).toEqual(["/api/customers/cust-1", "/api/customers/cust-1/addresses", "/api/customers/cust-1/contacts"]);
      await page.answerRead({ ...STORED, contacts: STORED.contacts.filter((row) => row.active && row.id !== "c2") });
      expect(page.rows().contacts.map((row) => row.id)).toEqual(["c1"]);
      expect(page.held()).toEqual([]);
    });

    it("a contact that holds nothing, marked inactive: the save goes in the click, and once it lands the page is read again and the row goes", async () => {
      const page = customerPage({ showInactive: false });
      page.setActive("contacts", "c2", false);
      expect(question()).toBeNull();
      expect(page.saveContactField.mock.calls.map((call) => [call[0].id, call[1]])).toEqual([["c2", { active: false }]]);
      await settled();
      expect(page.load).not.toHaveBeenCalled();
      page.puts()[0].resolve({ ok: true });
      await settled();
      expect(page.load).toHaveBeenCalledOnce();
      await page.answerRead({ ...STORED, contacts: [STORED.contacts[0]] });
      expect(page.rows().contacts.map((row) => row.id)).toEqual(["c1"]);
      // The landing is `load`'s, so it clears the page's own line, as an address's does.
      expect(page.setError.mock.calls).toEqual([[null]]);
      expect(page.setContactMessage.mock.calls).toEqual([[null]]);
    });

    it("a contact's Active save the server refuses reads nothing more: its own rollback read is the one read, and the card keeps its sentence", async () => {
      const page = customerPage({ showInactive: false });
      page.setActive("contacts", "c2", false);
      await settled();
      page.puts()[0].reject(new ApiError("Not allowed", 403));
      await settled();
      expect(page.load).not.toHaveBeenCalled();
      expect(page.rollbackLoad).toHaveBeenCalledOnce();
      expect(page.gets()).toHaveLength(3);
      await page.answerRead(STORED);
      expect(page.rows()).toEqual(STORED);
      expect(page.setContactMessage.mock.calls).toEqual([["Not allowed"]]);
      expect(page.setError).not.toHaveBeenCalled();
    });

    it("the read after a contact's Active save that fails says nothing and leaves the row as the save left it, as an address's does", async () => {
      const page = customerPage({ showInactive: false });
      page.setActive("contacts", "c2", false);
      await settled();
      page.puts()[0].resolve({ ok: true });
      await settled();
      expect(page.load).toHaveBeenCalledOnce();
      await page.failRead();
      expect(page.setError).not.toHaveBeenCalled();
      expect(page.rows().contacts.map((row) => [row.id, row.active])).toEqual([["c1", true], ["c2", false], ["c3", false]]);
    });

    // Ticking a contact Active reads again too, because an address's Active save does in both
    // directions (`setAddressActive`) and the owner's answer is "after a contact's Active box is
    // saved". The read shows nothing new: the row was drawn (inactive rows are shown) and stays.
    it("ticking a contact Active reads the page again once the save lands, as ticking an address Active does", async () => {
      for (const list of ["contacts", "addresses"] as const) {
        const page = customerPage({ showInactive: true });
        const rowId = list === "contacts" ? "c3" : "a3";
        page.setActive(list, rowId, true);
        expect(question()).toBeNull();
        await settled();
        expect(sent(page)).toEqual([put({ list, rowId }, { active: true })]);
        page.puts()[0].resolve({ ok: true });
        await settled();
        expect(page.load, list).toHaveBeenCalledOnce();
      }
    });

    it("no other save of a contact reads the page again: a Phone that fits is one PUT and no read", async () => {
      const page = customerPage({ showInactive: false });
      const box = page.cell("contacts", "c2", "phone");
      box.focus(); box.type("555-0199"); box.blur();
      await settled();
      expect(sent(page)).toEqual([put({ list: "contacts", rowId: "c2" }, { phone: "555-0199" })]);
      page.puts()[0].resolve({ ok: true });
      await settled();
      expect(page.load).not.toHaveBeenCalled();
      expect(page.gets()).toEqual([]);
    });

    it("if the request is then refused the text stays discarded, as the operator agreed, and the save's own rollback restores the tick", async () => {
      const page = customerPage({ showInactive: false }); page.hold("contacts", "c2", "phone", x(51));
      page.setActive("contacts", "c2", false);
      await answer(true);
      page.puts()[0].reject(new ApiError("Not allowed", 403));
      await settled();
      expect(page.setContactMessage.mock.calls).toEqual([["Not allowed"]]);
      await page.answerRead(STORED);
      expect(page.rows()).toEqual(STORED);
      expect(page.held()).toEqual([]);
    });

    it("no ask while the list SHOWS inactive rows: the row stays drawn, so its text stays held and the save goes in the click", async () => {
      const page = customerPage({ showInactive: true }); page.hold("addresses", "a2", "street", x(201));
      page.setActive("addresses", "a2", false);
      expect(question()).toBeNull();
      // Synchronously, as before the hold: the save is called, and its optimistic untick lands, in the click.
      expect(page.saveAddressField.mock.calls.map((call) => [call[0].id, call[1]])).toEqual([["a2", { active: false }]]);
      expect(page.rows().addresses[1].active).toBe(false);
      await settled();
      expect(sent(page)).toEqual([put({ list: "addresses", rowId: "a2" }, { active: false })]);
      expect(page.held()).toEqual(["addresses:a2:street"]);
    });

    it("no ask for a row that holds no text, though another row and a header box do: the save goes in the click", async () => {
      const page = customerPage({ showInactive: false });
      page.store.set(new Map([["code", x(31)]]));
      page.hold("contacts", "c1", "phone", x(51));
      page.setActive("contacts", "c2", false);
      expect(question()).toBeNull();
      // Synchronously, as before the hold: the save is called, and its optimistic untick lands, in the click.
      expect(page.saveContactField.mock.calls.map((call) => [call[0].id, call[1]])).toEqual([["c2", { active: false }]]);
      expect(page.rows().contacts[1].active).toBe(false);
      await settled();
      expect(sent(page)).toEqual([put({ list: "contacts", rowId: "c2" }, { active: false })]);
      expect(page.held()).toEqual(["code", "contacts:c1:phone"]);
    });

    it("ticking a row Active never asks, though the row holds a text", async () => {
      const page = customerPage({ showInactive: false }); page.hold("addresses", "a3", "street", x(201));
      page.setActive("addresses", "a3", true);
      expect(question()).toBeNull();
      expect(page.rows().addresses[2].active).toBe(true);
      await settled();
      expect(sent(page)).toEqual([put({ list: "addresses", rowId: "a3" }, { active: true })]);
      expect(page.held()).toEqual(["addresses:a3:street"]);
    });

    it("the ask does not need the unsaved registry: a text held in the same tick is asked about with nothing registered", () => {
      const page = customerPage({ showInactive: false });
      const box = page.cell("addresses", "a2", "street");
      box.focus(); box.type(x(201)); box.blur();
      expect(unsavedLabels()).toEqual([]);
      page.setActive("addresses", "a2", false);
      expect(question()?.body).toBe("Address 2: Street has unsaved changes. Mark Address 2 inactive and discard them?");
    });

    it("the store is read live at the click, not from the render's snapshot: a handler built before the text was held still asks", () => {
      const page = customerPage({ showInactive: false });
      const click = page.setActiveHandler("addresses", "a2");
      page.hold("addresses", "a2", "street", x(201));
      click({ target: { checked: false } });
      expect(question()?.body).toBe("Address 2: Street has unsaved changes. Mark Address 2 inactive and discard them?");
      expect(page.saveAddressField).not.toHaveBeenCalled();
    });

    it("the row is the clicked render's own: with the rowsNow ref not yet caught up, the question is still asked, and names the row's place", async () => {
      const page = customerPage({ showInactive: false }); page.hold("contacts", "c2", "phone", x(51));
      page.refLags({ addresses: [], contacts: [] });
      page.setActive("contacts", "c2", false);
      expect(question()?.body).toBe("Sam Roe: Phone has unsaved changes. Mark Sam Roe inactive and discard them?");
      expect(page.saveContactField).not.toHaveBeenCalled();
      page.refLags(null);
      await answer(true);
      expect(sent(page)).toEqual([put({ list: "contacts", rowId: "c2" }, { active: false })]);
      expect(page.held()).toEqual([]);
    });

    it("after the answer the row is looked for in the NEWEST lists: a ref that never caught up finds none, and an agreed ask sends nothing", async () => {
      // What the page's rowsNow effect is for: without it the ref holds the lists the component
      // mounted with, and every agreed Mark inactive would end here.
      const page = customerPage({ showInactive: false }); page.hold("addresses", "a2", "street", x(201));
      page.setActive("addresses", "a2", false);
      page.refLags({ addresses: [], contacts: [] });
      await answer(true);
      expect(page.api).not.toHaveBeenCalled();
      expect(page.held()).toEqual(["addresses:a2:street"]);
    });

    it("a page that is gone under the question sends nothing on a yes", async () => {
      const page = customerPage({ showInactive: false }); page.hold("addresses", "a2", "street", x(201));
      page.setActive("addresses", "a2", false);
      page.mounted.current = false;
      await answer(true);
      expect(page.api).not.toHaveBeenCalled();
      expect(page.saveAddressField).not.toHaveBeenCalled();
      expect(page.held()).toEqual(["addresses:a2:street"]);
    });

    it("a row that is gone under the question (a reload no longer lists it) sends nothing on a yes", async () => {
      const page = customerPage({ showInactive: false }); page.hold("contacts", "c2", "phone", x(51));
      page.setActive("contacts", "c2", false);
      await page.reload({ ...STORED, contacts: STORED.contacts.filter((row) => row.id !== "c2") });
      await answer(true);
      expect(page.puts()).toEqual([]);
      expect(page.saveContactField).not.toHaveBeenCalled();
      // The landing took the row's text with it.
      expect(page.held()).toEqual([]);
    });
  });
});

describe("a held row cell is unsaved work, and badges its tab", () => {
  it("it registers under a name that carries its row, which no tab leaf lists: the badge is the page's own word to RecordTabs", () => {
    const page = customerPage(); const box = page.hold("addresses", "a2", "street", x(201));
    const key = "customer-row-held-boxes";
    // The registration HeldMark makes from the label the page hands it, applied by hand.
    markUnsaved(key, box.registersAs());
    try {
      expect(unsavedLabels()).toEqual(["Address 2: Street"]);
      expect([...tabsWithUnsaved(customerTabs(), unsavedLabels())]).toEqual([]);
      expect(page.alsoUnsaved()).toEqual(["addresses"]);
      expect(customerTabs().map((tab) => tab.key)).toContain("addresses");
    } finally { clearUnsaved(key); }
  });

  it.each([["addresses", "a2", "zip", x(21)], ["contacts", "c1", "name", x(201)]] as const)(
    "a held cell of %s badges Addresses & contacts, until it is restored", (list, rowId, field, text) => {
      const page = customerPage();
      expect(page.alsoUnsaved()).toBeUndefined();
      const box = page.hold(list, rowId, field, text);
      expect(page.alsoUnsaved()).toEqual(["addresses"]);
      box.focus(); box.restore();
      expect(page.alsoUnsaved()).toBeUndefined();
    });

  it("a held HEADER box badges no further tab: its own tab's leaf lists it", () => {
    const page = customerPage();
    page.store.set(new Map([["code", x(31)], ["invoiceFolder", x(1001)]]));
    expect(page.alsoUnsaved()).toBeUndefined();
  });

  it("the page reads the unsaved registry nowhere and uses no scope: its asks read the hold's store", () => {
    for (const name of ["useUnsavedPresent", "unsavedPresentInScope", "unsavedPresentExcluding", "askDiscard", "confirmDiscard", "useUnsavedSection", "SaveButton", "useUnsavedInScope"]) {
      expect(`${name}: ${mentions(PAGE_FILE, name)}`).toBe(`${name}: 0`);
    }
    // Its one ask, at the two places a row can leave without being deleted.
    expect(mentions(PAGE_FILE, "askDiscardNamed")).toBe(3);
  });
});

describe("no cell reads Saved and Not saved together", () => {
  it.each(CELLS)("$row $list $field: a held cell reads no Saved, over a value saved earlier in the visit", async (c) => {
    const page = customerPage(); const box = page.cell(c.list, c.rowId, c.field);
    box.focus(); box.type(c.fits); box.blur();
    await settled();
    page.puts()[0].resolve({ ok: true });
    await settled();
    expect(box.savedShown()).toBe(true);
    box.focus(); box.type(c.tooLong); box.blur();
    expect(box.savedShown()).toBe(false);
    // Typed, while held, to the very value saved earlier: still held, still no Saved.
    box.focus(); box.type(c.fits);
    expect(box.held()).toBe(c.fits);
    expect(box.savedShown()).toBe(false);
  });
});

describe("the eight cells in the page's source", () => {
  it.each(CELLS)("$row $list $field: its blur and its Enter are the hold's two commits over its cell, and it shows the held text", ({ list, field }) => {
    const tag = cellTag(list, field);
    const cellText = cellSource(list, field);
    const key = `heldKey("${list}", ${SPELLED[list].row}.id, "${field}")`;
    expect(tag.attr("value")).toBe(`cellShows(${cellText})`);
    expect(oneLine(tag.attr("onBlur"))).toBe(`(e) => onBlurCell(e, ${cellText})`);
    expect(oneLine(tag.attr("onKeyDown"))).toBe(`(e) => onEnterCell(e, ${cellText})`);
    expect(oneLine(tag.attr("onChange"))).toContain(`if (!typeHeld(holds.store, ${key}, v))`);
    expect(tag.text).toContain(`{...heldBoxAttributes(holds.held, ${key})}`);
    expect(tag.attr("readOnly")).toBe("!canEdit.allowed");
    // The row's name it is drawn with: an address by its place, a contact by its name.
    expect(placeSource(list, field)).toBe(list === "addresses" ? "addressPlace(index)" : "ct.name");
    const mark = oneTag("SavedMark", "its Saved mark", (t) => t.attr("show")?.includes(cellText) ?? false);
    expect(oneLine(mark.attr("show"))).toBe(
      `savedUnlessHeld(holds.held, ${key}, savedMarks.shows(\`${list === "addresses" ? "address" : "contact"}:\${${SPELLED[list].row}.id}:${field}\`, cellShows(${cellText})))`);
  });

  it("the page draws one HeldLine for every row cell, worded at render from the cell and the row's name", () => {
    const line = cellLineTag();
    expect(line.attr("label")).toBe("rowBoxLabel(place, cell.box)");
    expect(line.attr("boxName")).toBe("rowBoxName(place, cell.box)");
    expect(line.attr("sentence")).toBe("heldSentence(holds.held, cell.key, cell.box, place)");
    expect(line.attr("onRestore")).toBe("() => restoreHeld(holds.store, cell.key)");
    expect(mentions(PAGE_FILE, "cellLine")).toBe(9);
  });

  it("a cell's writes are reached from a handler alone: nothing a render builds holds a save", () => {
    const page = customerPage();
    const scope = { ...page.rows(), a: page.rows().addresses[0], ct: page.rows().contacts[0], heldKey, ADDRESS_TEXTS, CONTACT_TEXTS };
    const built = run<Record<string, unknown>>("addressCell(a, \"street\")", { ...scope, addressCell: constant("addressCell", scope) });
    expect(Object.keys(built).sort()).toEqual(["box", "field", "key", "list", "row", "stored"]);
    expect(Object.values(built).filter((value) => typeof value === "function")).toEqual([]);
  });

  it("the Add rows are forms, not self-saving cells: they ask the hold nothing", () => {
    const drafts = jsxTags(PAGE_FILE).filter((tag) => tag.name === "input" && /^(addrDraft|contactDraft)\./.test(tag.attr("value") ?? ""));
    expect(drafts).toHaveLength(8);
    for (const tag of drafts) expect(tag.text).not.toMatch(/typeHeld|heldBoxAttributes|onBlur/);
  });
});

// The harness above hands the page's handlers `mounted` and `rowsNow` itself, because no effect
// runs in node. So the two effects that keep them are pinned from the page's source, parsed: with
// either gone, or the second given a dependency list, every case above stays green while an
// agreed ask in the browser does nothing. The `enter-saves` flow drives both asks to an agreed
// outcome in a real browser; these pins are what a vitest run can hold.
describe("the two effects both asks rest on (source pins: no effect runs in a vitest case)", () => {
  /** Every `useEffect(…)` call in the page whose callback assigns `<ref>.current`. */
  function effectsWriting(ref: string): ts.CallExpression[] {
    const source = parse();
    const writes = (node: ts.Node) => all(node, ts.isBinaryExpression).some((b) =>
      b.operatorToken.kind === ts.SyntaxKind.EqualsToken && b.left.getText(source) === `${ref}.current`);
    return all(source, ts.isCallExpression).filter((call) =>
      ts.isIdentifier(call.expression) && call.expression.text === "useEffect" && call.arguments.length > 0 && writes(call.arguments[0]));
  }
  /** How many times the page assigns `<ref>.current`, in an effect or anywhere else. */
  const writesOf = (ref: string) => all(parse(), ts.isBinaryExpression).filter((b) =>
    b.operatorToken.kind === ts.SyntaxKind.EqualsToken && b.left.getText(parse()) === `${ref}.current`).length;

  it("rowsNow is brought up to date after EVERY render: one effect, with no dependency list", () => {
    expect(declared(PAGE_FILE, "rowsNow")).toEqual(["useRef<RowLists>({ addresses, contacts })"]);
    const effects = effectsWriting("rowsNow");
    expect(effects.map((call) => oneLine(call.getText(parse())))).toEqual(["useEffect(() => { rowsNow.current = { addresses, contacts }; })"]);
    // No second argument: a dependency list here would leave the ref on an older render's lists.
    expect(effects[0].arguments).toHaveLength(1);
    expect(writesOf("rowsNow")).toBe(1);
  });

  it("mounted is true from the mount and false from the unmount: one effect, run once", () => {
    expect(declared(PAGE_FILE, "mounted")).toEqual(["useRef(false)"]);
    const effects = effectsWriting("mounted");
    expect(effects.map((call) => oneLine(call.getText(parse())))).toEqual([
      "useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, [])",
    ]);
    expect(effects[0].arguments.map((argument) => argument.getText(parse()))[1]).toBe("[]");
    // The effect's two writes and no other: nothing else may switch the page's asks off or on.
    expect(writesOf("mounted")).toBe(2);
  });

  it("each ask reads the ref only after its answer, and proves the page is still mounted there", () => {
    const source = parse();
    /** Every READ of `<ref>.current` in the page (the effects' own writes are not reads), as the
     *  function it sits in and whether it comes after that function's awaited question. */
    const readsOf = (ref: string) => all(source, ts.isPropertyAccessExpression)
      .filter((node) => node.getText(source) === `${ref}.current`)
      .filter((node) => !(ts.isBinaryExpression(node.parent) && node.parent.left === node && node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken))
      .map((node) => {
        let within: ts.Node | undefined = node.parent;
        while (within !== undefined && !ts.isFunctionDeclaration(within)) within = within.parent;
        const asks = within === undefined ? [] : all(within, ts.isAwaitExpression).filter((awaited) =>
          ts.isCallExpression(awaited.expression) && awaited.expression.expression.getText(source) === "askDiscardNamed");
        return {
          in: within !== undefined && ts.isFunctionDeclaration(within) ? within.name?.text : undefined,
          afterItsAnswer: asks.length === 1 && node.getStart(source) > asks[0].getEnd(),
        };
      });
    const afterTheAnswerInBothAsks = [
      { in: "showInactiveRows", afterItsAnswer: true }, { in: "agreedToDiscardRow", afterItsAnswer: true },
    ];
    // Named, not counted. A read of `rowsNow` ahead of its question is the regression fix round 1
    // removed (lists an effect may not have caught up with), and a `mounted` check ahead of it
    // proves nothing, since the page cannot have gone before it asked. A third reader of either
    // must be a decision.
    // Ruling 3, part B (2026-11-30), a decision: Add address and Add contact read `rowsNow` too, for
    // the cursor alone (the ids before the add, then the ids once the reload is drawn). They ask
    // nothing, so neither read is a reader of a question's answer.
    const cursorReads = [
      { in: "addAddress", afterItsAnswer: false }, { in: "addAddress", afterItsAnswer: false },
      { in: "addContact", afterItsAnswer: false }, { in: "addContact", afterItsAnswer: false },
    ];
    expect(readsOf("rowsNow")).toEqual([...cursorReads, ...afterTheAnswerInBothAsks]);
    expect(readsOf("mounted")).toEqual(afterTheAnswerInBothAsks);
  });
});
