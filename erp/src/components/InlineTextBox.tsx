"use client";
import type { InlineSave } from "@/lib/reference-inline-edit";
import { heldBoxAttributes, heldSentenceId, restoreHeld } from "@/lib/held-boxes";
import { heldSentence } from "@/lib/held-texts";
import { INPUT_COMPACT } from "@/lib/ui-classes";
import { useInlineBox, type InlineHold } from "@/lib/use-inline-box";
import { HeldLine } from "@/components/HeldMark";
import { SavedMark } from "@/components/SavedMark";

/** What a text box with a limit is handed to keep a text that is too long (ruling 17, PR 7c):
 *  the hook's `InlineHold`, with the row's name as the box's sentence leads with it (`row`) and the
 *  name the box registers under as unsaved work (`label`), both worded by the table at this render. */
export type InlineTextHold = InlineHold & { row: string; label: string };

/**
 * A name, a text column or a whole number of an existing pick-list row, edited in place (owner
 * ruling R18, #680), on InlineDecimalBox's shape: `decide` says what leaving it sends, and
 * `src/lib/use-inline-box.ts` holds its rules. With `multiline` it is a textarea, which saves when
 * it is left and takes Enter as a new line.
 *
 * With a `hold` (a first box, a Description, a Text) a text that is too long stays in the box, and
 * under the box are its sentence, `Not saved` and `Restore` (`HeldLine`), after the input and in no
 * `<label>`. Restore drops the held text and sends nothing. The mark and Restore are named for the
 * box's own accessible name, `label`. A whole-number box is handed no hold and draws none of it.
 */
export function InlineTextBox(props: {
  label: string;
  stored: unknown;
  disabled: boolean;
  title?: string;
  decide: (stored: unknown, typed: string) => InlineSave<string | null>;
  onSave: (value: string | null) => Promise<boolean>;
  multiline?: boolean;
  numeric?: boolean;
  hold?: InlineTextHold;
}) {
  const { label, stored, disabled, title, decide, onSave, multiline = false, numeric = false, hold } = props;
  const box = useInlineBox({ stored, decide, onSave, hold });
  const shared = {
    "aria-label": label, value: box.shown, disabled, title,
    className: `${INPUT_COMPACT} w-full disabled:bg-surface-50`,
    ...(hold ? heldBoxAttributes(hold.held, hold.key) : {}),
  };
  const drawn = (
    <div className="flex items-center">
      {multiline ? (
        <textarea {...shared} rows={2} onFocus={box.onFocus}
                  onChange={(e) => box.onType(e.target.value)}
                  onBlur={(e) => box.onLeave(e.target.value)} />
      ) : (
        <input {...shared} inputMode={numeric ? "numeric" : undefined} onFocus={box.onFocus}
               onChange={(e) => box.onType(e.target.value)}
               onBlur={(e) => box.onLeave(e.target.value)}
               onKeyDown={(e) => { if (e.key === "Enter") box.onEnter(e.currentTarget.value); }} />
      )}
      <SavedMark label={label} show={box.saved} />
    </div>
  );
  if (!hold) return drawn;
  return (
    <>
      {drawn}
      <HeldLine id={heldSentenceId(hold.key)} label={hold.label} boxName={label}
                sentence={heldSentence(hold.held, hold.key, hold.box, hold.row)}
                onRestore={() => restoreHeld(hold.store, hold.key)} />
    </>
  );
}
