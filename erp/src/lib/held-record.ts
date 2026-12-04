// Client-safe, no React: a held box over the at-focus record (ruling 17, PR 7c). The hold's
// decisions are src/lib/held-texts.ts and its store and applier src/lib/held-boxes.ts, which also
// wires a held box over the edit guard (`heldBoxes`). The boxes here have no edit guard: each
// commits through src/lib/focus-record.ts (`leaveBox`, `enterBox`), and its typed text is a draft
// of the page's own (a `textDrafts` map, a cell's local text), never the page's rows. This file is
// the four steps such a box takes beside its record, stated once for the screens that share the
// shape: Users' Display name and Title, a step code's suggested parameter, a surcharge's and a
// part field's Name.
// A part's Inspections rows take the same steps inline (their typing is in the rows themselves;
// src/app/parts/[id]/InspectionsSection.tsx), and that file's long comment is the reasoning.
//
// THE RULE. Whether a box is held is read from the STORE, as the handlers before this one left
// it. A box that is not held notes the text it shows when the cursor enters it, as before the
// hold. A HELD box notes its STORED value there, never the held text it shows, and is noted again
// with the stored value the page holds NOW before each commit and by Restore, because a landing
// can change it while the cursor is in the box. So:
//  - tabbing through a held box sends nothing: its text differs from the record, the commit holds
//    it again, and the store is unchanged;
//  - the stored value typed back, or Restore, leaves the box showing the record's text, so leaving
//    it sends nothing. The record passes over such a text as unchanged and never calls the commit,
//    so the release is decided here, beside the record's call (`beforeHeldCommit`'s answer);
//  - a text that fits is released and handed to the page's own commit, after the page has taken
//    the text as its own draft (`adopt`): the overlay no longer shows it, and the box must go on
//    showing it while its save is out.
//
// WHAT "STORED" IS. `stored` is what the box shows with no held text over it: the row's value, or,
// while a save of the box is out, the text that save sent, which the page's draft holds until the
// save settles. It is the page's to say, from the render that built the handler.
//
// THE EXCEPTION, left as built: WHILE A SAVE OF THE BOX IS OUT the record takes no note
// (`noteFocus` does nothing then, it already holds the text that save sent), so each rule above is
// about that sent text, not the row's. A text held in that window is compared with the sent text,
// and Restore shows the sent text, until the save settles.
import { noteFocus, type FocusRecord } from "./focus-record";
import { commitHeld, restoreHeld, type HeldStore } from "./held-boxes";
import { isHeld, released, typedBack } from "./held-texts";
import type { TextBox } from "./text-entry";

/** One box, as a handler of one render sees it. */
export type HeldRecordBox = {
  store: HeldStore;
  /** The box's key in the hold's store. */
  key: string;
  /** The page's at-focus record, and the box's key in it: the page's own, unchanged by the hold. */
  record: FocusRecord;
  recordKey: string;
  /** The box's sentence subject and limit, as its schema holds them (`trim` where the text is
   *  measured and sent trimmed). */
  box: TextBox;
  /** What the box shows with no held text over it, as this render holds it. */
  stored: string;
};

const nothing = () => {};

/** The box's `onFocus`: a held box notes its stored value, any other the text it shows. */
export function noteHeldFocus(b: HeldRecordBox, shown: string): void {
  noteFocus(b.record, b.recordKey, isHeld(b.store.get(), b.key) ? b.stored : shown);
}

/** Before a commit (a blur, or an Enter that commits) of the box: a held box is noted again as
 *  holding the stored value. The answer is what to do once the record has run: release the box
 *  when its text reads as the stored value, else nothing. Nothing at all for a box that is not
 *  held. */
export function beforeHeldCommit(b: HeldRecordBox, value: string): () => void {
  if (!isHeld(b.store.get(), b.key)) return nothing;
  noteFocus(b.record, b.recordKey, b.stored);
  return typedBack({ held: true, text: value, stored: b.stored, box: b.box })
    ? () => b.store.set(released(b.store.get(), b.key))
    : nothing;
}

/** Restore: the held text goes (`restoreHeld`, which is handed the store alone and cannot send),
 *  and the record is noted with the stored value, so the box, which shows that value again, reads
 *  as unchanged when it is left. */
export function restoreHeldRecord(b: HeldRecordBox): void {
  restoreHeld(b.store, b.key);
  noteFocus(b.record, b.recordKey, b.stored);
}

/** What the page hands a commit: its own three writes. */
export type HeldRecordActions = {
  /** Drops the page's own draft of the box. Called on the box's FIRST refusal only: from then on
   *  its typing goes to the overlay. */
  putBack: () => void;
  /** Makes `value` the page's own draft of the box. Called when a HELD box's text is released to
   *  the page's commit, before it. */
  adopt: () => void;
  /** The page's existing commit of the box, unedited: its own checks, its request and its message. */
  save: () => false | Promise<string | false>;
};

/** The box's commit, as a focus record's commit answers: `false` when the text was held (or a held
 *  box was released with nothing to send), which the record reads as "not saved" and stays on the
 *  stored value; otherwise the page's own commit's answer. */
export function commitHeldRecord(b: HeldRecordBox, value: string, actions: HeldRecordActions): false | Promise<string | false> {
  const wasHeld = isHeld(b.store.get(), b.key);
  return commitHeld(b.store, b.key, { text: value, stored: b.stored, box: b.box }, {
    putBack: actions.putBack,
    save: () => { if (wasHeld) actions.adopt(); return actions.save(); },
  }) ?? false;
}
