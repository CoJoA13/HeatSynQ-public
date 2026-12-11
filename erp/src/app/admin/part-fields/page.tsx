"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/lib/fetcher";
import { PART_FIELD_TYPE_LABELS, PART_FIELD_TYPES, type PartFieldTypeValue } from "@/lib/part-constants";
import { PART_FIELD_NAME, PART_FIELD_NAME_REQUIRED, PART_FIELD_SORT_MIN, PART_FIELD_SORT_REFUSAL, addPartFieldRefusal } from "@/lib/part-field-boxes";
import { nextSort } from "@/lib/next-sort";
import { gate } from "@/lib/permission-ui";
import { usePermissions } from "@/lib/use-permissions";
import { useLatest } from "@/lib/use-latest";
import { BlockerPanel, type Blocker } from "@/components/BlockerPanel";
import { HistoryPanel, invalidateHistory } from "@/components/HistoryPanel";
import { PageHeader } from "@/components/PageHeader";
import { RecordTabs } from "@/components/RecordTabs";
import { SavedMark } from "@/components/SavedMark";
import { PART_FIELD_TAB_LABEL, partFieldTabs } from "@/lib/admin-tabs";
import { focusWhenShown } from "@/lib/focus-when-shown";
import { askConfirm } from "@/lib/modal";
import { useSavedMarks } from "@/lib/use-saved-marks";
import { enterBox, focusRecord, heldText, leaveBox, noteFocus, trimmedText, withoutSettledDraft, type BoxCommit, type SameText } from "@/lib/focus-record";
import { isEnterCommit } from "@/lib/enter-commit";
import { PART_FIELDS_HELD, ofSurvivingPartFields, partFieldBoxLabel, partFieldBoxName, partFieldNameKey, partFieldRowHeld } from "@/lib/admin-holds";
import { heldBoxAttributes, heldSentenceId, pruneHeldUnder, pruneHeldWhere, typeHeld } from "@/lib/held-boxes";
import { beforeHeldCommit, commitHeldRecord, noteHeldFocus, restoreHeldRecord, type HeldRecordBox } from "@/lib/held-record";
import { anyHeldUnder, heldSentence, savedUnlessHeld, shownText } from "@/lib/held-texts";
import { useHeldTexts } from "@/lib/use-held-texts";
import { HeldLine } from "@/components/HeldMark";
import { BUTTON_PRIMARY, BUTTON_PRIMARY_COMPACT, CARD, CARD_FLUSH, INPUT_COMPACT, NOTICE, TABLE_HEAD, TEXT_MUTED } from "@/lib/ui-classes";
import { oneShotHold } from "@/lib/single-flight";
import { addRowEnter } from "@/lib/add-row-enter";
import { focusAddedRow } from "@/lib/focus-new-row";

type FieldDef = { id: string; name: string; type: PartFieldTypeValue; sort: number; active: boolean };
/** No further tab holds unsaved work: one array for every render that badges none. */
const NO_TABS: readonly string[] = [];
/** The tab that draws the rows: badged while a row's Name holds a text (`alsoUnsaved`). */
const FIELDS_TAB: readonly string[] = ["fields"];

export default function PartFieldsPage() {
  const [rows, setRows] = useState<FieldDef[]>([]);
  // Whether a read of the list has landed (ruling 7: Loading… until then, never a bare header).
  const [rowsLoaded, setRowsLoaded] = useState(false);
  // A failed first read: the page's line says why, and the list says nothing (not `Loading…` for good).
  const [rowsFailed, setRowsFailed] = useState(false);
  const [draft, setDraft] = useState<{ name: string; type: PartFieldTypeValue; sort: number }>({
    name: "", type: PART_FIELD_TYPES[0], sort: 0,
  });
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<{ row: FieldDef; list: Blocker[]; verb: string } | null>(null);
  // #720: Add's hold, so a second click while the POST is out sends nothing (it would be refused
  // as a duplicate name after the first landed).
  const [adding, setAdding] = useState(false);
  const [addHold] = useState(() => oneShotHold(setAdding));
  const { permissions: perms, error: permsError } = usePermissions();
  // The texts the saved rows' Name boxes hold over what is stored (ruling 17, PR 7c, T-162;
  // src/lib/held-texts.ts): a Name that is too long is not sent and not dropped. It stays in its
  // box, marked Not saved, in this overlay, keyed by the row's id, and `rows` and the page's own
  // `textDrafts` never hold it. A row's box is drawn only while the list holds the row, so a row's
  // entry goes with it: every landing of the list prunes by the rows that survive (`load`), and a
  // Delete that lands prunes under its row (`remove`). Every row is always listed (there is no
  // Show inactive here, and an inactive row stays in the table), so nothing else makes a row leave.
  const holds = useHeldTexts();
  // Gated per the permission each route actually enforces (ReferenceTable.tsx precedent, fixed
  // in 2C-1's review, followed here rather than the step-codes page, which gates none of this):
  // add hits POST requiring admin.create, every row edit (name/type/sort/active) hits PUT
  // requiring admin.edit, delete hits DELETE requiring admin.delete
  // (src/app/api/admin/part-fields/route.ts, .../[id]/route.ts).
  const canCreate = gate(perms, "admin.create");
  const canEdit = gate(perms, "admin.edit");
  const canDelete = gate(perms, "admin.delete");

  // includeInactive=1 always: unlike the reference grid, there is no separate "show inactive"
  // filter here — the Active column IS the reactivation control, so an inactive def must stay
  // visible to be turned back on.
  // H1 (Codex round 3 review): the draft's sort used to be seeded once at mount (useState's
  // `sort: 0` initializer) and reset on a successful add to `rows.length` — a papercut on its
  // own (issue #14 item 3: the draft goes stale the moment rows change from any OTHER save/
  // delete, since nothing recomputed it) and a real bug once rows have a gap: two rows sorted
  // 0, 2 (e.g. after the row that held sort 1 was deleted) give `rows.length` = 2, which
  // duplicates the live sort-2 row instead of landing after it. Recomputing from the FRESHLY
  // loaded rows on every load() call — which already runs on mount and after every save/add/
  // delete — fixes both: the draft's sort default is never stale, and it is always one past the
  // highest live sort regardless of gaps.
  // Ticket-gated (the surcharges/page.tsx load shape): load() is refired from six caller sites
  // unserialized, so overlapping loads used to land in arrival order. The gate covers BOTH writes
  // — setRows AND the draft-sort recompute (stale bookkeeping is as wrong as stale rows).
  const latest = useLatest();
  const load = useCallback(async () => {
    const ticket = latest.next();
    try {
      const data = await api<FieldDef[]>("/api/admin/part-fields?includeInactive=1");
      if (!latest.isCurrent(ticket)) return; // a slower, now-superseded load lost the state race
      setRows(data); setRowsLoaded(true); setRowsFailed(false);
      // A row the list no longer holds takes its held text with it (the hold): a prune by the rows
      // that survive, never a reset.
      pruneHeldWhere(holds.store, ofSurvivingPartFields(data.map((row) => row.id)));
      setDraft((d) => ({ ...d, sort: nextSort(data) }));
    } catch (e) {
      // F7 (customers/page.tsx): a superseded load's rejection must not clobber current state.
      if (!latest.isCurrent(ticket)) return;
      setRowsFailed(true); // a current read failed: the list stops saying Loading…, whichever read it was
      throw e;
    }
  }, [latest, holds.store]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);

  // What the user has typed into a row's Name/Sort input but not yet blurred, keyed by
  // `${rowId}.${field}` — composed with the server value at render time (`draftValue`), never
  // written into `rows` (the surcharges/page.tsx textDrafts pattern). Writing keystrokes into
  // `rows` meant a landing load reverted mid-typing text, and a blur from there saved the mangled
  // value. NOTE: unlike surcharges/step-codes, save bodies here are SINGLE-FIELD partials, so
  // there is no whole-row write-back amplification and no rowsRef/accept mechanism is needed —
  // the drafts only protect the typing itself. Cleared when the field's OWN save settles.
  const [textDrafts, setTextDrafts] = useState<Record<string, string>>({});
  function draftValue(key: string, serverValue: string): string {
    return Object.hasOwn(textDrafts, key) ? textDrafts[key] : serverValue;
  }

  /** Answers whether the write landed. */
  async function save(id: string, body: Record<string, unknown>): Promise<boolean> {
    try {
      await api(`/api/admin/part-fields/${id}`, { method: "PUT", body: JSON.stringify(body) });
      invalidateHistory(); // the History tab's panel, on the success path before the reload (#158)
      setError(null); setBlocked(null); await load();
      return true;
    } catch (e) {
      // Roll back to server truth FIRST, then report why (§5.13) — a failed edit must not leave
      // a stale, unsaved value sitting in the grid looking as if it took effect. The reload's own
      // failure is swallowed here only because the original error below is what gets reported;
      // it is not silencing that original error.
      await load().catch(() => {});
      const message = (e as Error).message;
      // A blocked type change is the same "not a dead end" case as a blocked delete below
      // (ReferenceTable.tsx precedent): say what's holding a value on this field and make the
      // list exportable, rather than just reporting the 400 text.
      const row = rows.find((r) => r.id === id);
      if (e instanceof ApiError && e.status === 400 && message.includes("its type cannot change") && row) {
        try {
          const list = await api<Blocker[]>(`/api/admin/part-fields/${id}/blockers`);
          if (list.length) { setBlocked({ row, list, verb: "change the type of" }); setError(null); return false; }
        } catch (listErr) {
          setError(`${message} — the list of what's using it could not be loaded ` +
            `(${(listErr as Error).message}). Try again.`);
          return false;
        }
      }
      setError(message);
      return false;
    }
  }

  // onFocus/onBlur split (IdentitySection.tsx precedent): typing doesn't hit the network on every
  // keystroke, and tabbing through a row without changing it writes no no-op audit entry. Enter
  // commits a box as leaving it does, the cursor kept in it (owner ruling R7); each box's text at
  // focus, and the text an accepted Enter sent, live in src/lib/focus-record.ts.
  const focus = useRef(focusRecord());
  const savedMarks = useSavedMarks();
  const clearDraft = (key: string) => setTextDrafts((d) => { const n = { ...d }; delete n[key]; return n; });
  const dropSettledDraft = (key: string, sent: string) => setTextDrafts((d) => withoutSettledDraft(d, key, sent));
  // A refused box goes back to the stored figure (its draft dropped), or, while a save of the box is
  // out, to the text that save sent: the row may still hold the figure from before it.
  function putBack(key: string) {
    const held = heldText(focus.current, key);
    if (held === null) clearDraft(key);
    else setTextDrafts((d) => ({ ...d, [key]: held }));
  }
  // `before` is a Name box's alone (`beforeName`): what a held box does before the record runs,
  // answering what to do once it has (src/lib/held-record.ts). A Sort box hands none.
  function leaveSave(key: string, value: string, commit: BoxCommit, same?: SameText, before?: (value: string) => () => void) {
    const settled = (sent: string) => dropSettledDraft(key, sent);
    const after = before?.(value);
    if (leaveBox(focus.current, key, value, commit, same, settled) === "unchanged") clearDraft(key);
    after?.();
  }
  function enterSave(e: React.KeyboardEvent<HTMLInputElement>, key: string, commit: BoxCommit, same?: SameText, before?: (value: string) => () => void) {
    const after = before && isEnterCommit(e) ? before(e.currentTarget.value) : undefined;
    enterBox(e, focus.current, key, e.currentTarget.value, commit, same, (sent) => dropSettledDraft(key, sent));
    after?.();
  }
  // A box's save: the text the box shows once it lands, or false when it did not. Its draft goes
  // when the newest save of the box settles (`leaveSave`, `enterSave`).
  function saveBox(key: string, id: string, body: Record<string, unknown>, shown: string): Promise<string | false> {
    return save(id, body).then((ok) => { if (ok) savedMarks.mark(key, shown); return ok ? shown : false; });
  }

  function commitName(id: string): BoxCommit {
    return (value) => {
      const key = `${id}.name`;
      const name = value.trim();
      if (!name) {
        // Revert to server truth; its own failure is swallowed here the same way save()'s catch
        // swallows it (§5.13) — the validation message below is what gets reported either way.
        void load().catch(() => {});
        setError(PART_FIELD_NAME_REQUIRED);
        putBack(key);
        return false;
      }
      return saveBox(key, id, { name }, name);
    };
  }

  // A saved row's Name keeps a text that is too long (the hold: ruling 17, PR 7c, T-162). The box
  // has no edit guard: it commits through the at-focus record above, and src/lib/held-record.ts
  // holds the steps a held box takes beside it (its header is the reasoning). What is this page's:
  //  - the text under a held box is `draftValue(key, r.name)`: the row's stored name, or, while a
  //    save of the box is out, the text that save sent (`putBack` leaves it in the draft);
  //  - the first refusal puts the box back through the page's own `putBack`, which drops its
  //    draft, and from then on typing goes to the overlay (`typeHeld`), so `textDrafts` and `rows`
  //    never hold a held text;
  //  - a held text that now fits becomes the box's draft again (`adopt`) and goes to `commitName`,
  //    unedited, which trims it, refuses a blank in its own sentence and saves the rest. A blank
  //    is never too long (the box is measured trimmed), so the page's own check answers for it.
  const nameBox = (r: FieldDef): HeldRecordBox => ({
    store: holds.store, key: partFieldNameKey(r.id), record: focus.current, recordKey: `${r.id}.name`,
    box: PART_FIELD_NAME, stored: draftValue(`${r.id}.name`, r.name),
  });
  const beforeName = (r: FieldDef) => (value: string) => beforeHeldCommit(nameBox(r), value);
  function commitHeldName(r: FieldDef): BoxCommit {
    return (value, atFocus) => commitHeldRecord(nameBox(r), value, {
      putBack: () => putBack(`${r.id}.name`),
      adopt: () => setTextDrafts((d) => ({ ...d, [`${r.id}.name`]: value })),
      save: () => commitName(r.id)(value, atFocus),
    });
  }

  function commitSort(id: string): BoxCommit {
    return (value) => {
      const key = `${id}.sort`;
      const n = Number(value);
      // Empty is rejected too (the surcharges position-blur guard): Number("") is 0, so a blur from
      // a backspaced-to-empty field used to silently save sort 0 — the mangled-value class.
      if (value.trim() === "" || !Number.isInteger(n) || n < PART_FIELD_SORT_MIN) {
        void load().catch(() => {});
        setError(PART_FIELD_SORT_REFUSAL);
        putBack(key);
        return false;
      }
      return saveBox(key, id, { sort: n }, String(n));
    };
  }

  // The header's Add field opens the definitions and takes the cursor to the row's Name box.
  const [openTab, setOpenTab] = useState<{ id: string; key: string } | null>(null);
  const openRequests = useRef(0);
  const nameRef = useRef<HTMLInputElement>(null);
  function focusNewField() {
    openRequests.current += 1;
    setOpenTab({ id: "field-definitions", key: String(openRequests.current) });
    focusWhenShown(() => nameRef.current);
  }
  // The History tab's field: one the list still holds, so a deleted field's id shows the sentence.
  const [historyId, setHistoryId] = useState("");
  const historyField = rows.some((r) => r.id === historyId) ? historyId : null;

  async function add() {
    // Name and Sort are checked before a request (ruling 17, T-158 to T-161): a blank or too-long
    // Name, or a Sort that is no whole number of 0 or more, used to come back as the schema's path.
    // The first refused box is named on the page's line, where this row's refusals show, in the
    // sentence a saved row's box says; the row keeps what was typed and nothing is sent.
    const refused = addPartFieldRefusal(draft);
    if (refused) { setError(refused); return; }
    await addHold.run(async () => {
      try {
        const created = await api<{ id: string }>("/api/admin/part-fields", { method: "POST", body: JSON.stringify(draft) });
        invalidateHistory();
        setError(null); setBlocked(null);
        // load() (above) recomputes the draft's sort from the freshly loaded rows, INCLUDING the
        // row just added — this reset must only clear name/type and keep that fresh sort, not
        // reintroduce the same stale rows.length calculation here.
        await load();
        setDraft((d) => ({ name: "", type: PART_FIELD_TYPES[0], sort: d.sort }));
        // Ruling 3: the cursor goes to the new row's first box (`focus-new-row.ts`).
        focusAddedRow(created.id);
      } catch (e) { setError((e as Error).message); }
    });
  }

  async function remove(row: FieldDef) {
    if (!await askConfirm({ title: `Delete part field "${row.name}"?`, body: "", confirm: "Delete", danger: true })) return;
    try {
      await api(`/api/admin/part-fields/${row.id}`, { method: "DELETE" });
      // The row is gone, and its held text with it (the hold): dropped here, under the row's own
      // prefix, because the read below can fail and leave the row drawn.
      pruneHeldUnder(holds.store, partFieldRowHeld(row.id));
      invalidateHistory();
      setError(null); setBlocked(null); await load();
    } catch (e) {
      // A refusal is not a dead end (ReferenceTable.tsx precedent): say what's blocking, and
      // make the list exportable. Only the delete guard's own 400 means a blocker list exists to
      // fetch — a 500 or a network failure is a genuine error, not a refusal, and fetching (and
      // likely finding no) blockers for it would misreport a real failure as "N records use it".
      if (e instanceof ApiError && e.status === 400) {
        try {
          const list = await api<Blocker[]>(`/api/admin/part-fields/${row.id}/blockers`);
          if (list.length) { setBlocked({ row, list, verb: "delete" }); setError(null); return; }
        } catch (listErr) {
          setError(`${(e as Error).message} — the list of what's using it could not be loaded ` +
            `(${(listErr as Error).message}). Try again.`);
          return;
        }
      }
      setError((e as Error).message);
    }
  }

  return (
    <div className="min-w-0 p-3 sm:p-6">
      <PageHeader title="Part fields" subtitle="Only extra information the shop actually needs."
        actions={
          <button type="button" onClick={focusNewField} disabled={canCreate.disabled} title={canCreate.title}
                  className={BUTTON_PRIMARY}>
            Add field
          </button>
        } />
      {(error ?? permsError) && (
        <p className={`${NOTICE.refusal} mb-3`}>{error ?? permsError}</p>
      )}
      {/* A held Name registers under a name that carries its row (`Heat lot: Name`), which no tab
          leaf can list, so the page says which tab draws it, from the hold's store at this render. */}
      <RecordTabs label={PART_FIELD_TAB_LABEL} tabs={partFieldTabs()} open={openTab}
                  alsoUnsaved={anyHeldUnder(holds.held, PART_FIELDS_HELD) ? FIELDS_TAB : NO_TABS} panels={{
        fields: (
          <>
            <div id="field-definitions" className={`${CARD_FLUSH} overflow-x-auto`}>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left">
                  <th className={`${TABLE_HEAD} p-2`}>Name</th><th className={`${TABLE_HEAD} p-2`}>Type</th><th className={`${TABLE_HEAD} p-2`}>Sort</th>
                  <th className={`${TABLE_HEAD} p-2`}>Active</th><th className={TABLE_HEAD} />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} data-row-first={r.id} className="border-t">
                    <td className="p-2">
                      {/* value from the draft overlay; onChange writes the draft, never rows (the
                          surcharges/page.tsx textDrafts pattern). A Name that is too long stays in
                          the box, held over both (`commitHeldName`): while it is held the box shows
                          the hold's text, typing writes the hold, and the line under the box is its
                          sentence, Not saved and Restore, named for the row as it is stored. */}
                      <input value={shownText(holds.held, partFieldNameKey(r.id), draftValue(`${r.id}.name`, r.name))}
                             disabled={canEdit.disabled} title={canEdit.title}
                             aria-label="Name"
                             onFocus={(e) => noteHeldFocus(nameBox(r), e.target.value)}
                             onChange={(e) => { if (!typeHeld(holds.store, partFieldNameKey(r.id), e.target.value)) setTextDrafts((d) => ({ ...d, [`${r.id}.name`]: e.target.value })); }}
                             onBlur={(e) => leaveSave(`${r.id}.name`, e.target.value, commitHeldName(r), trimmedText, beforeName(r))}
                             onKeyDown={(e) => enterSave(e, `${r.id}.name`, commitHeldName(r), trimmedText, beforeName(r))}
                             {...heldBoxAttributes(holds.held, partFieldNameKey(r.id))}
                             className={`${INPUT_COMPACT} w-full disabled:bg-surface-50`} />
                      <SavedMark label="Name" show={savedUnlessHeld(holds.held, partFieldNameKey(r.id),
                        savedMarks.shows(`${r.id}.name`, draftValue(`${r.id}.name`, r.name)))} />
                      <HeldLine id={heldSentenceId(partFieldNameKey(r.id))} label={partFieldBoxLabel(r.name)} boxName={partFieldBoxName(r.name)}
                                sentence={heldSentence(holds.held, partFieldNameKey(r.id), PART_FIELD_NAME, r.name)}
                                onRestore={() => restoreHeldRecord(nameBox(r))} />
                    </td>
                    <td className="p-2">
                      <select value={r.type} disabled={canEdit.disabled} title={canEdit.title}
                              onChange={(e) => void save(r.id, { type: e.target.value })}
                              className={`${INPUT_COMPACT} disabled:bg-surface-50`}>
                        {PART_FIELD_TYPES.map((t) => <option key={t} value={t}>{PART_FIELD_TYPE_LABELS[t]}</option>)}
                      </select>
                    </td>
                    <td className="p-2">
                      {/* Draft overlay like Name — the old onChange parsed through `Number(...) || 0`
                          into rows, so backspacing to empty instantly re-rendered as "0" and a blur
                          from there saved sort 0 (the surcharges Position precedent). */}
                      <input value={draftValue(`${r.id}.sort`, String(r.sort))} type="number"
                             disabled={canEdit.disabled} title={canEdit.title}
                             aria-label="Sort"
                             onFocus={(e) => noteFocus(focus.current, `${r.id}.sort`, e.target.value)}
                             onChange={(e) => setTextDrafts((d) => ({ ...d, [`${r.id}.sort`]: e.target.value }))}
                             onBlur={(e) => leaveSave(`${r.id}.sort`, e.target.value, commitSort(r.id))}
                             onKeyDown={(e) => enterSave(e, `${r.id}.sort`, commitSort(r.id))}
                             className={`${INPUT_COMPACT} w-20 disabled:bg-surface-50`} />
                      <SavedMark label="Sort" show={savedMarks.shows(`${r.id}.sort`, draftValue(`${r.id}.sort`, String(r.sort)))} />
                    </td>
                    <td className="p-2">
                      <input type="checkbox" checked={r.active} disabled={canEdit.disabled} title={canEdit.title}
                             onChange={(e) => void save(r.id, { active: e.target.checked })} />
                    </td>
                    <td className="p-2 text-right">
                      <button onClick={() => remove(r)} disabled={canDelete.disabled} title={canDelete.title}
                              className="text-xs text-red-600">
                        delete
                      </button>
                    </td>
                  </tr>
                ))}
                {/* Ruling 7: the list's state, as a row above the Add row, which stays. */}
                {(!rowsLoaded && !rowsFailed) || (rowsLoaded && rows.length === 0) ? (
                  <tr className="border-t"><td colSpan={5} className={`${TEXT_MUTED} p-2`}>{rowsLoaded ? "No part fields yet." : "Loading…"}</td></tr>
                ) : null}
                <tr className="border-t bg-surface-50">
                  <td className="p-2">
                    <input ref={nameRef} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                           disabled={canCreate.disabled} title={canCreate.title}
                           placeholder="Name" onKeyDown={(e) => addRowEnter(e, canCreate.disabled || adding, add)}
                           className={`${INPUT_COMPACT} w-full disabled:bg-surface-50`} />
                  </td>
                  <td className="p-2">
                    <select value={draft.type}
                            onChange={(e) => setDraft({ ...draft, type: e.target.value as PartFieldTypeValue })}
                            disabled={canCreate.disabled} title={canCreate.title} onKeyDown={(e) => addRowEnter(e, canCreate.disabled || adding, add)}
                            className={`${INPUT_COMPACT} disabled:bg-surface-50`}>
                      {PART_FIELD_TYPES.map((t) => <option key={t} value={t}>{PART_FIELD_TYPE_LABELS[t]}</option>)}
                    </select>
                  </td>
                  <td className="p-2">
                    <input value={draft.sort} type="number"
                           onChange={(e) => setDraft({ ...draft, sort: Number(e.target.value) || 0 })}
                           disabled={canCreate.disabled} title={canCreate.title}
                           onKeyDown={(e) => addRowEnter(e, canCreate.disabled || adding, add)}
                           className={`${INPUT_COMPACT} w-20 disabled:bg-surface-50`} />
                  </td>
                  <td />
                  <td className="p-2 text-right">
                    <button onClick={add} disabled={canCreate.disabled || adding} title={canCreate.title}
                            className={BUTTON_PRIMARY_COMPACT}>
                      Add
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
            </div>
            {blocked && (
              <BlockerPanel
                label="part field"
                rowName={blocked.row.name}
                list={blocked.list}
                action={blocked.verb}
                exportHref={`/api/admin/part-fields/${blocked.row.id}/blockers/export`}
                onDismiss={() => setBlocked(null)}
              />
            )}
          </>
        ),
        history: (
          <div className={CARD}>
            <select aria-label="Part field" value={historyField ?? ""} onChange={(e) => setHistoryId(e.target.value)}
                    className={`${INPUT_COMPACT} mb-3`}>
              <option value="">Part field…</option>
              {rows.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
            {historyField
              ? <HistoryPanel entity="partFieldDef" entityId={historyField} perms={perms} permsError={permsError} />
              : <p className="text-sm text-ink-500">Select a part field to view its history.</p>}
          </div>
        ),
      }} />
    </div>
  );
}
