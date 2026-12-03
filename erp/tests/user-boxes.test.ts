// Owner ruling 17 of the 2026-11-26 screen review, rows T-44 to T-47 and T-49: Add user, the Set
// password dialog and Add role refuse a box in its sentence before anything is sent. The leaf is
// src/lib/user-boxes.ts; the handlers are run from the pages' own source (`callback`), over an
// environment the test builds. Every sentence and figure is spelled out here, never read from the
// leaf.
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/fetcher";
import { oneShotHold } from "@/lib/single-flight";
import {
  DISPLAY_NAME_BLANK, PASSWORD_MIN, PASSWORD_TOO_SHORT, USER_DISPLAY_NAME, addRoleRefusal, addUserRefusal, passwordRefusal,
} from "@/lib/user-boxes";
import { callback } from "./helpers/lift-callback";

const USERS = "app/admin/users/page.tsx";
const ROLES = "app/admin/roles/page.tsx";
const USERNAME = "Username is required.";
const DISPLAY_NAME = "Display name cannot be blank.";
const PASSWORD = "Password must be at least 8 characters.";
// The owner's answer 4 of 2026-11-29 (WORDING.md, "Five answers after the lane"), word for word.
const DISPLAY_NAME_TOO_LONG = "Display name must be at most 200 characters.";
const x = (n: number) => "x".repeat(n);
const ROLE_NAME = "New role name is required.";

describe("user-boxes: the leaf", () => {
  it("states the password's minimum once, and the routes' own words for it", () => {
    expect(PASSWORD_MIN).toBe(8);
    // The create route's message, as it has always read (no full stop).
    expect(PASSWORD_TOO_SHORT).toBe("Password must be at least 8 characters");
    expect(DISPLAY_NAME_BLANK).toBe(DISPLAY_NAME);
  });

  it.each([
    ["", PASSWORD], ["1234567", PASSWORD], ["       ", PASSWORD],
    // Measured as typed, as `z.string().min(8)` measures it: eight spaces are eight characters.
    ["12345678", null], ["        ", null], ["a much longer passphrase", null],
  ])("passwordRefusal(%j)", (password, sentence) => {
    expect(passwordRefusal(password)).toBe(sentence);
  });

  it("Add user lists every refused box, in the order the form draws them", () => {
    expect(addUserRefusal({ username: "", displayName: "", password: "" })).toBe([USERNAME, DISPLAY_NAME, PASSWORD].join("\n"));
    expect(addUserRefusal({ username: "pat", displayName: "", password: "short" })).toBe([DISPLAY_NAME, PASSWORD].join("\n"));
    expect(addUserRefusal({ username: "", displayName: "Pat Lee", password: "12345678" })).toBe(USERNAME);
    expect(addUserRefusal({ username: "pat", displayName: "Pat Lee", password: "1234567" })).toBe(PASSWORD);
    expect(addUserRefusal({ username: "pat", displayName: "Pat Lee", password: "12345678" })).toBeNull();
  });

  // Owner ruling 3 of 2026-11-27: Add user's schema trims Username and Display name before it
  // asks for a character, so a box of spaces alone is refused as an empty one is. (PR 3 pinned the
  // opposite here, "measured as typed": the schema did not trim then.)
  it("Add user refuses a Username or a Display name of spaces alone, as its schema does (trimmed)", () => {
    expect(addUserRefusal({ username: " ", displayName: "   ", password: "12345678" })).toBe([USERNAME, DISPLAY_NAME].join("\n"));
    expect(addUserRefusal({ username: "   ", displayName: "Pat Lee", password: "12345678" })).toBe(USERNAME);
    expect(addUserRefusal({ username: "pat", displayName: " \t ", password: "12345678" })).toBe(DISPLAY_NAME);
    // Spaces either side of a name are not a refusal: the route stores the name without them.
    expect(addUserRefusal({ username: " pat ", displayName: "  Pat Lee ", password: "12345678" })).toBeNull();
  });

  // The owner's answer 4 of 2026-11-29: a Display name takes at most 200 characters, measured as
  // both routes' schemas measure it, trimmed.
  it("Display name is a box of 200 characters, measured trimmed, under the card's and the form's label", () => {
    expect(USER_DISPLAY_NAME).toEqual({ label: "Display name", max: 200, trim: true });
  });
  it("Add user refuses a Display name past 200 characters in the owner's sentence, in the form's order; a blank answers first", () => {
    const fits = { username: "pat", password: "12345678" };
    expect(addUserRefusal({ ...fits, displayName: x(201) })).toBe(DISPLAY_NAME_TOO_LONG);
    expect(addUserRefusal({ ...fits, displayName: x(200) })).toBeNull();
    // Measured trimmed, as the route measures it: 200 characters inside outer spaces fit.
    expect(addUserRefusal({ ...fits, displayName: `  ${x(200)} ` })).toBeNull();
    expect(addUserRefusal({ ...fits, displayName: ` ${x(201)} ` })).toBe(DISPLAY_NAME_TOO_LONG);
    // Spaces alone are blank whatever their number: the blank sentence, and never both.
    expect(addUserRefusal({ ...fits, displayName: " ".repeat(201) })).toBe(DISPLAY_NAME);
    expect(addUserRefusal({ username: "", displayName: x(201), password: "short" })).toBe([USERNAME, DISPLAY_NAME_TOO_LONG, PASSWORD].join("\n"));
  });

  // The same ruling: Add role's schema trims. (PR 3 pinned "measured as typed" here too.)
  it("Add role refuses a name that is empty or spaces alone, as its schema does (trimmed)", () => {
    expect(addRoleRefusal("")).toBe(ROLE_NAME);
    expect(addRoleRefusal(" ")).toBe(ROLE_NAME);
    expect(addRoleRefusal("   ")).toBe(ROLE_NAME);
    expect(addRoleRefusal("Clerk")).toBeNull();
    expect(addRoleRefusal(" Clerk ")).toBeNull();
  });
});

describe("Users: Add user (T-44, T-45, T-46)", () => {
  function lift(form: { username: string; displayName: string; password: string; roleId: string }) {
    const api = vi.fn(() => Promise.resolve({})); const setAddMessage = vi.fn(); const setForm = vi.fn(); const setError = vi.fn();
    const hold = oneShotHold(); const run = vi.spyOn(hold, "run");
    const create = callback<() => Promise<void>>(USERS, "UsersPage", "create", {
      api, load: () => Promise.resolve(true), form, setForm, setError, setAddMessage, createHold: hold, addUserRefusal, openUser: vi.fn(async () => false), focusPanelFirstBox: vi.fn(),
    });
    return { create, api, setAddMessage, setForm, setError, run };
  }

  it("every refused box is named under the form, nothing is sent and the form keeps what was typed", async () => {
    const t = lift({ username: "", displayName: "", password: "1234567", roleId: "" });
    await t.create();
    expect(t.setAddMessage.mock.calls).toEqual([[[USERNAME, DISPLAY_NAME, PASSWORD].join("\n")]]);
    expect(t.api).not.toHaveBeenCalled();
    expect(t.run).not.toHaveBeenCalled();
    expect(t.setForm).not.toHaveBeenCalled();
    expect(t.setError).not.toHaveBeenCalled();
  });

  it.each([
    [{ username: "", displayName: "Pat Lee", password: "12345678", roleId: "" }, USERNAME],
    [{ username: "pat", displayName: "", password: "12345678", roleId: "" }, DISPLAY_NAME],
    [{ username: "pat", displayName: "Pat Lee", password: "", roleId: "" }, PASSWORD],
    [{ username: "pat", displayName: "Pat Lee", password: "1234567", roleId: "" }, PASSWORD],
  ])("one refused box: %j", async (form, sentence) => {
    const t = lift(form);
    await t.create();
    expect(t.setAddMessage.mock.calls).toEqual([[sentence]]);
    expect(t.api).not.toHaveBeenCalled();
    expect(t.setForm).not.toHaveBeenCalled();
  });

  it("a Display name past 200 characters is refused under the form in the owner's sentence, and nothing is sent", async () => {
    const t = lift({ username: "pat", displayName: x(201), password: "12345678", roleId: "" });
    await t.create();
    expect(t.setAddMessage.mock.calls).toEqual([[DISPLAY_NAME_TOO_LONG]]);
    expect(t.api).not.toHaveBeenCalled();
    expect(t.run).not.toHaveBeenCalled();
    expect(t.setForm).not.toHaveBeenCalled();
  });
  it("a Display name of exactly 200 characters, outer spaces round it, is sent as typed", async () => {
    const t = lift({ username: "pat", displayName: ` ${x(200)} `, password: "12345678", roleId: "" });
    await t.create();
    expect(t.api.mock.calls).toEqual([["/api/admin/users", {
      method: "POST", body: JSON.stringify({ username: "pat", displayName: ` ${x(200)} `, password: "12345678", roleId: undefined }),
    }]]);
  });

  // Owner ruling 3 of 2026-11-27: spaces alone are refused as a blank box is.
  it.each([
    [{ username: "   ", displayName: "Pat Lee", password: "12345678", roleId: "" }, USERNAME],
    [{ username: "pat", displayName: "  ", password: "12345678", roleId: "" }, DISPLAY_NAME],
    [{ username: " ", displayName: " ", password: "12345678", roleId: "" }, [USERNAME, DISPLAY_NAME].join("\n")],
  ])("a box of spaces alone is refused under the form and nothing is sent: %j", async (form, sentence) => {
    const t = lift(form);
    await t.create();
    expect(t.setAddMessage.mock.calls).toEqual([[sentence]]);
    expect(t.api).not.toHaveBeenCalled();
    expect(t.run).not.toHaveBeenCalled();
    expect(t.setForm).not.toHaveBeenCalled();
  });

  it("names with spaces either side are sent as typed: the route trims them", async () => {
    const t = lift({ username: " pat ", displayName: " Pat Lee ", password: "12345678", roleId: "" });
    await t.create();
    expect(t.api.mock.calls).toEqual([["/api/admin/users", {
      method: "POST", body: JSON.stringify({ username: " pat ", displayName: " Pat Lee ", password: "12345678", roleId: undefined }),
    }]]);
  });

  it("a password of exactly eight characters is sent, with the form as typed", async () => {
    const form = { username: "pat", displayName: "Pat Lee", password: "12345678", roleId: "" };
    const t = lift(form);
    await t.create();
    expect(t.api.mock.calls).toEqual([["/api/admin/users", {
      method: "POST", body: JSON.stringify({ username: "pat", displayName: "Pat Lee", password: "12345678", roleId: undefined }),
    }]]);
    expect(t.setAddMessage.mock.calls).toEqual([[null]]);
    expect(t.setForm).toHaveBeenCalledWith({ username: "", displayName: "", password: "", roleId: "" });
  });

  it("a refusal only the server can make still lands under the form", async () => {
    const setAddMessage = vi.fn(); const setForm = vi.fn();
    await callback<() => Promise<void>>(USERS, "UsersPage", "create", {
      api: () => Promise.reject(new ApiError("That username is taken", 400)), load: () => Promise.resolve(true),
      form: { username: "pat", displayName: "Pat Lee", password: "12345678", roleId: "" },
      setForm, setError: vi.fn(), setAddMessage, createHold: oneShotHold(), addUserRefusal, openUser: vi.fn(async () => false), focusPanelFirstBox: vi.fn(),
    })();
    expect(setAddMessage.mock.calls).toEqual([["That username is taken"]]);
    expect(setForm).not.toHaveBeenCalled();
  });
});

describe("Users: the Set password dialog (T-47)", () => {
  type Ask = { title: string; label: string; confirm: string; submit: (password: string) => Promise<string | null> };
  function lift(patch: (id: string, body: object, opts: { invalidatesSetup?: boolean; onRefusal?: (m: string) => void }) => Promise<boolean>) {
    let asked: Ask | null = null;
    const sent = vi.fn(patch);
    callback<(user: { id: string; username: string }) => void>(USERS, "UsersPage", "setPassword", {
      askPassword: (q: Ask) => { asked = q; return Promise.resolve(true); }, patch: sent, passwordRefusal,
    })({ id: "u1", username: "pat" });
    return { asked: asked as unknown as Ask, patch: sent };
  }

  it("a password under eight characters is answered in the dialog, and nothing is sent", async () => {
    const t = lift(async () => true);
    expect(t.asked.label).toBe("New password");
    for (const password of ["", "1234567"]) expect(await t.asked.submit(password)).toBe(PASSWORD);
    expect(t.patch).not.toHaveBeenCalled();
  });

  it("a password of exactly eight characters is sent, and a write that landed answers null", async () => {
    const t = lift(async () => true);
    expect(await t.asked.submit("12345678")).toBeNull();
    expect(t.patch.mock.calls.map(([id, body, opts]) => [id, body, opts.invalidatesSetup])).toEqual([["u1", { password: "12345678" }, true]]);
  });

  it("the server's own refusal of the write still answers the dialog", async () => {
    const t = lift(async (_id, _body, opts) => { opts.onRefusal?.("Requires the \"manage users\" special action."); return false; });
    expect(await t.asked.submit("12345678")).toBe("Requires the \"manage users\" special action.");
  });
});

describe("Roles: Add role (T-49)", () => {
  function lift(newName: string) {
    const api = vi.fn(() => Promise.resolve({})); const setAddMessage = vi.fn(); const setNewName = vi.fn(); const setError = vi.fn();
    const create = callback<() => Promise<void>>(ROLES, "RolesPage", "create", {
      api, load: () => Promise.resolve(true), newName, setNewName, setError, setAddMessage, createHold: oneShotHold(), addRoleRefusal,
      rolesRef: { current: [] }, openRole: vi.fn(), focusPanelFirstBox: vi.fn(),
    });
    return { create, api, setAddMessage, setNewName, setError };
  }

  it("an empty name is refused under the Add row, nothing is sent and the box is left alone", async () => {
    const t = lift("");
    await t.create();
    expect(t.setAddMessage.mock.calls).toEqual([[ROLE_NAME]]);
    expect(t.api).not.toHaveBeenCalled();
    expect(t.setNewName).not.toHaveBeenCalled();
    expect(t.setError).not.toHaveBeenCalled();
  });

  // Owner ruling 3 of 2026-11-27.
  it("a name of spaces alone is refused under the Add row, nothing is sent and the box is left alone", async () => {
    for (const name of [" ", "    "]) {
      const t = lift(name);
      await t.create();
      expect(t.setAddMessage.mock.calls).toEqual([[ROLE_NAME]]);
      expect(t.api).not.toHaveBeenCalled();
      expect(t.setNewName).not.toHaveBeenCalled();
    }
  });

  it("a name with spaces either side is sent as typed: the route trims it", async () => {
    const t = lift(" Clerk ");
    await t.create();
    expect(t.api.mock.calls).toEqual([["/api/admin/roles", { method: "POST", body: JSON.stringify({ name: " Clerk " }) }]]);
  });

  it("a name of one character is sent as typed", async () => {
    const t = lift("C");
    await t.create();
    expect(t.api.mock.calls).toEqual([["/api/admin/roles", { method: "POST", body: JSON.stringify({ name: "C" }) }]]);
    expect(t.setAddMessage.mock.calls).toEqual([[null]]);
    expect(t.setNewName).toHaveBeenCalledWith("");
  });
});
