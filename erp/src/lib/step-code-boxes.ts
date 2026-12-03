// Client-safe, no imports but the leaves it names: the text boxes of Process step codes' two Add
// rows, each stated once (owner ruling 17 of the 2026-11-26 screen review; sentences approved
// 2026-11-27, docs/execution/2026-11-26-ux-review/WORDING-TABLE.md rows T-142 to T-145, T-147 and
// T-148). The page checks a row here before it sends, and the schemas in
// src/server/process-step-codes.ts read the same `max`, so a refusal's sentence is true of what the
// server would refuse.
//
// Add code's schema trims its Code and Name before it measures them (owner ruling 3 of 2026-11-27),
// so both boxes carry `trim`: a box of spaces alone is blank, and the spaces either side of a text
// are not counted. The row sends what was typed and the server stores it trimmed. A suggestion's
// schema does not trim: the Add parameter suggestion row sends its name trimmed and its unit as
// typed, and each is measured as sent.
import { addSuggestionRefusal } from "./suggestion-names";
import { textRefusal, type TextBox } from "./text-entry";

// ---- Add code ----

/** A step code's Code: `CREATE.code`, 1 to 30 characters once trimmed. The edit paths read the same
 *  `max` and do not trim. */
export const STEP_CODE_CODE: TextBox = { label: "Code", max: 30, trim: true };
/** A step code's Name: `CREATE.name`, 1 to 100 characters once trimmed. */
export const STEP_CODE_NAME: TextBox = { label: "Name", max: 100, trim: true };

/** Add code's refusal, or null when it can be sent. Its line is the page's one-line banner, so this
 *  is the first refused box in the order the row draws them: Code, then Name. */
export function addStepCodeRefusal(draft: { code: string; name: string }): string | null {
  return textRefusal(draft.code, STEP_CODE_CODE, { required: true })
    ?? textRefusal(draft.name, STEP_CODE_NAME, { required: true });
}

// ---- Suggested parameters ----

/** A suggested parameter's name: `FIELD.label`, at most 60 characters. One limit under two labels:
 *  the Add row's box reads `Parameter name`, a saved row's column `Name`. */
export const SUGGESTION_NAME_MAX = 60;
/** A saved suggestion's Name box, as its column names it. The page sends a rename trimmed, and
 *  the text is measured as sent. The box keeps a text past the limit, unsent (the hold,
 *  src/lib/held-texts.ts; T-146). */
export const SUGGESTION_NAME: TextBox = { label: "Name", max: SUGGESTION_NAME_MAX, trim: true };
/** The Add row's name box, as its placeholder names it. */
export const ADD_SUGGESTION_NAME: TextBox = { label: "Parameter name", max: SUGGESTION_NAME_MAX };
/** A suggested parameter's Unit: `FIELD.unit`, at most 20 characters. */
export const SUGGESTION_UNIT: TextBox = { label: "Unit", max: 20 };

/** Why the Add row cannot add this name and unit to a code whose suggestions are named `names`, or
 *  `undefined` when it can: the row's button is disabled with this as its title (§5.16, #396,
 *  #406), and the row's red line says the same (`addSuggestionRowLine`). The name's own two reasons come first (`addSuggestionRefusal`), then each box's limit in
 *  the order the row draws them. The name is measured trimmed, as the row sends it, and the unit as
 *  typed. */
export function addSuggestionRowRefusal(label: string, unit: string, names: readonly string[]): string | undefined {
  return addSuggestionRefusal(label, names)
    ?? textRefusal(label.trim(), ADD_SUGGESTION_NAME) ?? textRefusal(unit, SUGGESTION_UNIT) ?? undefined;
}

/** The red line under the Add row (owner ruling 2 of 2026-11-27): the reason its button is closed,
 *  in the same words as the button's title, once the row holds anything. A row whose name and unit
 *  boxes are both empty as typed is at rest, never typed in or typed in and cleared, and draws no
 *  line: `Enter a parameter name` under every untouched row would be noise on every visit, and the
 *  closed button's title still says it there. Spaces count as typed. The Type list always holds a
 *  value, so it cannot say whether the row was touched and is not asked. */
export function addSuggestionRowLine(label: string, unit: string, names: readonly string[]): string | null {
  if (label === "" && unit === "") return null;
  return addSuggestionRowRefusal(label, unit, names) ?? null;
}
