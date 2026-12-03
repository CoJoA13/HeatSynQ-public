// Client-safe: the one rule for a typed email (owner ruling 17 of the 2026-11-26 screen review;
// sentences approved 2026-11-27, docs/execution/2026-11-26-ux-review/WORDING-TABLE.md rows T-89 and
// T-90). It sits beside `text-entry.ts`, with one difference: an email's shape is zod's own rule,
// which this file does not restate. An email box carries the schema field itself (`field`: blank,
// or an address of at most `max` characters), the server's schema reads that same field, and a
// page asks it about the typed text. So a page refuses exactly what the server would refuse, and a
// zod release that moves the rule moves both at once.
//
// Nothing is trimmed, as the field trims nothing: a space either side of an address is not one.
// The sentence is chosen from the first issue's `code`, never its message: zod's English messages
// are dropped from the browser bundle (src/server/error-message.ts says why), and the first issue
// is the one the server's refusal reads too. An address that is too long and well formed is
// `too_big`; anything else the field refuses is its shape.
import { z } from "zod";
import { tooLongSentence, type TextBox } from "./text-entry";

const fieldOf = (max: number) => z.union([z.literal(""), z.string().email().max(max)]);

export type EmailBox = TextBox & { field: ReturnType<typeof fieldOf> };

/** An email box: its label, its limit, and the schema field both sides read. */
export function emailBox(label: string, max: number): EmailBox {
  return { label, max, field: fieldOf(max) };
}

const placed = (sentence: string, place?: string) => (place ? `${place}: ${sentence}` : sentence);

/** `<label> must be an email address, such as name@example.com.`, after the row's place and a
 *  colon when it has one. */
export function emailSentence(label: string, place?: string): string {
  return placed(`${label} must be an email address, such as name@example.com.`, place);
}

/** What `box.field` makes of a typed email: `null` when it takes it (a blank included), `"long"`
 *  for a well-formed address past `max` (the first issue is `too_big`), `"shape"` for anything
 *  else it refuses, a text that is too long and no address included. */
function emailFault(text: string, box: EmailBox): "long" | "shape" | null {
  const read = box.field.safeParse(text);
  if (read.success) return null;
  return read.error.issues[0]?.code === "too_big" ? "long" : "shape";
}

/** The sentence for a typed email `box.field` refuses, or null when it takes it (a blank included). */
export function emailRefusal(text: string, box: EmailBox, place?: string): string | null {
  const fault = emailFault(text, box);
  if (fault === null) return null;
  return fault === "long" ? tooLongSentence(box, place) : emailSentence(box.label, place);
}

/** The sentence for a typed text that is not an email address, or null: `emailRefusal` without
 *  its too-long half. A blank, an address, and a well-formed address past `max` all answer null.
 *  A self-saving box asks this before it sends, and its too-long address is the hold's (ruling
 *  17): kept in its box, unsent, where the hold is built (a saved contact's Email, PR 7b), and
 *  still sent to the server, which refuses it, elsewhere. */
export function emailShapeRefusal(text: string, box: EmailBox, place?: string): string | null {
  return emailFault(text, box) === "shape" ? emailSentence(box.label, place) : null;
}
