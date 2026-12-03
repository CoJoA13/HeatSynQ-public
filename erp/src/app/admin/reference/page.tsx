"use client";
import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ReferenceTable } from "@/components/ReferenceTable";
import { pruneHeldUnder, pruneHeldWhere } from "@/lib/held-boxes";
import { CHOOSE_ANOTHER_LIST, namedOnce, pickListHeld } from "@/lib/pick-list-holds";
import { PICK_LIST_ORDER, REFERENCE_LABELS, pickListKind, type ReferenceKind } from "@/lib/reference-constants";
import { useHeldTexts } from "@/lib/use-held-texts";
import { askDiscardNamed, currentUnsavedLabels } from "@/lib/use-unsaved-section";

/** `useSearchParams` suspends during prerender, and Next refuses to build a page that reads it
 *  outside a Suspense boundary: the `Close.tsx` precedent. */
export default function ReferencePage() {
  return <Suspense fallback={<div className="p-6">Loading…</div>}><PickLists /></Suspense>;
}

function PickLists() {
  // A link names its list in the query (#708): the Close screen's and the setup checklist's, each
  // on another page. The query is read as it changes too, because this page stays mounted while
  // its own address changes: the browser's Back or Forward between two addresses of this page (one
  // that names a list, and the rail's bare link) changes the query with no remount. A query that
  // names no list leaves the screen as it is.
  const linked = pickListKind(useSearchParams().get("kind"));
  const [kind, setKind] = useState<ReferenceKind>(linked ?? "containerType");
  useEffect(() => { if (linked) setKind(linked); }, [linked]);
  // The selector is drawn inside the table's keyed body, so choosing a list remounts it and the
  // chosen button: the cursor goes back to the new one, or a keyboard user lands on the page itself.
  const listRef = useRef<HTMLUListElement>(null);
  const chosen = useRef(false);
  useEffect(() => {
    if (!chosen.current) return;
    chosen.current = false;
    listRef.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus();
  }, [kind]);
  // The texts the shown list's saved rows hold over what is stored (ruling 17, PR 7c;
  // src/lib/held-texts.ts): a first box, a Description or a Text that is too long is not sent and
  // not dropped. The overlay is built here, once, and handed to the table: choosing another list is
  // this page's handler and must read it at the click, and the table is mounted anew for each list,
  // so an overlay of the table's own could not be read here and would be gone before the question
  // was answered. Its keys are led by the list (src/lib/pick-list-holds.ts).
  const holds = useHeldTexts();
  // Whether this mount is still the page: the question's answer lands a tick later
  // (`askDiscardNamed`), and `choose` proves itself current before it acts.
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // The overlay holds the shown list's texts and no other's (an entry exists only while its mark
  // is mounted). `choose` drops the left list's as it switches. A list named by the address,
  // above, is switched to with no click here and no question. Nothing drawn on this page or in the
  // Shell links to a list by name, so the route is Back or Forward between two addresses of this
  // page, which asks nothing anywhere in the app; nothing ever asked about a discount box waiting
  // on its partner there either. So whatever is not the shown list's goes whenever the list
  // changes: without this, a text held on the left list would come back, unmarked until then, when
  // that list was next shown.
  useEffect(() => { pruneHeldWhere(holds.store, (key) => key.startsWith(pickListHeld(kind))); }, [kind, holds.store]);
  // Choosing a list remounts the table, which stops drawing every box of the list shown: a
  // discount box waiting on its partner (Codex P2 on #864) and a text box marked Not saved (the
  // owner's ruling 13 of 2026-11-27). The Shell's guard sees only links, so this button asks for
  // itself. It leaves no page, so it names its own loss (owner answer 2026-11-04). What it names:
  // the unsaved registry's labels, and the held boxes' from the hold's own store, read now through
  // the table's function over the rows of the render that drew this button (`heldLabels`), because
  // the registry hears of a held box only an effect after it is held; each label once. With
  // nothing to name nothing is asked, and the list changes in the click. Cancel changes nothing.
  // Agreed, the left list's held texts are dropped at once, then the list changes.
  async function choose(next: ReferenceKind, heldLabels: () => string[]) {
    if (next === kind) return;
    const labels = namedOnce(currentUnsavedLabels(), heldLabels());
    if (labels.length > 0) {
      if (!(await askDiscardNamed({ labels, action: CHOOSE_ANOTHER_LIST }))) return;
      if (!mounted.current) return;
      pruneHeldUnder(holds.store, pickListHeld(kind));
    }
    chosen.current = true;
    setKind(next);
  }
  return (
    <ReferenceTable key={kind} kind={kind} holds={holds} selector={(heldLabels) => <>
        {/* L4c (#239): the list column no longer stretches to the detail table's height. A flex
            row's default `align-items: stretch` made this `<ul>` as tall as whatever pick list
            was selected, so its border ran on for ~75px of empty white below the last kind — a
            box drawn around nothing. The width is the one this batch gave all five columns
            (S2c). Neither class is named in this comment: tests/admin-screens.test.tsx pins
            both by reading this file, and a comment that quotes them satisfies the pin without
            the markup doing anything (the board-search-scan precedent, found by mutation). */}
        <ul ref={listRef} className="w-72 shrink-0 self-start divide-y rounded border bg-surface-0 text-sm">
          {PICK_LIST_ORDER.map((k) => (
            <li key={k} className={k === kind ? "bg-link-50 font-medium" : ""}>
              <button type="button" onClick={() => void choose(k, heldLabels)}
                      aria-current={k === kind ? "true" : undefined}
                      className={`w-full cursor-pointer px-3 py-2 text-left ${k === kind ? "" : "hover:bg-surface-50"}`}>
                {REFERENCE_LABELS[k].plural}
              </button>
            </li>
          ))}
        </ul>
    </>} />
  );
}
