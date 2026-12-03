// Client-safe and pure: what the Pick lists page's saved rows need of the hold (owner ruling 17,
// PR 7c, WORDING-TABLE.md rows T-129 to T-131; the owner's answers of 2026-11-29, WORDING.md). A
// saved row's first box (Name, Account number or Code), a GL account's Description and a comment
// snippet's, a specification's or an ending statement's Text keep a text that is too long, marked
// Not saved (src/lib/held-texts.ts). This file states those boxes, how a row's box is keyed and
// named, which entries a landed list keeps, and the questions asked before a control stops drawing
// a box that holds a text. The Add row's boxes are not held: its refusals are a form's list
// (`add` in src/components/ReferenceTable.tsx). A row's whole-number, decimal and discount boxes
// are not held either: a refused figure goes back to the stored one, as before.
//
// KEYS AND NAMES ARE TWO THINGS, as on the customer page's rows (customer-row-holds.ts). A box's
// overlay key is its list, its row's id and the field it saves (`glAccount:<id>:description`). The
// page keeps ONE overlay for whichever list is shown, so the list leads the key and a list's
// entries go by its prefix. A box's sentence and the name it registers under as unsaved work are
// worded where they are drawn, from the row's STORED name then, as the table's other row refusals
// name a row (`Steel Basket, Tare each (lb): …`): a held first box is still named by the name the
// row stores, never by the text it holds.
import { markInactiveQuestion } from "./customer-row-holds";
import { heldKey, heldPrefix, type HeldTexts } from "./held-texts";
import { REFERENCE_EXTRA_FIELDS, referenceNameBox, type ReferenceKind } from "./reference-constants";
import type { TextBox } from "./text-entry";

/** The first box's field, on every list: the key its PUT sends. */
const NAME = "name";

/** A list's saved-row text boxes that keep a text that is too long, by the field each saves, in
 *  the order a row draws them: the first box, then each editable text column that has a box of its
 *  own. Each box is the one the server's schema reads (src/server/reference.ts): the first is
 *  trimmed before it is measured and sent, a text column is measured and sent as typed. */
export function pickListTexts(kind: ReferenceKind): { field: string; box: TextBox }[] {
  return [
    { field: NAME, box: referenceNameBox(kind) },
    ...REFERENCE_EXTRA_FIELDS[kind].flatMap((f) => (f.kind === "text" && f.editable && f.textBox ? [{ field: f.key, box: f.textBox }] : [])),
  ];
}
/** The box of one field, or null for a field that is not held (a figure, a link, a flag). */
export const pickListTextBox = (kind: ReferenceKind, field: string): TextBox | null =>
  pickListTexts(kind).find((text) => text.field === field)?.box ?? null;

/** A row's box in the overlay: `<list>:<row id>:<field>`. */
export const pickListKey = (kind: ReferenceKind, rowId: string, field: string): string => heldKey(kind, rowId, field);
/** The prefix of every key of one list: what choosing another list drops. */
export const pickListHeld = (kind: ReferenceKind): string => heldPrefix(kind);
/** The prefix of one row's keys: what a deleted row, or one marked inactive out of sight, takes. */
export const pickListRowHeld = (kind: ReferenceKind, rowId: string): string => heldPrefix(kind, rowId);

/** The name a row's box registers under as unsaved work, which carries its row (the owner's
 *  answer 2 of 2026-11-29): `Steel Basket: Name`. It is the box's sentence less its limit, and the
 *  one spelling the mark under the box and every question read, so a label the unsaved registry
 *  holds and one built from the overlay are the same string. */
export const pickListBoxLabel = (row: string, box: TextBox): string => `${row}: ${box.label}`;

/** The boxes of `rows` that hold a text, in the order they are drawn (row by row, then box by
 *  box): each by its overlay key and the name it is registered under. A box of another list and a
 *  row not handed here are never among them. */
export function heldPickListBoxes(
  held: HeldTexts, kind: ReferenceKind, rows: readonly { id: string; name: string }[],
): { key: string; label: string }[] {
  const texts = pickListTexts(kind);
  return rows.flatMap((row) => texts
    .map(({ field, box }) => ({ key: pickListKey(kind, row.id, field), label: pickListBoxLabel(row.name, box) }))
    .filter(({ key }) => held.has(key)));
}

/** The keep-test for a landed list (`pruneHeldWhere`): every entry of a row among `rowIds` is
 *  kept, and so is every entry that is not this list's. An entry of a row the list no longer holds
 *  goes. A prune, never a reset. */
export function ofSurvivingPickListRows(kind: ReferenceKind, rowIds: Iterable<string>): (key: string) => boolean {
  const ofList = pickListHeld(kind);
  const surviving = [...rowIds].map((id) => pickListRowHeld(kind, id));
  return (key) => !key.startsWith(ofList) || surviving.some((prefix) => key.startsWith(prefix));
}

// ---- the questions ----
// Each is the `action` half of the sentence `<labels> has unsaved changes. <action>`, which
// `confirmMessage` words (src/lib/unsaved-guard.ts) and `askDiscardNamed` asks
// (src/lib/use-unsaved-section.ts).

/** Before another list is chosen (the owner's ruling 13 of 2026-11-27; the page's words since
 *  2026-11-04, when it asked only about a discount box waiting on its partner). */
export const CHOOSE_ANOTHER_LIST = "Choose another list and discard them?";
/** Before Show inactive is unticked while an inactive row of the list holds a text. */
export const HIDE_INACTIVE_ROWS = "Hide inactive rows and discard them?";
/** Before a row that holds a text is marked inactive while the list hides inactive rows: the
 *  customer page's sentence, over the row's stored name. */
export const markRowInactiveQuestion = markInactiveQuestion;

/** The labels a list switch names, each once: what the unsaved registry holds that no held box
 *  has (a discount box waiting on its partner, under the list's name), then the held boxes' in
 *  the order drawn. The registry hears of a held box an effect after it is held, so a label it
 *  already has is taken from `held` alone, and the answer is the same either way. */
export function namedOnce(registered: readonly string[], held: readonly string[]): string[] {
  const ofHeld = new Set(held);
  return [...registered.filter((label) => !ofHeld.has(label)), ...ofHeld];
}
