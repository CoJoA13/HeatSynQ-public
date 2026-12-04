// Pure constants — safe to import from client components (no server imports).
import type { DecimalBox } from "./decimal-entry";
import { TARE_EACH } from "./order-boxes";
import { pastedDecimalRefusal, type PastedRefusal } from "./paste-entry";
import { DISCOUNT_PERCENT } from "./rate-boxes";
import { pastedDiscountPairRefusal } from "./terms-discount-pair";
import { textRefusal, type TextBox } from "./text-entry";
import { DISCOUNT_DAYS, NET_DAYS } from "./whole-number-boxes";
import type { WholeNumberBox } from "./whole-number-entry";
import { TARE_EACH_LB } from "./weight-terms";

export const REFERENCE_KINDS = [
  "glAccount", "material", "inspectionScale", "inspectionCode", "containerType",
  "carrier", "terms", "paymentType", "commentSnippet", "specification",
  "endingStatement", // Phase 6 ruling 13 — the eleventh kind, the quote footer's statement list
] as const;
export type ReferenceKind = (typeof REFERENCE_KINDS)[number];

/** The Pick lists screen's order (the file's; owner 2026-11-01 on #826). `REFERENCE_KINDS` stays the
 *  server's list. */
export const PICK_LIST_ORDER: readonly ReferenceKind[] = [
  "containerType", "material", "glAccount", "inspectionScale", "inspectionCode",
  "carrier", "terms", "paymentType", "commentSnippet", "specification", "endingStatement",
];

/** The list a Pick lists link names in its `?kind=` query (#708), or null when it names none the
 *  screen has, which leaves the screen on its default list. */
export function pickListKind(query: string | null): ReferenceKind | null {
  return REFERENCE_KINDS.find((kind) => kind === query) ?? null;
}

export const REFERENCE_LABELS: Record<ReferenceKind, { singular: string; plural: string; nameLabel: string }> = {
  glAccount:       { singular: "GL account",       plural: "GL accounts",       nameLabel: "Account number" },
  material:        { singular: "Material",         plural: "Materials",         nameLabel: "Name" },
  inspectionScale: { singular: "Inspection scale", plural: "Inspection scales", nameLabel: "Name" },
  inspectionCode:  { singular: "Inspection code",  plural: "Inspection codes",  nameLabel: "Code" },
  containerType:   { singular: "Container type",   plural: "Container types",   nameLabel: "Name" },
  carrier:         { singular: "Carrier",          plural: "Carriers",          nameLabel: "Name" },
  terms:           { singular: "Terms",            plural: "Terms",             nameLabel: "Name" },
  paymentType:     { singular: "Payment type",     plural: "Payment types",     nameLabel: "Name" },
  commentSnippet:  { singular: "Comment snippet",  plural: "Comment snippets",  nameLabel: "Name" },
  specification:   { singular: "Specification",    plural: "Specifications",    nameLabel: "Name" },
  endingStatement: { singular: "Ending statement", plural: "Ending statements", nameLabel: "Name" },
};

/** A list's name as its duplicate sentence opens with it (owner ruling 17 of the 2026-11-26 screen
 *  review, WORDING.md section 1.7 row 8; the eleven sentences are written out in
 *  wording/table-admin.md section 11): the list's own singular with its article, capitals kept
 *  where the screen has them (`GL account`). Terms is a plural: it takes no article, and its
 *  sentence ends `already exist.` A twelfth list has no sentence until the owner gives it one, so
 *  this is a record of every kind, never a rule over `singular`;
 *  tests/reference-duplicates.test.ts holds each subject to its `singular` and all eleven sentences
 *  as literals. */
const REFERENCE_DUPLICATE_SUBJECT: Record<ReferenceKind, { subject: string; plural?: true }> = {
  glAccount:       { subject: "A GL account" },
  material:        { subject: "A material" },
  inspectionScale: { subject: "An inspection scale" },
  inspectionCode:  { subject: "An inspection code" },
  containerType:   { subject: "A container type" },
  carrier:         { subject: "A carrier" },
  terms:           { subject: "Terms", plural: true },
  paymentType:     { subject: "A payment type" },
  commentSnippet:  { subject: "A comment snippet" },
  specification:   { subject: "A specification" },
  endingStatement: { subject: "An ending statement" },
};

/** The sentence a list answers when a live row already holds the name typed, on Add, on a saved
 *  row's rename and in a paste (after `Row <n>: `): `A GL account with that Account number already
 *  exists.` The column is named by the list's own first heading (`nameLabel`). The server alone
 *  produces it (`reference.ts`: the Add's own read, and the unique index through `withDbErrors`). */
export function referenceDuplicateSentence(kind: ReferenceKind): string {
  const { subject, plural } = REFERENCE_DUPLICATE_SUBJECT[kind];
  return `${subject} with that ${REFERENCE_LABELS[kind].nameLabel} already ${plural ? "exist" : "exists"}.`;
}

/** A row's first column on every list: `reference.ts` `BASE.name`, 1 to 100 characters, trimmed
 *  before it is measured (owner ruling 17 of the 2026-11-26 screen review, rows T-122 to T-124). */
export const REFERENCE_NAME_MAX = 100;
/** That box as a list names it: `Name` on nine lists, `Account number` on GL accounts and `Code` on
 *  Inspection codes, the list's own first column heading and Add-row placeholder. */
export function referenceNameBox(kind: ReferenceKind): TextBox {
  return { label: REFERENCE_LABELS[kind].nameLabel, max: REFERENCE_NAME_MAX, trim: true };
}
/** A GL account's Description: `EXTRA_SCHEMAS.glAccount.description`, measured as typed (T-125). */
export const GL_ACCOUNT_DESCRIPTION: TextBox = { label: "Description", max: 200 };
/** A comment snippet's, a specification's and an ending statement's Text: each kind's
 *  `EXTRA_SCHEMAS` `text`, measured as typed (T-126). */
export const REFERENCE_TEXT: TextBox = { label: "Text", max: 4000 };

/** Kinds readable by any signed-in user. A distinct set from ReferenceKind, and NOT a subset:
 *  it drops glAccount (the one kind no data-entry screen reads — keeping chart-of-accounts
 *  numbers off a route everyone can reach) and adds processStepCode, which is not a reference
 *  kind at all but which the Phase 2C-3 Process Steps designer must read. */
export const PICKLIST_KINDS = [
  ...REFERENCE_KINDS.filter((k) => k !== "glAccount"),
  "processStepCode",
] as const;
export type PickListKind = (typeof PICKLIST_KINDS)[number];

/** Extra columns beyond name/active, for the generic list UI and Excel export.
 *  `kind: "number"` is Task 4's addition, for Terms' netDays/discountDays — the ReferenceTable
 *  Add row and the paste importer both only ever handle raw strings otherwise, and the server's
 *  netDays/discountDays columns are plain `z.number().int()` (not string-accepting like
 *  `decimalField`), so those two entry points coerce a "number" field to an actual JS number
 *  before the value ever reaches the API.
 *  `kind: "decimal"` (Task 4 fix round 1) is a SEPARATE kind from plain `"text"`, even though a
 *  `decimalField`-bound value is a string on the wire same as text: `"text"` covers genuine free
 *  text (glAccount.description, commentSnippet/specification.text) where an explicit `""` is a
 *  legitimate value to store, but a `decimalField` column rejects `""` outright (it isn't
 *  `.nullable()`-shaped for an empty string, only for an absent key) — so ReferenceTable.tsx's Add
 *  row needs to know, per field, whether a cleared input means "store empty text" or "no value, drop
 *  the key" (Terms.discountPercent). Conflating the two by leaving discountPercent `"text"` was
 *  exactly the bug this kind exists to prevent.
 *  `kind: "boolean"` (Phase 6, for endingStatement.isDefault — the first boolean extra column;
 *  the nearest in-grid precedent is the Active column itself, so it follows that shape at every
 *  surface): the grid renders it as a checkbox — interactive on existing rows like the Active
 *  toggle (a PUT of `{ [key]: !current }`, gated admin.edit), a plain checkbox on the Add row —
 *  the export writes the raw boolean (a TRUE/FALSE cell, exactly how Active already exports),
 *  and the paste importer coerces a case-insensitive "true"/"false" cell to a real boolean
 *  before the server's `z.boolean()` sees it (`pastedBooleanValue`; a cell holding anything else
 *  is the row's refusal in the column's own sentence, `Default must be TRUE or FALSE.`, ruling
 *  17's T-139). A blank cell is dropped like every other optional field, so the column default
 *  applies.
 *  `hint` is optional, generic UI-note text shown under an Add-row input — used here for the
 *  early-pay discount's all-or-nothing pairing.
 *  `editable` (the weights design §9.4, widened by owner ruling R18, #680) marks a column whose value
 *  can be changed on an EXISTING row. Name is editable on every kind, in the grid itself. Every text,
 *  number and decimal column carries the flag; a `ref` column does not, and is set only when the row
 *  is added or pasted (R18). A `boolean` column has its own checkbox and needs none.
 *  `tests/reference-table-inline-edit.test.tsx` holds that census.
 *  `multiline` (#680) marks a text column drawn as a textarea on an existing row: an input would
 *  drop a stored line break, and leaving the box would then save the text without it.
 *  `paired` (owner ruling 2026-11-02, #680) marks Terms' Discount % and Discount days, which the
 *  server takes both or neither (`assertDiscountPairAfterUpdate`), so they save together:
 *  `src/lib/terms-discount-pair.ts`.
 *  `textBox` (ruling 17, T-125 and T-126) is a text column's label and limit, the one its schema
 *  reads: the Add row measures the text against it before it sends. */
export const REFERENCE_EXTRA_FIELDS: Record<
  ReferenceKind,
  { key: string; label: string; kind: "text" | "ref" | "number" | "decimal" | "boolean"; hint?: string; editable?: true; multiline?: true; paired?: true; box?: DecimalBox; whole?: WholeNumberBox; textBox?: TextBox }[]
> = {
  glAccount:       [{ key: "description",    label: GL_ACCOUNT_DESCRIPTION.label, kind: "text", editable: true, textBox: GL_ACCOUNT_DESCRIPTION }],
  inspectionCode:  [{ key: "defaultScaleId", label: "Default scale", kind: "ref" }],
  paymentType:     [{ key: "glAccountId",    label: "GL account",    kind: "ref" }],
  commentSnippet:  [{ key: "text",           label: REFERENCE_TEXT.label, kind: "text", editable: true, multiline: true, textBox: REFERENCE_TEXT }],
  specification:   [{ key: "text",           label: REFERENCE_TEXT.label, kind: "text", editable: true, multiline: true, textBox: REFERENCE_TEXT }],
  material: [], inspectionScale: [], carrier: [],
  // Weights design §9.4: a container type's default tare each, the weight of one empty container in
  // pounds. "decimal", as Terms' Discount % is: a cleared Add-row box drops the key, so the type is
  // saved with no figure. The label is the design's §9.5, row D1.
  containerType: [{ key: "tareEach", label: TARE_EACH_LB, kind: "decimal", editable: true, box: TARE_EACH.box }],
  terms: [
    // `whole` (ruling 19, G5-4): the Add row and paste read a "number" column through the
    // whole-number rule with this box, and refuse by its sentence.
    { key: "netDays", label: "Net days", kind: "number", editable: true, whole: NET_DAYS },
    { key: "discountPercent", label: "Discount %", kind: "decimal", editable: true, paired: true, box: DISCOUNT_PERCENT.box, hint: "needs Discount days too" },
    { key: "discountDays", label: "Discount days", kind: "number", editable: true, paired: true, hint: "needs Discount % too", whole: DISCOUNT_DAYS },
  ],
  endingStatement: [
    { key: "text",      label: REFERENCE_TEXT.label, kind: "text", editable: true, multiline: true, textBox: REFERENCE_TEXT },
    { key: "isDefault", label: "Default", kind: "boolean", hint: "setting it clears the current default" },
  ],
};

/** A pick list's paste columns as the hint above the grid and the too-many-columns sentence name
 *  them, in the order they are pasted: the list's own first heading, then its extra columns'
 *  labels (ruling 17, T-140). The page and `pasteReference` both read this. */
export function referencePasteLabels(kind: ReferenceKind): string[] {
  return [REFERENCE_LABELS[kind].nameLabel, ...REFERENCE_EXTRA_FIELDS[kind].map((f) => f.label)];
}

/** A pasted boolean cell as the paste reads it: TRUE or FALSE in any case, the two words Excel
 *  writes for a boolean cell, or null for anything else (a blank cell included, which the paste
 *  never sends). The paste's check and its coercion both read this. */
export function pastedBooleanValue(cell: string): boolean | null {
  const word = cell.trim().toLowerCase();
  return word === "true" ? true : word === "false" ? false : null;
}

/** A pasted pick-list row's refused cell, or null when every cell it reads fits (ruling 17, PR 5;
 *  WORDING-TABLE.md T-132 to T-139 and point 12). `row` is the row's cells by column key, as
 *  `pasteReference` builds it (`name`, then each extra column's key). The first refusal in the
 *  order the columns are pasted:
 *
 *  - the first column by the list's own box (`Name is required.`, `Account number must be at most
 *    100 characters.`);
 *  - a text column by its `textBox` (`Text must be at most 4,000 characters.`), a blank cell
 *    being no refusal;
 *  - a decimal column by its `box`, read as the schema reads it and with no unit
 *    (`pastedDecimalRefusal`), a blank cell being no refusal: the cell names itself (`Discount %:
 *    cannot be negative.`), so its line takes a comma after the row;
 *  - a boolean column that holds neither word (`Default must be TRUE or FALSE.`);
 *  - and last, Terms' discount pair, one cell filled without the other. Every cell has passed its
 *    own check by then, the pair's two among them, so the pair is judged only when neither is
 *    itself refused.
 *
 *  A whole-number column (Net days, Discount days) is not read here: its sentence comes ahead of
 *  this check, where `pasteReference` always asked it. A link column (Default scale, GL account)
 *  is not read either: a name that matches nothing is the create's own refusal. */
export function pastedReferenceRefusal(kind: ReferenceKind, row: Readonly<Record<string, string>>): PastedRefusal | null {
  const fields = REFERENCE_EXTRA_FIELDS[kind];
  const cellOf = (key: string) => row[key] ?? "";
  const name = textRefusal(cellOf("name"), referenceNameBox(kind), { required: true });
  if (name !== null) return { kind: "sentence", text: name };
  for (const field of fields) {
    const cell = cellOf(field.key);
    if (field.kind === "text" && field.textBox) {
      const sentence = textRefusal(cell, field.textBox);
      if (sentence !== null) return { kind: "sentence", text: sentence };
    } else if (field.kind === "decimal" && field.box) {
      const refusal = cell === "" ? null : pastedDecimalRefusal(field.label, cell, field.box);
      if (refusal !== null) return { kind: "cell", text: refusal };
    } else if (field.kind === "boolean") {
      if (cell !== "" && pastedBooleanValue(cell) === null) {
        return { kind: "sentence", text: `${field.label} must be TRUE or FALSE.` };
      }
    }
  }
  const paired = fields.filter((field) => field.paired);
  const pair = paired.length === 0 ? null
    : pastedDiscountPairRefusal(Object.fromEntries(paired.map((field) => [field.key, cellOf(field.key)])));
  return pair === null ? null : { kind: "sentence", text: pair };
}
