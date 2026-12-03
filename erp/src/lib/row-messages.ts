// A table's row messages, keyed by the row's id (owner ruling R1 of the 2026-10-22 review: a row's
// refusal shows beside its control, never on the page banner). The Close screen keeps one
// `{ id, text }`; this is the same idea for a table whose rows act independently (the quotes
// list's follow-up dates, a receipt batch's Void payment), where two rows can each hold a refusal.
//
// A message carries the row's label, because the list can be read again without the row (a filter
// changed while the write was out). Such a message is drawn once beside the table, named, and the
// next action on any row drops it. Import-free; client-safe.

export type RowMessage = { label: string; text: string };
export type RowMessages = Readonly<Record<string, RowMessage>>;

export const NO_ROW_MESSAGES: RowMessages = Object.freeze({});

/** `messages` with the row's message set, or removed when `message` is null. The same object comes
 *  back when nothing changes, so a setter fed by it re-renders nothing. */
export function withRowMessage(messages: RowMessages, id: string, message: RowMessage | null): RowMessages {
  const held = messages[id];
  if (message === null) {
    if (held === undefined) return messages;
    const rest: Record<string, RowMessage> = {};
    for (const [key, value] of Object.entries(messages)) if (key !== id) rest[key] = value;
    return rest;
  }
  if (held !== undefined && held.label === message.label && held.text === message.text) return messages;
  return { ...messages, [id]: message };
}

/** What a row's action starts from: the row's own message gone, and every message whose row the
 *  table no longer lists gone with it (nothing else would ever clear one). */
export function startingRowAction(messages: RowMessages, id: string, listedIds: readonly string[]): RowMessages {
  const listed = new Set(listedIds);
  let next = withRowMessage(messages, id, null);
  for (const key of Object.keys(next)) if (!listed.has(key)) next = withRowMessage(next, key, null);
  return next;
}

/** The text to draw under the row, or null. */
export function rowMessageText(messages: RowMessages, id: string): string | null {
  return messages[id]?.text ?? null;
}

/** The messages whose rows the table does not list, one line each, each named by its row's label;
 *  null when there is none. */
export function unlistedRowMessages(messages: RowMessages, listedIds: readonly string[]): string | null {
  const listed = new Set(listedIds);
  const lines = Object.entries(messages).filter(([id]) => !listed.has(id)).map(([, m]) => `${m.label}: ${m.text}`);
  return lines.length > 0 ? lines.join("\n") : null;
}
