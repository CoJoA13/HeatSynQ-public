// Client-safe, no imports but the leaf it names: the Part fields screen's Name and Sort boxes and
// its Add row's refusals (owner ruling 17 of the 2026-11-26 screen review; sentences approved
// 2026-11-27, docs/execution/2026-11-26-ux-review/WORDING-TABLE.md rows T-158 to T-161). The Add
// row checks here before it sends, and `FIELDS.name` in src/server/part-field-defs.ts reads the
// same `max`.
import { textRefusal, type TextBox } from "./text-entry";

/** A part field's Name: `FIELDS.name`, 1 to 100 characters, trimmed before it is measured. */
export const PART_FIELD_NAME: TextBox = { label: "Name", max: 100, trim: true };
/** The screen's sentence for a blank Name, as a saved row's Name box has always said it: no full
 *  stop (the owner's point 15, T-158). */
export const PART_FIELD_NAME_REQUIRED = "Name is required";
/** The least Sort a part field takes, stated once: the Add row and a saved row's Sort box check it
 *  on the screen, and `FIELDS.sort` in src/server/part-field-defs.ts reads it. */
export const PART_FIELD_SORT_MIN = 0;
/** The screen's sentence for a Sort that is not a whole number of 0 or more, as a saved row's Sort
 *  box has always said it: no full stop (point 15, T-160 and T-161). The owner kept these words, so
 *  the sentence stays typed, its `0` included, and tests/part-field-boxes.test.ts holds that figure
 *  to `PART_FIELD_SORT_MIN`. */
export const PART_FIELD_SORT_REFUSAL = "Sort must be a whole number, 0 or greater";

/** The Add row's refusal, or null when it can be sent. Its line is the page's one-line banner, so
 *  this is the first refused box in the order the row draws them: Name, then Sort. The row keeps
 *  its Sort as a number, and that number is what is sent and what is judged here. */
export function addPartFieldRefusal(draft: { name: string; sort: number }): string | null {
  if (draft.name.trim() === "") return PART_FIELD_NAME_REQUIRED;
  return textRefusal(draft.name, PART_FIELD_NAME)
    ?? (Number.isInteger(draft.sort) && draft.sort >= PART_FIELD_SORT_MIN ? null : PART_FIELD_SORT_REFUSAL);
}
