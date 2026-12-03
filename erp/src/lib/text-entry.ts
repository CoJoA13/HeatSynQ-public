// Client-safe and pure, with no imports: the one rule for a typed text with a limit (owner ruling
// 17 of the 2026-11-26 screen review; the sentences were approved on 2026-11-27 and are listed box
// by box in docs/execution/2026-11-26-ux-review/WORDING-TABLE.md). It sits beside
// `decimal-entry.ts` and `whole-number-entry.ts`: a page checks a box before it sends, the refusal
// names the box as its label reads, and the server's schema reads the same `max`, so the sentence
// is true of what the server would refuse. Where no page checked, the server's limit was the first
// the operator heard of it, as the zod path (`poNumber: Too big: expected string to have <=200
// characters`).
//
// A box is its label and its limit. `trim` says the server's schema trims before it measures
// (`z.string().trim().max(n)`); a box without it is measured as typed, as `z.string().max(n)`
// does. Both count UTF-16 code units, as zod's `.max` does. The label is the sentence's subject
// (the owner's choice 1): `PO number must be at most 200 characters.` A row's box leads with the
// row's place and a colon: `Line 1, operation 1: Quote notes must be at most 500 characters.`
//
// A sibling screen's existing plain sentence stays where it has one (choice 2): those keep their
// own words in their own files and do not come from here.

export type TextBox = { label: string; max: number; trim?: boolean };

/** A character count as a sentence writes it: commas always (`4,000`, `200,000`), the format
 *  stated to the owner with the approval. */
export function countText(n: number): string {
  return n.toLocaleString("en-US");
}

const placed = (sentence: string, place?: string) => (place ? `${place}: ${sentence}` : sentence);

/** `<label> must be at most <n> characters.`, after the row's place and a colon when it has one. */
export function tooLongSentence(box: TextBox, place?: string): string {
  return placed(`${box.label} must be at most ${countText(box.max)} characters.`, place);
}

/** `<label> is required.`, after the row's place and a colon when it has one. */
export function requiredSentence(label: string, place?: string): string {
  return placed(`${label} is required.`, place);
}

/** `<label> is required.` for a box left blank, or null for a box that holds a text: the blank
 *  half of `textRefusal` alone. A blank is measured as the server measures it (spaces alone are
 *  blank only where the box's schema trims). No length is judged: a self-saving box asks this
 *  before it sends, and a text past `max` is not this check's (ruling 17, PR 6). It is the
 *  hold's: kept in its box, unsent, on the pages where the hold is built (src/lib/held-texts.ts:
 *  every box of the wording table's 45 rows since PR 7c), and still sent to the server, which
 *  refuses it, on any other. */
export function requiredRefusal(text: string, box: TextBox, place?: string): string | null {
  const measured = box.trim ? text.trim() : text;
  return measured.length === 0 ? requiredSentence(box.label, place) : null;
}

/** The sentence for text that does not fit `box`, or null when it fits. The text is measured as
 *  the server measures it: trimmed when the box's schema trims, as typed otherwise. A blank is
 *  refused only when `required`, and a blank is a text of no characters so measured: three spaces
 *  in a box whose schema does not trim are three characters, as the server reads them. */
export function textRefusal(
  text: string, box: TextBox, opts?: { place?: string; required?: boolean },
): string | null {
  const measured = box.trim ? text.trim() : text;
  if (measured.length === 0) return opts?.required ? requiredSentence(box.label, opts.place) : null;
  return measured.length > box.max ? tooLongSentence(box, opts?.place) : null;
}
