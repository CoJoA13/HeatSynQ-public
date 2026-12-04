import { describe, it, expect, beforeEach } from "vitest";
import { truncateAll, prisma } from "./helpers/db";
import { PUT } from "@/app/api/admin/users/[id]/route";
import { POST } from "@/app/api/admin/users/route";
import { createUser } from "@/server/users";
import { authenticateUser } from "@/server/auth";
import { hashPassword } from "@/server/password";
import { readAudit } from "@/server/audit";
import { signInWith } from "./helpers/auth";

// #237: PUT /api/admin/users/[id] used to run updateUser and setUserOverrides as two separate
// transactions, so a body carrying fields + a bad override committed (and audited) the field
// update, then 400'd on the overrides — a half-applied request whose caller got only the error.
// The route now applies both parts in ONE transaction: a refusal anywhere leaves NOTHING behind.

const putReq = (cookie: string, body: unknown) =>
  new Request("http://t/api/admin/users/x", {
    method: "PUT",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

describe("PUT /api/admin/users/[id] atomicity (#237)", () => {
  beforeEach(truncateAll);

  it("a body carrying fields + an unknown override permission commits NOTHING", async () => {
    const cookie = await signInWith(["action.manage_users"], "mgr");
    const { id } = await createUser({ username: "jane", displayName: "Before", password: "pw123456" });

    const res = await PUT(putReq(cookie, {
      displayName: "After",
      overrides: [{ permission: "bogus.key", mode: "DENY" }],
    }), ctx(id));

    expect(res.status).toBe(400);
    const row = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect(row.displayName).toBe("Before"); // the half-commit: this read "After" pre-fix
    expect(await prisma.userPermissionOverride.count({ where: { userId: id } })).toBe(0);
    // And no audit entry for a write that was refused whole.
    expect((await readAudit("user", id)).map((l) => l.action)).toEqual(["create"]);
  });

  it("403 for a caller without manage_users, and nothing commits", async () => {
    const cookie = await signInWith(["admin.view", "admin.edit"], "not-mgr"); // area perms are not the special action
    const { id } = await createUser({ username: "sam", displayName: "Same", password: "pw123456" });
    const res = await PUT(putReq(cookie, { displayName: "Changed" }), ctx(id));
    expect(res.status).toBe(403);
    const row = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect(row.displayName).toBe("Same");
  });

  it("a body carrying BOTH fields and overrides lands as ONE audit entry showing both", async () => {
    const cookie = await signInWith(["action.manage_users"], "mgr2");
    const { id } = await createUser({ username: "bob", displayName: "B", password: "pw123456" });

    const res = await PUT(putReq(cookie, {
      displayName: "B2",
      overrides: [{ permission: "orders.view", mode: "GRANT" }],
    }), ctx(id));

    expect(res.status).toBe(200);
    const log = await readAudit("user", id);
    expect(log.map((l) => l.action)).toEqual(["update", "create"]); // one update, not two
    const entry = log[0];
    expect((entry.before as { displayName: string }).displayName).toBe("B");
    expect((entry.after as { displayName: string }).displayName).toBe("B2");
    const after = (entry.after as { overrides: { permission: string; mode: string }[] }).overrides;
    expect(after.map((o) => ({ permission: o.permission, mode: o.mode })))
      .toEqual([{ permission: "orders.view", mode: "GRANT" }]);
  });
});

describe("PUT /api/admin/users/[id]: Display name (#827)", () => {
  beforeEach(truncateAll);

  it("refuses a blank one in a sentence, whitespace included, and stores nothing", async () => {
    const cookie = await signInWith(["action.manage_users"], "mgr");
    const { id } = await createUser({ username: "jane", displayName: "Before", password: "pw123456" });
    for (const displayName of ["", "   "]) {
      const res = await PUT(putReq(cookie, { displayName }), ctx(id));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Display name cannot be blank." });
    }
    expect((await prisma.user.findUniqueOrThrow({ where: { id } })).displayName).toBe("Before");
  });

  it("stores a typed one trimmed", async () => {
    const cookie = await signInWith(["action.manage_users"], "mgr");
    const { id } = await createUser({ username: "jane", displayName: "Before", password: "pw123456" });
    expect((await PUT(putReq(cookie, { displayName: "  After  " }), ctx(id))).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id } })).displayName).toBe("After");
  });
});

// Owner ruling 17, row T-48: the Selected user's Title box keeps a text past the limit, unsent
// (the hold; tests/user-held-boxes.test.tsx), and the limit it checks is the one this route reads
// from src/lib/user-boxes.ts. Spelled out here, never read from the leaf. The route does not trim:
// a title is measured as sent, and a blank one is legal and clears it.
describe("PUT /api/admin/users/[id]: Title's limit (ruling 17, T-48)", () => {
  beforeEach(truncateAll);

  it("stores a title of 200 characters as sent, and refuses one of 201 in the schema's words, storing nothing", async () => {
    const cookie = await signInWith(["action.manage_users"], "mgr");
    const { id } = await createUser({ username: "jane", displayName: "Jane", password: "pw123456" });
    const fits = ` ${"t".repeat(198)} `;
    expect((await PUT(putReq(cookie, { title: fits }), ctx(id))).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id } })).title).toBe(fits);
    const res = await PUT(putReq(cookie, { title: "t".repeat(201) }), ctx(id));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "title: Too big: expected string to have <=200 characters" });
    expect((await prisma.user.findUniqueOrThrow({ where: { id } })).title).toBe(fits);
    expect((await PUT(putReq(cookie, { title: "" }), ctx(id))).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id } })).title).toBe("");
  });
});

// The owner's answer 4 of 2026-11-29 (WORDING.md, "Five answers after the lane"): a Display name
// takes at most 200 characters, on both routes, measured after the trim both already make. The
// figure is src/lib/user-boxes.ts's `USER_DISPLAY_NAME`, which Add user and the Selected user's
// box read first (tests/user-boxes.test.ts, tests/user-held-boxes.test.tsx). Spelled out here,
// never read from the leaf. No stored name is rewritten: one over 200 stays until that field is
// edited (scripts/stored-long-display-names.sql lists them).
describe("Display name's limit, on both routes (the owner's answer 4, 2026-11-29)", () => {
  beforeEach(truncateAll);

  const post = (cookie: string, body: unknown) => POST(new Request("http://t/api/admin/users", {
    method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body),
  }), { params: Promise.resolve({}) });
  const TOO_BIG = { error: "displayName: Too big: expected string to have <=200 characters" };
  const n = (count: number) => "n".repeat(count);
  const nameOf = async (where: { id: string } | { username: string }) => (await prisma.user.findFirstOrThrow({ where })).displayName;

  it("Add user: 201 characters are refused and no user is stored; 200 inside outer spaces are stored trimmed", async () => {
    const cookie = await signInWith(["action.manage_users"], "mgr");
    for (const displayName of [n(201), ` ${n(201)} `]) {
      const res = await post(cookie, { username: "jane", displayName, password: "12345678" });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual(TOO_BIG);
    }
    expect(await prisma.user.count({ where: { username: "jane" } })).toBe(0);
    expect((await post(cookie, { username: "jane", displayName: `  ${n(200)} `, password: "12345678" })).status).toBe(200);
    expect(await nameOf({ username: "jane" })).toBe(n(200));
  });

  it("the Selected user's box: 201 characters are refused and the stored name stays; 200 inside outer spaces are stored trimmed", async () => {
    const cookie = await signInWith(["action.manage_users"], "mgr");
    const { id } = await createUser({ username: "jane", displayName: "Before", password: "pw123456" });
    for (const displayName of [n(201), ` ${n(201)} `]) {
      const res = await PUT(putReq(cookie, { displayName }), ctx(id));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual(TOO_BIG);
    }
    expect(await nameOf({ id })).toBe("Before");
    expect((await PUT(putReq(cookie, { displayName: `  ${n(200)} ` }), ctx(id))).status).toBe(200);
    expect(await nameOf({ id })).toBe(n(200));
  });

  it("a blank one still answers in its own sentence, however many spaces it holds", async () => {
    const cookie = await signInWith(["action.manage_users"], "mgr");
    const { id } = await createUser({ username: "jane", displayName: "Before", password: "pw123456" });
    const res = await PUT(putReq(cookie, { displayName: " ".repeat(201) }), ctx(id));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Display name cannot be blank." });
  });

  it("a stored name over 200 is not rewritten: another field of that user saves, and the name stays as stored", async () => {
    const cookie = await signInWith(["action.manage_users"], "mgr");
    const { id } = await prisma.user.create({ data: { username: "old", displayName: n(250), passwordHash: await hashPassword("pw123456") } });
    expect((await PUT(putReq(cookie, { title: "Inspector" }), ctx(id))).status).toBe(200);
    expect((await PUT(putReq(cookie, { active: false }), ctx(id))).status).toBe(200);
    const row = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect([row.displayName, row.title, row.active]).toEqual([n(250), "Inspector", false]);
    // Until someone edits that field: sent back as stored it is refused, and it stays.
    expect((await PUT(putReq(cookie, { displayName: n(250) }), ctx(id))).status).toBe(400);
    expect(await nameOf({ id })).toBe(n(250));
  });
});

// Owner ruling 17 of the 2026-11-26 screen review, rows T-46 and T-47. Add user and the Set
// password dialog refuse a password under eight characters before they send (the Users page's
// `create` and `setPassword`), and that figure is the one both routes read from
// src/lib/user-boxes.ts. Spelled out here, never read from the leaf. Neither route trims: a
// password is measured as sent.
describe("the password's minimum, on both routes (ruling 17, T-46 and T-47)", () => {
  beforeEach(truncateAll);

  const postReq = (cookie: string, body: unknown) =>
    new Request("http://t/api/admin/users", {
      method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body),
    });

  it("Add user: seven characters are refused in the route's own words, eight are stored", async () => {
    const cookie = await signInWith(["action.manage_users"], "mgr");
    const short = await POST(postReq(cookie, { username: "jane", displayName: "Jane", password: "1234567" }), { params: Promise.resolve({}) });
    expect(short.status).toBe(400);
    expect(await short.json()).toEqual({ error: "password: Password must be at least 8 characters" });
    expect(await prisma.user.count({ where: { username: "jane" } })).toBe(0);
    const fits = await POST(postReq(cookie, { username: "jane", displayName: "Jane", password: "12345678" }), { params: Promise.resolve({}) });
    expect(fits.status).toBe(200);
    expect(await prisma.user.count({ where: { username: "jane" } })).toBe(1);
  });

  it("Set password: seven characters are refused and the stored password stays, eight replace it", async () => {
    const cookie = await signInWith(["action.manage_users"], "mgr");
    const { id } = await createUser({ username: "jane", displayName: "Jane", password: "pw123456" });
    const before = (await prisma.user.findUniqueOrThrow({ where: { id } })).passwordHash;
    const short = await PUT(putReq(cookie, { password: "1234567" }), ctx(id));
    expect(short.status).toBe(400);
    expect(await short.json()).toEqual({ error: "password: Too small: expected string to have >=8 characters" });
    expect((await prisma.user.findUniqueOrThrow({ where: { id } })).passwordHash).toBe(before);
    expect((await PUT(putReq(cookie, { password: "12345678" }), ctx(id))).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id } })).passwordHash).not.toBe(before);
  });
});

// Owner ruling 3 of 2026-11-27: Add user trims Username and Display name. A box of spaces alone
// is refused as an empty one is, and the trimmed text is what is stored. Only this route trims:
// a username stored before the ruling keeps any outer spaces it has, still signs in as it reads,
// and is still found by the duplicate check when the same text is typed again.
describe("POST /api/admin/users trims Username and Display name (owner ruling 3, 2026-11-27)", () => {
  beforeEach(truncateAll);

  const post = (cookie: string, body: unknown) => POST(new Request("http://t/api/admin/users", {
    method: "POST", headers: { cookie, "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body),
  }), { params: Promise.resolve({}) });
  const fits = { username: "jane", displayName: "Jane", password: "12345678" };
  const usernames = async () => (await prisma.user.findMany({ select: { username: true }, orderBy: { username: "asc" } })).map((u) => u.username);
  /** A user as an install could hold one from before the ruling: stored as typed, outer spaces and all. */
  const stored = async (username: string) =>
    prisma.user.create({ data: { username, displayName: "Stored", passwordHash: await hashPassword("pw123456") } });

  it("a Username or a Display name of spaces alone is refused as an empty one is, and nothing is stored", async () => {
    const cookie = await signInWith(["action.manage_users"], "mgr");
    for (const username of ["", " ", "   "]) {
      const res = await post(cookie, { ...fits, username });
      expect(res.status, JSON.stringify(username)).toBe(400);
      expect(await res.json()).toEqual({ error: "username: Too small: expected string to have >=1 characters" });
    }
    for (const displayName of ["", " ", "   "]) {
      const res = await post(cookie, { ...fits, displayName });
      expect(res.status, JSON.stringify(displayName)).toBe(400);
      expect(await res.json()).toEqual({ error: "displayName: Too small: expected string to have >=1 characters" });
    }
    expect(await usernames()).toEqual(["mgr"]);
  });

  it("outer spaces are not stored: the row and its audit entry hold the trimmed names", async () => {
    const cookie = await signInWith(["action.manage_users"], "mgr");
    const res = await post(cookie, { username: "  jane ", displayName: " Jane Doe  ", password: "12345678" });
    expect(res.status).toBe(200);
    const { id } = await res.json() as { id: string };
    expect(await prisma.user.findUniqueOrThrow({ where: { id }, select: { username: true, displayName: true } }))
      .toEqual({ username: "jane", displayName: "Jane Doe" });
    const [entry] = await readAudit("user", id);
    expect(entry.after).toMatchObject({ username: "jane", displayName: "Jane Doe" });
    // The password is not a name and this change does not trim it. This line proves only that the
    // user created with outer spaces round its names signs in with its password as sent.
    expect(await authenticateUser("jane", "12345678")).not.toBeNull();
  });

  it("a stored username with outer spaces is still a duplicate of the same text typed, and is left as it is", async () => {
    const cookie = await signInWith(["action.manage_users"], "mgr");
    await stored(" bob");
    const res = await post(cookie, { ...fits, username: " bob" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "That username is taken" });
    expect(await usernames()).toEqual([" bob", "mgr"]);
  });

  it("a stored username is a duplicate of the same text typed inside spaces (it was stored beside it before)", async () => {
    const cookie = await signInWith(["action.manage_users"], "mgr");
    await stored("bob");
    for (const username of [" bob ", "bob  ", "bob"]) {
      const res = await post(cookie, { ...fits, username });
      expect(res.status, JSON.stringify(username)).toBe(400);
      expect(await res.json()).toEqual({ error: "That username is taken" });
    }
    expect(await usernames()).toEqual(["bob", "mgr"]);
  });

  // The lookup this replaced was a findUnique with no `deletedAt` filter, and the column is plain
  // unique: a deleted user's username stays taken, in the same sentence.
  it("a deleted user's username is still taken", async () => {
    const cookie = await signInWith(["action.manage_users"], "mgr");
    const gone = await stored("bob");
    await prisma.user.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
    const res = await post(cookie, { ...fits, username: "bob" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "That username is taken" });
  });

  // Not changed by the ruling, and pinned so it is not taken for something it fixed: the lookup
  // does not guess at spaces a stored name might carry.
  it("the bare text typed against a stored username with outer spaces is still created beside it", async () => {
    const cookie = await signInWith(["action.manage_users"], "mgr");
    await stored(" bob");
    expect((await post(cookie, { ...fits, username: "bob" })).status).toBe(200);
    expect(await usernames()).toEqual([" bob", "bob", "mgr"]);
  });

  // Sign-in is not touched: `authenticateUser` matches the stored username exactly, as it always
  // has. This case runs that function; the login route's own body parse is not exercised here.
  it("a stored username with outer spaces still signs in as it reads, and only as it reads", async () => {
    await stored(" bob");
    expect(await authenticateUser(" bob", "pw123456")).not.toBeNull();
    expect(await authenticateUser("bob", "pw123456")).toBeNull();
  });

  it("a body that is not an object, or a username that is not text, is still the schema's 400", async () => {
    const cookie = await signInWith(["action.manage_users"], "mgr");
    for (const body of ["null", "[]", "5", JSON.stringify({ ...fits, username: 5 })]) {
      const res = await post(cookie, body);
      expect(res.status, body).toBe(400);
    }
    expect(await usernames()).toEqual(["mgr"]);
  });
});
