"use client";
import { formatDate, formatNumber } from "@/lib/format";
// The /quotes list (spec §5.4, ruling 11; the UX redesign PR 3, 2026-10-31): ONE searchable,
// filterable register with Excel export, under three preset tabs (Follow-up due / Expired / All
// quotes) that set the Follow-up due box and the Status select — the two §5.4 worklists are those
// filters verbatim (`followUpDue=1`, `expired=1`), so the worklist request, its counts and the
// rows' Close button that PR 3 removed showed nothing the register cannot. The follow-up date is
// edited in place on every row (the "bump it a week" action), and saved when its box is left or on
// Enter (the owner's answer of 2026-11-29). Deliberately NOT the order board's
// saved-views machinery. Plus the "New quote" creation path (the ReceivablesList "New batch"
// precedent: a small form section that POSTs and lands on the new record's own detail page, where
// the server-side defaults — quote number, dates, default ending statement — are then visible).
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/fetcher";
import { gate } from "@/lib/permission-ui";
import { usePermissions } from "@/lib/use-permissions";
import { useLatest } from "@/lib/use-latest";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { QUOTE_STATUS_LABELS, QUOTE_EXPIRED_LABEL, type QuoteStatusValue } from "@/lib/quote-constants";
import {
  DEFAULT_FILTERS, QUOTE_PRESETS, applyPreset, buildQuery, presetFor, sortForPreset,
  type QuoteFilters, type QuotePresetKey, type StatusFilter,
} from "@/lib/quote-list";
import { PageHeader } from "@/components/PageHeader";
import { ListTabs } from "@/components/ListTabs";
import type { QuoteDetailData, QuoteMutationData, QuoteRowData } from "./quote-form";
import {
  BADGE_WARNING, BUTTON_PRIMARY, BUTTON_PRIMARY_COMPACT, CARD, CARD_FLUSH, INPUT_COMPACT, LINK, NOTICE,
  TABLE_CELL, TABLE_HEAD,
} from "@/lib/ui-classes";
import { Combobox } from "@/components/Combobox";
import { PanelMessage } from "@/components/PanelMessage";
import { NO_ROW_MESSAGES, rowMessageText, startingRowAction, unlistedRowMessages, withRowMessage, type RowMessages } from "@/lib/row-messages";
import { customerOptions, partOptions } from "@/lib/menu-options";
import { FilteredList } from "@/components/PageStatus";
import { filteredListState, pickedLabel } from "@/lib/list-filters";
import { quoteEmptyWords } from "@/lib/filtered-list-words";
import { LINE_PART_NUMBER } from "@/lib/quote-boxes";
import { textRefusal } from "@/lib/text-entry";
import { enterBox, exactText, focusRecord, heldText, leaveBox, noteFocus, withoutSettledDraft } from "@/lib/focus-record";
import { clearHalfTyped, dateSavedShows, halfTyped, retainDrafts, useDateEdits } from "@/lib/date-boxes";
import { isEnterCommit } from "@/lib/enter-commit";
import { useSavedMarks } from "@/lib/use-saved-marks";
import { SavedMark } from "@/components/SavedMark";
import { addRowEnter } from "@/lib/add-row-enter";
import { focusWhenShown } from "@/lib/focus-when-shown";

// The orders board / InvoicingList precedent: only the slice each picker renders.
type CustomerOption = { id: string; code: string; name: string };
type PartOption = { id: string; customerId: string; partNumber: string; name: string; active: boolean };

/** The derived display state, everywhere (ruling 3): an OPEN quote past expiry reads "Expired" —
 *  matching what the server's own Excel export prints for the same row. */
const statusLabel = (r: { status: QuoteStatusValue; expired: boolean }): string =>
  (r.expired ? QUOTE_EXPIRED_LABEL : QUOTE_STATUS_LABELS[r.status]);

export function Quotes() {
  const router = useRouter();
  const { permissions: perms, error: permsError } = usePermissions();
  const editGate = gate(perms, "quotes.edit");
  const createGate = gate(perms, "quotes.create");
  const customersGate = gate(perms, "customers.view");
  const partsGate = gate(perms, "parts.view");

  const [error, setError] = useState<string | null>(null);
  // The two pickers' own line (P6, the customer page's `optionsError` shape): every list read that
  // lands clears `error`, so a picker failure written there vanished while the picker stayed empty.
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const addOptionsError = useCallback((message: string) => {
    setOptionsError((cur) => (cur ? `${cur} ${message}` : message));
  }, []);

  // ---------------------------------------------------------------------------------------
  // The register — search + filters + export, under the presets.
  // ---------------------------------------------------------------------------------------
  const [rows, setRows] = useState<QuoteRowData[]>([]);
  // The query the shown rows were read for, distinct from "the array is empty" (HANDOFF §5.15): a
  // failed fetch must say so, never render as a genuinely empty, healthy list, and the empty words
  // name only filters whose read has answered (ruling 7, `filteredListState`).
  const [landedFor, setLandedFor] = useState<string | null>(null);
  const [filters, setFilters] = useState<QuoteFilters>(DEFAULT_FILTERS);
  // Ruling R3 (#612): the list and its Export link read the term 250 ms after the last keystroke.
  const debouncedSearch = useDebouncedValue(filters.search);
  const query = buildQuery({ ...filters, search: debouncedSearch });

  // A row's follow-up date as it is being typed, the row whose date box has the cursor (as the
  // page draws it, and as the date-box leaf records it), and each box's date at focus (the
  // in-place follow-up date, below). Declared here because the list read prunes the first three.
  const [followUpDrafts, setFollowUpDrafts] = useState<Record<string, string>>({});
  const [followUpCursor, setFollowUpCursor] = useState<string | null>(null);
  const followUpEdits = useDateEdits();
  const followUpFocus = useRef(focusRecord());

  const listLatest = useLatest();
  // Ticket-gated on BOTH the success and the rejection path (the parts/page.tsx F7 rule): a
  // superseded request's rejection must not overwrite fresh rows with a stale failure.
  const loadList = useCallback(async () => {
    const t = listLatest.next();
    let data: QuoteRowData[];
    try {
      data = await api<QuoteRowData[]>(`/api/quotes${query ? `?${query}` : ""}`);
    } catch (e) {
      if (listLatest.isCurrent(t)) setError((e as Error).message);
      return;
    }
    if (!listLatest.isCurrent(t)) return;
    setRows(data);
    // A follow-up date being typed is drawn over its row (`followUpShown`), so this read does not
    // wipe it; a row the read no longer lists, or lists as closed, takes its typed date with it, and
    // a row it no longer lists takes the cursor's record too (its box is gone; whether a removed
    // box fires a blur was not measured, and this is right either way: date-boxes.ts, `retain`).
    setFollowUpDrafts((cur) => retainDrafts(cur, data.filter((r) => r.status === "OPEN").map((r) => r.id)));
    setFollowUpCursor((cur) => (cur !== null && data.some((r) => r.id === cur) ? cur : null));
    followUpEdits.retain(data.map((r) => r.id));
    setError(null);
    setLandedFor(query);
  }, [query, listLatest, followUpEdits]);
  useEffect(() => { void loadList(); }, [loadList]);
  // Each row's box is judged against the date its row LISTS, as a box is judged against the date
  // it held at focus: a row another session changed while the cursor sat in its box would
  // otherwise send that date back on leaving. So whenever the rows or the drafts change, the focus
  // record is told the listed date of every row that has NO draft. Three things keep it narrow:
  //  - A row with a draft takes no note. A read that lands under a typed date is not drawn (the
  //    draft covers it), so the box goes on being judged against the date it was given at focus: a
  //    date typed back to that one sends nothing, and the box then shows the read's date; any other
  //    typed date is sent, as it always was. Noted over a draft, the typed-back date would have
  //    been sent over a date the operator never saw.
  //  - A row whose save is out or queued takes no note (`noteFocus` takes none then). Its record is
  //    the date that save sent until the save settles. When it settles, landed or refused, its
  //    draft is dropped, which runs this again: with no newer save of the row waiting, the record
  //    goes to the date the row then lists, so a date another session set between the PATCH and
  //    the list read behind it is not sent back by leaving the box.
  //  - It runs as an effect, after React has drawn the rows, never when the read lands. Told at
  //    once, the record would run ahead of the screen for a moment, and a blur of an untouched box
  //    in that moment would send the OLD date over the other session's. This way round the record
  //    is behind the screen for that moment instead (the rows are drawn, the effect has not yet
  //    run), where the same blur sends the date now shown, which the server already holds.
  useEffect(() => {
    for (const r of rows) {
      if (!Object.hasOwn(followUpDrafts, r.id)) noteFocus(followUpFocus.current, r.id, r.followUpDate ?? "");
    }
  }, [rows, followUpDrafts]);
  // The newest `loadList`, for a reload that follows a write: `bumpFollowUp`'s closure holds the
  // render's `query`, and a filter or preset changed while its PATCH was out would otherwise be
  // re-read under the OLD query on a newer ticket, which wins (the whole-branch review's finding 6).
  const loadListRef = useRef(loadList);
  useEffect(() => { loadListRef.current = loadList; }, [loadList]);

  function updateFilters(patch: Partial<QuoteFilters>) {
    setFilters((prev) => ({ ...prev, ...patch }));
  }

  // Customer picker (filter + New quote): fetched only once the caller is known to hold
  // customers.view, never left silently empty for someone who lacks it (§5.16 — the
  // InvoicingList precedent).
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  useEffect(() => {
    if (!customersGate.allowed) return;
    api<CustomerOption[]>("/api/customers").then(setCustomers)
      .catch((e) => addOptionsError(`Could not load customers: ${(e as Error).message}`));
  }, [customersGate.allowed, addOptionsError]);

  // ---------------------------------------------------------------------------------------
  // The in-place follow-up date: a date box that PATCHes the quote (ruling 11) and reads the list
  // again — a bumped quote leaves the Follow-up due preset on that read.
  //
  // It saves when the box is LEFT or on Enter, as the record pages' date boxes do, and no longer on
  // each change (the owner's answer of 2026-11-29, WORDING.md "Two more answers on the date
  // boxes"). A date input reports a half-typed or impossible date as empty, and a keyboard edit
  // passes through one (01/31 with the month typed over is 02/31): saved on each change, the
  // follow-up was cleared and then saved again at every date the edit passed through, the list was
  // read again each time (so the row could leave the view in the middle of the edit), and the box
  // was disabled while each PATCH was out, which ended the edit.
  //
  // This page has no edit guard, so the box keeps its own record:
  //  - `followUpDrafts` is the date typed into a row's box, drawn over the row (`followUpShown`).
  //    The list's rows are never written by a keystroke, so the preset's sort does not move a row
  //    that is being typed in, and a list read landing meanwhile does not wipe the typed date.
  //    `loadList` prunes it to the rows it lists.
  //  - `followUpFocus` is each box's date at focus, or the date its row has listed since while it
  //    held no typed date, and the date its newest save sent (src/lib/focus-record.ts): a box left
  //    on the date it was given sends nothing. The effect under `loadList` says when it is told.
  //  - `followUpEdits` is the leaf's record of which row's box has the cursor, which tells a focus
  //    that begins a visit from one fired on a box that already has it, and `followUpCursor` the
  //    same row as the page draws it (src/lib/date-boxes.ts says what each is for).
  //  - `followUpQueue` keeps #145's guarantee without disabling the box: a quote's saves go out one
  //    at a time, in the order the box sent them, each waiting for the one before it and the list
  //    read that follows it. Two quick commits therefore store the later date.
  // ---------------------------------------------------------------------------------------

  const followUpQueue = useRef<Map<string, Promise<unknown>>>(new Map());
  const followUpMarks = useSavedMarks();
  // P6: a row's refusal shows under that row, never in the list read's banner, whose first
  // success after it cleared the refusal the operator still had to act on, while a
  // follow-up that landed wiped a standing read failure.
  const [followUpMessages, setFollowUpMessages] = useState<RowMessages>(NO_ROW_MESSAGES);

  /** Whether a row's date box is closed: no permission to edit quotes, or a closed quote, which the
   *  server refuses to edit. The input's `disabled` reads this, and so does what the box shows. */
  function followUpClosed(r: QuoteRowData): boolean {
    return editGate.disabled || r.status !== "OPEN";
  }
  /** What a row's box shows: the date being typed into it, else the row's own. A closed box shows
   *  the row's own whatever was typed before it closed: no key can reach it. Its draft is dropped
   *  by the list read that closed it, or by its blur. */
  function followUpShown(r: QuoteRowData): string {
    return !followUpClosed(r) && Object.hasOwn(followUpDrafts, r.id) ? followUpDrafts[r.id] : r.followUpDate ?? "";
  }
  function typeFollowUp(id: string, value: string) {
    setFollowUpDrafts((cur) => ({ ...cur, [id]: value }));
  }
  function clearFollowUpDraft(id: string) {
    setFollowUpDrafts((cur) => retainDrafts(cur, Object.keys(cur).filter((key) => key !== id)));
  }
  // Once a save settles its box's draft goes only while it still holds the date that save sent:
  // Enter keeps the cursor in the box, and a date typed since is the box's own.
  function dropSettledFollowUp(id: string, sent: string) {
    setFollowUpDrafts((cur) => withoutSettledDraft(cur, id, sent));
  }
  // A box put back shows its row's date again (its draft dropped), or, while a save of the box is
  // out, the date that save sent: the row may still hold the one from before it.
  function putBackFollowUp(id: string) {
    const held = heldText(followUpFocus.current, id);
    if (held === null) clearFollowUpDraft(id);
    else setFollowUpDrafts((cur) => ({ ...cur, [id]: held }));
  }
  /** One quote's saves, one at a time and in order (#145). */
  function serialFollowUp<T>(id: string, send: () => Promise<T>): Promise<T> {
    const before = followUpQueue.current.get(id) ?? Promise.resolve();
    const next = before.then(send, send);
    followUpQueue.current.set(id, next.catch(() => {}));
    return next;
  }

  /** The save of a row's follow-up date. It answers the date the box shows once the save has
   *  landed and the list has been read again, or `false` when it did not land (the focus record's
   *  contract for a box's commit). */
  function bumpFollowUp(row: QuoteRowData, value: string): Promise<string | false> {
    const listed = rows.map((r) => r.id);
    setFollowUpMessages((cur) => startingRowAction(cur, row.id, listed));
    return serialFollowUp(row.id, async () => {
      try {
        await api<QuoteDetailData>(`/api/quotes/${row.id}`, {
          method: "PATCH", body: JSON.stringify({ followUpDate: value || null }),
        });
        // The row takes the date the server now holds, so it shows it even if the read below fails;
        // the read then answers the list as it stands, which may no longer list the row.
        setRows((cur) => cur.map((r) => (r.id === row.id ? { ...r, followUpDate: value || null } : r)));
        // The one Saved mark (R7): the row reads Saved while its box shows the date this save carried.
        followUpMarks.mark(row.id, value);
        // A save that lands takes the row's line off: an earlier save of this row, queued ahead of
        // it and refused, wrote its refusal after this one's clear above (both ran when they were
        // queued), and it would otherwise sit under the date just saved (Codex on #1087).
        setFollowUpMessages((cur) => withRowMessage(cur, row.id, null));
        await loadListRef.current();
        return value;
      } catch (e) {
        // Rolled back to server truth FIRST, then reported under the row (§5.13): the box's draft
        // goes when this settles, so the row shows what the read answered.
        await loadListRef.current();
        const refusal = { label: `Quote ${row.quoteNumber}`, text: (e as Error).message };
        setFollowUpMessages((cur) => withRowMessage(cur, row.id, refusal));
        return false;
      }
    });
  }
  /** The box's commit, for a date it was not given. A half-typed or impossible date (`half`) is
   *  not a change: nothing is sent, the box goes back, and no message shows. An emptied box saves
   *  none: the follow-up is optional. */
  function commitFollowUp(r: QuoteRowData, value: string, half: boolean): false | Promise<string | false> {
    if (half) { putBackFollowUp(r.id); return false; }
    return bumpFollowUp(r, value);
  }
  function noteFollowUpFocus(e: React.FocusEvent<HTMLInputElement>, r: QuoteRowData) {
    // Not a new visit: the cursor coming back to an edit a passed-over blur kept, or a focus fired
    // on the box while it already has the cursor (measured once: under Playwright's `fill`, in
    // headless Chromium, in the app, a second focus fired carrying the new value; the header of
    // date-boxes.ts has it). The record of the box stays the one it was entered with, never the
    // half-typed box's empty value nor a value set since.
    if (followUpEdits.sameVisit(r.id)) return;
    noteFocus(followUpFocus.current, r.id, e.target.value);
    setFollowUpCursor(r.id);
  }
  function leaveFollowUp(e: React.FocusEvent<HTMLInputElement>, r: QuoteRowData) {
    const input = e.target;
    // The window lost focus and the cursor is still in a half-typed box: nothing is committed and
    // nothing changes, so the edit goes on when the window comes back.
    if (followUpEdits.passOver(r.id, input, document.activeElement)) return;
    // A box that closed under the cursor (a read closed the quote) commits nothing: what was typed
    // is dropped, and the row shows what it lists.
    if (followUpClosed(r)) {
      clearFollowUpDraft(r.id);
      setFollowUpCursor((cur) => (cur === r.id ? null : cur));
      return;
    }
    const half = halfTyped(input);
    const outcome = leaveBox(followUpFocus.current, r.id, input.value, (value) => commitFollowUp(r, value, half),
      exactText, (sent) => dropSettledFollowUp(r.id, sent));
    if (outcome === "unchanged") clearFollowUpDraft(r.id);
    if (half) clearHalfTyped(input);
    setFollowUpCursor((cur) => (cur === r.id ? null : cur));
  }
  // Enter commits the box as leaving it does, the cursor kept in it (owner ruling R7).
  function enterFollowUp(e: React.KeyboardEvent<HTMLInputElement>, r: QuoteRowData) {
    if (!isEnterCommit(e)) return;
    if (followUpClosed(r)) { clearFollowUpDraft(r.id); return; }
    const input = e.currentTarget;
    const half = halfTyped(input);
    enterBox(e, followUpFocus.current, r.id, input.value, (value) => commitFollowUp(r, value, half),
      exactText, (sent) => dropSettledFollowUp(r.id, sent));
    if (half) clearHalfTyped(input);
  }

  // ---------------------------------------------------------------------------------------
  // New quote (the ReceivablesList "New batch" precedent). createQuote requires a customer and
  // at least one line (spec §5.1); the first line is either a memorized part or a free-text
  // part number (ruling 1) — everything else (dates, number, ending statement, quotedBy) is
  // server-defaulted and surfaced on the detail page this navigates to.
  // ---------------------------------------------------------------------------------------
  const [parts, setParts] = useState<PartOption[]>([]);
  useEffect(() => {
    if (!partsGate.allowed) return;
    api<PartOption[]>("/api/parts").then(setParts)
      .catch((e) => addOptionsError(`Could not load parts: ${(e as Error).message}`));
  }, [partsGate.allowed, addOptionsError]);

  const [draft, setDraft] = useState({ customerId: "", partId: "", partNumberText: "" });
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  // Set only when the create SUCCEEDS with non-empty ruling-7 overlap warnings — the NewShipment
  // `savedShipment` precedent (§5.7: a warning returned alongside a successful save must be
  // SEEN, never raced past by an immediate navigate). Zero warnings navigates immediately,
  // exactly as before; navigating away (Go to quote) is what dismisses the panel.
  const [createdQuote, setCreatedQuote] =
    useState<{ id: string; quoteNumber: number; warnings: string[] } | null>(null);
  // Ruling 3 (the owner's answer of 2026-11-30): a quote created with warnings stays on the list,
  // and the cursor goes to the warnings' Go to quote.
  const goToQuoteRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (createdQuote) return focusWhenShown(() => goToQuoteRef.current);
  }, [createdQuote]);
  const customerParts = draft.customerId
    ? parts.filter((p) => p.customerId === draft.customerId && p.active) : [];

  async function createQuote() {
    if (!draft.customerId) { setCreateError("Pick a customer first."); return; }
    if (!draft.partId && !draft.partNumberText.trim()) {
      setCreateError("Pick a part or enter a free-text part number for the first line.");
      return;
    }
    // Ruling 17 (T52): the free-text part number goes by the quote page's own box's name. Only
    // the free-text branch sends it, trimmed, and the box is measured trimmed as the schema does.
    const tooLong = draft.partId ? null : textRefusal(draft.partNumberText, LINE_PART_NUMBER);
    if (tooLong !== null) { setCreateError(tooLong); return; }
    setCreating(true);
    setCreateError(null);
    try {
      const created = await api<QuoteMutationData>("/api/quotes", {
        method: "POST",
        body: JSON.stringify({
          customerId: draft.customerId,
          lines: [draft.partId
            ? { partId: draft.partId, prices: [] }
            : { partNumberText: draft.partNumberText.trim(), prices: [] }],
        }),
      });
      if (created.warnings.length > 0) {
        setCreating(false);
        setCreatedQuote({ id: created.id, quoteNumber: created.quoteNumber, warnings: created.warnings });
        void loadList(); // the quote is real — the register below should show it
      } else {
        router.push(`/quotes/${created.id}`);
      }
    } catch (e) {
      setCreateError((e as Error).message);
      setCreating(false);
    }
  }

  const createTitle = !createGate.allowed ? createGate.title : creating ? "Creating…" : undefined;

  // A worklist view is shown oldest debt first (`sortForPreset`); the register as the server sends it.
  const preset = presetFor(filters);
  const shown = sortForPreset(rows, preset);

  // ---------------------------------------------------------------------------------------
  // Rendering.
  // ---------------------------------------------------------------------------------------

  return (
    <div className="min-w-0 p-3 sm:p-6">
      <PageHeader title="Quotes" subtitle="Standing price agreements, with their follow-ups." />

      {(error ?? permsError) && (
        <p className={`${NOTICE.refusal} mb-3`}>{error ?? permsError}</p>
      )}
      {optionsError && <p className={`${NOTICE.warning} mb-3`}>{optionsError}</p>}

      {/* ------------------------------ New quote ------------------------------ */}
      <section className={`${CARD} mb-6`}>
        <h2 className="mb-2 font-medium">New quote</h2>
        {createError && <p className="mb-2 text-sm text-red-700">{createError}</p>}
        {createdQuote ? (
          // A create that succeeded WITH ruling-7 overlap warnings stops here instead of
          // navigating straight past them (the NewShipment precedent). The form is gone — the
          // quote exists, and a stray second "New quote" from a kept-alive form is exactly what
          // this panel prevents. The warnings warn; they never block.
          <div className="rounded border border-success-700 bg-success-50 p-4">
            <p className="mb-2 font-medium">Quote #{createdQuote.quoteNumber} created.</p>
            <ul className="mb-3 list-disc space-y-0.5 pl-5 text-sm text-accent-600">
              {createdQuote.warnings.map((w, i) => <li key={i}>{w}</li>)}
            </ul>
            <div className="flex items-center gap-3">
              <button ref={goToQuoteRef} type="button" onClick={() => router.push(`/quotes/${createdQuote.id}`)}
                      className={BUTTON_PRIMARY_COMPACT}>
                Go to quote
              </button>
              {/* The dismiss affordance (#100 item 8): stay put, drop the panel, and refresh the
                  register so the created quote shows below. The draft is cleared with it — the
                  panel exists to prevent a stray second "New quote" from a kept-alive form. */}
              <button type="button"
                      onClick={() => {
                        setCreatedQuote(null);
                        setDraft({ customerId: "", partId: "", partNumberText: "" });
                        void loadList();
                      }}
                      className="text-sm text-ink-500 underline">
                Stay on this page
              </button>
            </div>
          </div>
        ) : (
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <label className="block">
            Customer
            <Combobox value={draft.customerId} options={customerOptions(customers, { blank: "Customer…" })}
                    disabled={createGate.disabled || !customersGate.allowed}
                    title={createGate.disabled ? createGate.title : customersGate.allowed ? undefined : customersGate.title}
                    onSelect={(v) => setDraft({ customerId: v, partId: "", partNumberText: draft.partNumberText })}
                    ariaLabel="Customer" className="mt-1 w-64" onEnter={(e) => addRowEnter(e, createTitle !== undefined, () => void createQuote())} />
          </label>
          <label className="block">
            First line: part
            <Combobox value={draft.partId} options={partOptions(customerParts, { blank: "Part…", separator: " — " })}
                    disabled={createGate.disabled || !partsGate.allowed || !draft.customerId || draft.partNumberText.trim() !== ""}
                    title={createGate.disabled ? createGate.title
                      : !partsGate.allowed ? partsGate.title
                        : !draft.customerId ? "Pick a customer first"
                          : draft.partNumberText.trim() !== "" ? "Clear the free-text part number to pick a memorized part"
                            : undefined}
                    onSelect={(v) => setDraft({ ...draft, partId: v })}
                    ariaLabel="First line: part" className="mt-1 w-64" onEnter={(e) => addRowEnter(e, createTitle !== undefined, () => void createQuote())} />
          </label>
          <label className="block">
            …or free-text part number
            <input value={draft.partNumberText}
                   disabled={createGate.disabled || draft.partId !== ""}
                   title={createGate.disabled ? createGate.title
                     : draft.partId !== "" ? "Clear the part pick to enter a free-text line" : undefined}
                   onChange={(e) => setDraft({ ...draft, partNumberText: e.target.value })}
                   placeholder="e.g. GEAR-77 REV B" onKeyDown={(e) => addRowEnter(e, createTitle !== undefined, () => void createQuote())}
                   className={`${INPUT_COMPACT} mt-1 block disabled:cursor-not-allowed disabled:bg-surface-50`} />
          </label>
          {/* The screen's one primary action (spec §4.3). */}
          <button onClick={() => void createQuote()} disabled={createTitle !== undefined} title={createTitle}
                  className={BUTTON_PRIMARY}>
            {creating ? "Creating…" : "New quote"}
          </button>
        </div>
        )}
      </section>

      {/* ---------------------------- The register ---------------------------- */}
      {/* The presets are derived from the filters (`presetFor`): a status or follow-up edit by
          hand lights no tab, and a tab click is a filter edit like any other, so the fetch and
          the Export link follow it. */}
      <ListTabs label="Quote views" tabs={QUOTE_PRESETS} active={preset}
                onSelect={(key) => updateFilters(applyPreset(filters, key as QuotePresetKey))} />
      <section aria-label="Quotes list">
        <div className={`${CARD} mb-4 flex flex-wrap items-end gap-4 text-sm`}>
          <div>
            <label htmlFor="quotes-search" className="block text-xs text-ink-500">Search</label>
            <input id="quotes-search" value={filters.search} onChange={(e) => updateFilters({ search: e.target.value })}
                   placeholder="Number, customer, RFQ, part"
                   className={`${INPUT_COMPACT} w-56`} />
          </div>
          <div>
            <label htmlFor="quotes-status" className="block text-xs text-ink-500">Status</label>
            <select id="quotes-status" value={filters.status}
                    onChange={(e) => updateFilters({ status: e.target.value as StatusFilter })}
                    className={INPUT_COMPACT}>
              <option value="">All statuses</option>
              <option value="OPEN">{QUOTE_STATUS_LABELS.OPEN}</option>
              <option value="CLOSED">{QUOTE_STATUS_LABELS.CLOSED}</option>
              <option value="EXPIRED">{QUOTE_EXPIRED_LABEL} (derived)</option>
            </select>
          </div>
          <label className="flex items-center gap-1 pb-1">
            <input type="checkbox" checked={filters.followUpDue}
                   onChange={(e) => updateFilters({ followUpDue: e.target.checked })} />
            Follow-up due
          </label>
          <div>
            <label htmlFor="quotes-customer" className="block text-xs text-ink-500">Customer</label>
            <Combobox id="quotes-customer" value={filters.customerId} options={customerOptions(customers, { blank: "All customers" })}
                    onSelect={(v) => updateFilters({ customerId: v })}
                    disabled={!customersGate.allowed} title={customersGate.allowed ? undefined : customersGate.title} ariaLabel="Customer" className="w-64" />
          </div>
          <div>
            <label className="block text-xs text-ink-500">Quote date</label>
            <div className="flex items-center gap-1">
              <input type="date" aria-label="Quote date from" value={filters.quoteFrom} onChange={(e) => updateFilters({ quoteFrom: e.target.value })}
                     className={INPUT_COMPACT} />
              <span>&ndash;</span>
              <input type="date" aria-label="Quote date to" value={filters.quoteTo} onChange={(e) => updateFilters({ quoteTo: e.target.value })}
                     className={INPUT_COMPACT} />
            </div>
          </div>
          <div>
            <label className="block text-xs text-ink-500">Effective</label>
            <div className="flex items-center gap-1">
              <input type="date" aria-label="Effective date from" value={filters.effectiveFrom} onChange={(e) => updateFilters({ effectiveFrom: e.target.value })}
                     className={INPUT_COMPACT} />
              <span>&ndash;</span>
              <input type="date" aria-label="Effective date to" value={filters.effectiveTo} onChange={(e) => updateFilters({ effectiveTo: e.target.value })}
                     className={INPUT_COMPACT} />
            </div>
          </div>
          <div>
            <label className="block text-xs text-ink-500">Expires</label>
            <div className="flex items-center gap-1">
              <input type="date" aria-label="Expiry date from" value={filters.expiryFrom} onChange={(e) => updateFilters({ expiryFrom: e.target.value })}
                     className={INPUT_COMPACT} />
              <span>&ndash;</span>
              <input type="date" aria-label="Expiry date to" value={filters.expiryTo} onChange={(e) => updateFilters({ expiryTo: e.target.value })}
                     className={INPUT_COMPACT} />
            </div>
          </div>
          <a href={`/api/quotes/export${query ? `?${query}` : ""}`} className={`${LINK} pb-1`}>
            Export to Excel
          </a>
        </div>

        {/* A refused follow-up whose quote the list no longer shows (a filter changed while its
            save was out), named by its quote; the next follow-up change drops it. */}
        <PanelMessage message={unlistedRowMessages(followUpMessages, rows.map((r) => r.id))} />
        <div className={`${CARD_FLUSH} overflow-x-auto`}>
          <FilteredList state={filteredListState({ landedFor, key: query, failed: error !== null, count: rows.length })}
                        words={quoteEmptyWords({ ...filters, search: debouncedSearch }, pickedLabel(customerOptions(customers), filters.customerId))}
                        className="p-4">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left">
                <th className={`${TABLE_HEAD} p-2`}>Quote</th>
                <th className={`${TABLE_HEAD} p-2`}>Customer</th>
                <th className={`${TABLE_HEAD} p-2`}>Status</th>
                <th className={`${TABLE_HEAD} p-2`}>Quote date</th>
                <th className={`${TABLE_HEAD} p-2`}>Effective</th>
                <th className={`${TABLE_HEAD} p-2`}>Expires</th>
                <th className={`${TABLE_HEAD} p-2`}>Follow-up</th>
                <th className={`${TABLE_HEAD} p-2`}>RFQ</th>
                <th className={`${TABLE_HEAD} p-2 text-right`}>Lines</th>
                <th className={`${TABLE_HEAD} p-2`}>Quoted by</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <Fragment key={r.id}>
                <tr className="border-t">
                  <td className={`${TABLE_CELL} font-mono`}>
                    <Link href={`/quotes/${r.id}`} className={LINK}>{r.quoteNumber}</Link>
                  </td>
                  <td className={TABLE_CELL}>{r.customerCode} · {r.customerName}</td>
                  <td className={TABLE_CELL}>
                    <span className={r.expired ? BADGE_WARNING : undefined}>
                      {statusLabel(r)}
                    </span>
                  </td>
                  <td className={TABLE_CELL}>{formatDate(r.quoteDate)}</td>
                  <td className={TABLE_CELL}>{formatDate(r.effectiveDate)}</td>
                  <td className={TABLE_CELL}>{formatDate(r.expiryDate)}</td>
                  <td className={TABLE_CELL}>
                    {/* Bump follow-up in place (ruling 11), gated quotes.edit with the §5.16
                        tooltip. Saved when the box is left or on Enter, never on a change
                        (`commitFollowUp`); clearing the date is legal (null). Not disabled while its
                        own save is out: that ended a keyboard edit, and the saves are ordered another
                        way (`serialFollowUp`, #145). Disabled on a closed quote, which the server
                        refuses to edit (`updateQuote`; the register shows closed rows where the
                        worklists never did — Codex on #835): the quote page's own reopen-first
                        sentence. */}
                    <input type="date" value={followUpShown(r)}
                           disabled={followUpClosed(r)}
                           title={r.status !== "OPEN" ? "This quote is closed — reopen it before editing"
                             : editGate.title}
                           aria-label={`Quote ${r.quoteNumber} follow-up date`}
                           onFocus={(e) => noteFollowUpFocus(e, r)}
                           onChange={(e) => typeFollowUp(r.id, e.target.value)}
                           onBlur={(e) => leaveFollowUp(e, r)}
                           onKeyDown={(e) => enterFollowUp(e, r)}
                           className={`${INPUT_COMPACT} disabled:cursor-not-allowed disabled:bg-surface-50`} />
                    <SavedMark label={`Quote ${r.quoteNumber} follow-up date`}
                               show={dateSavedShows(followUpMarks.shows(r.id, followUpShown(r)), followUpShown(r), followUpCursor === r.id)} />
                  </td>
                  <td className={TABLE_CELL}>{r.rfqNumber}</td>
                  <td className={`${TABLE_CELL} tabular-nums text-right`}>{formatNumber(r.lineCount)}</td>
                  <td className={TABLE_CELL}>{r.quotedByName}</td>
                </tr>
                {rowMessageText(followUpMessages, r.id) !== null && (
                  <tr>
                    <td colSpan={10} className="px-2.5 pb-2">
                      <PanelMessage message={rowMessageText(followUpMessages, r.id)} />
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
          </FilteredList>
        </div>
      </section>
    </div>
  );
}
