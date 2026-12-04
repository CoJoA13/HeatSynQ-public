"use client";
import { useEffect, useRef, useState } from "react";
import { commitHeld, typeHeld, type HeldStore } from "./held-boxes";
import { holdDecision, isHeld, savedUnlessHeld, shownText, type HeldTexts } from "./held-texts";
import { recordSaved, savedShows } from "./saved-mark";
import type { InlineSave } from "./reference-inline-edit";
import type { TextBox } from "./text-entry";

/**
 * What a TEXT box with a limit hands the hook to keep a text that is too long (owner ruling 17,
 * PR 7c; src/lib/held-texts.ts). A box handed none is as it always was: a decimal figure, a whole
 * number and Terms' discount boxes take none.
 *
 * `store` is the page's overlay of held texts, which the box's handlers read live, and `held` the
 * same overlay as this render sees it. `key` is the box's own in it. `box` is the label and limit
 * its schema reads, `trim` where the schema trims, so a text is measured as it would be sent.
 */
export type InlineHold = { store: HeldStore; held: HeldTexts; key: string; box: TextBox };

/**
 * One value of an existing pick-list row, edited in place. It issues no request: `onSave` does, and
 * answers true when the value was stored. After true the caller hands the value sent back as `stored`
 * (the table writes it into its row), until a read brings another, so the blur after Enter, with the
 * text unchanged, sends nothing. It answers false when the value is not known to be stored: the
 * table's own check refused it before any request, the server refused it, or the save got no answer,
 * in which case the caller has read the row again before it answers. `onSave` must not reject: the
 * box waits on it, and sends nothing more until it answers.
 *
 * Three rules, each held by tests/reference-table-inline-edit.test.tsx:
 * - One save at a time. Enter and then the blur that follows it are two events and one save. A box
 *   left with other text while a save is out is committed once that save was stored, over the value
 *   it stored (Codex P2 on #864). After false that text goes too, under the row's message.
 * - While the cursor is in the box its text is the operator's. A new `stored` from the table does
 *   not change what was typed. Once the cursor has left, the box shows `stored`.
 * - After false the box shows `stored` again, wherever the cursor is.
 *
 * `saved` says whether the box shows the value its newest landed save carried, for the one Saved
 * mark (owner ruling R7): set on a stored save alone.
 *
 * WITH A `hold` (the hold, ruling 17). A text that is too long is not sent and not dropped: it
 * goes into the hold's overlay, this box's own text is dropped, and the box shows the overlay's
 * text over `stored`. Only that refusal changes. A text that fits goes to `decide` and `onSave`
 * exactly as before, and whatever they answer drops or keeps the text as before.
 * - Whether the box is held is read from the STORE in each handler, never kept here: the overlay
 *   is pruned and restored from outside this hook (a row that goes, the Restore control).
 * - A box that is not held and whose text `decide` would not send is not measured: leaving a box
 *   unchanged holds nothing, whatever length the stored value has.
 * - A held box types into the overlay. Its own text stays null, so Restore, which only drops the
 *   overlay's entry, leaves the box showing `stored`, and leaving it then sends nothing.
 * - A held box whose text now fits, or reads as the stored value, is released, and the text is
 *   made the box's own again before `decide` is asked. From there it is any other commit: the
 *   text stays in the box while its save is out, stays after a stored save while the cursor is in
 *   the box, and goes after a refused one.
 * - A text left in the box while a save is out is committed once that save was stored, over the
 *   value it stored, so it is held or released against that value. Two things can have happened
 *   by then, and in both a text that is too long is neither held nor sent:
 *   - The box is gone (another list chosen, its row hidden or deleted). The overlay is the page's
 *     and outlives the box, and an entry must never be without the mark that registers it
 *     (src/lib/held-texts.ts), so a box that is gone writes none.
 *   - The operator is back in the box and has typed since leaving it. The text is the operator's
 *     while the cursor is in the box, so the text left earlier is stale: holding it would put it
 *     back in the box over what is being typed. The box keeps its text, and that text is committed
 *     when the box is next left or Enter is pressed.
 *   A text that FITS is committed on that path exactly as before, from a box that is gone too.
 * - A box that is gone never touches the held texts at all (the owner's answer 5 of 2026-11-29).
 *   The overlay is keyed by list, row and field, so the same row's box, mounted again, shares the
 *   key of the box that went, and an entry under it is the NEW box's. The gone box's commit reads
 *   no entry, releases none and holds none (`mine`): its text that fits is sent as it was before
 *   the hold, and its text that is too long is dropped.
 */
export function useInlineBox<V extends string | null>(args: {
  stored: unknown;
  decide: (stored: unknown, typed: string) => InlineSave<V>;
  onSave: (value: V) => Promise<boolean>;
  decimal?: boolean;
  hold?: InlineHold;
}) {
  const { stored, decide, onSave, decimal = false, hold } = args;
  // What was typed, or null while the box shows the stored value.
  const [text, setText] = useState<string | null>(null);
  // What the newest landed save carried, or null with none in this visit.
  const [landed, setLanded] = useState<string | null>(null);
  // A save of this box is out. A ref, because Enter and the blur after it must both see it.
  const pending = useRef(false);
  const hasCursor = useRef(false);
  // The text the box was last left with while a save was out.
  const later = useRef<string | null>(null);
  // Whether the operator has typed in the box since it was last left with a save out: the text
  // waiting in `later` is then no longer what the box holds.
  const typedSince = useRef(false);
  // Whether the box has left the screen. A save's answer can land after that, and the commit that
  // follows it must not touch the page's overlay then: not hold a too-long text in it, and not
  // read or release the entry under its key, which by then is the same row's NEW box's if that
  // box holds a text (`mine`, in `commit`). A text that fits is still committed from the box that
  // is gone, as before the hold. Set by the cleanup alone: a render with no effects (a static
  // one) leaves it false. tests/pick-list-held-boxes.test.tsx runs the cleanup and pins the
  // effect, and `commit`'s one way to the store, from this source.
  const gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);
  const textOf = (value: unknown) => (value === null || value === undefined ? "" : String(value));
  const storedText = textOf(stored);
  const own = text ?? storedText;
  const shown = hold ? shownText(hold.held, hold.key, own) : own;

  // `queued`: this is the text left while a save was out, committed now that the save was stored.
  async function commit(typed: string, over: unknown = stored, queued = false) {
    if (pending.current) { later.current = typed; typedSince.current = false; return; }
    // The overlay as this commit may use it: none for a box that has left the screen. It is this
    // function's ONE way to the store, so a box that is gone reads no entry as its own, releases
    // none and holds none (the entry under its key is then the same row's new box's).
    const mine = gone.current ? undefined : hold;
    const wasHeld = mine !== undefined && isHeld(mine.store.get(), mine.key);
    // A box that is not held is asked about the hold only for a text `decide` would send. Left
    // unchanged it is no commit at all, as before, and nothing is measured: a stored value can
    // itself be past the limit (older data), and tabbing through its box must not hold it.
    if (hold && (wasHeld || decide(over, typed).send)) {
      const question = { text: typed, stored: textOf(over), box: hold.box };
      // A text that is too long, from a box that is gone or one the operator is typing in again
      // (the header's last rules): nothing is held, nothing is sent, and the box's text is left.
      const tooLong = holdDecision({ ...question, held: wasHeld }).kind === "hold";
      if (tooLong && (mine === undefined || (queued && typedSince.current))) return;
      if (mine !== undefined) {
        // The hold's decision, applied to the overlay (`commitHeld`): false when the text is too
        // long and is now held, with nothing to send. Otherwise the text is this commit's, as
        // before, and a box that was held until now takes it as its own text first.
        const kept = commitHeld(mine.store, mine.key, question, { save: () => true }) === false;
        if (kept) { setText(null); return; }
        if (wasHeld) setText(typed);
      }
    }
    const save = decide(over, typed);
    if (!save.send) {
      if (!hasCursor.current) setText(null);
      return;
    }
    pending.current = true;
    const saved = await onSave(save.value);
    pending.current = false;
    if (saved) setLanded(save.value ?? "");
    const next = later.current;
    later.current = null;
    if (saved && next !== null) { await commit(next, save.value, true); return; }
    if (!saved || !hasCursor.current) setText(null);
  }

  const saved = landed !== null && savedShows(recordSaved({}, "box", landed, decimal), "box", shown);
  return {
    shown,
    saved: hold ? savedUnlessHeld(hold.held, hold.key, saved) : saved,
    onFocus: () => { hasCursor.current = true; },
    onType: (value: string) => {
      typedSince.current = true;
      if (!hold || !typeHeld(hold.store, hold.key, value)) setText(value);
    },
    onLeave: (value: string) => { hasCursor.current = false; void commit(value); },
    onEnter: (value: string) => { void commit(value); },
  };
}
