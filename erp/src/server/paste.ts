import { createReference, assertKind, resolveLinkNamesForBatch } from "./reference";
import { readableMessage } from "./error-message";
import {
  REFERENCE_EXTRA_FIELDS, pastedBooleanValue, pastedReferenceRefusal, referencePasteLabels,
} from "../lib/reference-constants";
import { pastedLine, rowLine, type PastedRefusal } from "../lib/paste-entry";
import { nameKey } from "../lib/reference-links";
import { readWholeNumber, wholeNumberRefusal } from "../lib/whole-number-entry";
import { parseRecords, isBlankRecord, overflowError } from "./tsv";

/** What a paste answers. A row error's `message` is its finished line (`Row 3: Code is
 *  required.`, ruling 17, PR 5), which the grid prints as it is; `row` is the 1-based line the row
 *  starts on, kept for the tests and no longer drawn. */
export type PasteResult = { created: number; errors: { row: number; message: string }[] };

/**
 * Creates every valid row and collects failures per row rather than aborting the batch —
 * a single typo in row 40 must not discard the 39 rows above it.
 *
 * Uses `parseRecords` directly (rather than `parseTsv`, which drops blank lines before row
 * numbers are assigned) so a reported row number is always the 1-based line the pasted text
 * actually occupies — including blank lines, which the user's spreadsheet still counts even
 * though they create nothing here, and including quoted cells that span several physical lines,
 * where the record is reported at the line it *starts* on.
 *
 * Each row's line is written here, whole, and a row has one line. Its rank: too many columns;
 * then the whole-number sentences that always came ahead of the schema (Terms' Net days and
 * Discount days); then the cells the schema would refuse, checked here before the row is created,
 * in the order the columns are pasted (`pastedReferenceRefusal`, ruling 17's T-132 to T-139): a
 * text cell's sentence after the row and a colon, a decimal cell named by its column's label after
 * the row and a comma, keeping the sentence the schema says of it, the `Default` cell, and Terms'
 * discount pair; then whatever `createReference` itself refuses (a link name that matches
 * nothing, a duplicate, anything else), in its own words after the row. The parser's two
 * quoted-cell sentences already begin with their row and are passed on as they are.
 */
export async function pasteReference(kind: string, text: string): Promise<PasteResult> {
  assertKind(kind);
  const extraFields = REFERENCE_EXTRA_FIELDS[kind];
  const columns = ["name", ...extraFields.map((f) => (f.kind === "ref" ? nameKey(f.key) : f.key))];
  // The same columns as the hint above the grid names them, which the too-many-columns sentence
  // reads (T-140).
  const labels = referencePasteLabels(kind);
  // "number"-kind columns (Terms' netDays/discountDays, Task 4) are real `z.number().int()`
  // fields server-side, not string-accepting like `decimalField` — every cell off the sheet is a
  // string, so these need converting before createReference ever sees them, the same reason
  // ReferenceTable.tsx's Add row converts them.
  // Each "number" column's whole-number box (ruling 19, G5-4): a cell is read by the rule and a
  // refusal is the row's error in the box's own sentence, before anything is sent.
  const numberBoxes = new Map(extraFields.filter((f) => f.kind === "number").map((f) => [f.key, f.whole]));
  // "boolean"-kind columns (endingStatement.isDefault, Phase 6) are `z.boolean()` server-side and
  // export as real boolean cells, which Excel renders — and a copy-paste therefore delivers — as
  // TRUE/FALSE text. Coerced case-insensitively (`pastedBooleanValue`); a cell holding anything
  // else never reaches here, being the row's refusal in the column's own sentence (T-139).
  const booleanColumns = new Set(extraFields.filter((f) => f.kind === "boolean").map((f) => f.key));
  const { records, error } = parseRecords(text);

  const errors: PasteResult["errors"] = [];
  let created = 0;
  // Each row's input is built first, so the link names of the whole paste (`defaultScaleName`,
  // `glAccountName`) are resolved in one read per column before the loop (G5-7) instead of one per
  // row; an overflowing row keeps its place in the errors. The per-row create and its partial
  // success are as they were.
  // `refused` is a row's refusal when it is refused before the create: too many columns, a
  // whole-number cell outside its box, or a cell `pastedReferenceRefusal` reads. It is tagged, not
  // a finished string, because a decimal cell's line takes a comma after the row where every
  // other takes a colon (`pastedLine`).
  const prepared: ({ rowNumber: number; input: Record<string, unknown> } | { rowNumber: number; input: null; refused: PastedRefusal })[] = [];
  const sentence = (text: string): PastedRefusal => ({ kind: "sentence", text });
  for (const record of records) {
    if (isBlankRecord(record.fields)) continue;
    const rowNumber = record.startLine;
    const overflow = overflowError(record.fields, labels);
    if (overflow) { prepared.push({ rowNumber, input: null, refused: sentence(overflow) }); continue; }
    const row = Object.fromEntries(columns.map((c, idx) => [c, record.fields[idx] ?? ""]));
    // A "number" cell that is not a whole number within its box is this row's error, in the
    // box's sentence (ruling 19, G5-4: it used to reach zod as a string, or as 100 for "1e2").
    const wholeRefusal = [...numberBoxes].map(([key, box]) => (box ? wholeNumberRefusal(row[key] ?? "", box) : null))
      .find((r): r is string => r !== null);
    if (wholeRefusal !== undefined) { prepared.push({ rowNumber, input: null, refused: sentence(wholeRefusal) }); continue; }
    // The cells the schema would refuse, asked here so the line names the column by its label
    // (T-132 to T-139). After the two sentences above, which keep their rank, and before the
    // create, so a row's link name or duplicate answers only when its cells fit.
    const cellRefusal = pastedReferenceRefusal(kind, row);
    if (cellRefusal !== null) { prepared.push({ rowNumber, input: null, refused: cellRefusal }); continue; }
    // Drop empty optional cells so zod's .optional() applies instead of receiving "".
    const input = Object.fromEntries(
      Object.entries(row)
        .filter(([k, v]) => k === "name" || v !== "")
        // A "number" cell is sent as the whole number it spells (read by the rule above); a
        // column with no box is left as the original string rather than becoming NaN, so the
        // server's "Expected number, received string" explains it, as ReferenceTable.tsx's
        // buildPayload() does.
        .map(([k, v]): [string, unknown] => {
          if (numberBoxes.has(k)) {
            const box = numberBoxes.get(k);
            const reading = box ? readWholeNumber(v, box) : { ok: false as const };
            return [k, reading.ok ? reading.value : v];
          }
          // `?? v` is a belt: the check above has already refused a cell that is neither word.
          if (booleanColumns.has(k)) return [k, pastedBooleanValue(v) ?? v];
          return [k, v];
        }),
    );
    prepared.push({ rowNumber, input });
  }
  const resolvedLinks = await resolveLinkNamesForBatch(kind, prepared.flatMap((p) => (p.input === null ? [] : [p.input])));
  for (const row of prepared) {
    const { rowNumber } = row;
    if (row.input === null) { errors.push({ row: rowNumber, message: pastedLine(rowNumber, row.refused) }); continue; }
    try {
      await createReference(kind, row.input, resolvedLinks);
      created++;
    } catch (err) {
      errors.push({ row: rowNumber, message: rowLine(rowNumber, readableMessage(err)) });
    }
  }
  // A structural parse failure (unterminated/malformed quoted cell) can only ever be the last
  // thing found — everything after it was consumed while scanning for the missing close quote —
  // so it's reported once, after every record parsed ahead of it has already been tried.
  if (error) errors.push({ row: error.line, message: error.message });
  return { created, errors };
}
