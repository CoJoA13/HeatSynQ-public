// Client-safe: the templates list's name box and the template editor's size and width boxes, each
// with its limit and its sentence stated once (owner ruling 17 of the 2026-11-26 screen review;
// sentences approved 2026-11-27, docs/execution/2026-11-26-ux-review/WORDING-TABLE.md rows T-164 to
// T-169 and point 14). It imports the contract types, `text-entry.ts` and `whole-number-entry.ts`'s
// number format, and nothing of `template-editor.ts`, which the panels read beside it.
//
// The editor's four figures are numbers, not whole numbers: a size steps by half points and a width
// takes any fraction, so neither goes through `whole-number-entry.ts` or `decimal-entry.ts`. The
// editor keeps its own reading of each box (a typed figure goes straight into the working config);
// what is judged here is the figure the config holds, which is the figure Save draft would send.
// The bounds are the config schema's own (`FONT_SIZE_MIN`, `FONT_SIZE_MAX` and `CONTENT_WIDTH` in
// `template-contracts/types.ts`, which `configSchema` reads), so a sentence is true of what the
// server would refuse. No bound is restated here.
import {
  CONTENT_WIDTH, FONT_SIZE_MAX, FONT_SIZE_MIN,
  type FontsConfig, type TemplateConfig, type TemplateContract,
} from "./template-contracts/types";
import type { TextBox } from "./text-entry";
import { boundText } from "./whole-number-entry";

/** A template's name, on the list's Create row and beside Rename. Neither box has a label: Create's
 *  placeholder reads `Template name`, and the page's own blank sentence calls both a template name.
 *  `NAME` in src/server/templates.ts trims before it measures, and the page sends the trimmed text,
 *  so the box is measured trimmed. Both routes' schemas read the same `max`. */
export const TEMPLATE_NAME: TextBox = { label: "Template name", max: 200, trim: true };

// ------------------------------------------------------------------------------------------------
// Typography: the three type sizes
// ------------------------------------------------------------------------------------------------

export type FontSizeKey = keyof Pick<FontsConfig, "baseSize" | "headingSize" | "smallSize">;

/** The three size boxes in the order Typography draws them, each with the label its row shows
 *  (tests/template-boxes.test.tsx holds the rendered rows to these). */
export const FONT_SIZE_BOXES: readonly { key: FontSizeKey; label: string }[] = [
  { key: "baseSize", label: "Body (pt)" },
  { key: "headingSize", label: "Heading (pt)" },
  { key: "smallSize", label: "Small text (pt)" },
];

/** Whether the schema takes a size: a finite number from the floor to the ceiling, both included
 *  (`z.number().min(4).max(72)`). */
export function fontSizeInBounds(size: number): boolean {
  return Number.isFinite(size) && size >= FONT_SIZE_MIN && size <= FONT_SIZE_MAX;
}

/** `<label> must be a number from 4 to 72.`, or null for a size the schema takes. */
export function fontSizeRefusal(label: string, size: number): string | null {
  if (fontSizeInBounds(size)) return null;
  return `${label} must be a number from ${boundText(FONT_SIZE_MIN)} to ${boundText(FONT_SIZE_MAX)}.`;
}

/** Every size the working config holds that the server would refuse, in the panel's order. A size
 *  the contract withholds from the editor (`withholds: ["smallSize"]`, the container tag) is not
 *  judged: it has no box to name, and nothing on the screen can change it. */
export function fontSizeRefusals(contract: TemplateContract, config: TemplateConfig): { key: FontSizeKey; sentence: string }[] {
  const withheld = contract.withholds ?? [];
  return FONT_SIZE_BOXES.flatMap(({ key, label }) => {
    if (key === "smallSize" && withheld.includes("smallSize")) return [];
    const sentence = fontSizeRefusal(label, config.fonts[key]);
    return sentence === null ? [] : [{ key, sentence }];
  });
}

/** What a box tells its panel: the cursor went in, a figure was typed, the cursor left. */
export type BoxEvent = "focus" | "change" | "blur";
export type SizeBoxEvent = BoxEvent;

/** Whether one box is being typed in, after one more event: the rule `sizeTypingAfter` states, for a
 *  single box. The logo's Width (pt) box keeps it by itself. */
export function boxTypingAfter(typing: boolean, event: BoxEvent, inBounds: boolean): boolean {
  return event === "blur" ? false : typing || inBounds;
}

/**
 * The size boxes being typed in, after one more event. A size is typed a digit at a time and most
 * sizes start with 1, 2 or 3, so the line under a box must not show for a figure the operator is
 * still on the way through: it shows once the box is left out of bounds, and goes as soon as the
 * figure is in bounds again. So a box is "being typed in" from the moment the cursor is in it over a
 * figure in bounds (it went in over one, or a keystroke made one) until the cursor leaves. A box the
 * cursor enters while it is out of bounds is not taken: its line is showing and stays until the
 * figure is mended. `inBounds` is the figure the box holds for a focus or a blur, and the figure
 * just typed for a change. The set handed in is never changed, and is handed back as it is when
 * nothing changes.
 *
 * The set starts empty, so a draft that comes back holding a size out of bounds shows its line.
 * Save draft reads none of this: `boxBoundsError` closes it on every keystroke.
 */
export function sizeTypingAfter(
  typing: ReadonlySet<FontSizeKey>, key: FontSizeKey, event: SizeBoxEvent, inBounds: boolean,
): ReadonlySet<FontSizeKey> {
  const held = typing.has(key);
  const now = boxTypingAfter(held, event, inBounds);
  if (now === held) return typing;
  const next = new Set(typing);
  if (now) next.add(key); else next.delete(key);
  return next;
}

/** The lines Typography draws: each refused size's sentence, but for a box being typed in. */
export function fontSizeLines(
  contract: TemplateContract, config: TemplateConfig, typing: ReadonlySet<FontSizeKey>,
): { key: FontSizeKey; sentence: string }[] {
  return fontSizeRefusals(contract, config).filter((r) => !typing.has(r.key));
}

// ------------------------------------------------------------------------------------------------
// Fields & widths: a column's width
// ------------------------------------------------------------------------------------------------

/** A width box's name. The box has no visible label; this is its spoken name (`aria-label`) and the
 *  sentence's subject, and `fieldName` is the contract field's `name`, which the row shows beside
 *  the box. A custom printed label is not the column's name on this panel, and a hidden column's
 *  "(hidden)" mark is not part of it. */
export function columnWidthLabel(fieldName: string): string {
  return `Width for ${fieldName}`;
}

/** Whether the schema takes a width in points, a column's or the logo's: a finite number above 0
 *  and no more than the content width (`z.number().positive().max(CONTENT_WIDTH)`, the one bound both
 *  schema lines state). */
export function pointsWidthInBounds(width: number): boolean {
  return Number.isFinite(width) && width > 0 && width <= CONTENT_WIDTH;
}
const pointsWidthSentence = (label: string) => `${label} must be a number above 0 and at most ${boundText(CONTENT_WIDTH)}.`;

/** `Width for <field name> must be a number above 0 and at most 564.`, or null for a width the
 *  schema takes: none (null, the contract's default), or one in bounds
 *  (`z.number().positive().max(CONTENT_WIDTH).nullable()`). */
export function columnWidthRefusal(fieldName: string, width: number | null): string | null {
  return width === null || pointsWidthInBounds(width) ? null : pointsWidthSentence(columnWidthLabel(fieldName));
}

export type ColumnWidthRefusal = { table: string; sectionKey: string; fieldKey: string; sentence: string };

/** Every column width the working config holds that the server would refuse, table by table and
 *  column by column as Fields & widths lists them (the contract's order). A hidden column and a
 *  hidden section's column are judged with the rest: the panel shows a box for each, and the schema
 *  refuses a width by its shape whether or not the column prints, where the budget rule
 *  (`tableBudgets`) counts only what is shown. */
export function columnWidthRefusals(contract: TemplateContract, config: TemplateConfig): ColumnWidthRefusal[] {
  const sectionByKey = new Map(config.sections.map((s) => [s.key, s]));
  const byTable = new Map<string, ColumnWidthRefusal[]>();
  for (const cs of contract.sections) {
    const fields = sectionByKey.get(cs.key)?.fields ?? [];
    for (const cf of cs.fields) {
      if (cf.column === undefined) continue;
      const table = cf.column.table;
      if (!byTable.has(table)) byTable.set(table, []);
      const sentence = columnWidthRefusal(cf.name, fields.find((f) => f.key === cf.key)?.width ?? null);
      if (sentence !== null) byTable.get(table)!.push({ table, sectionKey: cs.key, fieldKey: cf.key, sentence });
    }
  }
  return [...byTable.values()].flat();
}

// ------------------------------------------------------------------------------------------------
// Footer and logo: the logo's width
// ------------------------------------------------------------------------------------------------

/** The logo's Width (pt) box, as the owner named it (ruling 1 of the sixteen of 2026-11-27,
 *  docs/execution/2026-11-26-ux-review/WORDING.md). On the card the box sits under the Logo heading
 *  with the label `Width (pt)`; its spoken name is `Logo width`. */
export const LOGO_WIDTH_LABEL = "Logo width (pt)";

/**
 * `Logo width (pt) must be a number above 0 and at most 564.`, or null. The width is judged exactly
 * when the schema judges it: while the config holds a logo block (`logo: z.object({ placement, width:
 * z.number().positive().max(CONTENT_WIDTH) }).nullable()`), which is while a placement is chosen,
 * whether or not an image is on file. With no placement the config's logo is null, there is no width,
 * and nothing is refused. The box holds a typed figure to 564 as it goes in and takes 0 or less, so
 * the floor is the bound a screen can break; the ceiling is judged all the same, for a draft that
 * came back holding more.
 */
export function logoWidthRefusal(config: TemplateConfig): string | null {
  return config.logo === null || pointsWidthInBounds(config.logo.width) ? null : pointsWidthSentence(LOGO_WIDTH_LABEL);
}

/** The line the logo panel draws under the box: the refusal, but for a box being typed in
 *  (`boxTypingAfter`), as a size's line waits (`fontSizeLines`). A cleared box is a 0 on the way to
 *  the next figure, and a line that came and went with it would be noise. */
export function logoWidthLine(config: TemplateConfig, typing: boolean): string | null {
  return typing ? null : logoWidthRefusal(config);
}

// ------------------------------------------------------------------------------------------------
// Save draft
// ------------------------------------------------------------------------------------------------

/**
 * The reason the editor closes Save draft on a size or a width the server's schema would refuse, or
 * null: every such sentence on one line, in the order the editor draws the boxes: the column widths
 * (Fields & widths), then Appearance's sizes (Typography) and, after them, the logo's width (Footer
 * and logo). It is asked ahead of `widthBudgetError` and `canvasSaveBlock`
 * (`template-editor.ts`), as the server parses a config's shape before it applies a contract rule:
 * a shown column past the content width always trips the budget too, and both of those checks do
 * their arithmetic on these figures.
 */
export function boxBoundsError(contract: TemplateContract, config: TemplateConfig): string | null {
  const sentences = [
    ...columnWidthRefusals(contract, config).map((r) => r.sentence),
    ...fontSizeRefusals(contract, config).map((r) => r.sentence),
    ...[logoWidthRefusal(config)].filter((line): line is string => line !== null),
  ];
  return sentences.length === 0 ? null : sentences.join(" ");
}
