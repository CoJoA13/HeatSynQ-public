// Client-safe and pure: what four admin screens need of the hold (owner ruling 17, PR 7c,
// WORDING-TABLE.md rows T-48, T-146, T-153 and T-162; the owner's answers of 2026-11-29, WORDING.md):
// Users (the selected user's Title and, since the owner's answer 4 of the same day's second round,
// their Display name), Process step codes (a saved suggested parameter's Name),
// Surcharges (the selected surcharge's Name) and Part fields (a saved row's Name). Each of those
// boxes keeps a text that is too long, marked Not saved (src/lib/held-texts.ts). This file states
// how each box is keyed and named, which entries a landed list keeps, and the question asked
// before another user, step code or surcharge is picked while a box of the one shown holds a text
// (the owner's ruling 13 of 2026-11-27). Each box's label and limit is its `TextBox`, over the
// figure its server schema reads; nothing here states a figure.
//
// KEYS AND NAMES ARE TWO THINGS, as on the customer page's rows (customer-row-holds.ts). A box's
// overlay key is its list, its record's id and its field, so a row that moves keeps its text and a
// record's entries go by its prefix. The name a box registers under as unsaved work, and the
// sentence under it, are worded where they are drawn: a box on a selected-record card by its bare
// label (`Display name`, `Title`, `Name`), a suggested parameter by its 1-based place in the list as drawn
// (`Suggested parameter 2: Name`), a part field by the row's STORED name (`Heat lot: Name`).
//
// The page's own draft key for the same box (a focus record's, a `textDrafts` map's, a Saved
// mark's) is the page's and is unchanged: these keys are the hold's store's alone.
import { heldKey, heldPrefix, type HeldTexts } from "./held-texts";
import { PART_FIELD_NAME } from "./part-field-boxes";
import { SUGGESTION_NAME } from "./step-code-boxes";
import { SURCHARGE_NAME } from "./surcharge-boxes";
import { USER_DISPLAY_NAME, USER_TITLE } from "./user-boxes";

/** The keep-test for a landed list (`pruneHeldWhere`): every entry under one of `kept` stays, and
 *  so does every entry that is not `list`'s. A prune, never a reset. */
function ofSurviving(list: string, kept: string[]): (key: string) => boolean {
  return (key) => !key.startsWith(list) || kept.some((prefix) => key.startsWith(prefix));
}

// ---- Users: the selected user's Display name and Title ----

const USERS = "users";
/** The Display name box of one user: `users:<user id>:displayName`. */
export const userDisplayNameKey = (userId: string): string => heldKey(USERS, userId, "displayName");
/** The Title box of one user: `users:<user id>:title`. */
export const userTitleKey = (userId: string): string => heldKey(USERS, userId, "title");
/** The prefix of one user's keys: what picking another user drops, once the operator agreed. */
export const userHeld = (userId: string): string => heldPrefix(USERS, userId);
/** The keep-test for a landed list of users, by the ids it holds. */
export const ofSurvivingUsers = (userIds: Iterable<string>): ((key: string) => boolean) =>
  ofSurviving(heldPrefix(USERS), [...userIds].map(userHeld));
/** The boxes of user `userId` that hold a text, each by the name it is registered under, in the
 *  order the card draws them. None for no user. */
export function heldUserLabels(held: HeldTexts, userId: string | null): string[] {
  if (userId === null) return [];
  return [
    ...(held.has(userDisplayNameKey(userId)) ? [USER_DISPLAY_NAME.label] : []),
    ...(held.has(userTitleKey(userId)) ? [USER_TITLE.label] : []),
  ];
}

// ---- Process step codes: a saved suggested parameter's Name ----

const STEP_CODES = "stepCodes";
/** A saved suggestion's Name box: `stepCodes:<code id>:<suggestion id>:label`. The suggestion's id
 *  is its stable key (a part row copied from it carries it), never its place. */
export const suggestionNameKey = (codeId: string, fieldId: string): string => heldKey(STEP_CODES, codeId, fieldId, "label");
/** The prefix of every suggestion's key: what the page asks to badge the Selected code tab. */
export const STEP_CODES_HELD = heldPrefix(STEP_CODES);
/** The prefix of one code's keys: what picking another code drops, and what a deleted code takes. */
export const stepCodeHeld = (codeId: string): string => heldPrefix(STEP_CODES, codeId);
/** The prefix of one suggestion's keys: what a landed list keeps while its code still lists the
 *  suggestion (`ofSurvivingSuggestions`). No page prunes by it directly: a removed suggestion's
 *  entry goes with the landing that stops listing it. */
export const suggestionRowHeld = (codeId: string, fieldId: string): string => heldPrefix(STEP_CODES, codeId, fieldId);
/** A saved suggestion's name in a sentence: its 1-based place in the list as drawn. */
export const suggestionPlace = (index: number): string => `Suggested parameter ${index + 1}`;
/** The name a suggestion's box registers under as unsaved work: `Suggested parameter 2: Name`. It
 *  is the box's sentence less its limit. */
export const suggestionBoxLabel = (place: string): string => `${place}: ${SUGGESTION_NAME.label}`;
/** The name its Not saved mark and Restore control are named for (`Suggested parameter 2 Name`):
 *  the box has no accessible name of its own, its column's heading being what names it. */
export const suggestionBoxName = (place: string): string => `${place} ${SUGGESTION_NAME.label}`;
/** The suggestions of code `codeId` that hold a text, each by the name it is registered under, in
 *  the order `fields` draws them. None for no code. */
export function heldSuggestionLabels(held: HeldTexts, code: { id: string; fields: readonly { id: string }[] } | null): string[] {
  if (code === null) return [];
  return code.fields.flatMap((field, index) =>
    (held.has(suggestionNameKey(code.id, field.id)) ? [suggestionBoxLabel(suggestionPlace(index))] : []));
}
/** The keep-test for a landed list of codes: an entry stays while its code still lists its
 *  suggestion. */
export const ofSurvivingSuggestions = (codes: Iterable<{ id: string; fields: readonly { id: string }[] }>): ((key: string) => boolean) =>
  ofSurviving(STEP_CODES_HELD, [...codes].flatMap((code) => code.fields.map((field) => suggestionRowHeld(code.id, field.id))));

// ---- Surcharges: the selected surcharge's Name ----

const SURCHARGES = "surcharges";
/** The Name box of one surcharge: `surcharges:<surcharge id>:name`. */
export const surchargeNameKey = (surchargeId: string): string => heldKey(SURCHARGES, surchargeId, "name");
/** The prefix of one surcharge's keys: what picking another drops, and what a deleted one takes. */
export const surchargeHeld = (surchargeId: string): string => heldPrefix(SURCHARGES, surchargeId);
/** The keep-test for a landed list of surcharges, by the ids it holds. */
export const ofSurvivingSurcharges = (surchargeIds: Iterable<string>): ((key: string) => boolean) =>
  ofSurviving(heldPrefix(SURCHARGES), [...surchargeIds].map(surchargeHeld));
/** The boxes of surcharge `surchargeId` that hold a text, each by the name it is registered under.
 *  None for no surcharge. */
export function heldSurchargeLabels(held: HeldTexts, surchargeId: string | null): string[] {
  return surchargeId !== null && held.has(surchargeNameKey(surchargeId)) ? [SURCHARGE_NAME.label] : [];
}

// ---- Part fields: a saved row's Name ----

const PART_FIELDS = "partFields";
/** A saved part field's Name box: `partFields:<row id>:name`. */
export const partFieldNameKey = (rowId: string): string => heldKey(PART_FIELDS, rowId, "name");
/** The prefix of every part field's key: what the page asks to badge the Field definitions tab. */
export const PART_FIELDS_HELD = heldPrefix(PART_FIELDS);
/** The prefix of one row's keys: what a deleted row takes with it. */
export const partFieldRowHeld = (rowId: string): string => heldPrefix(PART_FIELDS, rowId);
/** The name a row's box registers under as unsaved work, which carries its row (the owner's
 *  answer 2 of 2026-11-29): `Heat lot: Name`. `row` is the field's name as stored. */
export const partFieldBoxLabel = (row: string): string => `${row}: ${PART_FIELD_NAME.label}`;
/** The name its Not saved mark and Restore control are named for (`Heat lot Name`): every row's
 *  box carries the same `aria-label`, so the row's name tells them apart. */
export const partFieldBoxName = (row: string): string => `${row} ${PART_FIELD_NAME.label}`;
/** The keep-test for a landed list of part fields, by the row ids it holds. */
export const ofSurvivingPartFields = (rowIds: Iterable<string>): ((key: string) => boolean) =>
  ofSurviving(PART_FIELDS_HELD, [...rowIds].map(partFieldRowHeld));

// ---- the pick questions (the owner's ruling 13; the words chosen on 2026-11-29) ----
// Each is the `action` half of the sentence `<labels> has unsaved changes. <action>`, which
// `confirmMessage` words (src/lib/unsaved-guard.ts) and `askDiscardNamed` asks
// (src/lib/use-unsaved-section.ts).

/** Before another user is picked while the selected user's Display name or Title holds a text. */
export const CHOOSE_ANOTHER_USER = "Choose another user and discard them?";
/** Before another step code is picked while a suggested parameter of the one shown holds a text. */
export const CHOOSE_ANOTHER_CODE = "Choose another code and discard them?";
/** Before another surcharge is picked while the selected surcharge's Name holds a text. */
export const CHOOSE_ANOTHER_SURCHARGE = "Choose another surcharge and discard them?";
