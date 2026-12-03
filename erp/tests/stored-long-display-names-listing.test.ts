import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { prisma, truncateAll } from "./helpers/db";
import { type Prisma } from "../prisma/generated/prisma/client";

// The read-only listing of users stored with a display name over 200 characters (the owner's
// answer 4 of 2026-11-29: a Display name takes at most 200 characters, and a stored name over that
// is listed read-only first and stays as stored until someone edits it), run on the test database
// through Prisma, in the shape of tests/stored-negative-invoice-quantities-listing.test.ts. Both
// routes refuse such a name now, so every row here is written with Prisma directly. No case starts
// psql and there is no paste block: how an install is asked is the coordinator's.

const sql = readFileSync(join(process.cwd(), "scripts/stored-long-display-names.sql"), "utf8");

/** Runs `run` in a transaction PostgreSQL has been told is read-only. */
const readOnly = <T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return run(tx);
  });
/** The committed file's whole answer. */
const answer = () => readOnly((tx) => tx.$queryRawUnsafe<{ listing: string }[]>(sql));

const n = (count: number) => "n".repeat(count);
const user = (username: string, displayName: string, more: { active?: boolean; deletedAt?: Date } = {}) =>
  prisma.user.create({ data: { username, displayName, passwordHash: "not-a-hash", title: `Secret title of ${username}`, ...more } });

/**
 * Writes what an install can hold: names at the limit, inside outer white space, and over it by
 * each measure the routes use. Answers the lines the query must give, in its order (by username).
 */
async function anInstall(): Promise<string[]> {
  await user("alice", "Alice Lee");
  await user("at-limit", n(200));
  // 200 characters inside outer white space the routes' trim leaves out: not over.
  await user("padded", `  \t${n(200)} \n`);
  // The rest of the white space JavaScript's trim removes, written as escapes: a class that lost
  // one of them would count this name over the limit and list it.
  await user("wide-padded", `\u00A0\u1680\u2000\u200A\u3000\uFEFF\u000B\u000C${n(200)}\r\u2028\u2029\u202F\u205F\u2005`);
  await user("over", n(201));
  await user("far-over", n(250), { active: false });
  await user("gone", n(300), { deletedAt: new Date("2026-11-01") });
  // Over once trimmed, and its printed length is the trimmed one.
  await user("padded-over", ` ${n(203)}  `);
  // 199 letters and one emoji: 200 characters to PostgreSQL, 201 UTF-16 code units to the route.
  await user("emoji", `${n(199)}\u{1F600}`);
  // 198 letters and one emoji: exactly 200 code units, which fits.
  await user("emoji-fits", `${n(198)}\u{1F600}`);
  return [
    "user | emoji | 201 characters | active",
    "user | far-over | 250 characters | inactive",
    "user | gone | 300 characters | deleted",
    "user | over | 201 characters | active",
    "user | padded-over | 203 characters | active",
  ];
}

describe("scripts/stored-long-display-names.sql on the test database", () => {
  beforeEach(truncateAll);

  it("with no name stored over the limit, answers the count line alone", async () => {
    await user("alice", "Alice Lee");
    await user("at-limit", n(200));
    expect(await answer()).toEqual([{ listing: "0 user(s) stored with a display name over 200 characters" }]);
  });

  it("lists every user whose name the routes would refuse if it were sent, by username and length, and no one at or under the limit", async () => {
    const lines = await anInstall();
    const [{ listing }] = await answer();
    expect(listing.split("\n")).toEqual(["5 user(s) stored with a display name over 200 characters", ...lines]);
  });

  it("measures a name as the routes' schema does: trimmed as JavaScript trims, in UTF-16 code units", async () => {
    await anInstall();
    const [{ listing }] = await answer();
    const listed = new Map(listing.split("\n").slice(1).map((line) => { const [, username, length] = line.split(" | "); return [username, length]; }));
    for (const row of await prisma.user.findMany()) {
      const units = row.displayName.trim().length;
      expect(listed.get(row.username), row.username).toBe(units > 200 ? `${units} characters` : undefined);
    }
  });

  it("prints no name, title or password: a username, a length and a state alone", async () => {
    await anInstall();
    const [{ listing }] = await answer();
    expect(listing).not.toContain(n(50));
    expect(listing).not.toContain("Secret title");
    expect(listing).not.toContain("not-a-hash");
    for (const line of listing.split("\n").slice(1)) expect(line).toMatch(/^user \| [a-z-]+ \| \d+ characters \| (active|inactive|deleted)$/);
  });

  it("changes no row, run outside any read-only transaction", async () => {
    await anInstall();
    const before = await prisma.user.findMany({ orderBy: { id: "asc" } });
    await prisma.$queryRawUnsafe(sql);
    expect(await prisma.user.findMany({ orderBy: { id: "asc" } })).toEqual(before);
  });
});

describe("scripts/stored-long-display-names.sql, the file", () => {
  // What PostgreSQL is sent, without its comment lines.
  const statement = sql.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n").trim();

  it("is one statement, a SELECT or a WITH", () => {
    expect(statement).toMatch(/^(SELECT|WITH)\b/);
    expect(statement.replace(/;$/, "")).not.toContain(";");
  });

  it.each([
    "INSERT", "UPDATE", "DELETE", "MERGE", "TRUNCATE", "DROP", "ALTER", "CREATE", "GRANT", "REVOKE", "COPY", "CALL",
    "DO", "SET", "INTO", "LOCK", "VACUUM", "REFRESH", "REINDEX", "EXECUTE", "NEXTVAL", "SETVAL", "SHARE",
  ])("holds no word that writes: %s", (word) => {
    expect(statement).not.toMatch(new RegExp(`\\b${word}\\b`, "i"));
  });

  it("reads the User table alone, and of it only the id, the username, the name it measures and the two columns that say the user's state", () => {
    expect([...statement.matchAll(/(?:FROM|JOIN)\s+"(\w+)"/g)].map((m) => m[1])).toEqual(["User"]);
    expect([...new Set([...statement.matchAll(/\bu\."(\w+)"/g)].map((m) => m[1]))].sort())
      .toEqual(["active", "deletedAt", "displayName", "id", "username"]);
  });

  it.each(["password", "signature", "title", '"Setting"', '"Session"'])("names no password, signature, title, setting or session: %s", (name) => {
    expect(statement.toLowerCase()).not.toContain(name.toLowerCase());
  });

  it("states the limit the routes read", async () => {
    const { USER_DISPLAY_NAME } = await import("@/lib/user-boxes");
    expect(USER_DISPLAY_NAME.max).toBe(200);
    expect(statement).toContain("WHERE m.units > 200");
    expect(statement).toContain("over 200 characters");
  });
});
