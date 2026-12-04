"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { applySignatureMutation } from "./signature-mutation";
import { adoptTitle, adoptUnderHold } from "./title-cell";
import { api } from "@/lib/fetcher";
import { invalidateSetupBanner } from "@/components/SetupBanner";
import { usePermissions } from "@/lib/use-permissions";
import { gateDo, type Gate } from "@/lib/permission-ui";
import { useLatest } from "@/lib/use-latest";
import { UserSignatureControl } from "@/components/UserSignatureControl";
import { PageHeader } from "@/components/PageHeader";
import { PanelMessage } from "@/components/PanelMessage";
import { RecordTabs } from "@/components/RecordTabs";
import { SavedMark } from "@/components/SavedMark";
import { useSavedMarks, type SavedMarks } from "@/lib/use-saved-marks";
import { enterBox, focusRecord, heldText, leaveBox, noteFocus, type BoxCommit } from "@/lib/focus-record";
import { isEnterCommit } from "@/lib/enter-commit";
import { CHOOSE_ANOTHER_USER, heldUserLabels, ofSurvivingUsers, userDisplayNameKey, userHeld, userTitleKey } from "@/lib/admin-holds";
import { heldBoxAttributes, heldSentenceId, pruneHeldUnder, pruneHeldWhere, typeHeld, type HeldStore } from "@/lib/held-boxes";
import { beforeHeldCommit, commitHeldRecord, restoreHeldRecord, type HeldRecordBox } from "@/lib/held-record";
import { heldSentence, isHeld, savedUnlessHeld, shownText, type HeldTexts } from "@/lib/held-texts";
import type { TextBox } from "@/lib/text-entry";
import { useHeldTexts } from "@/lib/use-held-texts";
import { askDiscardNamed } from "@/lib/use-unsaved-section";
import { HeldLine } from "@/components/HeldMark";
import { focusWhenShown } from "@/lib/focus-when-shown";
import { yesNo } from "@/lib/format";
import { askPassword } from "@/lib/modal";
import { BUTTON_NEUTRAL_COMPACT, BUTTON_PRIMARY, BUTTON_PRIMARY_COMPACT, CARD, CARD_FLUSH, INPUT_COMPACT, LABEL, LINK, NOTICE, TABLE_CELL, TABLE_HEAD } from "@/lib/ui-classes";
import { NO_USER_SELECTED, USER_TAB_LABEL, signatureText, userTabs } from "@/lib/user-tabs";
import { oneShotHold } from "@/lib/single-flight";
import { USER_DISPLAY_NAME, USER_TITLE, addUserRefusal, passwordRefusal } from "@/lib/user-boxes";
import { addRowEnter } from "@/lib/add-row-enter";
import { focusPanelFirstBox } from "@/lib/focus-new-row";
import { LoadedList } from "@/components/PageStatus";

type Role = { id: string; name: string };
// Hand-maintained mirror of listUsers' return shape (src/server/users.ts) — a "use client" file
// must not import from src/server/** (the Shell.tsx precedent). `hasSignature` is a boolean, never
// the bytes: see that function's comment and #160.
type User = {
  id: string; username: string; displayName: string; title: string; roleId: string | null;
  roleName: string | null; active: boolean; hasSignature: boolean;
  // Epoch millis of the stored signature's last change (#171), or null. The preview URL cache-busts
  // on it, so another admin's clear-and-replace retries here by construction. Never the bytes (#160).
  signatureRev: number | null;
  overrides: { permission: string; mode: "GRANT" | "DENY" }[];
};

/** What a cell is handed to keep a text that is too long (the hold: ruling 17, PR 7c): the page's
 *  overlay, as its handlers read it (`store`) and as this render draws it (`held`), the box's key
 *  in it, and the box. Both cells are handed one: the Title's, and, since the owner's answer 4 of
 *  2026-11-29 gave it a limit, Display name's. */
type CellHold = { store: HeldStore; held: HeldTexts; key: string; box: TextBox };

/** A blur-save text box of the user: the signature title (Phase 6 ruling 14: prints on the quote
 *  and cert signature blocks; blank prints nothing), and Display name (owner, 2026-11-02, #827). Local
 *  draft, PATCHed when the box is left or Enter is pressed (owner ruling R7), only when actually
 *  changed — the page's other controls PATCH per interaction, and a keystroke-level PATCH would mint
 *  an audit entry per character. The cell keeps its identity across reloads (keyed by the user
 *  alone), so an Enter's reload never takes the cursor out of the box: a reloaded value is adopted
 *  unless the box is being edited and holds text typed since its record (`adoptTitle`), which stays
 *  the box's own until it is left.
 *  `gate`: the page's `gateDo(perms, "manage_users")` (§5.16 — disabled with the reason, never
 *  hidden; the UserSignatureControl precedent).
 *
 *  WITH A `hold` (both boxes) a text that is too long is not sent and not dropped: it goes into
 *  the page's overlay, the cell's own draft goes back to the stored value, and the box draws the
 *  held text over it, with its sentence, Not saved and Restore under it. Until then the cell is as
 *  it was. A save the server refuses for any other reason still leaves its text in the box with no
 *  mark, and leaving the box sends it again, as before the hold: a blank Display name is one of
 *  those (the page has no check of its own for it, and a blank is not too long). Display name is
 *  measured trimmed, as its routes measure it (`USER_DISPLAY_NAME.trim`), and the cell hands its
 *  save, and so the hold, the text as typed: a held Display name keeps its outer spaces, and one
 *  typed back to the stored name with spaces round it is released with nothing sent. The steps a held box takes beside
 *  the at-focus record are src/lib/held-record.ts's (its header is the reasoning). What is this
 *  cell's: the stored value is the newest landed save's text, else the user's (`storedNow`), or,
 *  while a save of the box is out, the text that save sent. So a text held while an earlier save
 *  of the box is out goes by that sent text until the save settles (Restore shows it): if the save
 *  lands it is the stored value, and if it is refused the cell puts the stored value back under
 *  the held text; and whichever of several saves answers last, what lies under a text that is
 *  still held then is the value the cell last knows stored (`commitBox`: the newest attempt's that
 *  landed, which is the server's unless two saves both land out of order and the reads fail). */
function TextCell({ user, field, label, gate, onSave, marks, hold }: {
  user: User; field: "title" | "displayName"; label: string; gate: Gate;
  onSave: (value: string) => Promise<boolean>; marks: SavedMarks; hold?: CellHold;
}) {
  const stored = user[field];
  const [draft, setDraft] = useState(stored);
  // The box's text at focus, and the text an accepted Enter sent (owner ruling R7: Enter commits
  // the box as leaving it does, the cursor kept in it), in src/lib/focus-record.ts.
  const focus = useRef(focusRecord());
  const box = useRef<HTMLInputElement>(null);
  // The box's text at focus is the value it last stored, not the text it shows: a refused save
  // leaves its text in the box with no reload, and leaving it or Enter must still send that text
  // once the save can land (Codex on #812). The newest landed save stands in for the user's value
  // until the list is read again.
  // Ordered by save attempt: an older save that finishes last (its reload was slower) must not
  // replace a newer landed value (Codex on #812).
  const landed = useRef<{ text: string; attempt: number } | null>(null);
  const attempts = useRef(0);
  function commit(value: string): ReturnType<BoxCommit> {
    const attempt = ++attempts.current;
    return onSave(value).then((ok) => {
      if (!ok) return false;
      if (!landed.current || landed.current.attempt <= attempt) landed.current = { text: value, attempt };
      return value;
    });
  }
  const holdStore = hold?.store;
  const holdKey = hold?.key;
  useEffect(() => {
    // The reloaded value is the stored one now; a save sent before this point that finishes later
    // is older than it.
    landed.current = { text: stored, attempt: attempts.current };
    if (holdStore !== undefined && holdKey !== undefined && isHeld(holdStore.get(), holdKey)) {
      // A held box's element shows the held text, which is the overlay's: it is never adopted as
      // the cell's own. Under it the cell takes the reloaded value (`adoptUnderHold`).
      const saving = Object.hasOwn(focus.current.held, field);
      setDraft((under) => adoptUnderHold(under, stored, saving));
      return;
    }
    const el = box.current;
    if (!el) return;
    const editing = el === document.activeElement;
    const recorded = Object.hasOwn(focus.current.at, field) ? focus.current.at[field] : null;
    const next = adoptTitle(el.value, stored, editing, recorded, Object.hasOwn(focus.current.held, field));
    // A value adopted under the cursor is the box's text at focus from now on, so leaving it sends
    // nothing.
    if (editing && next === stored) noteFocus(focus.current, field, stored);
    setDraft(next);
  }, [stored, field, holdStore, holdKey]);
  // The box as a held box's steps see it, in a handler: null for a cell with no hold. Its stored
  // value is the one the cell notes at focus (the newest landed save's text, else the user's),
  // or, while a save of the box is out, the text that save sent.
  const heldBox = (): HeldRecordBox | null => (hold === undefined ? null : {
    store: hold.store, key: hold.key, record: focus.current, recordKey: field, box: hold.box,
    stored: heldText(focus.current, field) ?? landed.current?.text ?? stored,
  });
  // The saves of the box that have been sent and have not answered yet, by attempt. A user's PUTs
  // are not queued, so two of them can answer in either order.
  const out = useRef(new Set<number>());
  // The cell's commit. With no hold it is `commit`, as it always was. With one, the hold's
  // decision comes first: a text that is too long is held and nothing is sent, the cell's draft
  // going back to the stored value on its first refusal; a held text that now fits becomes the
  // cell's draft again and goes to `commit`, unedited.
  //
  // When a save of the box settles WHILE THE BOX IS HELD, and the box's newest save has answered,
  // the cell's draft takes the value the cell last knows stored (`landed`: the newest landed save's
  // text, else the value the page last read). A text can be held while earlier saves of the box
  // are still out, and the first refusal's put-back then leaves the newest save's sent text under
  // the held text (it is what the box shows while that save is out). The cell has no drop of its
  // own when a save is refused: with nothing held its text stays in the box and is sent again when
  // the box is left, as it always was. Under a hold that would leave a text that is not stored
  // for Restore, or the stored value typed back, to show unmarked and for the next leave to send.
  // EVERY save's settlement does this, not the newest's alone (the owner's answer 5 of
  // 2026-11-29): an OLDER save can land after the newest was refused, and if the read after it
  // fails nothing else brings what it stored into the cell. So whichever save answers last, and
  // whether or not the read after it lands, a box that is HELD when it answers lies over the value
  // the cell last knows stored. A box released between two answers (Restore, or the stored value
  // typed back) is not held when the older save lands, so it keeps the value from before both: a
  // recorded residual, `main`'s for Title. While the newest save is still out nothing is written:
  // its sent text is what lies under the held text, and its own settlement decides. The record is
  // noted with the same value by the hold's own steps (before each commit and by Restore; the
  // box's `onFocus` notes the same value while no save is out).
  function commitBox(value: string): ReturnType<BoxCommit> {
    const held = heldBox();
    if (held === null) return commit(value);
    return commitHeldRecord(held, value, {
      putBack: () => setDraft(held.stored),
      adopt: () => setDraft(value),
      save: () => {
        const sent = commit(value);
        if (sent === false) return false;
        // `commit` has just taken this number for the save it sent.
        const attempt = attempts.current;
        out.current.add(attempt);
        return sent.then((shown) => {
          out.current.delete(attempt);
          const now = landed.current;
          if (now !== null && !out.current.has(attempts.current) && isHeld(held.store.get(), held.key)) setDraft(now.text);
          return shown;
        });
      },
    });
  }
  function leaveSave(value: string) {
    const held = heldBox();
    const after = held === null ? undefined : beforeHeldCommit(held, value);
    leaveBox(focus.current, field, value, commitBox);
    after?.();
  }
  function enterSave(e: React.KeyboardEvent<HTMLInputElement>) {
    const held = heldBox();
    const after = held !== null && isEnterCommit(e) ? beforeHeldCommit(held, e.currentTarget.value) : undefined;
    enterBox(e, focus.current, field, e.currentTarget.value, commitBox);
    after?.();
  }
  function restore() {
    const held = heldBox();
    if (held !== null) restoreHeldRecord(held);
  }
  return (
    <>
      <input ref={box} value={hold ? shownText(hold.held, hold.key, draft) : draft} placeholder={field === "title" ? "— none —" : undefined}
             aria-label={`${label} for ${user.username}`}
             disabled={gate.disabled} title={gate.title}
             onFocus={() => noteFocus(focus.current, field, landed.current?.text ?? stored)}
             onChange={(e) => { if (!hold || !typeHeld(hold.store, hold.key, e.target.value)) setDraft(e.target.value); }}
             onBlur={(e) => leaveSave(e.target.value)}
             onKeyDown={(e) => enterSave(e)}
             {...(hold ? heldBoxAttributes(hold.held, hold.key) : {})}
             className={`${INPUT_COMPACT} w-56`} />
      <SavedMark label={label} show={hold ? savedUnlessHeld(hold.held, hold.key, marks.shows(`${field}:${user.id}`, draft)) : marks.shows(`${field}:${user.id}`, draft)} />
      {hold && (
        // The held text's sentence, Not saved and Restore, on a line of their own under the box
        // (an empty line has no height, so nothing moves while nothing is held). The mark and
        // Restore are named for the box's own accessible name.
        <div className="basis-full">
          <HeldLine id={heldSentenceId(hold.key)} label={hold.box.label} boxName={`${label} for ${user.username}`}
                    sentence={heldSentence(hold.held, hold.key, hold.box)} onRestore={restore} />
        </div>
      )}
    </>
  );
}

export default function UsersPage() {
  const [users, setUsers] = useState<User[]>([]);
  // Whether a read of the list has landed (ruling 7: Loading… until then, never a bare header).
  const [usersLoaded, setUsersLoaded] = useState(false);
  // A failed first read: the page's line says why, and the list says nothing (not `Loading…` for good).
  const [usersFailed, setUsersFailed] = useState(false);
  const [roles, setRoles] = useState<Role[]>([]);
  // The page's line is the list read's (on mount, after each write, after a signature change). A
  // user's own write reports on the Selected user card, and Add user under its form (owner ruling
  // R1, P6 step 5d), through the shared PanelMessage: one user's message at a time, and a user's
  // success clears only its own.
  const [error, setError] = useState<string | null>(null);
  const [rowMessage, setRowMessage] = useState<{ userId: string; message: string } | null>(null);
  const savedMarks = useSavedMarks();
  // The texts the Selected user's Display name and Title boxes hold over what is stored (ruling
  // 17, PR 7c, T-48, for Title; the owner's answer 4 of 2026-11-29 for Display name;
  // src/lib/held-texts.ts): a text that is too long is not sent and not dropped. It stays in its
  // box, marked Not saved, in this overlay, keyed by the user's id and the field. The overlay is
  // the page's, not the cell's, because picking another user is this page's handler and must read
  // it at the click, and the cells are mounted anew for each user. The boxes are drawn only for
  // the user that is picked, so an entry never outlives that: picking another asks first and
  // drops both once agreed (`openUser`), and every landing of the list prunes by the users that
  // survive (`load`; users are never deleted here, so nothing else makes one leave).
  const holds = useHeldTexts();
  // Whether this mount is still the page: the pick question's answer lands a tick later
  // (`askDiscardNamed`), and `openUser` proves itself current before it acts.
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [addMessage, setAddMessage] = useState<string | null>(null);
  const [form, setForm] = useState({ username: "", displayName: "", password: "", roleId: "" });
  // #720: Create's hold, so a second click while the POST is out sends nothing (it would be
  // refused as a duplicate username after the first landed).
  const [creating, setCreating] = useState(false);
  const [createHold] = useState(() => oneShotHold(setCreating));
  const { permissions: perms, error: permsError } = usePermissions();
  // Every route this page calls — list/create (api/admin/users), per-user PUT, and every verb on
  // the signature route — requires this same special action, so ONE gate covers the whole page:
  // each row control and the Add form disable with the reason, never hide (§5.16; #100 item 4).
  const manageUsersGate = gateDo(perms, "manage_users");

  // Ticket-gated load (the surcharges/page.tsx load shape): patch()/create() refire this per row
  // interaction, so overlapping loads used to land in arrival order — a toggled checkbox visibly
  // reverted while the server held the new value. ONE ticket covers BOTH fetches (Promise.all),
  // so users and roles can never tear across two loads' snapshots either.
  const latest = useLatest();
  // Answers whether this load was the current one and landed: a superseded load returns false on
  // either path, so a handler clears its message only after a refresh that landed (P6; a
  // straggler's clear would hide a newer refresh's failure over a stale table).
  const load = useCallback(async (): Promise<boolean> => {
    const ticket = latest.next();
    try {
      const [u, r] = await Promise.all([
        api<User[]>("/api/admin/users"),
        api<Role[]>("/api/admin/roles"),
      ]);
      if (!latest.isCurrent(ticket)) return false; // a slower, now-superseded load lost the state race
      setUsers(u); setRoles(r); setUsersLoaded(true); setUsersFailed(false);
      // A user the list no longer holds takes their held text with them (the hold): a prune by
      // the users that survive, never a reset, and never a question.
      pruneHeldWhere(holds.store, ofSurvivingUsers(u.map((row) => row.id)));
      return true;
    } catch (e) {
      // F7 (customers/page.tsx): a superseded load's rejection must not surface an error over
      // state a newer load has already refreshed.
      if (!latest.isCurrent(ticket)) return false;
      setUsersFailed(true); // a current read failed: the list stops saying Loading…, whichever read it was
      throw e;
    }
  }, [latest, holds.store]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);

  // A row opens Selected user, and opens it again after going back: each request takes a fresh key,
  // as the step codes' rows do.
  const [selected, setSelected] = useState<string | null>(null);
  const [openTab, setOpenTab] = useState<{ id: string; key: string } | null>(null);
  const openRequests = useRef(0);
  function openPanel(id: string) {
    openRequests.current += 1;
    setOpenTab({ id, key: String(openRequests.current) });
  }
  // Picking ANOTHER user stops drawing the selected one's card, and so their Display name and
  // Title boxes. While either holds a text the pick asks first, naming each that does (the owner's ruling 13 of 2026-11-27, in the words
  // chosen on 2026-11-29). It is decided here, at the click, from the hold's own store and this
  // render's `selected`, never from the unsaved registry, which hears of a held box an effect
  // later. Cancel changes nothing: no selection, no panel opened, no entry dropped. Agreed, the
  // left user's entry is dropped at once and the pick goes on. With nothing held nothing is
  // awaited, so the pick is made in the click, as before. The user already shown is not another:
  // their card opens again and keeps its text.
  // Answers whether the user was opened (an add's cursor follows only a pick that went on).
  async function openUser(id: string): Promise<boolean> {
    if (selected !== null && id !== selected) {
      const labels = heldUserLabels(holds.store.get(), selected);
      if (labels.length > 0) {
        if (!(await askDiscardNamed({ labels, action: CHOOSE_ANOTHER_USER }))) return false;
        if (!mounted.current) return false;
        pruneHeldUnder(holds.store, userHeld(selected));
      }
    }
    setSelected(id);
    openPanel("selected-user");
    return true;
  }
  const usernameRef = useRef<HTMLInputElement>(null);
  function focusNewUser() {
    openPanel("new-user");
    focusWhenShown(() => usernameRef.current);
  }

  async function create() {
    // Each box is read before a request (ruling 17; `user-boxes.ts`): every refused box is a line
    // of its own under the form, in the form's order, nothing is sent and the form keeps what was
    // typed.
    const refused = addUserRefusal(form);
    if (refused) { setAddMessage(refused); return; }
    await createHold.run(async () => {
      let created: { id: string };
      try {
        created = await api<{ id: string }>("/api/admin/users", {
          method: "POST",
          body: JSON.stringify({ ...form, roleId: form.roleId || undefined }),
        });
      } catch (e) { setAddMessage((e as Error).message); return; }
      setForm({ username: "", displayName: "", password: "", roleId: "" });
      setAddMessage(null);
      // The refresh after the write: its failure is the page's line, and one that landed clears it.
      let landed = false;
      try {
        landed = await load();
        if (landed) setError(null);
      } catch (e) { setError((e as Error).message); }
      // Ruling 3 (the owner's answers of 2026-11-30): the new user opens in Selected user, the
      // cursor in its first box, through the pick's own path, so a text held on the user shown asks
      // first and Cancel stays there. A refresh that did not land opens nothing (the list lacks them).
      if (landed && (await openUser(created.id))) focusPanelFirstBox("selected");
    });
  }

  /** Answers whether the write landed; the text cells read it. `onRefusal` takes a refusal the
   *  page's slot would not show: Set password's, which stays in its dialog. */
  async function patch(id: string, body: object, opts?: { invalidatesSetup?: boolean; onRefusal?: (message: string) => void }): Promise<boolean> {
    try {
      await api(`/api/admin/users/${id}`, { method: "PUT", body: JSON.stringify(body) });
    } catch (e) {
      const message = (e as Error).message;
      if (opts?.onRefusal) opts.onRefusal(message);
      else setRowMessage({ userId: id, message });
      return false;
    }
    setRowMessage((current) => (current?.userId === id ? null : current));
    // #110: fired for the PASSWORD mutation only (`setPassword` below passes the flag) —
    // it is the one PATCH here that moves the banner's readiness signal (install-readiness.ts
    // argon2-verifies the admin row's password; title/role/active touch nothing it reads), and
    // invalidating on every title blur would spend a server-side argon2 verify per field edit
    // for nothing. Before load(), the #124/!131 ordering.
    if (opts?.invalidatesSetup) invalidateSetupBanner();
    // The refresh after the write: its failure is the page's line, and one that landed clears it.
    try {
      if (await load()) setError(null);
    } catch (e) { setError((e as Error).message); }
    return true;
  }

  /** Set password's dialog (owner, 2026-11-02, #827): it stays open on a refusal, in the server's
   *  sentence, and closes once the write lands. A password under the minimum is refused here, in
   *  its own sentence, before anything is sent (ruling 17): the dialog stays open on it as it does
   *  on a refusal of the write. */
  function setPassword(user: User) {
    void askPassword({
      title: `Set password for ${user.username}`, label: "New password", confirm: "Set password",
      submit: async (password) => {
        const refused = passwordRefusal(password);
        if (refused) return refused;
        let refusal: string | null = null;
        await patch(user.id, { password }, { invalidatesSetup: true, onRefusal: (message) => { refusal = message; } });
        return refusal;
      },
    });
  }

  const u = users.find((row) => row.id === selected) ?? null;

  return (
    <div className="p-6">
      <PageHeader title="Users" actions={
        <button type="button" onClick={focusNewUser} disabled={manageUsersGate.disabled} title={manageUsersGate.title}
                className={BUTTON_PRIMARY}>
          Add user
        </button>} />
      {(error ?? permsError) && (
        <p className={`${NOTICE.refusal} mb-3`}>{error ?? permsError}</p>
      )}
      <RecordTabs label={USER_TAB_LABEL} tabs={userTabs()} open={openTab} panels={{
        list: (
          <>
            <div id="user-list" className={`${CARD_FLUSH} mb-3 overflow-x-auto`}>
              <LoadedList loaded={usersLoaded} failed={usersFailed} count={users.length} empty="No users yet." className="p-3">
              <table className="w-full text-sm">
                <thead><tr className="border-b text-left">
                  <th className={`${TABLE_HEAD} p-2`}>Username</th><th className={`${TABLE_HEAD} p-2`}>Name</th>
                  <th className={`${TABLE_HEAD} p-2`}>Role</th><th className={`${TABLE_HEAD} p-2`}>Active</th>
                  <th className={`${TABLE_HEAD} p-2`}>Signature</th>
                </tr></thead>
                <tbody>
                  {users.map((row) => (
                    /* The row's one control is the Username cell's button, stretched over the row by
                       its ::after (the step codes' table). */
                    <tr key={row.id} className={`relative border-t ${selected === row.id ? "bg-link-50" : "hover:bg-surface-50"}`}>
                      <td className={TABLE_CELL}>
                        <button type="button" onClick={() => openUser(row.id)}
                                aria-current={selected === row.id ? "true" : undefined}
                                className={`${LINK} cursor-pointer after:absolute after:inset-0`}>
                          {row.username}
                        </button>
                      </td>
                      <td className={TABLE_CELL}>{row.displayName}</td>
                      <td className={TABLE_CELL}>{row.roleName ?? "—"}</td>
                      <td className={TABLE_CELL}>{yesNo(row.active)}</td>
                      <td className={TABLE_CELL}>{signatureText(row.hasSignature)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </LoadedList>
            </div>
            <div id="new-user" className={`${CARD} mb-3`}>
              <h2 className="mb-2 font-medium">Add user</h2>
              <div className="flex flex-wrap items-end gap-2 text-sm">
                <input ref={usernameRef} placeholder="Username" value={form.username}
                       disabled={manageUsersGate.disabled} title={manageUsersGate.title}
                       onChange={(e) => setForm({ ...form, username: e.target.value })}
                       onKeyDown={(e) => addRowEnter(e, manageUsersGate.disabled || creating, create)}
                       className={`${INPUT_COMPACT} disabled:cursor-not-allowed`} />
                <input placeholder="Display name" value={form.displayName}
                       disabled={manageUsersGate.disabled} title={manageUsersGate.title}
                       onChange={(e) => setForm({ ...form, displayName: e.target.value })}
                       onKeyDown={(e) => addRowEnter(e, manageUsersGate.disabled || creating, create)}
                       className={`${INPUT_COMPACT} disabled:cursor-not-allowed`} />
                <input placeholder="Password" type="password" value={form.password}
                       disabled={manageUsersGate.disabled} title={manageUsersGate.title}
                       onChange={(e) => setForm({ ...form, password: e.target.value })}
                       onKeyDown={(e) => addRowEnter(e, manageUsersGate.disabled || creating, create)}
                       className={`${INPUT_COMPACT} disabled:cursor-not-allowed`} />
                <select value={form.roleId} onChange={(e) => setForm({ ...form, roleId: e.target.value })}
                        disabled={manageUsersGate.disabled} title={manageUsersGate.title}
                        onKeyDown={(e) => addRowEnter(e, manageUsersGate.disabled || creating, create)}
                        className={`${INPUT_COMPACT} disabled:cursor-not-allowed`}>
                  <option value="">— no role —</option>
                  {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
                <button onClick={create} disabled={manageUsersGate.disabled || creating} title={manageUsersGate.title}
                        className={BUTTON_PRIMARY_COMPACT}>
                  Add
                </button>
              </div>
              <PanelMessage message={addMessage} />
            </div>
            {/* P3b (#239): the roadmap half of this sentence is gone. It promised a per-user override
                editor arriving in some future phase and named an API the reader cannot reach from
                here — which tells an administrator nothing about what THIS screen does while sending
                them looking for a control that does not exist. What remains is true on this page.
                The removed wording is deliberately not quoted here: tests/admin-screens.test.tsx
                refuses it by substring over this whole file (the board-search-scan precedent). */}
            <p className="text-xs text-ink-500">
              Users are never deleted — deactivate instead (audit history must keep resolving their names).
              This screen assigns each user a role; what a role may do is edited under Roles.
            </p>
          </>
        ),
        selected: (
          <div id="selected-user" className={CARD}>
            {u ? (
              <>
                <h2 className="mb-3 text-[17px] font-semibold text-ink-800">{u.username} — {u.displayName}</h2>
                <PanelMessage message={rowMessage?.userId === u.id ? rowMessage.message : null} />
                <div className="grid max-w-xl grid-cols-[10rem_1fr] items-center gap-x-4 gap-y-3 text-sm">
                  <span className={LABEL}>Display name</span>
                  {/* Both boxes are handed the hold (each has a limit): a text that is too long
                      stays in the box, and its line wraps under it. */}
                  <div className="flex flex-wrap items-center gap-x-1">
                    {/* key re-baselines the draft when another user is picked. */}
                    <TextCell key={u.id} user={u} field="displayName" label="Display name" gate={manageUsersGate} marks={savedMarks}
                              hold={{ store: holds.store, held: holds.held, key: userDisplayNameKey(u.id), box: USER_DISPLAY_NAME }}
                              onSave={(displayName) => patch(u.id, { displayName }).then((ok) => {
                                if (ok) savedMarks.mark(`displayName:${u.id}`, displayName);
                                return ok;
                              })} />
                  </div>
                  <span className={LABEL}>Title</span>
                  <div className="flex flex-wrap items-center gap-x-1">
                    <TextCell key={u.id} user={u} field="title" label="Title" gate={manageUsersGate} marks={savedMarks}
                              hold={{ store: holds.store, held: holds.held, key: userTitleKey(u.id), box: USER_TITLE }}
                              onSave={(title) => patch(u.id, { title }).then((ok) => {
                                if (ok) savedMarks.mark(`title:${u.id}`, title);
                                return ok;
                              })} />
                  </div>
                  <span className={LABEL}>Role</span>
                  <select value={u.roleId ?? ""} onChange={(e) => patch(u.id, { roleId: e.target.value || null })}
                          aria-label={`Role for ${u.username}`}
                          disabled={manageUsersGate.disabled} title={manageUsersGate.title}
                          className={`${INPUT_COMPACT} w-56 disabled:cursor-not-allowed`}>
                    <option value="">— none —</option>
                    {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                  <span className={LABEL}>Active</span>
                  <input type="checkbox" checked={u.active} aria-label={`Active for ${u.username}`}
                         disabled={manageUsersGate.disabled} title={manageUsersGate.title}
                         className="justify-self-start disabled:cursor-not-allowed"
                         onChange={(e) => patch(u.id, { active: e.target.checked })} />
                  <span className={LABEL}>Signature</span>
                  {/* THIS PAGE owns the signature flag; the control keeps no copy of it and reports
                      every change back here (#160, three Codex rounds — its docblock carries why two
                      copies reconciled by a rule kept being wrong). Keyed by the user alone: a reload
                      must not remount it, which would throw away its error, busy and cache-bust state,
                      genuinely its own; but those belong to one user, not to the next one picked. */}
                  <UserSignatureControl key={u.id}
                    userId={u.id} hasSignature={u.hasSignature} signatureRev={u.signatureRev}
                    gate={manageUsersGate}
                    onSignatureChange={(next) => {
                      // Apply optimistically, then RELOAD — do not merely cancel (#3/#15 class,
                      // Codex rounds 3 and 4). The signature route has already committed, so this
                      // value is the server's; showing it at once is honest, not a guess.
                      //
                      // The reload is what makes it safe, and it does two jobs at once. `load()`
                      // takes its own `latest` ticket, so an OLDER in-flight load — one that read
                      // before this upload committed and would otherwise still count as current —
                      // is discarded rather than putting the row back to the pre-upload flag. And
                      // because it then re-reads, the OTHER half of that discarded load is not lost:
                      // `load()` fetches users AND roles together, so a concurrent title/role/active
                      // edit's refreshed data arrives here instead of being cancelled with it.
                      //
                      // An earlier fix called `latest.next()` alone. That closed the clobber and
                      // opened a quieter hole — the shared refresh was thrown away while only
                      // `hasSignature` was written, so a just-saved role could sit visibly stale.
                      //
                      // `applySignatureMutation` also advances `signatureRev` on an upload, so the
                      // preview URL cache-busts at once even if the reload below fails (#171 review).
                      setUsers((prev) => prev.map(
                        (row) => (row.id === u.id ? applySignatureMutation(row, next, Date.now()) : row),
                      ));
                      load().catch((e) => setError(e.message));
                    }} />
                  <span className={LABEL}>Password</span>
                  <button type="button" onClick={() => setPassword(u)} disabled={manageUsersGate.disabled} title={manageUsersGate.title}
                          className={`${BUTTON_NEUTRAL_COMPACT} justify-self-start`}>
                    Set password
                  </button>
                </div>
              </>
            ) : (
              <p className="text-sm text-ink-500">{NO_USER_SELECTED}</p>
            )}
          </div>
        ),
      }} />
    </div>
  );
}
