// Ruling 17, PR 6, Task 3 (WORDING-TABLE.md rows T-62, T-64, T-82, T-84, T-110 and T-116): a blank
// Customer code or Customer name, a saved contact's blank Name or an Email that is not an address,
// a blank Part number, and a saved inspection's Min above its Max are refused by the page, in the
// approved sentence, before anything is sent, and the box goes back to what it held at focus.
//
// Each box saves when it is left (or on Enter). No DOM runs here, so each case drives the box's
// OWN handlers: the `onFocus`, `onChange`, `onBlur` and `onKeyDown` expressions are read from the
// page's `<input>` and run (tests/helpers/source-lift.ts says why), over the page's own functions
// lifted from its source (the commit, the page's blur and Enter wrappers, and the save the commit
// hands a value to), the real edit guard or at-focus record, and a spy at every seam the save
// reaches: the page's state setter, its per-key queue, `api`, the save scope and the rollback
// read. A handler is rebuilt from the page's state before each event, as a render rebuilds it, so
// a row the handler closes over is the render's copy (for a contact's Name box that copy already
// holds the typed text when the box is left). "Nothing was sent" is read off the production save,
// and a box reverted to an inline save sends its blank and fails here.
//
// Too-long text is not judged by these checks: it is the hold's. The customer page's Customer
// code and Customer name, a saved contact's Name and Email, and the part page's Part number are
// held since ruling 17's PR 7b: their boxes commit through the hold (src/lib/held-boxes.ts), which
// hands a blank, and an Email that is not an address, to the page's check as before, and their
// too-long case here says so; every rule of the hold on those boxes is
// tests/customer-header-held-boxes.test.ts, tests/customer-row-held-boxes.test.ts and
// tests/part-identity-held-boxes.test.ts. A saved inspection's Min and Max are figures and are not
// held; the row's two texts are, in tests/inspection-held-boxes.test.ts. What this file does not prove: no browser
// runs, so that the input repaints from the page's state rests on its being controlled by it
// (the `value` attribute each box is found by). The servers' own refusals of the same values,
// unchanged, are in tests/blank-master-data-server.test.ts.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { all, run } from "./helpers/source-lift";
import { makeEditGuard } from "../src/lib/use-edit-guard";
import { commitHeld, heldBoxes, heldFocus, makeHeldStore, typeHeld } from "../src/lib/held-boxes";
import { heldKey, isHeld, released, shownText, typedBack } from "../src/lib/held-texts";
import { INSPECTION_TEXTS, inspectionKey, isInspectionText } from "../src/lib/inspection-holds";
import { isEnterCommit } from "../src/lib/enter-commit";
import { ADDRESS_TEXTS, CONTACT_TEXTS } from "../src/lib/customer-row-holds";
import { normalizeInvoiceFolder } from "../src/lib/invoice-folder-entry";
import { enterBox, focusRecord, leaveBox, noteFocus } from "../src/lib/focus-record";
import { decimalRefusal } from "../src/lib/decimal-entry";
import { requiredRefusal, textRefusal } from "../src/lib/text-entry";
import { emailRefusal, emailShapeRefusal } from "../src/lib/email-entry";
import {
  CONTACT_EMAIL, CONTACT_NAME, CUSTOMER_CODE, CUSTOMER_HEADER_TEXTS, CUSTOMER_NAME, CUSTOMER_PAGE_CODE, CUSTOMER_PAGE_NAME,
  customerHeaderRefusal, savedContactEmailRefusal, savedContactNameRefusal,
} from "../src/lib/customer-boxes";
import {
  INSPECTION_MAX, INSPECTION_MIN, MIN_ABOVE_MAX, PART_IDENTITY_TEXTS, PART_NUMBER, blankPartNumberRefusal, savedInspectionPairRefusal,
} from "../src/lib/part-boxes";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const CUSTOMER = "app/customers/[id]/page.tsx";
const PART = "app/parts/[id]/page.tsx";
const IDENTITY = "app/parts/[id]/IdentitySection.tsx";
const INSPECTIONS = "app/parts/[id]/InspectionsSection.tsx";

const parsed = new Map<string, ts.SourceFile>();
function parse(file: string): ts.SourceFile {
  if (!parsed.has(file)) {
    parsed.set(file, ts.createSourceFile(file, readFileSync(join(SRC, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
  }
  return parsed.get(file)!;
}
/** The one function declaration named `name` in `file`, run over `environment`. */
function fn<T>(file: string, name: string, environment: Record<string, unknown>): T {
  const source = parse(file);
  const found = all(source, ts.isFunctionDeclaration).filter((f) => f.name?.text === name);
  expect(found, `${file} declares function ${name} once`).toHaveLength(1);
  return run<T>(found[0].getText(source), environment);
}
/** The one `const name = …` in `file`, its initializer run over `environment`. */
function constant<T>(file: string, name: string, environment: Record<string, unknown>): T {
  const source = parse(file);
  const found = all(source, ts.isVariableDeclaration).filter((d) => ts.isIdentifier(d.name) && d.name.text === name && d.initializer);
  expect(found, `${file} declares const ${name} once`).toHaveLength(1);
  return run<T>(found[0].initializer!.getText(source), environment);
}
/** The attributes of the one `<input>` in `file` whose `value` attribute is exactly `{value}`,
 *  each as its expression's source (a string attribute as its text). */
function inputOf(file: string, value: string): Record<string, string> {
  const source = parse(file);
  const inputs = all(source, ts.isJsxSelfClosingElement).filter((el) => el.tagName.getText(source) === "input"
    && el.attributes.properties.some((p) => ts.isJsxAttribute(p) && p.name.getText(source) === "value"
      && p.initializer?.getText(source) === `{${value}}`));
  expect(inputs, `${file}: inputs whose value is {${value}}`).toHaveLength(1);
  const out: Record<string, string> = {};
  for (const p of inputs[0].attributes.properties) {
    if (!ts.isJsxAttribute(p) || !p.initializer) continue;
    out[p.name.getText(source)] = ts.isJsxExpression(p.initializer)
      ? p.initializer.expression!.getText(source) : (p.initializer as ts.StringLiteral).text;
  }
  return out;
}
const oneLine = (text: string) => text.replace(/\s+/g, " ");
/** Lets every promise a commit left running settle. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const enterKey = (value: string) => ({ key: "Enter", currentTarget: { value }, preventDefault() {} });

type Events = { focus(): void; type(text: string): void; blur(): void; enter(): void; shown(): string };

// ---------------------------------------------------------------------------------------------
// The customer page: the header's Customer code and Customer name, and a saved contact's Name and
// Email.

type CustomerState = { code: string; name: string; phone: string };
type ContactState = { id: string; name: string; email: string; phone: string };

function customerPage(answer: () => Promise<unknown> = async () => ({ ok: true })) {
  const editGuard = makeEditGuard();
  // The header's texts commit through the hold (ruling 17, PR 7b), over this overlay.
  const store = makeHeldStore();
  let c: CustomerState | null = { code: "ACME", name: "Acme Foundry", phone: "555-0100" };
  let contacts: ContactState[] = [
    { id: "ct-1", name: "Pat Lee", email: "pat@example.com", phone: "555-0101" },
    { id: "ct-2", name: "Sam Roe", email: "", phone: "" },
  ];
  const setC = vi.fn((next: CustomerState | null | ((cur: CustomerState | null) => CustomerState | null)) => {
    c = typeof next === "function" ? next(c) : next;
  });
  const setContacts = vi.fn((next: ContactState[] | ((cur: ContactState[]) => ContactState[])) => {
    contacts = typeof next === "function" ? next(contacts) : next;
  });
  const setError = vi.fn(); const setContactMessage = vi.fn();
  const api = vi.fn(answer);
  const serial = vi.fn((_key: string, send: () => Promise<unknown>) => send());
  const saveScope = { begin: vi.fn() };
  const savedMarks = { mark: vi.fn() };
  const rollbackLoad = vi.fn(async () => {});
  const invalidateHistory = vi.fn();
  const seams = { api, id: "cust-1", serial, saveScope, savedMarks, rollbackLoad, invalidateHistory };
  // The page's own saves, each behind a spy that counts its calls.
  const save = vi.fn(fn<(body: object) => Promise<boolean>>(CUSTOMER, "save",
    { ...seams, setC, setError, CUSTOMER_DECIMAL_FIELDS: new Set<string>() }));
  const saveContactField = vi.fn(fn<(ct: ContactState, patch: object) => Promise<void>>(CUSTOMER, "saveContactField",
    { ...seams, setContacts, setContactMessage }));
  const page = {
    setC, setContacts, setError, setContactMessage, save, saveContactField, editGuard,
    customerHeaderRefusal, savedContactNameRefusal, savedContactEmailRefusal,
  };
  const scope = {
    ...page,
    patchDraft: fn(CUSTOMER, "patchDraft", page),
    onBlurSave: fn(CUSTOMER, "onBlurSave", page),
    onEnterSave: fn(CUSTOMER, "onEnterSave", page),
    noteFocusC: constant(CUSTOMER, "noteFocusC", page),
    commitCustomerCode: fn(CUSTOMER, "commitCustomerCode", page),
    commitCustomerName: fn(CUSTOMER, "commitCustomerName", page),
    commitContactName: fn(CUSTOMER, "commitContactName", page),
    commitContactEmail: fn(CUSTOMER, "commitContactEmail", page),
  };
  // The header's own render scope, rebuilt per event: the hold's wiring closes over the customer
  // and the overlay as that render holds them. The folder's commit is not reached from these two
  // boxes, so it is a stand-in that fails the case if it is.
  const commitInvoiceFolder = () => { throw new Error("the Invoice folder's commit was reached from Customer code or name"); };
  const commitHeaderText = fn(CUSTOMER, "commitHeaderText", { ...scope, commitInvoiceFolder });
  const headerScope = () => {
    const base = {
      ...scope, c, holds: { store, held: store.get() }, commitHeaderText,
      heldBoxes, heldFocus, typeHeld, shownText, CUSTOMER_HEADER_TEXTS, normalizeInvoiceFolder,
    };
    const wiring = { ...base, heldHeader: constant(CUSTOMER, "heldHeader", base) };
    const withHold = { ...wiring, headerHold: constant(CUSTOMER, "headerHold", wiring) };
    return {
      ...withHold,
      noteFocus: constant(CUSTOMER, "noteFocus", withHold),
      onBlurHeld: fn(CUSTOMER, "onBlurHeld", withHold),
      onEnterHeld: fn(CUSTOMER, "onEnterHeld", withHold),
      boxShows: constant(CUSTOMER, "boxShows", withHold),
    };
  };
  // A contact row's render scope, rebuilt per event: its cells commit through the hold too (ruling
  // 17, PR 7b), over the same overlay, each through the cell the render builds for it.
  const rowScope = (ct: ContactState) => {
    const base = { ...scope, ct, holds: { store, held: store.get() }, heldBoxes, heldFocus, typeHeld, shownText, heldKey, ADDRESS_TEXTS, CONTACT_TEXTS };
    const cells = { ...base, addressCell: constant(CUSTOMER, "addressCell", base), contactCell: constant(CUSTOMER, "contactCell", base) };
    const writes = {
      ...cells, putBackCell: fn(CUSTOMER, "putBackCell", cells), commitCell: fn(CUSTOMER, "commitCell", cells),
      cellRefused: fn(CUSTOMER, "cellRefused", cells),
    };
    const half = { ...writes, heldCell: constant(CUSTOMER, "heldCell", writes) };
    const wired = { ...half, cellHold: constant(CUSTOMER, "cellHold", half), noteFocusCell: constant(CUSTOMER, "noteFocusCell", half) };
    return {
      ...wired, onBlurCell: fn(CUSTOMER, "onBlurCell", wired), onEnterCell: fn(CUSTOMER, "onEnterCell", wired),
      cellShows: constant(CUSTOMER, "cellShows", wired),
    };
  };
  function events(attrs: Record<string, string>, shown: () => string, row?: () => ContactState): Events {
    // Rebuilt per event: `ct` is the render's copy of the row, as the row's handlers close over it.
    const handler = <E>(name: string) => run<(e: E) => void>(attrs[name], row ? rowScope(row()) : headerScope());
    return {
      focus: () => handler("onFocus")({ target: { value: shown() } }),
      type: (text) => handler("onChange")({ target: { value: text } }),
      blur: () => handler("onBlur")({ target: { value: shown() } }),
      enter: () => handler("onKeyDown")(enterKey(shown())),
      shown,
    };
  }
  // What a header box shows is the page's own expression: the held text over the customer's.
  const header = (field: "code" | "name") => {
    const attrs = inputOf(CUSTOMER, `boxShows("${field}")`);
    return events(attrs, () => run<string>(attrs.value, headerScope()));
  };
  const contact = (id: string, field: "name" | "email") => {
    const row = () => contacts.find((r) => r.id === id)!;
    // What a cell shows is the page's own expression: the held text over the row's.
    const attrs = inputOf(CUSTOMER, `cellShows(contactCell(ct, "${field}"))`);
    return events(attrs, () => run<string>(attrs.value, rowScope(row())), row);
  };
  return {
    header, contact, state: () => c, contacts: () => contacts, held: () => store.get(),
    setC, setContacts, setError, setContactMessage, api, serial, saveScope, savedMarks, rollbackLoad, save, saveContactField,
  };
}

/** Nothing of a save ran: no call of it, no queue entry, no request, no registered save, no
 *  rollback read and no Saved mark. */
function nothingSent(page: { api: unknown; serial: unknown; saveScope: { begin: unknown }; savedMarks: { mark: unknown }; rollbackLoad?: unknown }, save: unknown) {
  expect(save).not.toHaveBeenCalled();
  expect(page.serial).not.toHaveBeenCalled();
  expect(page.api).not.toHaveBeenCalled();
  expect(page.saveScope.begin).not.toHaveBeenCalled();
  expect(page.savedMarks.mark).not.toHaveBeenCalled();
  if (page.rollbackLoad) expect(page.rollbackLoad).not.toHaveBeenCalled();
}

describe.each([
  { row: "T-62", field: "code" as const, stored: "ACME", sentence: "Customer code is required.", max: 30 },
  { row: "T-64", field: "name" as const, stored: "Acme Foundry", sentence: "Customer name is required.", max: 200 },
])("$row: the customer page's header, $field left blank", ({ field, stored, sentence, max }) => {
  it.each([[""], ["   "]])(`%j says ${JSON.stringify(sentence)} in the page's banner, sends nothing and puts the box back`, async (typed) => {
    const page = customerPage(); const box = page.header(field);
    box.focus(); box.type(typed); box.blur();
    await settled();
    expect(page.setError.mock.calls).toEqual([[sentence]]);
    expect(page.setContactMessage).not.toHaveBeenCalled();
    nothingSent(page, page.save);
    expect(box.shown()).toBe(stored);
    expect(page.state()).toEqual({ code: "ACME", name: "Acme Foundry", phone: "555-0100" });
  });

  it("Enter is refused as the blur is, and leaving the box after it sends and says nothing more", async () => {
    const page = customerPage(); const box = page.header(field);
    box.focus(); box.type(""); box.enter();
    expect(page.setError.mock.calls).toEqual([[sentence]]);
    expect(box.shown()).toBe(stored);
    box.blur();
    await settled();
    expect(page.setError.mock.calls).toEqual([[sentence]]);
    nothingSent(page, page.save);
    // Entered again, a second blank is refused again, back to the same text.
    box.focus(); box.type("  "); box.blur();
    expect(page.setError.mock.calls).toEqual([[sentence], [sentence]]);
    expect(box.shown()).toBe(stored);
  });

  it("a text still saves: one PUT of that field, trimmed, and the Saved mark", async () => {
    const page = customerPage(); const box = page.header(field);
    box.focus(); box.type(" Bolt Works "); box.blur();
    await settled();
    expect(page.api.mock.calls).toEqual([["/api/customers/cust-1", { method: "PUT", body: JSON.stringify({ [field]: "Bolt Works" }) }]]);
    expect(page.savedMarks.mark.mock.calls).toEqual([[field, "Bolt Works", { decimal: false }]]);
    expect(page.setError.mock.calls).toEqual([[null]]);
  });

  // Until ruling 17's PR 7b this text was still sent, and the server's `Too big` path showed in
  // the banner. It is the hold's now: tests/customer-header-held-boxes.test.ts holds every rule.
  it("a text that is too long is not judged by the blank check and is no longer sent: the box keeps it, held, and the customer keeps the stored value", async () => {
    const long = "X".repeat(max + 1);
    const page = customerPage(); const box = page.header(field);
    box.focus(); box.type(long); box.blur();
    await settled();
    nothingSent(page, page.save);
    expect(page.setError).not.toHaveBeenCalled();
    expect([...page.held()]).toEqual([[field, long]]);
    expect(box.shown()).toBe(long);
    expect(page.state()).toEqual({ code: "ACME", name: "Acme Foundry", phone: "555-0100" });
  });

  it("a text exactly at the limit is still sent, as before", async () => {
    const atLimit = "X".repeat(max);
    const page = customerPage(); const box = page.header(field);
    box.focus(); box.type(atLimit); box.blur();
    await settled();
    expect(page.api.mock.calls).toEqual([["/api/customers/cust-1", { method: "PUT", body: JSON.stringify({ [field]: atLimit }) }]]);
    expect(page.held().size).toBe(0);
  });
});

describe("T-82: a saved contact's Name left blank", () => {
  it.each([
    ["ct-1", "", "Pat Lee: Name is required."],
    ["ct-1", "   ", "Pat Lee: Name is required."],
    ["ct-2", "", "Sam Roe: Name is required."],
  ])("%s typed %j says %j in the Contacts card, sends nothing and puts the box back", async (id, typed, sentence) => {
    const page = customerPage(); const box = page.contact(id, "name");
    const before = structuredClone(page.contacts());
    box.focus(); box.type(typed); box.blur();
    await settled();
    expect(page.setContactMessage.mock.calls).toEqual([[sentence]]);
    expect(page.setError).not.toHaveBeenCalled();
    nothingSent(page, page.saveContactField);
    expect(page.contacts()).toEqual(before);
  });

  it("Enter is refused as the blur is, and leaving the box after it sends and says nothing more", async () => {
    const page = customerPage(); const box = page.contact("ct-1", "name");
    box.focus(); box.type(" "); box.enter();
    expect(page.setContactMessage.mock.calls).toEqual([["Pat Lee: Name is required."]]);
    expect(box.shown()).toBe("Pat Lee");
    box.blur();
    await settled();
    expect(page.setContactMessage.mock.calls).toEqual([["Pat Lee: Name is required."]]);
    nothingSent(page, page.saveContactField);
  });

  // Until ruling 17's PR 7b a name that was too long was still sent, and the server's `Too big`
  // path showed in the card. It is the hold's now: tests/customer-row-held-boxes.test.ts holds
  // every rule.
  it("a name still saves, trimmed, and one that is too long is no longer sent: the cell keeps it, held, and the row keeps the stored name", async () => {
    const page = customerPage(); const box = page.contact("ct-1", "name");
    box.focus(); box.type(" Pat Leigh "); box.blur();
    await settled();
    const long = "N".repeat(201);
    const other = page.contact("ct-2", "name");
    other.focus(); other.type(long); other.blur();
    await settled();
    expect(page.api.mock.calls).toEqual([
      ["/api/customers/cust-1/contacts/ct-1", { method: "PUT", body: JSON.stringify({ name: "Pat Leigh" }) }],
    ]);
    expect(page.setContactMessage.mock.calls).toEqual([[null]]);
    expect([...page.held()]).toEqual([["contacts:ct-2:name", long]]);
    expect(other.shown()).toBe(long);
    expect(page.contacts()[1]).toEqual({ id: "ct-2", name: "Sam Roe", email: "", phone: "" });
  });

  it("a name exactly at the limit is still sent, as before", async () => {
    const atLimit = "N".repeat(200);
    const page = customerPage(); const box = page.contact("ct-2", "name");
    box.focus(); box.type(atLimit); box.blur();
    await settled();
    expect(page.api.mock.calls).toEqual([["/api/customers/cust-1/contacts/ct-2", { method: "PUT", body: JSON.stringify({ name: atLimit }) }]]);
    expect(page.held().size).toBe(0);
  });
});

describe("T-84: a saved contact's Email that is not an address", () => {
  const SENTENCE = "Pat Lee: Email must be an email address, such as name@example.com.";
  it.each([
    ["ct-1", "nope", SENTENCE, "pat@example.com"],
    ["ct-1", " ", SENTENCE, "pat@example.com"],
    ["ct-1", " pat@example.com", SENTENCE, "pat@example.com"],
    // Not an address and too long: the field's first issue is its shape, as the server's is.
    ["ct-1", "x".repeat(300), SENTENCE, "pat@example.com"],
    ["ct-2", "sam@", "Sam Roe: Email must be an email address, such as name@example.com.", ""],
  ])("%s typed %j says %j in the Contacts card, sends nothing and puts the box back", async (id, typed, sentence, stored) => {
    const page = customerPage(); const box = page.contact(id, "email");
    const before = structuredClone(page.contacts());
    box.focus(); box.type(typed); box.blur();
    await settled();
    expect(page.setContactMessage.mock.calls).toEqual([[sentence]]);
    expect(page.setError).not.toHaveBeenCalled();
    nothingSent(page, page.saveContactField);
    expect(box.shown()).toBe(stored);
    expect(page.contacts()).toEqual(before);
  });

  it("Enter is refused as the blur is, and leaving the box after it sends and says nothing more", async () => {
    const page = customerPage(); const box = page.contact("ct-1", "email");
    box.focus(); box.type("nope"); box.enter();
    expect(page.setContactMessage.mock.calls).toEqual([[SENTENCE]]);
    expect(box.shown()).toBe("pat@example.com");
    box.blur();
    await settled();
    expect(page.setContactMessage.mock.calls).toEqual([[SENTENCE]]);
    nothingSent(page, page.saveContactField);
  });

  it("a blank Email still saves: it clears the address", async () => {
    const page = customerPage(); const box = page.contact("ct-1", "email");
    box.focus(); box.type(""); box.blur();
    await settled();
    expect(page.api.mock.calls).toEqual([["/api/customers/cust-1/contacts/ct-1", { method: "PUT", body: JSON.stringify({ email: "" }) }]]);
    expect(page.setContactMessage.mock.calls).toEqual([[null]]);
    expect(page.savedMarks.mark.mock.calls).toEqual([["contact:ct-1:email", ""]]);
  });

  // Until ruling 17's PR 7b a well-formed address that was too long was still sent. It is the
  // hold's now (the owner's answer 3 of 2026-11-29: only a too-long text that IS an address is
  // kept; one that is not is this check's, the fourth row of the table above).
  it("an address still saves, and a well-formed address that is too long is not judged here and is no longer sent: the cell keeps it, held", async () => {
    const page = customerPage(); const box = page.contact("ct-2", "email");
    box.focus(); box.type("sam@example.com"); box.blur();
    await settled();
    const long = `${"x".repeat(250)}@example.com`;
    const other = page.contact("ct-1", "email");
    other.focus(); other.type(long); other.blur();
    await settled();
    expect(page.api.mock.calls).toEqual([
      ["/api/customers/cust-1/contacts/ct-2", { method: "PUT", body: JSON.stringify({ email: "sam@example.com" }) }],
    ]);
    expect(page.setContactMessage.mock.calls).toEqual([[null]]);
    expect([...page.held()]).toEqual([["contacts:ct-1:email", long]]);
    expect(other.shown()).toBe(long);
    expect(page.contacts()[0].email).toBe("pat@example.com");
  });
});

// ---------------------------------------------------------------------------------------------
// The part page: Part number.

type PartState = { partNumber: string; name: string };

function partPage(answer: () => Promise<unknown> = async () => ({ ok: true })) {
  const editGuard = makeEditGuard();
  // The Part number commits through the hold (ruling 17, PR 7b), over this overlay.
  const store = makeHeldStore();
  let part: PartState | null = { partNumber: "12345", name: "Bracket" };
  const setPart = vi.fn((next: PartState | null | ((cur: PartState | null) => PartState | null)) => {
    part = typeof next === "function" ? next(part) : next;
  });
  const setError = vi.fn();
  const api = vi.fn(answer);
  const serial = vi.fn((_key: string, send: () => Promise<unknown>) => send());
  const saveScope = { begin: vi.fn() };
  const savedMarks = { mark: vi.fn() };
  const rollbackLoad = vi.fn(async () => {});
  // The page's save and its typing updater, as the section is handed them, then the section's own.
  const pageEnv = { setPart, setError, api, id: "part-1", serial, saveScope, rollbackLoad, invalidateHistory: vi.fn() };
  const saveField = vi.fn(fn<(body: object) => Promise<boolean>>(PART, "save", pageEnv));
  const section = { editGuard, onError: setError, patchDraft: fn(PART, "patchDraft", pageEnv), saveField, savedMarks, blankPartNumberRefusal };
  const save = vi.fn(fn<(patch: object) => Promise<boolean>>(IDENTITY, "save", section));
  const commitPartNumber = vi.fn(fn<(text: string, atFocus: string) => void | false>(IDENTITY, "commitPartNumber", { ...section, save }));
  const commits = { ...section, save, commitPartNumber };
  const commitIdentityText = fn(IDENTITY, "commitIdentityText", commits);
  // One render's scope: what the box's handlers close over, the part as it then stands.
  const scope = () => {
    const base = { ...commits, commitIdentityText, part, holds: { store, held: store.get() }, heldBoxes, heldFocus, typeHeld, shownText, PART_IDENTITY_TEXTS };
    const wiring = { ...base, heldIdentity: constant<object>(IDENTITY, "heldIdentity", base) };
    const withHold = { ...wiring, identityHold: constant<() => object>(IDENTITY, "identityHold", wiring) };
    return {
      ...withHold,
      noteHeld: constant(IDENTITY, "noteHeld", withHold),
      onBlurHeld: fn(IDENTITY, "onBlurHeld", withHold),
      onEnterHeld: fn(IDENTITY, "onEnterHeld", withHold),
      boxShows: constant(IDENTITY, "boxShows", withHold),
    };
  };
  const attrs = inputOf(IDENTITY, 'boxShows("partNumber")');
  const handler = <E>(name: string) => run<(e: E) => void>(attrs[name], scope());
  const shown = () => run<string>(attrs.value, scope());
  const box: Events = {
    focus: () => handler("onFocus")({ target: { value: shown() } }),
    type: (text) => handler("onChange")({ target: { value: text } }),
    blur: () => handler("onBlur")({ target: { value: shown() } }),
    enter: () => handler("onKeyDown")(enterKey(shown())),
    shown,
  };
  return {
    box, state: () => part, setPart, setError, api, serial, saveScope, savedMarks, rollbackLoad, save, saveField, commitPartNumber,
    held: () => store.get(),
  };
}

describe("T-110: the part page's Part number left blank", () => {
  const SENTENCE = "Part number is required.";
  it.each([[""], ["   "]])(`%j says ${JSON.stringify(SENTENCE)} in the page's banner, sends nothing and puts the box back`, async (typed) => {
    const page = partPage();
    page.box.focus(); page.box.type(typed); page.box.blur();
    await settled();
    expect(page.setError.mock.calls).toEqual([[SENTENCE]]);
    nothingSent(page, page.save);
    expect(page.saveField).not.toHaveBeenCalled();
    expect(page.state()).toEqual({ partNumber: "12345", name: "Bracket" });
  });

  it("Enter is refused as the blur is, and leaving the box after it sends and says nothing more", async () => {
    const page = partPage();
    page.box.focus(); page.box.type(""); page.box.enter();
    expect(page.setError.mock.calls).toEqual([[SENTENCE]]);
    expect(page.box.shown()).toBe("12345");
    page.box.blur();
    await settled();
    expect(page.setError.mock.calls).toEqual([[SENTENCE]]);
    nothingSent(page, page.save);
  });

  it("a part number still saves: one PATCH, trimmed, and the Saved mark", async () => {
    const page = partPage();
    page.box.focus(); page.box.type(" 12345-B "); page.box.blur();
    await settled();
    expect(page.api.mock.calls).toEqual([["/api/parts/part-1", { method: "PATCH", body: JSON.stringify({ partNumber: "12345-B" }) }]]);
    expect(page.savedMarks.mark.mock.calls).toEqual([["partNumber", "12345-B", { decimal: false }]]);
    expect(page.setError.mock.calls).toEqual([[null]]);
  });

  // Since PR 7b the hold answers a part number past its limit before the box's commit is reached:
  // nothing is sent, the text stays in its box, and the part keeps the stored number. Every rule
  // of it is tests/part-identity-held-boxes.test.ts; this case holds the seam with the blank check.
  it("a part number that is too long is not judged by the blank check and is no longer sent: the box keeps it, held, and the part keeps the stored number", async () => {
    const long = "9".repeat(61);
    const page = partPage();
    page.box.focus(); page.box.type(long); page.box.blur();
    await settled();
    nothingSent(page, page.save);
    expect(page.commitPartNumber).not.toHaveBeenCalled();
    expect(page.setError).not.toHaveBeenCalled();
    expect([...page.held()]).toEqual([["partNumber", long]]);
    expect(page.box.shown()).toBe(long);
    expect(page.state()).toEqual({ partNumber: "12345", name: "Bracket" });
  });

  it("a part number exactly at the limit is still sent, as before", async () => {
    const atLimit = "9".repeat(60);
    const page = partPage();
    page.box.focus(); page.box.type(atLimit); page.box.blur();
    await settled();
    expect(page.api.mock.calls).toEqual([["/api/parts/part-1", { method: "PATCH", body: JSON.stringify({ partNumber: atLimit }) }]]);
    expect(page.held().size).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
// The part page: a saved inspection's Min and Max.

type InspectionState = {
  id: string; inspectionCodeId: string; inspectionCodeName: string;
  min: number | string | null; max: number | string | null; sampleQty: string; location: string;
};

function inspections(stored: Partial<InspectionState> = {}, answer: () => Promise<unknown> = async () => ({ ok: true })) {
  let rows: InspectionState[] = [
    { id: "r1", inspectionCodeId: "c1", inspectionCodeName: "Hardness", min: 40, max: 50, sampleQty: "8", location: "hub", ...stored },
    { id: "r2", inspectionCodeId: "c2", inspectionCodeName: "Case Depth", min: null, max: null, sampleQty: "", location: "" },
  ];
  const codes = [{ id: "c1", name: "Hardness" }, { id: "c2", name: "Case Depth" }];
  const setRows = vi.fn((next: InspectionState[] | ((cur: InspectionState[]) => InspectionState[])) => {
    rows = typeof next === "function" ? next(rows) : next;
  });
  const onError = vi.fn();
  const api = vi.fn(answer);
  const saveScope = { begin: vi.fn() };
  const savedMarks = { mark: vi.fn() };
  const load = vi.fn(async () => {});
  const focus = { current: focusRecord() };
  // The row's two texts commit through the hold since PR 7b, over this overlay; Min and Max do
  // not, and the section's blur and Enter pass a figure straight to the record, as before.
  const holds = { store: makeHeldStore() };
  const section = {
    setRows, onError, api, partId: "part-1", saveScope, savedMarks, load, invalidateHistory: vi.fn(), codes, focus,
    decimalRefusal, INSPECTION_MIN, INSPECTION_MAX, savedInspectionPairRefusal, noteFocus, leaveBox, enterBox,
    holds, isEnterCommit, commitHeld, isHeld, released, typedBack, isInspectionText, inspectionKey, INSPECTION_TEXTS,
  };
  const boxKey = constant<(id: string, field: string) => string>(INSPECTIONS, "boxKey", section);
  const setRowField = fn(INSPECTIONS, "setRowField", section);
  const saveRow = vi.fn(fn<(id: string, patch: object) => Promise<boolean>>(INSPECTIONS, "saveRow", section));
  const saveBox = fn(INSPECTIONS, "saveBox", { ...section, boxKey, saveRow });
  function box(id: string, field: "min" | "max"): Events {
    const attrs = inputOf(INSPECTIONS, `r.${field} ?? ""`);
    const row = () => rows.find((r) => r.id === id)!;
    const shown = () => String(row()[field] ?? "");
    // Rebuilt per event: `rows` is the render's copy, which the commit reads the row from.
    const handler = <E>(name: string) => {
      const base = { ...section, rows, boxKey, setRowField, saveRow, saveBox };
      const render = { ...base, storedText: constant(INSPECTIONS, "storedText", base) };
      const commitInspectionLimit = fn(INSPECTIONS, "commitInspectionLimit", render);
      const commitText = fn(INSPECTIONS, "commitText", render);
      const beforeTextCommit = fn(INSPECTIONS, "beforeTextCommit", render);
      const commitBox = fn(INSPECTIONS, "commitBox", { ...render, commitInspectionLimit, commitText });
      const scope = {
        ...render, r: row(), commitBox,
        noteBox: constant(INSPECTIONS, "noteBox", render),
        blurSave: fn(INSPECTIONS, "blurSave", { ...render, commitBox, beforeTextCommit }),
        enterSave: fn(INSPECTIONS, "enterSave", { ...render, commitBox, beforeTextCommit }),
      };
      return run<(e: E) => void>(attrs[name], scope);
    };
    return {
      focus: () => handler("onFocus")({ target: { value: shown() } }),
      type: (text) => handler("onChange")({ target: { value: text } }),
      blur: () => handler("onBlur")({ target: { value: shown() } }),
      enter: () => handler("onKeyDown")(enterKey(shown())),
      shown,
    };
  }
  return { box, rows: () => rows, setRows, onError, api, saveScope, savedMarks, load, saveRow };
}

function nothingSentOfTheRow(page: ReturnType<typeof inspections>) {
  expect(page.saveRow).not.toHaveBeenCalled();
  expect(page.api).not.toHaveBeenCalled();
  expect(page.saveScope.begin).not.toHaveBeenCalled();
  expect(page.savedMarks.mark).not.toHaveBeenCalled();
  expect(page.load).not.toHaveBeenCalled();
}

describe("T-116: a saved inspection's Min above its Max", () => {
  const SENTENCE = "Hardness: Min cannot be more than Max.";

  it.each([
    // The box, what the row holds on the other side, what is typed.
    ["min", { max: 50 }, "60"],
    ["min", { max: 50 }, "50.0001"],
    ["min", { max: "50" }, "60"], // the other side as the text a save of it left in the row
    ["min", { max: 0 }, "0.5"],
    ["max", { min: 40 }, "30"],
    ["max", { min: 40 }, "39.9999"],
    ["max", { min: "40.5" }, "40"],
    ["max", { min: 40 }, "0"],
  ] as const)(`the %s box, the row holding %j, typed %j: ${JSON.stringify(SENTENCE)} in the section, nothing sent, the box back`, async (field, stored, typed) => {
    const page = inspections(stored); const box = page.box("r1", field);
    const before = structuredClone(page.rows());
    const held = box.shown();
    box.focus(); box.type(typed); box.blur();
    await settled();
    expect(page.onError.mock.calls).toEqual([[SENTENCE]]);
    nothingSentOfTheRow(page);
    // The box shows its text at focus again (as a refused decimal's does: the text, where the row
    // loaded a number), and nothing else of the row or its neighbour moved.
    expect(box.shown()).toBe(held);
    expect(page.rows()).toEqual([{ ...before[0], [field]: held }, before[1]]);
  });

  it("the row is named by the code it holds now", async () => {
    const page = inspections({ inspectionCodeId: "c2" }); const box = page.box("r1", "min");
    box.focus(); box.type("60"); box.blur();
    expect(page.onError.mock.calls).toEqual([["Case Depth: Min cannot be more than Max."]]);
  });

  it("Enter is refused as the blur is, and leaving the box after it sends and says nothing more", async () => {
    const page = inspections(); const box = page.box("r1", "min");
    box.focus(); box.type("60"); box.enter();
    expect(page.onError.mock.calls).toEqual([[SENTENCE]]);
    expect(box.shown()).toBe("40");
    box.blur();
    await settled();
    expect(page.onError.mock.calls).toEqual([[SENTENCE]]);
    nothingSentOfTheRow(page);
  });

  it.each([
    // Equal passes, however it is spelled; a blank other side passes; a cleared box passes.
    ["min", { max: 50 }, "50", { min: "50" }],
    ["min", { max: 50 }, "50.0", { min: "50.0" }],
    ["max", { min: 40 }, "40", { max: "40" }],
    ["min", { max: null }, "900", { min: "900" }],
    ["min", { max: "" }, "900", { min: "900" }],
    ["max", { min: null }, "0", { max: "0" }],
    ["min", { max: 50 }, "", { min: null }],
    ["min", { max: 50 }, "  ", { min: null }],
    ["max", { min: 40 }, "", { max: null }],
    ["min", { max: 50 }, "45", { min: "45" }],
    ["max", { min: 40 }, "45.5", { max: "45.5" }],
  ] as const)("the %s box, the row holding %j, typed %j is saved: one PATCH of %j", async (field, stored, typed, patch) => {
    const page = inspections(stored); const box = page.box("r1", field);
    box.focus(); box.type(typed); box.blur();
    await settled();
    expect(page.api.mock.calls).toEqual([["/api/parts/part-1/inspections/r1", { method: "PATCH", body: JSON.stringify(patch) }]]);
    expect(page.onError.mock.calls).toEqual([[null]]);
  });

  it.each([
    ["min", "-1", "Hardness, Min: cannot be negative."],
    ["min", "1e3", "Hardness, Min: enter a number without $ or commas, such as 0.36."],
    ["min", "abc", "Hardness, Min: enter a number without $ or commas, such as 0.36."],
    ["min", "60.12345", "Hardness, Min: use at most 4 digits after the point."],
    ["min", "1234567", "Hardness, Min: must be less than 1,000,000."],
    ["max", "-5", "Hardness, Max: cannot be negative."],
  ] as const)("a %s of %j that its own box refuses answers the decimal sentence first, unchanged: %s", async (field, typed, sentence) => {
    const page = inspections(); const box = page.box("r1", field);
    box.focus(); box.type(typed); box.blur();
    await settled();
    expect(page.onError.mock.calls).toEqual([[sentence]]);
    nothingSentOfTheRow(page);
    expect(box.shown()).toBe(field === "min" ? "40" : "50");
  });

  it("the server's own refusal stays the backstop, in its own words: a Max changed elsewhere", async () => {
    // The page holds Max 50 and passes a Min of 45; the server, holding another Max, refuses.
    const page = inspections({}, async () => { throw new Error("min cannot exceed max"); });
    const box = page.box("r1", "min");
    box.focus(); box.type("45"); box.blur();
    await settled();
    expect(page.api).toHaveBeenCalledTimes(1);
    expect(page.onError.mock.calls).toEqual([["min cannot exceed max"]]);
    expect(page.load).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------------------------
// The leaves.

describe("the leaves answer the approved sentence, and nothing for a text that is only too long", () => {
  const address = (n: number) => `${"x".repeat(n - "@example.com".length)}@example.com`;

  it("requiredRefusal: a blank is refused, spaces alone only where the box's schema trims, and no length is judged", () => {
    expect(requiredRefusal("", PART_NUMBER)).toBe("Part number is required.");
    expect(requiredRefusal("  ", PART_NUMBER)).toBe("Part number is required.");
    expect(requiredRefusal("", CONTACT_NAME, "Pat Lee")).toBe("Pat Lee: Name is required.");
    // A box whose schema does not trim holds three characters when it holds three spaces.
    expect(requiredRefusal("   ", { label: "Phone", max: 50 })).toBeNull();
    expect(requiredRefusal("", { label: "Phone", max: 50 })).toBe("Phone is required.");
    expect(requiredRefusal("9".repeat(61), PART_NUMBER)).toBeNull();
    expect(textRefusal("9".repeat(61), PART_NUMBER, { required: true })).toBe("Part number must be at most 60 characters.");
    expect(requiredRefusal("12345", PART_NUMBER)).toBeNull();
  });

  it("the customer header: its own labels over the Add row's limits, stated once", () => {
    expect(CUSTOMER_PAGE_CODE).toEqual({ ...CUSTOMER_CODE, label: "Customer code" });
    expect(CUSTOMER_PAGE_NAME).toEqual({ ...CUSTOMER_NAME, label: "Customer name" });
    expect(CUSTOMER_PAGE_CODE.max).toBe(30); expect(CUSTOMER_PAGE_NAME.max).toBe(200);
    expect([CUSTOMER_PAGE_CODE.trim, CUSTOMER_PAGE_NAME.trim]).toEqual([true, true]);
    expect(customerHeaderRefusal("code", "")).toBe("Customer code is required.");
    expect(customerHeaderRefusal("code", " \t ")).toBe("Customer code is required.");
    expect(customerHeaderRefusal("name", "")).toBe("Customer name is required.");
    expect(customerHeaderRefusal("name", "   ")).toBe("Customer name is required.");
    expect(customerHeaderRefusal("code", "X".repeat(31))).toBeNull();
    expect(customerHeaderRefusal("name", "X".repeat(201))).toBeNull();
    expect(customerHeaderRefusal("code", "ACME")).toBeNull();
  });

  it("a saved contact: Name and Email under the row's name", () => {
    expect(savedContactNameRefusal("", "Pat Lee")).toBe("Pat Lee: Name is required.");
    expect(savedContactNameRefusal("  ", "Pat Lee")).toBe("Pat Lee: Name is required.");
    expect(savedContactNameRefusal("N".repeat(201), "Pat Lee")).toBeNull();
    expect(savedContactNameRefusal("Pat", "Pat Lee")).toBeNull();
    expect(savedContactEmailRefusal("nope", "Pat Lee")).toBe("Pat Lee: Email must be an email address, such as name@example.com.");
    expect(savedContactEmailRefusal(" ", "Pat Lee")).toBe("Pat Lee: Email must be an email address, such as name@example.com.");
    expect(savedContactEmailRefusal("", "Pat Lee")).toBeNull();
    expect(savedContactEmailRefusal("pat@example.com", "Pat Lee")).toBeNull();
    expect(savedContactEmailRefusal(address(200), "Pat Lee")).toBeNull();
    // Too long and well formed: the Add row's sentence, and nothing here.
    expect(savedContactEmailRefusal(address(201), "Pat Lee")).toBeNull();
    expect(emailRefusal(address(201), CONTACT_EMAIL, "Pat Lee")).toBe("Pat Lee: Email must be at most 200 characters.");
    expect(emailShapeRefusal(address(201), CONTACT_EMAIL)).toBeNull();
    expect(emailShapeRefusal("nope", CONTACT_EMAIL)).toBe("Email must be an email address, such as name@example.com.");
  });

  it("a part number", () => {
    expect(blankPartNumberRefusal("")).toBe("Part number is required.");
    expect(blankPartNumberRefusal("   ")).toBe("Part number is required.");
    expect(blankPartNumberRefusal("9".repeat(61))).toBeNull();
    expect(blankPartNumberRefusal("12345")).toBeNull();
  });

  it("a saved inspection's pair: the figure being saved against the row's other side", () => {
    expect(MIN_ABOVE_MAX).toBe("Min cannot be more than Max.");
    expect(savedInspectionPairRefusal("min", "60", 50, "Hardness")).toBe("Hardness: Min cannot be more than Max.");
    expect(savedInspectionPairRefusal("max", "30", 40, "Hardness")).toBe("Hardness: Min cannot be more than Max.");
    expect(savedInspectionPairRefusal("min", "60", "50", "Hardness")).toBe("Hardness: Min cannot be more than Max.");
    expect(savedInspectionPairRefusal("min", "50", 50, "Hardness")).toBeNull();
    expect(savedInspectionPairRefusal("min", "50.", "50.0", "Hardness")).toBeNull();
    expect(savedInspectionPairRefusal("min", "60", null, "Hardness")).toBeNull();
    expect(savedInspectionPairRefusal("min", "60", undefined, "Hardness")).toBeNull();
    expect(savedInspectionPairRefusal("min", "60", "", "Hardness")).toBeNull();
    expect(savedInspectionPairRefusal("min", "", 50, "Hardness")).toBeNull();
    expect(savedInspectionPairRefusal("max", "60", 40, "Hardness")).toBeNull();
    // A figure its own box refuses is that box's sentence, not the pair's: read by the one rule,
    // `1e3` is no figure (Number() would take it as 1000).
    expect(savedInspectionPairRefusal("min", "1e3", 50, "Hardness")).toBeNull();
    expect(savedInspectionPairRefusal("min", "-1", 50, "Hardness")).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// Wiring, read from the source.

describe("each box hands its blur and its Enter to its commit, and names what the leaf names", () => {
  // The part page's Part number commits through the hold since PR 7b, as the customer page's two
  // do below: the box hands its blur and its Enter to the hold by its key, and the hold hands a
  // text it does not keep to the section's one adapter, which hands a part number to the commit
  // it always had. Trimmed as before: the hold takes the guard's trim from the box.
  it("the part page's Part number box: onBlurHeld(e, key), the same on Enter, reaching commitPartNumber, under the leaf's label", () => {
    const attrs = inputOf(IDENTITY, 'boxShows("partNumber")');
    expect(oneLine(attrs.onBlur)).toBe('(e) => onBlurHeld(e, "partNumber")');
    expect(oneLine(attrs.onKeyDown)).toBe('(e) => onEnterHeld(e, "partNumber")');
    expect(attrs["aria-label"]).toBe(PART_NUMBER.label);
    expect(PART_NUMBER.trim).toBe(true);
    expect(PART_IDENTITY_TEXTS.partNumber).toBe(PART_NUMBER);
    const reached = vi.fn(() => false as const);
    const save = vi.fn();
    const adapter = fn<(key: string, text: string, atFocus: string) => unknown>(IDENTITY, "commitIdentityText", { commitPartNumber: reached, save });
    expect(adapter("partNumber", "", "12345")).toBe(false);
    expect(reached.mock.calls).toEqual([["", "12345"]]);
    expect(save).not.toHaveBeenCalled();
  });

  // The customer page's two commit through the hold since PR 7b: the box hands its blur and its
  // Enter to the hold by its key, and the hold hands a text it does not keep to the page's one
  // adapter, which hands each of these boxes' to the commit it always had. Trimmed as before: the
  // hold takes the guard's trim from the box (`CUSTOMER_PAGE_CODE.trim`).
  it.each([
    ["code", "commitCustomerCode", CUSTOMER_PAGE_CODE],
    ["name", "commitCustomerName", CUSTOMER_PAGE_NAME],
  ] as const)("the customer page's %s box: onBlurHeld(e, key), the same on Enter, reaching %s, under the leaf's label", (key, commit, box) => {
    const attrs = inputOf(CUSTOMER, `boxShows("${key}")`);
    expect(oneLine(attrs.onBlur)).toBe(`(e) => onBlurHeld(e, "${key}")`);
    expect(oneLine(attrs.onKeyDown)).toBe(`(e) => onEnterHeld(e, "${key}")`);
    expect(attrs["aria-label"]).toBe(box.label);
    expect(box.trim).toBe(true);
    expect(CUSTOMER_HEADER_TEXTS[key].box).toBe(box);
    const reached = vi.fn(() => false as const);
    const others = { commitCustomerCode: vi.fn(), commitCustomerName: vi.fn(), commitInvoiceFolder: vi.fn(), save: vi.fn() };
    const adapter = fn<(key: string, text: string, atFocus: string) => unknown>(CUSTOMER, "commitHeaderText", { ...others, [commit]: reached });
    expect(adapter(key, "", "ACME")).toBe(false);
    expect(reached.mock.calls).toEqual([["", "ACME"]]);
    for (const [name, other] of Object.entries(others)) if (name !== commit) expect(other).not.toHaveBeenCalled();
  });

  // A saved contact's two commit through the hold since PR 7b, as the header's do: the cell hands
  // its blur and its Enter to the hold with the cell the render built, and the hold hands a text
  // it does not keep to the page's one adapter, which hands each cell's to the commit it always
  // had. The Name is trimmed as before: the hold takes the guard's trim from the box.
  it.each([
    ["name", "commitContactName", CONTACT_NAME],
    ["email", "commitContactEmail", CONTACT_EMAIL],
  ] as const)("a saved contact's %s cell: onBlurCell(e, cell), the same on Enter, reaching %s", (field, commit, box) => {
    const cell = `contactCell(ct, "${field}")`;
    const attrs = inputOf(CUSTOMER, `cellShows(${cell})`);
    expect(oneLine(attrs.onBlur)).toBe(`(e) => onBlurCell(e, ${cell})`);
    expect(oneLine(attrs.onKeyDown)).toBe(`(e) => onEnterCell(e, ${cell})`);
    expect(box.trim ?? false).toBe(field === "name");
    expect(CONTACT_TEXTS[field]).toBe(box);
    const reached = vi.fn(() => false as const);
    const others = { commitContactName: vi.fn(), commitContactEmail: vi.fn(), saveContactField: vi.fn(), saveAddressField: vi.fn() };
    const adapter = fn<(cell: object, text: string, atFocus: string) => unknown>(CUSTOMER, "commitCell", { ...others, [commit]: reached });
    const ct = { id: "ct-1", name: "Pat Lee" };
    expect(adapter({ list: "contacts", row: ct, field }, "", "stored")).toBe(false);
    expect(reached.mock.calls).toEqual([[ct, "", "stored"]]);
    for (const [name, other] of Object.entries(others)) if (name !== commit) expect(other).not.toHaveBeenCalled();
  });

  it("the Contacts and Inspections tables head their columns with the leaves' labels", () => {
    const customer = readFileSync(join(SRC, CUSTOMER), "utf8");
    expect(customer).toContain(`<th>${CONTACT_NAME.label}</th><th>${CONTACT_EMAIL.label}</th><th>Phone</th>`);
    const section = readFileSync(join(SRC, INSPECTIONS), "utf8");
    expect(section).toContain(`<th>${INSPECTION_MIN.label}</th><th>${INSPECTION_MAX.label}</th>`);
  });

  it("no file under src types one of these sentences: each is built from its box's label", () => {
    const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      return statSync(full).isDirectory() ? files(full) : [full];
    });
    const sources = files(SRC).filter((f) => /\.tsx?$/.test(f)).map((f) => [f.slice(SRC.length), readFileSync(f, "utf8")] as const);
    // Three of them are spelled nowhere, a comment included.
    const nowhere = ["Customer code is required", "Customer name is required", "Min cannot be more than Max"];
    expect(sources.flatMap(([f, text]) => nowhere.filter((s) => text.includes(s)).map((s) => `${f}: ${s}`))).toEqual([]);
    // The other three end as other boxes' sentences do (`Name is required.`), so the pages are
    // held to typing no such ending at all.
    const endings = ["is required.", "cannot be more than", "must be an email address"];
    const pages = sources.filter(([f]) => [CUSTOMER, IDENTITY, INSPECTIONS].includes(f));
    expect(pages).toHaveLength(3);
    expect(pages.flatMap(([f, text]) => endings.filter((s) => text.includes(s)).map((s) => `${f}: ${s}`))).toEqual([]);
  });
});
