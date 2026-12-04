// Import-free: a field of a request body exactly as it was sent, when it is text.
//
// A create path that trims a name (owner ruling 3 of 2026-11-27: Add user's Username, Add role's
// name) stores and looks up the trimmed text. A name stored before the ruling can carry outer
// spaces, and typing it again as it reads was refused as a duplicate then; a lookup on the trimmed
// text alone would stop finding it and store a look-alike beside it. So the route reads the name as
// sent beside its parse and hands it to the service's duplicate lookup, and to nothing else: it is
// never parsed in place of the schema and never reaches a write or an audit entry.

/** `body[key]` when the body is a plain object that itself holds `key` as a string, else null.
 *  Never throws, whatever the body is. */
export function textAsSent(body: unknown, key: string): string | null {
  if (typeof body !== "object" || body === null || Array.isArray(body) || !Object.hasOwn(body, key)) return null;
  const value = (body as Record<string, unknown>)[key];
  return typeof value === "string" ? value : null;
}
