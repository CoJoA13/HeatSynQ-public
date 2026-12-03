// Client-safe, no imports but the leaf it names: the Statements screen's As of box (owner ruling 17
// of the 2026-11-26 screen review; sentence approved 2026-11-27, WORDING-TABLE.md row T63). The box
// is a date input, so it holds a date or nothing, and nothing is what the screen refuses: every
// sender of the date (the preview read, Print statement, Print per division, Run for everyone with
// a balance) asks here first and sends nothing while it is blank. The server still refuses a date
// it cannot read in its own words (`parseAsOf`, src/server/statements.ts); no screen sends one.
import { requiredSentence } from "./text-entry";

/** The box's name in its sentence. Its visible label is `As of`; the sentence says `As of date`,
 *  as the owner approved it. */
export const AS_OF_DATE = "As of date";

/** `As of date is required.` for a cleared box, or null when it holds a date. */
export function asOfRefusal(asOf: string): string | null {
  return asOf === "" ? requiredSentence(AS_OF_DATE) : null;
}

/** A message line less the As of sentence: null where the line holds exactly that sentence, and the
 *  line as it stands otherwise. The screen hands it to a line's setter as its updater, where the
 *  sentence would stand over a box that holds a date again or over a read nobody asked for. It
 *  never touches another message: a refusal the server sent, or a print's own notice, stays. */
export function withoutAsOfRefusal(message: string | null): string | null {
  return message === requiredSentence(AS_OF_DATE) ? null : message;
}
