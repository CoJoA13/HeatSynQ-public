// Client-safe, no imports but the leaf it names: the boxes of Add user, the Set password dialog
// and Add role (owner ruling 17 of the 2026-11-26 screen review; sentences approved 2026-11-27,
// docs/execution/2026-11-26-ux-review/WORDING-TABLE.md rows T-44 to T-47 and T-49). The Users and
// Roles pages check a form here before they send, so a refusal names its box, and the routes
// (src/app/api/admin/users/route.ts, .../users/[id]/route.ts) read the password's minimum, Display
// name's and Title's limits and the blank Display name sentence from here.
//
// Each box is measured as its schema measures what the page sends. Add user's Username and
// Display name and Add role's name are trimmed by their create schemas before they are asked for a
// character (`z.string().trim().min(1)`; owner ruling 3 of 2026-11-27), so a box of spaces alone is
// refused here as an empty one is, in the same sentence. The page still sends what was typed and
// the route stores it trimmed. Username and Add role's name have no limit, so each is a label here
// and not a box with a `max`: the trim is in the two refusal functions below. Display name has one
// (`USER_DISPLAY_NAME`). A password is not trimmed: it is measured as typed, `z.string().min(8)`.
import { requiredSentence, textRefusal, type TextBox } from "./text-entry";

/** The selected user's Title (the signature title): `title` in the PUT's body, at most 200
 *  characters, measured and sent as typed (ruling 17, T-48). A blank is legal and clears it. The
 *  box keeps a text past the limit, unsent (the hold, src/lib/held-texts.ts), and the route
 *  (src/app/api/admin/users/[id]/route.ts) reads the same `max`. */
export const USER_TITLE: TextBox = { label: "Title", max: 200 };

/** A user's Display name: at most 200 characters, as Title (the owner's answer 4 of 2026-11-29,
 *  docs/execution/2026-11-26-ux-review/WORDING.md, "Five answers after the lane"; the sentence,
 *  `Display name must be at most 200 characters.`, is the owner's). Both routes trim it before
 *  they measure it (`z.string().trim()`), so `trim`: Add user's form refuses a longer one before
 *  it sends, and the Selected user's box keeps one, unsent (the hold, src/lib/held-texts.ts). Both
 *  send the text as typed and the route stores it trimmed. No stored name is rewritten: one over
 *  the limit stays until that field is edited (scripts/stored-long-display-names.sql lists them).
 *  A blank one is not this box's to refuse: `DISPLAY_NAME_BLANK` below. */
export const USER_DISPLAY_NAME: TextBox = { label: "Display name", max: 200, trim: true };

/** Add user's Username box: its placeholder, the sentence's subject. */
export const USERNAME_LABEL = "Username";
/** A blank Display name, in the words the Selected user's box already says (the owner kept them
 *  for Add user's box too, T-45). */
export const DISPLAY_NAME_BLANK = "Display name cannot be blank.";
/** The fewest characters a password holds: Add user's and the Set password dialog's. */
export const PASSWORD_MIN = 8;
/** The create route's own message for a short password, as it has always read (no full stop). */
export const PASSWORD_TOO_SHORT = `Password must be at least ${PASSWORD_MIN} characters`;
/** Add role's box: its placeholder, the sentence's subject. */
export const NEW_ROLE_NAME_LABEL = "New role name";

/** `Password must be at least 8 characters.` for a password under the minimum, a blank one
 *  included, or null. */
export function passwordRefusal(password: string): string | null {
  return password.length < PASSWORD_MIN ? `${PASSWORD_TOO_SHORT}.` : null;
}

/** Add user's refusals, one to a line in the order the form draws its boxes (Username, Display
 *  name, Password), or null when the form can be sent. A Display name has one line at most: a
 *  blank one answers in its own sentence, and only a name that holds a character is measured. */
export function addUserRefusal(form: { username: string; displayName: string; password: string }): string | null {
  const lines = [
    form.username.trim() === "" ? requiredSentence(USERNAME_LABEL) : null,
    form.displayName.trim() === "" ? DISPLAY_NAME_BLANK : textRefusal(form.displayName, USER_DISPLAY_NAME),
    passwordRefusal(form.password),
  ].filter((line): line is string => line !== null);
  return lines.length > 0 ? lines.join("\n") : null;
}

/** `New role name is required.` for an Add role box that is empty or holds spaces alone, or null. */
export function addRoleRefusal(name: string): string | null {
  return name.trim() === "" ? requiredSentence(NEW_ROLE_NAME_LABEL) : null;
}
