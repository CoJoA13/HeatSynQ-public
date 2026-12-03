// Client-safe and pure: what a part's saved inspection rows need of the hold (owner ruling 17,
// PR 7b, WORDING-TABLE.md rows T-117 and T-119; the owner's answer 2 of 2026-11-29, WORDING.md). A
// saved row's Sample qty or Location whose text is too long keeps it, marked Not saved
// (src/lib/held-texts.ts); this file states the two boxes, how a row's box is keyed and named, and
// which entries a landed row list keeps. The Add row's two boxes are not held: its refusals are a
// form's list (`addInspectionRefusal`, part-boxes.ts).
//
// KEYS AND NAMES ARE TWO THINGS, as on the customer page's rows (customer-row-holds.ts). A box's
// overlay key is the list, its row's id and its field (`inspections:<id>:location`), so a row that
// is moved up or down keeps its text. Its sentence and the name it registers under as unsaved work
// are worded where they are drawn, from the row's name THEN: its inspection code's name, as the
// section's Min and Max refusals name a saved row (`savedInspectionPairRefusal`, part-boxes.ts).
import { INSPECTION_LOCATION, INSPECTION_SAMPLE_QTY } from "./part-boxes";
import { heldKey, heldPrefix } from "./held-texts";
import type { TextBox } from "./text-entry";

/** A saved inspection row's two text boxes, by the field each PATCHes, in the order the row draws
 *  them. Each is the column's own schema in src/server/part-inspections.ts: neither is trimmed,
 *  and the section sends each as typed. */
export const INSPECTION_TEXTS = {
  sampleQty: INSPECTION_SAMPLE_QTY, location: INSPECTION_LOCATION,
} as const satisfies Record<string, TextBox>;
export type InspectionText = keyof typeof INSPECTION_TEXTS;
/** Whether `field` is one of the two: the row's other typed cells, Min and Max, are figures, which
 *  go back to what they held at focus when refused. */
export const isInspectionText = (field: string): field is InspectionText => Object.hasOwn(INSPECTION_TEXTS, field);

/** Each box's accessible name in a saved row, which is its `<input>`'s `aria-label` (a column
 *  heading does not name an input). The Not saved mark and Restore are named for it, after the
 *  row's name. tests/inspection-held-boxes.test.ts holds each to the section's attribute. */
const INSPECTION_TEXT_NAMES: Record<InspectionText, string> = { sampleQty: "Sample quantity", location: "Location" };

const LIST = "inspections";
/** A row's box in the overlay: `inspections:<row id>:<field>`. */
export const inspectionKey = (rowId: string, field: InspectionText): string => heldKey(LIST, rowId, field);
/** The prefix of every inspection row's key: what the page asks to badge the rows' tab. */
export const INSPECTIONS_HELD = heldPrefix(LIST);
/** The prefix of one row's keys: what a deleted row takes with it. */
export const inspectionRowHeld = (rowId: string): string => heldPrefix(LIST, rowId);

/** A saved row's name: its inspection code's, as the code list names the code the row holds NOW
 *  (a Code change saves only the id, so the row's own copy of the name can lag until the next
 *  read), else the row's copy. The section's Min and Max refusals name a row the same way. */
export function inspectionRowName(
  row: { inspectionCodeId: string; inspectionCodeName: string }, codes: readonly { id: string; name: string }[],
): string {
  return codes.find((c) => c.id === row.inspectionCodeId)?.name ?? row.inspectionCodeName;
}
/** The name a row's box registers under as unsaved work, which carries its row (the owner's
 *  answer 2): `Hardness: Location`. It is the box's sentence less its limit. */
export const inspectionBoxLabel = (row: string, field: InspectionText): string => `${row}: ${INSPECTION_TEXTS[field].label}`;
/** The name a row's box's Not saved mark and Restore control are named for: `Hardness Location`. */
export const inspectionBoxName = (row: string, field: InspectionText): string => `${row} ${INSPECTION_TEXT_NAMES[field]}`;

/** The keep-test for a landed list of inspection rows (`pruneHeldWhere`): every entry that is not
 *  an inspection row's is kept (the part's Identity boxes share the overlay), and so is every
 *  entry of a row among `rowIds`. An entry of a row the list no longer holds goes. A prune, never
 *  a reset. */
export function ofSurvivingInspections(rowIds: Iterable<string>): (key: string) => boolean {
  const surviving = [...rowIds].map(inspectionRowHeld);
  return (key) => !key.startsWith(INSPECTIONS_HELD) || surviving.some((prefix) => key.startsWith(prefix));
}
