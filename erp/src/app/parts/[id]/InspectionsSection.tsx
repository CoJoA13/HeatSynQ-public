"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { PanelMessage } from "@/components/PanelMessage";
import { api } from "@/lib/fetcher";
import { gate } from "@/lib/permission-ui";
import { optionsSelectTitle, type OptionsRead } from "@/lib/options-read";
import { moveGate } from "@/lib/reorder";
import { useSaveScope } from "@/lib/save-scope";
import { invalidateHistory } from "@/components/HistoryPanel";
import { decimalRefusal } from "@/lib/decimal-entry";
import { INSPECTION_MAX, INSPECTION_MIN, addInspectionRefusal, savedInspectionPairRefusal } from "@/lib/part-boxes";
import { enterBox, focusRecord, leaveBox, noteFocus, type BoxCommit } from "@/lib/focus-record";
import { isEnterCommit } from "@/lib/enter-commit";
import { commitHeld, heldBoxAttributes, heldSentenceId, pruneHeldUnder, pruneHeldWhere, restoreHeld, typeHeld } from "@/lib/held-boxes";
import { heldSentence, isHeld, released, savedUnlessHeld, shownText, typedBack } from "@/lib/held-texts";
import type { HeldTextsState } from "@/lib/use-held-texts";
import {
  INSPECTION_TEXTS, inspectionBoxLabel, inspectionBoxName, inspectionKey, inspectionRowHeld, inspectionRowName,
  isInspectionText, ofSurvivingInspections, type InspectionText,
} from "@/lib/inspection-holds";
import { HeldLine } from "@/components/HeldMark";
import { SavedMark } from "@/components/SavedMark";
import { useSavedMarks } from "@/lib/use-saved-marks";
import { BUTTON_PRIMARY_COMPACT, CARD, INPUT_COMPACT, TEXT_MUTED } from "@/lib/ui-classes";
import { inMenuOrder } from "@/lib/menu-order";
import { addRowEnter } from "@/lib/add-row-enter";
import { focusAddedRow } from "@/lib/focus-new-row";
import type { HeldPermissions } from "@/lib/permission-ui";

type InspRow = {
  id: string; inspectionCodeId: string; inspectionCodeName: string;
  scaleId: string | null; scaleName: string | null;
  min: number | string | null; max: number | string | null; sampleQty: string; location: string; sort: number;
};
/** The free-text/decimal cells this grid edits in place (the two <select>s save directly).
 *  `sampleQty` is deliberately a string, not a number — owner ruling 2026-08-03, spec §3.9. */
type TextField = "min" | "max" | "sampleQty" | "location";
type CodeOption = { id: string; name: string; active: boolean };
type ScaleOption = { id: string; name: string; active: boolean };

const emptyDraft = { inspectionCodeId: "", scaleId: "", min: "", max: "", sampleQty: "", location: "" };

export function InspectionsSection({
  partId, perms, holds, onOptionsError,
}: {
  partId: string;
  perms: HeldPermissions;
  /** The page's overlay of held texts (ruling 17, PR 7b): a saved row's Sample qty or Location
   *  keeps a text that is too long in it, keyed by the row's id and the field. The page reads the
   *  same overlay to badge this section's tab. */
  holds: HeldTextsState;
  onOptionsError: (message: string) => void;
}) {
  // This section's own message (owner ruling R1, P6 step 5c): its reads, saves and row actions
  // report here, through the shared PanelMessage, where they used to write the page banner. The
  // setter keeps the name `onError` that the handlers and the tests that lift them read.
  const [sectionMessage, onError] = useState<string | null>(null);
  const [rows, setRows] = useState<InspRow[]>([]);
  // Set only once `load()` has actually landed a real list (the PricingSection `rowsReady`
  // port): `rows` starts `[]` the same as "loaded, genuinely empty", so `add()` used to be
  // unable to tell those apart and would happily mint sort 0 while the initial GET was still in
  // flight OR had already failed — a failed load is the steady state on an error, not a
  // transient race, so without this a duplicate sort-0 could sit there indefinitely.
  const [rowsReady, setRowsReady] = useState(false);
  // A failed first read leaves the table's state row empty: its sentence is the section's own
  // message (ruling 7).
  const [rowsFailed, setRowsFailed] = useState(false);
  const [codes, setCodes] = useState<CodeOption[]>([]);
  const [scales, setScales] = useState<ScaleOption[]>([]);
  const [draft, setDraft] = useState(emptyDraft);
  const canEdit = gate(perms, "parts.edit");

  // Guards the list reload two ways (save-scope.ts — the PricingSection shape; this section
  // previously had no reload ticket at all): overlapping reloads stay ordered, and a reload's
  // GET waits out the saves registered below, re-fetching if one is dispatched mid-fetch, so a
  // §5.13 rollback reload can never revert a NEWER row's optimistic patch (#15's section-local
  // analog). `load` never touches the error state, so it doubles as the no-clear rollback
  // variant.
  //
  // Every landing replaces `rows` whole, and prunes the hold's entries by the rows that survive
  // (ruling 17, PR 7b): a held text lives in the overlay, so the landing leaves it where its row is
  // still listed, and a row the list no longer holds takes its entries with it (a row leaves this
  // list only by being deleted, here or in another session). Never a reset: the part's Identity
  // boxes share the overlay, and their entries are not this list's to drop.
  const saveScope = useSaveScope();
  const load = useCallback(
    () => saveScope.reload(
      () => api<InspRow[]>(`/api/parts/${partId}/inspections`),
      (data) => {
        setRows(data); setRowsReady(true); setRowsFailed(false);
        pruneHeldWhere(holds.store, ofSurvivingInspections(data.map((row) => row.id)));
      },
    ).catch((e: unknown) => { setRowsFailed(true); throw e; }),
    [partId, saveScope, holds.store],
  );
  useEffect(() => { load().catch((e) => onError((e as Error).message)); }, [load, onError]);

  // F9: a failed code/scale-options fetch used to report through the shared `onError`, which a
  // later successful save elsewhere on the page resets to null — see IdentitySection's comment on
  // the same fix. `onOptionsError` writes into the page's persistent `loadError` instead, and
  // `codesRead`/`scalesRead` disable the affected selects (both the per-row ones and the
  // add-row draft ones) until their fetch actually succeeds.
  //
  // includeInactive=1 on both: an inspection row can carry a code or scale that's since been
  // marked inactive (the R3 pattern from customers/[id]/page.tsx's Terms/Parent selects).
  // Without it a controlled <select> bound to that id would match no <option> and silently fall
  // back to blank, misrepresenting stored data and risking clobbering the real value on the next
  // interaction.
  //
  // Note the deliberate gap this section does NOT try to close: the inspection code's default
  // scale (inspectionCode.defaultScaleId) lives on the reference row, but the pick-list
  // projection this route exposes is `{ id, name, active }` only — no default-scale prefill is
  // available to a non-admin screen. The scale select is left blank for the user to choose
  // rather than widening /api/picklists to leak that field; recorded as a papercut in the PR body.
  const [codesRead, setCodesRead] = useState<OptionsRead>("loading");
  const [scalesRead, setScalesRead] = useState<OptionsRead>("loading");
  useEffect(() => {
    api<CodeOption[]>("/api/picklists/inspectionCode?includeInactive=1").then((data) => {
      setCodes(data);
      setCodesRead("ready");
    }).catch((e) => { setCodesRead("failed"); onOptionsError((e as Error).message); });
  }, [onOptionsError]);
  useEffect(() => {
    api<ScaleOption[]>("/api/picklists/inspectionScale?includeInactive=1").then((data) => {
      setScales(data);
      setScalesRead("ready");
    }).catch((e) => { setScalesRead("failed"); onOptionsError((e as Error).message); });
  }, [onOptionsError]);

  function setRowField(id: string, field: TextField, value: string) {
    setRows((cur) => cur.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
  }
  // Optimistic (mirrors customers/[id]/page.tsx's saveAddressField): the row already shows the
  // new value (either from setRowField above on a text field, or from the <select>'s own native
  // behavior), so a failure has something to roll back. The PATCH registers with saveScope at
  // call time — no serial() queue here, so the round-trip itself is the registered save — and
  // the §5.13 rollback is fired detached (never awaited: the reload waits for every registered
  // save, this one included, to settle before its GET dispatches).
  async function saveRow(id: string, patch: Record<string, unknown>): Promise<boolean> {
    setRows((cur) => cur.map((r) => (r.id === id ? ({ ...r, ...patch } as InspRow) : r)));
    const put = api(`/api/parts/${partId}/inspections/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
    saveScope.begin(put);
    try {
      await put;
      onError(null);
      invalidateHistory(); // #14 item 1 — success path, the instant the save resolves
      return true;
    } catch (e) {
      onError((e as Error).message);
      void load().catch(() => {});
      return false;
    }
  }
  // Each box's text when the cursor entered it, and the text an accepted Enter sent (owner ruling
  // R7: Enter commits a box as leaving it does, the cursor kept in it), in src/lib/focus-record.ts.
  const focus = useRef(focusRecord());
  const savedMarks = useSavedMarks();
  const boxKey = (id: string, field: TextField) => `${id}.${field}`;
  const noteBox = (id: string, field: TextField) =>
    (e: React.FocusEvent<HTMLInputElement>) => noteFocus(focus.current, boxKey(id, field), e.target.value);
  // A box's save, answering the text the box shows once it lands, or false when it did not.
  function saveBox(id: string, field: TextField, value: string, sent: string | null): Promise<string | false> {
    return saveRow(id, { [field]: sent }).then((ok) => {
      if (!ok) return false;
      savedMarks.mark(boxKey(id, field), value, { decimal: field === "min" || field === "max" });
      return value;
    });
  }
  // A saved row's Min or Max is read by the one rule before it is sent (#517): a refused figure is
  // named with its row's code, the box goes back to what it held at focus, and nothing is sent.
  // A blank (spaces alone included) is "no bound", which the service reads as null.
  // A figure its box takes is then held against the row's other side as the page holds it (ruling
  // 17, row T-116): Min above Max is refused the same way, in the pair's sentence under the row's
  // code. Equal passes and a blank other side passes. The service still checks the pair against
  // what it stores, so a side changed elsewhere is refused there, in its own words.
  function commitInspectionLimit(id: string, field: "min" | "max", value: string, atFocus: string): false | Promise<string | false> {
    const blank = value.trim() === "";
    if (!blank) {
      const box = field === "min" ? INSPECTION_MIN : INSPECTION_MAX;
      const row = rows.find((r) => r.id === id);
      // The code the row holds now: a Code change saves only its id, so the row's name can lag
      // until the next load. The code list names it as the select shows it.
      const codeName = codes.find((c) => c.id === row?.inspectionCodeId)?.name ?? row?.inspectionCodeName ?? "";
      const refused = decimalRefusal(`${codeName}, ${box.label}`, value, box.box)
        ?? savedInspectionPairRefusal(field, value, field === "min" ? row?.max : row?.min, codeName);
      if (refused) {
        setRowField(id, field, atFocus);
        onError(refused);
        return false;
      }
    }
    return saveBox(id, field, value, blank ? null : value);
  }
  // A saved row's Sample qty and Location keep a text that is too long (the hold: ruling 17, PR 7b,
  // rows T-117 and T-119; src/lib/held-texts.ts). There is no edit guard here: the focus record
  // above stands where the guard stands on the pages that have one, and the three steps below are
  // `heldBoxes`' (src/lib/held-boxes.ts), step for step, over it.
  //
  // THE SHAPE. A box that is not held types into `rows` and notes the text it shows at focus, as
  // before. The commit that finds its text too long sends nothing, puts the text in `holds` under
  // the row's id and the field, and writes the row's field back. The stored value is not in `rows`
  // at that moment (the typing overwrote it): it is the focus record's text at focus, which the
  // commit is handed. From then on the box is held: typing goes to the overlay (`typeHeld`), and
  // the row keeps the stored value, through every landing that replaces `rows`.
  //
  // A HELD box notes the STORED value at focus (`noteText`), never the held text it shows, and is
  // noted again with the stored value the row holds NOW before each commit (`beforeTextCommit`)
  // and by Restore (`restoreText`): a landing can change it while the cursor is in the box. So
  // tabbing through sends nothing (the held text differs from the record, its commit holds it
  // again, and the store is unchanged); the stored value typed back, or Restore, leaves the box
  // showing the record's text, so leaving it sends nothing; and a new text typed after Restore is
  // put back, on its refusal, to the stored value and not to the text that was held. Noting the
  // held text would break the last two: Restore then a blur would PATCH the stored value, and the
  // put-back would write the old held text into the row. Whether a refusal puts the row back is
  // `commitHeld`'s to decide, from the store (a first hold does, a box already held does not),
  // never from the at-focus argument.
  //
  // WHILE A SAVE OF THE BOX IS OUT the record takes no note (`noteFocus` does nothing then): it
  // already holds the text that save sent. That is the text the row holds for the whole of that
  // time (the save's optimistic write, then the put-back of a refusal, which is handed the same
  // text; the save scope lands no reload while a registered save is pending), so each rule above
  // still holds. Once that save has failed, the row holds its text until the save's rollback read
  // lands, and a commit in that gap notes it: Restore noting the row again is what keeps a blur
  // after that read from sending the value the read just brought. One exception, left as built: a
  // Restore pressed INSIDE that gap notes the failed save's text, so the blur after the read lands
  // sends one PATCH of the value the server already holds (read from the code, not run; no case).
  //
  // A PUT-BACK CAN SHOW A STALE VALUE. A first refusal writes the row back to the record's text at
  // focus. If a landing wiped a not-held box's typing mid-visit and changed that field (this array
  // has no edit guard, as before the hold), and the operator typed on and was refused, that text
  // is the value from before the landing, shown until the next landing corrects it. It cannot be
  // sent: `saveRow` sends one field, and a commit sends the box's own text only when it differs
  // from the record, which holds the same stale text.
  //
  // A text typed back to the stored value never reaches the commit (the record reads it as
  // unchanged), so its release is decided here, beside the record's call, as `heldBoxes` does.
  const storedText = (id: string, field: InspectionText) => rows.find((r) => r.id === id)?.[field] ?? "";
  const noteText = (id: string, field: InspectionText) => (e: React.FocusEvent<HTMLInputElement>) =>
    noteFocus(focus.current, boxKey(id, field),
      isHeld(holds.store.get(), inspectionKey(id, field)) ? storedText(id, field) : e.target.value);
  /** Before a commit (a blur, or Enter) of a box: a held text box is noted again as holding the
   *  stored value. The answer is what to do once the record has run: release the box when its text
   *  reads as the stored value (the record passed over it), else nothing. Nothing at all for a box
   *  that is not held, and for Min and Max. */
  function beforeTextCommit(id: string, field: TextField, value: string): () => void {
    const nothing = () => {};
    if (!isInspectionText(field)) return nothing;
    const key = inspectionKey(id, field);
    if (!isHeld(holds.store.get(), key)) return nothing;
    const stored = storedText(id, field);
    noteFocus(focus.current, boxKey(id, field), stored);
    return typedBack({ held: true, text: value, stored, box: INSPECTION_TEXTS[field] })
      ? () => holds.store.set(released(holds.store.get(), key))
      : nothing;
  }
  /** Restore: the held text goes (`restoreHeld`, which is handed the store alone and cannot send),
   *  and the record is noted with the stored value the row holds now, so the box, which shows that
   *  value again, reads as unchanged when it is left. */
  function restoreText(id: string, field: InspectionText) {
    restoreHeld(holds.store, inspectionKey(id, field));
    noteFocus(focus.current, boxKey(id, field), storedText(id, field));
  }
  // A text box's commit: the hold's decision, applied (`commitHeld`). Too long: held, nothing sent,
  // and it answers `false`, which the focus record reads as a refusal, so the record stays on the
  // stored value. A text that fits is `saveBox`'s, as before the hold, whose promise the record
  // follows. A release with nothing to send is not a save either.
  function commitText(id: string, field: InspectionText, value: string, atFocus: string): false | Promise<string | false> {
    return commitHeld(holds.store, inspectionKey(id, field),
      { text: value, stored: storedText(id, field), box: INSPECTION_TEXTS[field] },
      { putBack: () => setRowField(id, field, atFocus), save: () => saveBox(id, field, value, value) }) ?? false;
  }
  // min/max are nullable decimals, checked above. sampleQty and location are plain strings whose
  // empty value IS "" (their column default); sending null there would fail the zod string parse
  // rather than clear the field.
  function commitBox(id: string, field: TextField): BoxCommit {
    return (value, atFocus) => (field === "min" || field === "max"
      ? commitInspectionLimit(id, field, value, atFocus)
      : commitText(id, field, value, atFocus));
  }
  function blurSave(e: React.FocusEvent<HTMLInputElement>, id: string, field: TextField) {
    const after = beforeTextCommit(id, field, e.target.value);
    leaveBox(focus.current, boxKey(id, field), e.target.value, commitBox(id, field));
    after();
  }
  function enterSave(e: React.KeyboardEvent<HTMLInputElement>, id: string, field: TextField) {
    if (!isEnterCommit(e)) return;
    const after = beforeTextCommit(id, field, e.currentTarget.value);
    enterBox(e, focus.current, boxKey(id, field), e.currentTarget.value, commitBox(id, field));
    after();
  }

  // #681 (G5-3): one request in flight per control (#145's rule, which PricingSection already
  // keeps). Each hold is a ref checked first, so a second click of the same tick is refused before
  // any state lands, with state beside it for `disabled=` and the Add label. A double-click on Add
  // used to store two identical inspection rows, which both printed on the traveler and seeded cert
  // requirements; on delete it sent a second DELETE answered 404.
  const adding = useRef(false); const [addingState, setAddingState] = useState(false);
  const removing = useRef(false); const [removingState, setRemovingState] = useState(false);
  async function removeRow(id: string) {
    if (removing.current) return;
    removing.current = true; setRemovingState(true);
    try {
      await api(`/api/parts/${partId}/inspections/${id}`, { method: "DELETE" });
      // The row is gone, and its held texts with it (the hold): dropped here, under the row's own
      // prefix, because the read below can fail and leave the row drawn.
      pruneHeldUnder(holds.store, inspectionRowHeld(id));
      onError(null);
      invalidateHistory(); // #14 item 1
      await load();
    } catch (e) { onError((e as Error).message); }
    finally { removing.current = false; setRemovingState(false); }
  }
  // G1: computes the full new order client-side (swap idx/j in the displayed list) and sends it
  // as ONE call to the atomic reorder route, which writes every changed `sort` inside a single
  // Serializable transaction. Replaces the old two-PATCH swap of `sort` values: if the second of
  // those PATCHes failed, both rows kept the SAME sort, and since listPartInspections orders
  // purely by sort, a tie rendered nondeterministically with no way to "swap back" out of it.
  async function move(idx: number, dir: -1 | 1) {
    const j = idx + dir;
    if (j < 0 || j >= rows.length) return;
    const reordered = [...rows];
    [reordered[idx], reordered[j]] = [reordered[j], reordered[idx]];
    const put = api(`/api/parts/${partId}/inspections/order`, {
      method: "PUT",
      body: JSON.stringify({ orderedIds: reordered.map((r) => r.id) }),
    });
    saveScope.begin(put);
    try {
      await put;
      onError(null);
      invalidateHistory(); // #14 item 1
      await load();
    } catch (e) {
      // §5.13 rollback, detached — the saveRow() shape above. (The success path may await
      // load(): by then the registered PUT has settled, so the reload cannot deadlock on it.)
      onError((e as Error).message);
      void load().catch(() => {});
    }
  }
  async function add() {
    if (!draft.inspectionCodeId) return;
    // The PricingSection addRow guard: `rows` reads `[]` both when the part genuinely has no
    // inspections yet AND when the initial GET is still in flight or has failed outright — on a
    // failed load that empty array is the steady state, not a momentary race. Without this,
    // `nextSort` below computed `0` either way, so a failed fetch silently produced a duplicate
    // sort-0 the instant the user added a row. Refuse rather than guess.
    if (!rowsReady) {
      onError("Inspection rows have not finished loading yet — reload the page and try again.");
      return;
    }
    // The Add row is read before anything is posted (`part-boxes.ts`): Min and Max by the one
    // decimal rule, then Min above Max, Sample qty and Location (ruling 17). Each refused box is a
    // line of its own, in the row's order, the draft stays as typed, and nothing is sent.
    const refused = addInspectionRefusal(draft);
    if (refused) { onError(refused); return; }
    if (adding.current) return; // #681: the hold, after the guards above and before the request
    adding.current = true; setAddingState(true);
    try {
      // F6: rows.length duplicates a sort value after a mid-list delete — deleting row 0 of 3
      // leaves rows at sort {1, 2}, and rows.length (now 2) collides with the row still at sort
      // 2 instead of landing after it. The highest sort actually present, plus one, always lands
      // strictly after every row on screen regardless of gaps left by earlier deletes.
      const nextSort = rows.length ? Math.max(...rows.map((r) => r.sort)) + 1 : 0;
      const created = await api<{ id: string }>(`/api/parts/${partId}/inspections`, {
        method: "POST",
        body: JSON.stringify({
          inspectionCodeId: draft.inspectionCodeId,
          scaleId: draft.scaleId || null,
          min: draft.min === "" ? undefined : draft.min,
          max: draft.max === "" ? undefined : draft.max,
          // Fix-wave R2 finding 1: this was missing entirely, so every add silently dropped
          // whatever the operator typed into Sample qty (the server's own default, "", is
          // indistinguishable from "the field was never sent").
          sampleQty: draft.sampleQty,
          location: draft.location,
          sort: nextSort,
        }),
      });
      setDraft(emptyDraft);
      onError(null);
      invalidateHistory(); // #14 item 1
      await load();
      focusAddedRow(created.id); // ruling 3: the cursor goes to the new row's first box
    } catch (e) { onError((e as Error).message); }
    finally { adding.current = false; setAddingState(false); }
  }

  // What a saved row's Sample qty or Location shows: its held text over the row's stored value.
  // And the one line under it while it is held: its sentence, Not saved and Restore, each worded
  // from the row's name as this render draws it (its inspection code's, `inspectionRowName`), so
  // the sentence and the name the box registers under follow a Code change. A held cell badges
  // this section's tab through the page (`alsoUnsaved`), not by a label a tab leaf could list.
  const textShows = (r: InspRow, field: InspectionText) => shownText(holds.held, inspectionKey(r.id, field), r[field]);
  const textLine = (r: InspRow, field: InspectionText) => {
    const key = inspectionKey(r.id, field);
    const row = inspectionRowName(r, codes);
    return (
      <HeldLine id={heldSentenceId(key)} label={inspectionBoxLabel(row, field)} boxName={inspectionBoxName(row, field)}
                sentence={heldSentence(holds.held, key, INSPECTION_TEXTS[field], row)} onRestore={() => restoreText(r.id, field)} />
    );
  };

  // The Add row's button and its Enter share one closed state (ruling 3, `add-row-enter.ts`).
  const addClosed = canEdit.disabled || !draft.inspectionCodeId || !rowsReady || addingState;
  return (
    <section className={`${CARD} mb-6`}>
      <h2 className="mb-2 font-medium">Inspection requirements</h2>
      {/* The table scrolls inside this card on a narrow screen, so the part page never scrolls
          sideways (spec 2026-09-26 §4, measured at 863 px). An overflow wrapper alone is not
          enough: the page's column beside the rail is a flex item that cannot shrink below its
          content's minimum width, and that minimum still counts the table's. `w-0 min-w-full`
          takes the table out of it (a zero width is what the wrapper contributes) while laying
          the wrapper out full width, so it scrolls instead of widening the page. */}
      <div className="w-0 min-w-full overflow-x-auto">
      <table className="mb-2 w-full text-sm">
        <thead>
          <tr className="text-left">
            <th className="py-1">Code</th><th>Scale</th><th>Min</th><th>Max</th><th>Sample qty</th>
            <th>Location</th><th /><th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, idx) => (
            <tr key={r.id} data-row-first={r.id} className="border-t">
              <td className="py-1">
                <select value={r.inspectionCodeId} disabled={!canEdit.allowed || codesRead !== "ready"}
                        title={optionsSelectTitle(canEdit, codesRead)}
                        onChange={(e) => void saveRow(r.id, { inspectionCodeId: e.target.value })}
                        className={INPUT_COMPACT}>
                  {inMenuOrder(codes, (r) => r.name).map((c) => (
                    <option key={c.id} value={c.id}>{c.name}{!c.active && " (inactive)"}</option>
                  ))}
                </select>
              </td>
              <td>
                <select value={r.scaleId ?? ""} disabled={!canEdit.allowed || scalesRead !== "ready"}
                        title={optionsSelectTitle(canEdit, scalesRead)}
                        onChange={(e) => void saveRow(r.id, { scaleId: e.target.value || null })}
                        className={INPUT_COMPACT}>
                  <option value="">—</option>
                  {inMenuOrder(scales, (r) => r.name).map((s) => (
                    <option key={s.id} value={s.id}>{s.name}{!s.active && " (inactive)"}</option>
                  ))}
                </select>
              </td>
              <td>
                <input value={r.min ?? ""} inputMode="decimal" onFocus={noteBox(r.id, "min")} readOnly={!canEdit.allowed}
                       title={canEdit.title}
                       onChange={(e) => setRowField(r.id, "min", e.target.value)}
                       onBlur={(e) => blurSave(e, r.id, "min")}
                       onKeyDown={(e) => enterSave(e, r.id, "min")}
                       className={`${INPUT_COMPACT} w-16 read-only:bg-surface-50`} />
                <SavedMark label={INSPECTION_MIN.label} show={savedMarks.shows(`${r.id}.min`, String(r.min ?? ""))} />
              </td>
              <td>
                <input value={r.max ?? ""} inputMode="decimal" onFocus={noteBox(r.id, "max")} readOnly={!canEdit.allowed}
                       title={canEdit.title}
                       onChange={(e) => setRowField(r.id, "max", e.target.value)}
                       onBlur={(e) => blurSave(e, r.id, "max")}
                       onKeyDown={(e) => enterSave(e, r.id, "max")}
                       className={`${INPUT_COMPACT} w-16 read-only:bg-surface-50`} />
                <SavedMark label={INSPECTION_MAX.label} show={savedMarks.shows(`${r.id}.max`, String(r.max ?? ""))} />
              </td>
              <td>
                {/* Sample qty and Location keep a text that is too long: it stays in its cell,
                    marked Not saved (the hold: `commitText`). Each Saved mark reads the text the
                    cell shows and never stands beside Not saved. */}
                <input value={textShows(r, "sampleQty")} onFocus={noteText(r.id, "sampleQty")} readOnly={!canEdit.allowed} title={canEdit.title}
                       aria-label="Sample quantity"
                       onChange={(e) => { if (!typeHeld(holds.store, inspectionKey(r.id, "sampleQty"), e.target.value)) setRowField(r.id, "sampleQty", e.target.value); }}
                       onBlur={(e) => blurSave(e, r.id, "sampleQty")}
                       onKeyDown={(e) => enterSave(e, r.id, "sampleQty")}
                       {...heldBoxAttributes(holds.held, inspectionKey(r.id, "sampleQty"))}
                       className={`${INPUT_COMPACT} w-24 read-only:bg-surface-50`} />
                <SavedMark label="Sample quantity" show={savedUnlessHeld(holds.held, inspectionKey(r.id, "sampleQty"),
                  savedMarks.shows(`${r.id}.sampleQty`, textShows(r, "sampleQty")))} />
                {textLine(r, "sampleQty")}
              </td>
              <td>
                <input value={textShows(r, "location")} onFocus={noteText(r.id, "location")} readOnly={!canEdit.allowed} title={canEdit.title}
                       aria-label="Location"
                       onChange={(e) => { if (!typeHeld(holds.store, inspectionKey(r.id, "location"), e.target.value)) setRowField(r.id, "location", e.target.value); }}
                       onBlur={(e) => blurSave(e, r.id, "location")}
                       onKeyDown={(e) => enterSave(e, r.id, "location")}
                       {...heldBoxAttributes(holds.held, inspectionKey(r.id, "location"))}
                       className={`${INPUT_COMPACT} w-28 read-only:bg-surface-50`} />
                <SavedMark label="Location" show={savedUnlessHeld(holds.held, inspectionKey(r.id, "location"),
                  savedMarks.shows(`${r.id}.location`, textShows(r, "location")))} />
                {textLine(r, "location")}
              </td>
              <td className="text-right">
                <button onClick={() => move(idx, -1)} {...moveGate(canEdit, idx, rows.length, -1)}
                        aria-label="Move up"
                        className="mr-1 text-sm text-ink-500 hover:text-ink-800">
                  ↑
                </button>
                <button onClick={() => move(idx, 1)} {...moveGate(canEdit, idx, rows.length, 1)}
                        aria-label="Move down"
                        className="text-sm text-ink-500 hover:text-ink-800">
                  ↓
                </button>
              </td>
              <td className="text-right">
                <button onClick={() => removeRow(r.id)} disabled={canEdit.disabled || removingState}
                        title={removingState ? "Removing…" : canEdit.title}
                        className="text-xs text-red-600">
                  delete
                </button>
              </td>
            </tr>
          ))}
          {(!rowsReady && !rowsFailed) || (rowsReady && rows.length === 0) ? (
            <tr className="border-t">
              <td colSpan={8} className={`${TEXT_MUTED} py-1`}>{rowsReady ? "No inspection requirements yet." : "Loading…"}</td>
            </tr>
          ) : null}
          {/* The entry row is a row OF this table (#239 L2a). It used to be a `flex` strip under
              the table with the same six controls in the same order and its own padding, so it
              lined up with the column grid only by coincidence — and stopped doing so the moment
              a saved row's code name, scale name or location was longer than the placeholder
              beside it. Same controls, same draft state, same handlers; only the box they sit in
              changed, and each cell takes the data rows' own `px-1 py-0.5` so the two read as one
              grid. The Add button spans the two action columns the saved rows use for reorder and
              delete, neither of which an unsaved row has. */}
          <tr className="border-t">
            <td className="py-1">
              <select value={draft.inspectionCodeId} disabled={!canEdit.allowed || codesRead !== "ready"}
                      title={optionsSelectTitle(canEdit, codesRead)}
                      onChange={(e) => setDraft({ ...draft, inspectionCodeId: e.target.value })} onKeyDown={(e) => addRowEnter(e, addClosed, add)}
                      className={INPUT_COMPACT}>
                <option value="">Code…</option>
                {inMenuOrder(codes, (r) => r.name).map((c) => <option key={c.id} value={c.id}>{c.name}{!c.active && " (inactive)"}</option>)}
              </select>
            </td>
            <td>
              <select value={draft.scaleId} disabled={!canEdit.allowed || scalesRead !== "ready"}
                      title={optionsSelectTitle(canEdit, scalesRead)}
                      onChange={(e) => setDraft({ ...draft, scaleId: e.target.value })} onKeyDown={(e) => addRowEnter(e, addClosed, add)}
                      className={INPUT_COMPACT}>
                <option value="">Scale…</option>
                {inMenuOrder(scales, (r) => r.name).map((s) => <option key={s.id} value={s.id}>{s.name}{!s.active && " (inactive)"}</option>)}
              </select>
            </td>
            <td>
              <input value={draft.min} placeholder="Min" inputMode="decimal" disabled={!canEdit.allowed}
                     title={canEdit.title}
                     onChange={(e) => setDraft({ ...draft, min: e.target.value })} onKeyDown={(e) => addRowEnter(e, addClosed, add)}
                     className={`${INPUT_COMPACT} w-16`} />
            </td>
            <td>
              <input value={draft.max} placeholder="Max" inputMode="decimal" disabled={!canEdit.allowed}
                     title={canEdit.title}
                     onChange={(e) => setDraft({ ...draft, max: e.target.value })} onKeyDown={(e) => addRowEnter(e, addClosed, add)}
                     className={`${INPUT_COMPACT} w-16`} />
            </td>
            <td>
              <input value={draft.sampleQty} placeholder="Sample qty" disabled={!canEdit.allowed}
                     title={canEdit.title}
                     onChange={(e) => setDraft({ ...draft, sampleQty: e.target.value })} onKeyDown={(e) => addRowEnter(e, addClosed, add)}
                     className={`${INPUT_COMPACT} w-24`} />
            </td>
            <td>
              <input value={draft.location} placeholder="Location" disabled={!canEdit.allowed}
                     title={canEdit.title}
                     onChange={(e) => setDraft({ ...draft, location: e.target.value })} onKeyDown={(e) => addRowEnter(e, addClosed, add)}
                     className={`${INPUT_COMPACT} w-28`} />
            </td>
            <td colSpan={2} className="text-right">
              <button onClick={add} disabled={addClosed}
                      title={!rowsReady ? "Inspection rows have not finished loading yet — reload the page and try again."
                        : addingState ? "Adding…" : canEdit.title}
                      className={BUTTON_PRIMARY_COMPACT}>
                {addingState ? "Adding…" : "Add inspection requirement"}
              </button>
            </td>
          </tr>
        </tbody>
      </table>
      </div>
      <PanelMessage message={sectionMessage} />
    </section>
  );
}
