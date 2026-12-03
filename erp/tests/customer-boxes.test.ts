// Owner ruling 17 of the 2026-11-26 screen review, rows T-50 to T-53, T-77 to T-81 and T-87 to
// T-91: the customers list's Add row and the customer page's Add address and Add contact rows
// refuse a box in its sentence before anything is sent. The leaf is src/lib/customer-boxes.ts; the
// handlers are run from the pages' own source (`callback`), over an environment the test builds.
// Every sentence and figure is spelled out here, never read from the leaf.
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/fetcher";
import { oneShotHold } from "@/lib/single-flight";
import {
  ADDRESS_CITY, ADDRESS_NAME, ADDRESS_STATE, ADDRESS_STREET, ADDRESS_ZIP, CONTACT_EMAIL, CONTACT_NAME, CONTACT_PHONE,
  CUSTOMER_CODE, CUSTOMER_NAME, addAddressRefusal, addContactRefusal, addCustomerRefusal,
} from "@/lib/customer-boxes";
import { callback } from "./helpers/lift-callback";
import { newRowKey } from "@/lib/focus-new-row";

const LIST = "app/customers/page.tsx";
const PAGE = "app/customers/[id]/page.tsx";
const x = (n: number) => "x".repeat(n);
/** An address of exactly `n` characters. */
const address = (n: number) => `${"a".repeat(n - 5)}@b.co`;

describe("customer-boxes: the leaf", () => {
  it("states each box once: its label, its limit, and whether its schema trims", () => {
    expect(CUSTOMER_CODE).toEqual({ label: "Code", max: 30, trim: true });
    expect(CUSTOMER_NAME).toEqual({ label: "Name", max: 200, trim: true });
    expect(ADDRESS_NAME).toEqual({ label: "Name", max: 200 });
    expect(ADDRESS_STREET).toEqual({ label: "Street", max: 200 });
    expect(ADDRESS_CITY).toEqual({ label: "City", max: 100 });
    expect(ADDRESS_STATE).toEqual({ label: "State", max: 50 });
    expect(ADDRESS_ZIP).toEqual({ label: "Zip", max: 20 });
    expect(CONTACT_NAME).toEqual({ label: "Name", max: 200, trim: true });
    expect(CONTACT_PHONE).toEqual({ label: "Phone", max: 50 });
    expect({ label: CONTACT_EMAIL.label, max: CONTACT_EMAIL.max, trim: CONTACT_EMAIL.trim }).toEqual({ label: "Email", max: 200, trim: undefined });
  });

  describe("the customers list's Add row: the first refused box, Code before Name", () => {
    it.each([
      [{ code: "", name: "" }, "Code is required."],
      [{ code: "   ", name: "Acme" }, "Code is required."],
      [{ code: "ACME", name: "" }, "Name is required."],
      [{ code: "ACME", name: "  " }, "Name is required."],
      [{ code: x(31), name: "" }, "Code must be at most 30 characters."],
      [{ code: "ACME", name: x(201) }, "Name must be at most 200 characters."],
      [{ code: x(31), name: x(201) }, "Code must be at most 30 characters."],
      [{ code: x(30), name: x(200) }, null],
      // The schema trims before it measures, so the screen does: spaces either side are not counted.
      [{ code: ` ${x(30)} `, name: `  ${x(200)}  ` }, null],
      [{ code: ` ${x(31)} `, name: "Acme" }, "Code must be at most 30 characters."],
    ])("%#", (draft, sentence) => {
      expect(addCustomerRefusal(draft)).toBe(sentence);
    });
  });

  describe("Add address: every refused box, in the order the row draws them", () => {
    const blank = { kind: "SHIP_TO", name: "", street: "", city: "", state: "", zip: "" };
    it("a blank row is refused nothing: every box is optional", () => {
      expect(addAddressRefusal(blank)).toBeNull();
    });
    it("each box at its limit fits", () => {
      expect(addAddressRefusal({ ...blank, name: x(200), street: x(200), city: x(100), state: x(50), zip: x(20) })).toBeNull();
    });
    it.each([
      ["name", 200, "Name must be at most 200 characters."],
      ["street", 200, "Street must be at most 200 characters."],
      ["city", 100, "City must be at most 100 characters."],
      ["state", 50, "State must be at most 50 characters."],
      ["zip", 20, "Zip must be at most 20 characters."],
    ])("%s one over %i", (key, max, sentence) => {
      expect(addAddressRefusal({ ...blank, [key]: x(max + 1) })).toBe(sentence);
      // Measured as typed, as the schema measures it (no trim): a space counts.
      expect(addAddressRefusal({ ...blank, [key]: `${x(max)} ` })).toBe(sentence);
    });
    it("lists all five, one to a line", () => {
      expect(addAddressRefusal({ ...blank, name: x(201), street: x(201), city: x(101), state: x(51), zip: x(21) })).toBe([
        "Name must be at most 200 characters.", "Street must be at most 200 characters.", "City must be at most 100 characters.",
        "State must be at most 50 characters.", "Zip must be at most 20 characters.",
      ].join("\n"));
      expect(addAddressRefusal({ ...blank, street: x(201), zip: x(21) })).toBe(
        "Street must be at most 200 characters.\nZip must be at most 20 characters.");
    });
  });

  describe("Add contact: every refused box, Name, Email, Phone", () => {
    it.each([
      [{ name: "", email: "", phone: "" }, "Name is required."],
      [{ name: "   ", email: "", phone: "" }, "Name is required."],
      [{ name: x(201), email: "", phone: "" }, "Name must be at most 200 characters."],
      [{ name: "Pat Lee", email: "nope", phone: "" }, "Email must be an email address, such as name@example.com."],
      [{ name: "Pat Lee", email: " pat@example.com", phone: "" }, "Email must be an email address, such as name@example.com."],
      [{ name: "Pat Lee", email: address(201), phone: "" }, "Email must be at most 200 characters."],
      [{ name: "Pat Lee", email: "", phone: x(51) }, "Phone must be at most 50 characters."],
      [{ name: "Pat Lee", email: "", phone: `${x(50)} ` }, "Phone must be at most 50 characters."],
      [{ name: "Pat Lee", email: "", phone: "" }, null],
      [{ name: ` ${x(200)} `, email: address(200), phone: x(50) }, null],
    ])("%#", (draft, sentence) => {
      expect(addContactRefusal(draft)).toBe(sentence);
    });
    it("lists all three, one to a line", () => {
      expect(addContactRefusal({ name: "", email: "nope", phone: x(51) })).toBe([
        "Name is required.", "Email must be an email address, such as name@example.com.", "Phone must be at most 50 characters.",
      ].join("\n"));
    });
  });
});

describe("the customers list: Add (T-50 to T-53)", () => {
  function lift(draft: { code: string; name: string }, api: () => Promise<unknown> = () => Promise.resolve({ id: "c-new" })) {
    const sent = vi.fn(api); const setActionError = vi.fn(); const setDraft = vi.fn(); const load = vi.fn(async () => undefined);
    const router = { push: vi.fn() }; const setLeaving = vi.fn();
    const add = callback<() => Promise<void>>(LIST, "CustomersPage", "add", {
      draft, api: sent, addHold: oneShotHold(), invalidateSetupBanner: vi.fn(), setDraft, setActionError, load, addCustomerRefusal,
      router, setLeaving,
    });
    return { add, api: sent, setActionError, setDraft, load, router, setLeaving };
  }

  it.each([
    [{ code: "", name: "Acme" }, "Code is required."],
    [{ code: "ACME", name: "" }, "Name is required."],
    [{ code: x(31), name: "Acme" }, "Code must be at most 30 characters."],
    [{ code: "ACME", name: x(201) }, "Name must be at most 200 characters."],
    // The banner holds one line: the first refused box in the row's order.
    [{ code: "", name: "" }, "Code is required."],
  ])("a refused box is named, nothing is sent and the row keeps what was typed: %#", async (draft, sentence) => {
    const t = lift(draft);
    await t.add();
    expect(t.setActionError.mock.calls).toEqual([[sentence]]);
    expect(t.api).not.toHaveBeenCalled();
    expect(t.setDraft).not.toHaveBeenCalled();
    expect(t.load).not.toHaveBeenCalled();
  });

  it("a code and a name exactly at their limits are sent as typed", async () => {
    const draft = { code: x(30), name: x(200) };
    const t = lift(draft);
    await t.add();
    expect(t.api.mock.calls).toEqual([["/api/customers", { method: "POST", body: JSON.stringify(draft) }]]);
    expect(t.setActionError).not.toHaveBeenCalled();
  });

  // Ruling 10 of the 2026-11-26 screen review: the new customer opens, as New quote and New batch
  // do; the list is not read again and the row is not cleared, since the page is leaving, and the
  // Add button stays closed until it has gone.
  it("a customer that is created opens its own page", async () => {
    const t = lift({ code: "ACME", name: "Acme" });
    await t.add();
    expect(t.router.push.mock.calls).toEqual([["/customers/c-new"]]);
    expect(t.setLeaving.mock.calls).toEqual([[true]]);
    expect(t.load).not.toHaveBeenCalled();
    expect(t.setDraft).not.toHaveBeenCalled();
  });

  it("a refusal only the server can make still lands in the Add row's line", async () => {
    const t = lift({ code: "ACME", name: "Acme" }, () => Promise.reject(new ApiError("A customer with that code already exists", 400)));
    await t.add();
    expect(t.setActionError.mock.calls).toEqual([["A customer with that code already exists"]]);
    expect(t.setDraft).not.toHaveBeenCalled();
    expect(t.router.push).not.toHaveBeenCalled();
    expect(t.setLeaving).not.toHaveBeenCalled();
  });
});

describe("the customer page: Add address (T-77 to T-81)", () => {
  const blank = { kind: "SHIP_TO", name: "", street: "", city: "", state: "", zip: "" };
  function lift(addrDraft: typeof blank, landed = true) {
    const rowsNow = { current: { addresses: [{ id: "a-old" }] as { id: string }[], contacts: [] as { id: string }[] } };
    const focusAddedRowOnceKnown = vi.fn();
    const call = vi.fn(async () => landed); const setAddressMessage = vi.fn(); const setAddrDraft = vi.fn(); const setAddingAddress = vi.fn();
    const addingAddressRef = { current: false };
    const addAddress = callback<() => Promise<void>>(PAGE, "CustomerDetail", "addAddress", {
      id: "c1", addrDraft, call, setAddressMessage, setAddrDraft, setAddingAddress, addingAddressRef, emptyAddrDraft: blank, addAddressRefusal,
      rowsNow, focusAddedRowOnceKnown, newRowKey,
    });
    return { addAddress, call, setAddressMessage, setAddrDraft, setAddingAddress, addingAddressRef, rowsNow, focusAddedRowOnceKnown };
  }

  // Ruling 3, part B: a landed add puts the cursor in the new address, the one row the list did not
  // hold before it (`call` answers no id); a refused one moves nothing.
  it("a landed add asks for the cursor in the new address, named by the list the page then draws", async () => {
    const t = lift({ ...blank, name: "Dock 2", street: "1 Main", city: "Town", state: "TX", zip: "75001" });
    await t.addAddress();
    expect(t.focusAddedRowOnceKnown).toHaveBeenCalledTimes(1);
    const key = t.focusAddedRowOnceKnown.mock.calls[0][0] as () => string | null;
    expect(key()).toBeNull();
    t.rowsNow.current = { addresses: [{ id: "a-old" }, { id: "a-new" }], contacts: [] };
    expect(key()).toBe("a-new");
  });
  it("a refused add moves no cursor", async () => {
    const t = lift({ ...blank, name: "Dock 2" }, false);
    await t.addAddress();
    expect(t.focusAddedRowOnceKnown).not.toHaveBeenCalled();
  });

  it("every refused box is named in the Addresses card, nothing is sent and the row keeps what was typed", async () => {
    const t = lift({ ...blank, name: x(201), street: x(201), city: x(101), state: x(51), zip: x(21) });
    await t.addAddress();
    expect(t.setAddressMessage.mock.calls).toEqual([[[
      "Name must be at most 200 characters.", "Street must be at most 200 characters.", "City must be at most 100 characters.",
      "State must be at most 50 characters.", "Zip must be at most 20 characters.",
    ].join("\n")]]);
    expect(t.call).not.toHaveBeenCalled();
    expect(t.setAddrDraft).not.toHaveBeenCalled();
    // The button never went busy: no hold was taken for a row that sent nothing.
    expect(t.setAddingAddress).not.toHaveBeenCalled();
    expect(t.addingAddressRef.current).toBe(false);
  });

  it("a row with every box exactly at its limit is sent as typed, through call() with the card's setter", async () => {
    const draft = { ...blank, name: x(200), street: x(200), city: x(100), state: x(50), zip: x(20) };
    const t = lift(draft);
    await t.addAddress();
    expect(t.call.mock.calls).toEqual([["/api/customers/c1/addresses", { method: "POST", body: JSON.stringify(draft) }, t.setAddressMessage]]);
    expect(t.setAddrDraft).toHaveBeenCalledWith(blank);
    expect(t.setAddingAddress.mock.calls).toEqual([[true], [false]]);
    expect(t.addingAddressRef.current).toBe(false);
  });

  it("a write the server refused keeps the row (F6)", async () => {
    const t = lift({ ...blank, name: "Dock 2" }, false);
    await t.addAddress();
    expect(t.call).toHaveBeenCalledTimes(1);
    expect(t.setAddrDraft).not.toHaveBeenCalled();
    expect(t.setAddingAddress.mock.calls).toEqual([[true], [false]]);
  });

  it("a second click while the first POST is out sends nothing", async () => {
    let release!: (landed: boolean) => void;
    const call = vi.fn(() => new Promise<boolean>((resolve) => { release = resolve; }));
    const addingAddressRef = { current: false };
    const addAddress = callback<() => Promise<void>>(PAGE, "CustomerDetail", "addAddress", {
      id: "c1", addrDraft: blank, call, setAddressMessage: vi.fn(), setAddrDraft: vi.fn(), setAddingAddress: vi.fn(), addingAddressRef,
      emptyAddrDraft: blank, addAddressRefusal,
      rowsNow: { current: { addresses: [], contacts: [] } }, focusAddedRowOnceKnown: vi.fn(), newRowKey,
    });
    const first = addAddress(); const second = addAddress();
    expect(call).toHaveBeenCalledTimes(1);
    release(true);
    await Promise.all([first, second]);
    expect(call).toHaveBeenCalledTimes(1);
  });
});

describe("the customer page: Add contact (T-87 to T-91)", () => {
  const blank = { name: "", email: "", phone: "" };
  function lift(contactDraft: typeof blank, landed = true) {
    const call = vi.fn(async () => landed); const setContactMessage = vi.fn(); const setContactDraft = vi.fn(); const setAddingContact = vi.fn();
    const addingContactRef = { current: false };
    const addContact = callback<() => Promise<void>>(PAGE, "CustomerDetail", "addContact", {
      id: "c1", contactDraft, call, setContactMessage, setContactDraft, setAddingContact, addingContactRef, emptyContactDraft: blank, addContactRefusal,
      rowsNow: { current: { addresses: [], contacts: [] } }, focusAddedRowOnceKnown: vi.fn(), newRowKey,
    });
    return { addContact, call, setContactMessage, setContactDraft, setAddingContact, addingContactRef };
  }

  it.each([
    [{ name: "", email: "", phone: "" }, "Name is required."],
    [{ name: x(201), email: "", phone: "" }, "Name must be at most 200 characters."],
    [{ name: "Pat Lee", email: "nope", phone: "" }, "Email must be an email address, such as name@example.com."],
    [{ name: "Pat Lee", email: address(201), phone: "" }, "Email must be at most 200 characters."],
    [{ name: "Pat Lee", email: "", phone: x(51) }, "Phone must be at most 50 characters."],
    [{ name: "", email: "nope", phone: x(51) },
      "Name is required.\nEmail must be an email address, such as name@example.com.\nPhone must be at most 50 characters."],
  ])("a refused box is named in the Contacts card, nothing is sent and the row keeps what was typed: %#", async (draft, sentence) => {
    const t = lift(draft);
    await t.addContact();
    expect(t.setContactMessage.mock.calls).toEqual([[sentence]]);
    expect(t.call).not.toHaveBeenCalled();
    expect(t.setContactDraft).not.toHaveBeenCalled();
    expect(t.setAddingContact).not.toHaveBeenCalled();
    expect(t.addingContactRef.current).toBe(false);
  });

  it.each([
    [{ name: x(200), email: address(200), phone: x(50) }],
    [{ name: "Pat Lee", email: "", phone: "" }],
    [{ name: "Pat Lee", email: "name@example.com", phone: "555-0100" }],
  ])("a row that fits is sent as typed, through call() with the card's setter: %#", async (draft) => {
    const t = lift(draft);
    await t.addContact();
    expect(t.call.mock.calls).toEqual([["/api/customers/c1/contacts", { method: "POST", body: JSON.stringify(draft) }, t.setContactMessage]]);
    expect(t.setContactDraft).toHaveBeenCalledWith(blank);
    expect(t.setAddingContact.mock.calls).toEqual([[true], [false]]);
  });

  it("a write the server refused keeps the row (F6)", async () => {
    const t = lift({ name: "Pat Lee", email: "", phone: "" }, false);
    await t.addContact();
    expect(t.call).toHaveBeenCalledTimes(1);
    expect(t.setContactDraft).not.toHaveBeenCalled();
  });
});
