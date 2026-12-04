// Client-safe and pure: what the customer page's saved address and contact rows need of the hold
// (owner ruling 17, PR 7b, WORDING-TABLE.md rows T-72 to T-76, T-83, T-85 and T-86; the owner's
// four answers of 2026-11-29, WORDING.md). A row cell whose text is too long keeps it, marked Not
// saved (src/lib/held-texts.ts); this file states the eight boxes, how a row's box is keyed and
// named, which entries a landed row list keeps, and the question asked before a row that holds a
// text would leave the list without being deleted.
//
// KEYS AND NAMES ARE TWO THINGS. A box's overlay key is its list, its row's id and its field
// (`addresses:<id>:street`), so a row that moves in the list keeps its text. Its sentence and the
// name it registers under as unsaved work are worded where they are drawn, from the row's name
// THEN: an address is `Address N` by its place in the list as drawn (it has nothing else that
// names it: its Name can be blank; new with the hold, WORDING-TABLE.md's point 11), a contact is its
// name as the row holds it at that render, as the page's existing row refusals name it. So `Address 2: Street` becomes `Address 1: Street` when the row above it goes.
import {
  ADDRESS_CITY, ADDRESS_NAME, ADDRESS_STATE, ADDRESS_STREET, ADDRESS_ZIP, CONTACT_EMAIL, CONTACT_NAME, CONTACT_PHONE,
} from "./customer-boxes";
import { heldKey, heldPrefix, type HeldTexts } from "./held-texts";
import type { TextBox } from "./text-entry";

/** The page's two row lists, by the name each registers its cells with the edit guard under. */
export type CustomerRowList = "addresses" | "contacts";

/** A saved address row's five text boxes, by the field each saves, in the order the row draws
 *  them. Each is the column's own schema in src/server/customer-addresses.ts: none is trimmed. */
export const ADDRESS_TEXTS = {
  name: ADDRESS_NAME, street: ADDRESS_STREET, city: ADDRESS_CITY, state: ADDRESS_STATE, zip: ADDRESS_ZIP,
} as const satisfies Record<string, TextBox>;
export type AddressText = keyof typeof ADDRESS_TEXTS;

/** A saved contact row's three text boxes, in the order the row draws them
 *  (src/server/customer-contacts.ts: Name is trimmed, Email and Phone are measured as typed). */
export const CONTACT_TEXTS = {
  name: CONTACT_NAME, email: CONTACT_EMAIL, phone: CONTACT_PHONE,
} as const satisfies Record<string, TextBox>;
export type ContactText = keyof typeof CONTACT_TEXTS;

const TEXTS: Record<CustomerRowList, Record<string, TextBox>> = { addresses: ADDRESS_TEXTS, contacts: CONTACT_TEXTS };

/** A saved address row's name: its 1-based place in the list as drawn (`Address 2`). */
export const addressPlace = (index: number): string => `Address ${index + 1}`;

/** The name a row's box registers under as unsaved work, which carries its row (the owner's
 *  answer 2): `Address 2: Street`, `Pat Lee: Phone`. It is the box's sentence less its limit. */
export const rowBoxLabel = (place: string, box: TextBox): string => `${place}: ${box.label}`;
/** The name a row's box's Not saved mark and Restore control are named for (`Address 2 Street`):
 *  a row cell has no accessible name of its own, its column's heading being what names it. */
export const rowBoxName = (place: string, box: TextBox): string => `${place} ${box.label}`;

/** A row as a question needs it: its id, and its name as the list draws it now. */
export type DrawnRow = { id: string; place: string };

/** The boxes of `rows` that hold a text, in the order they are drawn (row by row, then box by
 *  box): each by its overlay key and the name it is registered under. A box of another list, a
 *  header box and a row not handed here are never among them. */
export function heldRowBoxes(held: HeldTexts, list: CustomerRowList, rows: readonly DrawnRow[]): { key: string; label: string }[] {
  return rows.flatMap((row) => Object.entries(TEXTS[list])
    .map(([field, box]) => ({ key: heldKey(list, row.id, field), label: rowBoxLabel(row.place, box) }))
    .filter(({ key }) => held.has(key)));
}

/** The keep-test for a landed row list (`prunedWhere`, `pruneHeldWhere`): every entry that is not
 *  one of `list`'s rows is kept, and so is every entry of a row among `rowIds`. An entry of a row
 *  the list no longer holds goes. A prune, never a reset: the header's entries and the other
 *  list's are not this list's to drop. */
export function ofSurvivingRows(list: CustomerRowList, rowIds: Iterable<string>): (key: string) => boolean {
  const ofList = heldPrefix(list);
  const surviving = [...rowIds].map((id) => heldPrefix(list, id));
  return (key) => !key.startsWith(ofList) || surviving.some((prefix) => key.startsWith(prefix));
}

// ---- the questions (the owner's answer 4) ----
// Each is the `action` half of the sentence `<labels> has unsaved changes. <action>`, which
// `confirmMessage` words (src/lib/unsaved-guard.ts) and `askDiscardNamed` asks
// (src/lib/use-unsaved-section.ts).

/** Before Show inactive is unticked while an inactive row of the list holds a text. */
export const HIDE_INACTIVE_QUESTION: Record<CustomerRowList, string> = {
  addresses: "Hide inactive addresses and discard them?",
  contacts: "Hide inactive contacts and discard them?",
};
/** Before a row that holds a text is marked inactive while its list hides inactive rows: `place`
 *  is the row's name (`Address 2`, a contact's name). */
export const markInactiveQuestion = (place: string): string => `Mark ${place} inactive and discard them?`;
