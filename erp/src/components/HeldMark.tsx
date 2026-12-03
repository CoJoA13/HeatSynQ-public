"use client";
// What a held box shows (ruling 17, PR 7a; the owner's answers 9 and 11 of 2026-11-27): the mark
// `Not saved`, a `Restore` control, and the box's approved sentence. A self-saving text box whose
// text is too long sends nothing and keeps the text (src/lib/held-texts.ts); these are what say so.
// Presentation and the registration alone: which box is held, and what Restore does, are the
// page's, through `heldBoxes` (src/lib/held-boxes.ts).
import type { ReactNode } from "react";
import { useUnsavedSection } from "@/lib/use-unsaved-section";
import { LINK } from "@/lib/ui-classes";

/**
 * The mark beside a held box, and the box's registration as unsaved work.
 *
 * Two names, which are the same on a page with one box of each kind and differ on a page of rows:
 *
 * - `label` is the name the box REGISTERS under as unsaved work (the owner's answer 11: the box's
 *   own label, `PO number`, `Order notes`). The leave prompt lists it, the box's tab badges when
 *   its tab leaf lists the same label, and a control that archives what the server holds reads the
 *   registry and waits.
 * - `boxName` is the box's accessible name, which the mark and the Restore control are named for
 *   (`<boxName> not saved`, `Restore <boxName>`). It defaults to `label`. A box of a row hands the
 *   name that tells its row apart (`Address 2 Street`), whatever it registers under.
 *
 * Only a HELD box registers. Text being typed and a save in flight register nothing, as before the
 * hold. No draft keeps a held text, so the registration is not recoverable, and it has no scope.
 * The registration is this component's and no one else's, which is why a page never keeps a held
 * text for a box whose mark it has stopped drawing (src/lib/held-texts.ts, "an entry exists only
 * while its mark is mounted").
 *
 * `Not saved` is drawn as the saved order's Lines draw it (LineFieldStatus.tsx): an alert named
 * for its box, in the same classes, and kept on one line: under a narrow table cell the two words
 * otherwise broke apart (seen in PR 7b's flow screenshot of an inspection row).
 *
 * Restore reads `Restore` and nothing more (answer 9): a held note can be thousands of characters,
 * so the stored value is not put in the button. Its pointer-down keeps the cursor where it is, as
 * the Lines' Restore does: without that, a press with the cursor in the box would blur the box
 * first, and the blur would commit what is in it before the click landed. It takes no permission
 * or void gate (the DiscardButton rule): a text held on an order that has since been voided must
 * still be clearable, or the page keeps asking about unsaved work nothing on it can clear. It
 * sends nothing, so there is no request for a gate to refuse.
 *
 * It is mounted whether or not the box is held, so the registration follows `held` and nothing
 * else; it draws nothing for a box that is not held.
 */
export function HeldMark({ label, boxName = label, held, onRestore }: {
  label: string;
  boxName?: string;
  held: boolean;
  onRestore: () => void;
}): ReactNode {
  useUnsavedSection(held, label);
  if (!held) return null;
  return (
    <>
      <span role="alert" aria-label={`${boxName} not saved`} className="ml-2 whitespace-nowrap text-xs font-medium text-red-700">Not saved</span>
      <button type="button" aria-label={`Restore ${boxName}`}
              onPointerDown={(event) => event.preventDefault()} onClick={onRestore}
              className={`${LINK} ml-2 text-xs`}>
        Restore
      </button>
    </>
  );
}

/** The sentence under a held box, worded by the page where it is drawn (`heldSentence`,
 *  src/lib/held-texts.ts: from the box and, for a box of a row, the row's place now). The box names
 *  `id` in `aria-describedby` and carries `aria-invalid` for as long as it is held
 *  (`heldBoxAttributes`). It is drawn at the box, not in the page's banner: a banner line is cleared
 *  when another save lands, and this one must stand until the box is restored or saved. Nothing is
 *  drawn for a box that is not held (`sentence` null). */
export function HeldSentence({ id, sentence }: { id: string; sentence: string | null }): ReactNode {
  if (sentence === null) return null;
  return <p id={id} className="mt-1 inline-block text-xs text-red-700">{sentence}</p>;
}

/**
 * The two together, for a box with its own line beneath it: the sentence, then the mark and
 * Restore after it on the same line, which wraps where the column is narrow. The box is held
 * exactly while it has a sentence.
 *
 * It goes AFTER the box's `<label>`, never inside it. A box with no `aria-label` of its own takes
 * its accessible name from everything its `<label>` holds, so a mark and a button inside the label
 * would join that name (`Order notes Not saved Restore`), and a press on the button would be a
 * press on the label too.
 */
export function HeldLine({ id, label, boxName, sentence, onRestore }: {
  id: string;
  label: string;
  boxName?: string;
  sentence: string | null;
  onRestore: () => void;
}): ReactNode {
  return (
    <>
      <HeldSentence id={id} sentence={sentence} />
      <HeldMark label={label} boxName={boxName} held={sentence !== null} onRestore={onRestore} />
    </>
  );
}
