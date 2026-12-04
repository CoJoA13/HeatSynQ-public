"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { api, ApiError, UnreadableAnswerError } from "@/lib/fetcher";
import { HistoryPanel, invalidateHistory } from "@/components/HistoryPanel";
import { DangerButton } from "@/components/DangerButton";
import { ADDRESS_KINDS, ADDRESS_KIND_LABELS, CONTACT_FLAGS, type AddressKind } from "@/lib/customer-constants";
import {
  CUSTOMER_HEADER_TEXTS, STANDING_NOTES, addAddressRefusal, addContactRefusal, customerHeaderRefusal, savedContactEmailRefusal,
  savedContactNameRefusal, type CustomerHeaderText,
} from "@/lib/customer-boxes";
import { CERT_SCOPES, CERT_SCOPE_LABELS, type CertScopeValue } from "@/lib/cert-constants";
import { gate, gateDo, type Gate } from "@/lib/permission-ui";
import { decimalRefusal } from "@/lib/decimal-entry";
import { readWholeNumber, wholeNumberRefusal } from "@/lib/whole-number-entry";
import { REQUEST_DAYS_OVERRIDE } from "@/lib/whole-number-boxes";
import { CREDIT_LIMIT } from "@/lib/money-boxes";
import { FINANCE_CHARGE, SALES_TAX_RATE } from "@/lib/rate-boxes";
import { percentFromFraction, fractionFromPercent } from "@/lib/rate-display";
import { usePermissions } from "@/lib/use-permissions";
import { useEditGuard } from "@/lib/use-edit-guard";
import {
  heldBoxAttributes, heldBoxes, heldFocus, heldSentenceId, pruneHeldUnder, pruneHeldWhere, restoreHeld, typeHeld,
} from "@/lib/held-boxes";
import { anyHeldUnder, heldKey, heldPrefix, heldSentence, savedUnlessHeld, shownText } from "@/lib/held-texts";
import { useHeldTexts } from "@/lib/use-held-texts";
import {
  ADDRESS_TEXTS, CONTACT_TEXTS, HIDE_INACTIVE_QUESTION, addressPlace, heldRowBoxes, markInactiveQuestion, ofSurvivingRows,
  rowBoxLabel, rowBoxName, type AddressText, type ContactText, type CustomerRowList, type DrawnRow,
} from "@/lib/customer-row-holds";
import { askDiscardNamed } from "@/lib/use-unsaved-section";
import type { TextBox } from "@/lib/text-entry";
import { useSaveScope } from "@/lib/save-scope";
import { useLatest } from "@/lib/use-latest";
import { normalizeInvoiceFolder } from "@/lib/invoice-folder-entry";
import { FOLDER_FOUND, INVOICE_FOLDER_HELP, INVOICE_FOLDER_LABEL } from "@/lib/customer-folder-words";
import { BlockerPanel, type Blocker } from "@/components/BlockerPanel";
import { SurchargeOverridesSection } from "./SurchargeOverridesSection";
import { TemplateAssignmentsSection } from "./TemplateAssignmentsSection";
import { ReceivablesSection } from "./ReceivablesSection";
import { FilteredList, PageStatus } from "@/components/PageStatus";
import { filteredListState } from "@/lib/list-filters";
import { inactiveEmptySentence } from "@/lib/filtered-list-words";
import { askReason } from "@/lib/modal";
import { PageHeader } from "@/components/PageHeader";
import { RecordTabs } from "@/components/RecordTabs";
import { AtAGlance } from "@/components/AtAGlance";
import { CUSTOMER_TAB_LABEL, customerSubtitle, customerTabs, openBalanceText } from "@/lib/customer-tabs";
import { yesNo } from "@/lib/format";
import { SavedMark } from "@/components/SavedMark";
import { HeldLine } from "@/components/HeldMark";
import { useSavedMarks } from "@/lib/use-saved-marks";
import { BUTTON_PRIMARY_COMPACT, CARD, INPUT_COMPACT, NOTICE } from "@/lib/ui-classes";
import { PanelMessage } from "@/components/PanelMessage";
import { Combobox } from "@/components/Combobox";
import { customerOptions } from "@/lib/menu-options";
import { inMenuOrder } from "@/lib/menu-order";
import { addRowEnter } from "@/lib/add-row-enter";
import { focusAddedRowOnceKnown, newRowKey } from "@/lib/focus-new-row";

/** Each list's Show inactive setting a read was made under (ruling 7). */
type ListsShown = { addresses: boolean; contacts: boolean };

/** The tab that draws the saved address and contact rows: badged while one of their cells holds a
 *  text marked Not saved, which registers under a name no tab leaf can list (`Address 2: Street`). */
const ROW_TABS: readonly string[] = ["addresses"];

/** The customer header's decimal boxes, whose Saved mark reads the box as a figure. */
const CUSTOMER_DECIMAL_FIELDS: ReadonlySet<string> = new Set(["creditLimit", "financeChargeRate", "salesTaxRate"]);

type Customer = {
  id: string; code: string; name: string;
  phone: string;
  parentId: string | null; parentCode: string | null;
  termsId: string | null;
  // number|null once loaded from the server, but also string mid-edit — the input is bound
  // straight to this field (see C2) and the field's own draft text is a valid transient value
  // for it, sent to the server as-is (the server's `money` schema accepts a decimal string).
  creditLimit: number | string | null;
  financeChargeRate: number | string | null;
  // number|null once loaded, string mid-edit — same reason as creditLimit above. Unlike
  // creditLimit this is a real int server-side (z.number().int(), not decimalField), so the
  // commit path (below) parses it to a number itself rather than forwarding the typed text.
  requestDaysOverride: number | string | null;
  creditHold: boolean; cod: boolean; taxable: boolean; surchargeOptOut: boolean;
  // number|null once loaded, string mid-edit — the creditLimit precedent above. Overrides
  // BillingConfig.salesTaxRate (P5A §4.4); only ever applied when `taxable` is true.
  salesTaxRate: number | string | null;
  // Suppresses the certification charge for this customer regardless of the part/plant "bill for
  // cert" chain (P5A §4.4) — a blanket opt-out, the surchargeOptOut shape.
  certChargeSuppressed: boolean;
  /** Certification chain (spec §6.1): null = inherit the plant setting; a part can override
   *  either way. The `inheritedCert*` companions are what that null currently resolves to —
   *  computed server-side (customers.ts) so the three-state controls can label their "Inherit"
   *  option without a settings seam of their own. */
  certRequiredDefault: boolean | null; certScopeDefault: CertScopeValue | null;
  inheritedCertRequired: boolean; inheritedCertScope: CertScopeValue;
  defaultPo: string; orderNotes: string; shippingNotes: string; invoiceNotes: string; active: boolean;
  /** #588: the folder this customer's finalized invoice prints are filed in, as the office's
   *  Windows Explorer shows it; "" files nothing. Checked by the server on save. */
  invoiceFolder: string;
};
// `active` on both child types is carried and editable (round 5): the services have always
// supported the flag and their list routes have always accepted includeInactive, but this page
// exposed neither — so a row set inactive through the API vanished from the only screen that
// could have brought it back. Deletion here is soft and `active` is the "keep it for history,
// stop offering it" flag (handoff §5.4), which is a state a shop genuinely wants for an old dock
// or a contact who left.
type Address = {
  id: string; kind: AddressKind; name: string; street: string;
  city: string; state: string; zip: string; isDefault: boolean; active: boolean;
};
type Contact = {
  id: string; name: string; email: string; phone: string;
  getsShippers: boolean; getsInvoices: boolean; getsStatements: boolean; getsCerts: boolean;
  active: boolean;
};
// `active` is carried for the same reason CustomerOption below carries it (R3): an inactive
// terms record assigned to this customer must still appear as an option, labelled rather than
// silently dropped. See the fetch comment on the terms effect below.
type Term = { id: string; name: string; active: boolean };
// Slice of CustomerRow needed for the parent selector — every OTHER non-deleted customer
// (active or not, see R3 below), keyed by id so the current row can be excluded from its own
// option list. `active` is kept so an inactive option can be labelled rather than presented as
// if it were a normal, active customer.
type CustomerOption = { id: string; code: string; name: string; active: boolean };

/** The two row lists of one render: what a handler closes over, and what `rowsNow` holds. */
type RowLists = { addresses: Address[]; contacts: Contact[] };

const emptyAddrDraft = { kind: "SHIP_TO" as AddressKind, name: "", street: "", city: "", state: "", zip: "" };
const emptyContactDraft = { name: "", email: "", phone: "" };

export default function CustomerDetailPage() {
  const { id } = useParams<{ id: string }>();
  // Next reuses this route's component instance across /customers/A -> /customers/B (only the
  // param changes, no remount). Keying the body by id forces a fresh instance per customer, so
  // the draft state below cannot carry one customer's unsaved content onto another customer's id.
  return <CustomerDetail key={id} id={id} />;
}

function CustomerDetail({ id }: { id: string }) {
  const router = useRouter();
  const [c, setC] = useState<Customer | null>(null);
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [terms, setTerms] = useState<Term[]>([]);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [addrDraft, setAddrDraft] = useState(emptyAddrDraft);
  const [contactDraft, setContactDraft] = useState(emptyContactDraft);
  const [showInactiveAddresses, setShowInactiveAddresses] = useState(false);
  const [showInactiveContacts, setShowInactiveContacts] = useState(false);
  // Add-buttons are disabled while their POST is in flight. Without this a double-click — an
  // ordinary way to press a button — submits the same draft twice, and since addresses and
  // contacts have no uniqueness constraint both requests commit, leaving duplicate rows and
  // duplicate audit entries the user then has to clean up by hand.
  //
  // The authoritative guard is the ref, not the state. `disabled` and the button label are
  // rendered output and only take effect once React has re-rendered; the second click of a
  // double-click can arrive before that, running the same handler closure with a stale `false`.
  // A ref updates synchronously on the first click, so the second one always sees it.
  const addingAddressRef = useRef(false);
  const addingContactRef = useRef(false);
  const [addingAddress, setAddingAddress] = useState(false);
  const [addingContact, setAddingContact] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // H4 (Codex round 3 review, owner ruling 2026-08-01, amends spec §11): deleteCustomer's parts
  // refusal used to be a bare count with nothing to click through — §11's "the parts list already
  // names every blocker" premise didn't hold (no true customer filter, inactive parts hidden by
  // default). Same shape as part-fields' `blocked` state (admin/part-fields/page.tsx): populated
  // only from the delete refusal below, cleared on dismiss.
  const [blocked, setBlocked] = useState<{ list: Blocker[] } | null>(null);
  // The card's Open balance: the Receivables section's Net, handed up on each landed read (null
  // before, and after a failed one). The bare setter is what the section takes, so its own
  // `load` keeps one identity across the page's renders.
  const [openBalance, setOpenBalance] = useState<number | null>(null);
  // F4: a failed Terms or parent-options fetch used to report into `error`, the same state
  // `load()` resets to null on every successful customer refresh (below, and again after save()/
  // saveParent()/call() succeed). That refresh runs far more often than these two effects, so the
  // failure was wiped almost immediately while the corresponding options array stayed empty — and
  // the file's own comment on the Terms/parent <select>s explains why an empty options array is
  // dangerous, not just cosmetic: a controlled <select> whose value matches no <option> silently
  // renders "— none —", misrepresenting stored data and risking overwriting a real (if inactive)
  // Terms or parent on the next interaction. `optionsError` is its own state specifically so that
  // no unrelated refresh can clear it out from under the user; it is rendered as its own banner,
  // separate from `error`/`permsError` below, and reported per-source rather than clobbering an
  // earlier failure if both fetches happen to fail.
  const [optionsError, setOptionsError] = useState<string | null>(null);
  // The Addresses and Contacts cards each hold their own line (ruling R1: a section's, a row's and
  // a cell's refusal shows in its section; the banner keeps the customer header's blur-saves and
  // the page's reads). On the banner a refused contact email or Add address was answered above the
  // tabs, away from the row, in a line the page's next read cleared.
  const [addressMessage, setAddressMessage] = useState<string | null>(null);
  const [contactMessage, setContactMessage] = useState<string | null>(null);
  const addOptionsError = useCallback((message: string) => {
    setOptionsError((cur) => (cur ? `${cur} ${message}` : message));
  }, []);
  // Permissions don't change while this page is mounted, so one fetch is enough (usePermissions,
  // src/lib/use-permissions.ts — shared with customers/page.tsx and ReferenceTable.tsx). A
  // failure surfaces through permsError, folded into the same error banner below, instead of
  // leaving every control silently stuck disabled.
  const { permissions: perms, error: permsError } = usePermissions();
  // Every set-of-`c`-from-server routes through `editGuard.applyPayload` so a reload landing
  // mid-typing — most notably save()'s own §5.13 failure-path rollback for a SIBLING field —
  // never resets the customer field the user is actively editing (use-edit-guard.ts; the
  // fix-wave notes-clobber trio, of which CertDetail.tsx and ShipmentDetail.tsx carry the same
  // shape). The address/contact ROW arrays route through the keyed `editGuard.applyRows` (#149): their
  // cells register collection + row id + field via `onFocusCell`, so an arriving server array
  // preserves the one cell under the cursor the same way. The collection scope is load-bearing
  // (Codex MR !154 round 1): applyDetail merges BOTH arrays back-to-back through this one
  // guard, and a focused contact's id is absent from the addresses array by definition — the
  // scope is what stops that absence from releasing (or clobbering) the registration.
  const editGuard = useEditGuard();
  const savedMarks = useSavedMarks();
  // The texts the page's boxes hold over what is stored (ruling 17, PR 7b; src/lib/held-texts.ts):
  // a Customer code, Customer name, Phone, Standing note, Default PO or Invoice folder, or a saved
  // address's or contact's text, that is too long is not sent and not put back. It stays in its
  // box, marked Not saved, in this overlay, and `c`, `addresses` and `contacts` go on holding the
  // stored values, so every reload lands in them whole and the title and the subtitle show what is
  // stored. A held text must never outlive the mark that registers it (held-texts.ts). The eight
  // header boxes and their marks are drawn for as long as the customer is (every tab panel stays
  // mounted), so nothing prunes their entries, while another customer is another mount of this
  // component (`key={id}` above) with a store of its own. A ROW's boxes are drawn only while the
  // list holds the row, so a row's entries go with it: every landing of the lists prunes by the
  // rows that survive (`applyDetail`), a Delete that lands prunes under its row, and the two
  // controls that would make a row leave without deleting it ask first (`showInactiveRows`,
  // `agreedToDiscardRow`).
  const holds = useHeldTexts();
  // Whether this mount is still the page: an ask's answer lands a tick later (`askDiscardNamed`),
  // and the handler that asked proves itself current before it acts (the Loads section's shape).
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // The two lists as the newest render drew them, for a handler to read AFTER an ask's answer and
  // at no other time: a reload may have landed under the question. At the click a handler reads
  // its own closure, which holds the rows of the render that was clicked (`showInactiveRows`,
  // `agreedToDiscardRow`). The effect has no dependency list, so it runs after every render; with
  // one, or without the effect, an agreed Mark inactive would find no row and do nothing. Neither
  // this effect nor `mounted`'s runs in a vitest case, so tests/customer-row-held-boxes.test.ts
  // pins both from this file's source, and the `enter-saves` flow drives both asks in a browser.
  const rowsNow = useRef<RowLists>({ addresses, contacts });
  useEffect(() => { rowsNow.current = { addresses, contacts }; });
  // Every optimistic save registers with this scope and every reload routes through it
  // (save-scope.ts, issues #3/#15): a reload's GET waits out the registered save chains and
  // re-fetches if a save is dispatched mid-fetch, so a §5.13 rollback (or any other reload) can
  // never apply a payload that predates a newer save's optimistic value. The merge above
  // protects only the focused field mid-typing; the scope protects every committed-but-unloaded
  // value, the `addresses`/`contacts` rows included. Its internal latest-gate also orders
  // overlapping reloads (a show-inactive toggle's refetch racing a rollback), which this page —
  // alone among the detail pages — previously had nothing for.
  const saveScope = useSaveScope();
  // #588: "Folder found." beside the Invoice folder box, held as the folder it speaks for: shown when
  // a non-blank save of the box lands, cleared when the box's next save is sent or when a reload
  // stores another folder (another session's save, applyDetail). The ticket, taken as each save is
  // sent, keeps a save answered after a newer one was sent from showing it beside the newer value.
  // It is not DRAWN while the box holds a text marked Not saved (`folderNoticeShows`, below): the
  // notice speaks for the stored folder, and beside a held text it would read as a word about that
  // text. Holding a text never clears it, so Restore shows it again over the same stored folder.
  const [folderFoundFor, setFolderFoundFor] = useState<string | null>(null);
  const folderNotice = useLatest();

  // Ruling 7: each list's Show inactive setting its landed read was made under, so an empty list
  // says `No active addresses.` or `No addresses yet.` only for the read that answered it, and
  // `Loading…` while a tick's read is out; and whether the newest read failed, which says neither.
  const [listsReadFor, setListsReadFor] = useState<ListsShown | null>(null);
  const [listsFailed, setListsFailed] = useState(false);
  const fetchDetail = useCallback(() => {
    const shown: ListsShown = { addresses: showInactiveAddresses, contacts: showInactiveContacts };
    return Promise.all([
      api<Customer>(`/api/customers/${id}`),
      api<Address[]>(`/api/customers/${id}/addresses${shown.addresses ? "?includeInactive=1" : ""}`),
      api<Contact[]>(`/api/customers/${id}/contacts${shown.contacts ? "?includeInactive=1" : ""}`),
    ]).then(([cust, addr, cont]): [Customer, Address[], Contact[], ListsShown] => [cust, addr, cont, shown]);
  }, [id, showInactiveAddresses, showInactiveContacts]);
  const applyDetail = useCallback(([cust, addr, cont, readFor]: [Customer, Address[], Contact[], ListsShown]) => {
    setListsReadFor(readFor);
    setListsFailed(false);
    // applyPayload/applyRows capture the focus session ONCE at dispatch and return a pure
    // updater closed over it (use-edit-guard.ts, the round-3 fixpoint) — React defers the
    // 2nd/3rd updaters here past this whole function, so nothing an updater needs may live in
    // guard state it reads at run time.
    // #227: `salesTaxRate` is stored as a fraction but displayed as percent — convert BEFORE the
    // guard captures/applies, so the edit guard compares like with like (`financeChargeRate` is
    // already a percent number in storage; it passes through untouched).
    const shown: Customer = { ...cust, salesTaxRate: percentFromFraction(cust.salesTaxRate) };
    setC(editGuard.applyPayload(shown));
    setAddresses(editGuard.applyRows("addresses", addr));
    setContacts(editGuard.applyRows("contacts", cont));
    // #588: "Folder found." speaks for the folder it was shown for, so a payload storing another
    // takes it away, whether or not the box is under the cursor.
    setFolderFoundFor((shownFor) => (shownFor === cust.invoiceFolder ? shownFor : null));
    // A row the lists no longer hold takes its held texts with it (ruling 17, PR 7b): its boxes
    // and their marks are about to stop being drawn, and an entry must not outlive its mark. A
    // prune by the rows that survive, never a reset: a row still listed keeps its text through
    // every reload, as do the header's boxes and the other list's rows. `load` and `rollbackLoad`
    // both land here, so no landing of a list can skip it.
    pruneHeldWhere(holds.store, ofSurvivingRows("addresses", addr.map((row) => row.id)));
    pruneHeldWhere(holds.store, ofSurvivingRows("contacts", cont.map((row) => row.id)));
  }, [editGuard, holds.store]);
  const load = useCallback(
    () => saveScope.reload(fetchDetail, (data) => { applyDetail(data); setError(null); })
      .catch((e: unknown) => { setListsFailed(true); throw e; }),
    [saveScope, fetchDetail, applyDetail],
  );
  // The rollback variant skips load()'s setError(null): a rollback reload lands AFTER the
  // failure it rolls back was reported, and must never clear that banner (§5.13).
  const rollbackLoad = useCallback(
    () => saveScope.reload(fetchDetail, applyDetail),
    [saveScope, fetchDetail, applyDetail],
  );
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);
  const canDelete = gate(perms, "customers.delete");
  const canEdit = gate(perms, "customers.edit");
  const receivablesViewGate = gate(perms, "receivables.view");
  // #75: applying a credit memo CREATES an Application, so it takes `receivables.create` —
  // the same gate the route enforces, so the control is disabled-with-a-reason (§5.16)
  // rather than offered and then refused.
  // #211 (owner ruling, 2026-08-25): applying a CREDIT moves value between open items the way a
  // cash application does, so it takes the `apply_payments` named action on top of
  // `receivables.create` — matching POST /api/receivables/credit-applications, the route this
  // gate's controls call. The BatchDetail applyGateRaw shape, whichever-is-actually-the-blocker
  // title (§5.16). The write-off composition below deliberately does NOT build on this gate:
  // its route (POST /api/receivables/write-offs) requires create + write_off and no
  // apply_payments, and the UI gate must match the route it calls (the BatchDetail owner
  // ruling) — over-gating here would disable a control the server would accept.
  const receivablesCreateGate = gate(perms, "receivables.create");
  const applyActionGate = gateDo(perms, "apply_payments");
  const receivablesApplyBlocked = receivablesCreateGate.disabled || applyActionGate.disabled;
  const receivablesApplyGate: Gate = {
    allowed: !receivablesApplyBlocked, disabled: receivablesApplyBlocked,
    title: receivablesCreateGate.disabled ? receivablesCreateGate.title : applyActionGate.title,
  };
  // #77: a standalone write-off needs `receivables.create` AND the `write_off` special action — the
  // exact pair `POST /api/receivables/write-offs` enforces. Combined into ONE gate here (the
  // `BatchDetail` precedent) so the control renders visible-and-disabled naming whichever half is
  // actually blocking; the Receivables create permission and the "write off" special action send an operator to
  // different conversations.
  const writeOffSpecialGate = gateDo(perms, "write_off");
  const writeOffBlocked = receivablesCreateGate.disabled || writeOffSpecialGate.disabled;
  const receivablesWriteOffGate: Gate = {
    allowed: !writeOffBlocked, disabled: writeOffBlocked,
    title: receivablesCreateGate.disabled ? receivablesCreateGate.title : writeOffSpecialGate.title,
  };
  // Voiding a write-off is a delete of the Application row — `receivables.delete`, what
  // `DELETE /api/receivables/applications/[id]` enforces.
  const receivablesVoidGate = gate(perms, "receivables.delete");
  // Terms options are global reference data, not per-customer — fetched once, independent of
  // `load()`. Session-only route (any signed-in user, no admin.view needed): a user holding
  // customers.edit but not admin.view must still see Terms options, and a failure here is
  // reported through `optionsError` (F4) rather than swallowed into a silent empty dropdown that
  // would look exactly like a shop with no terms configured.
  //
  // includeInactive=1 for the same reason the parent selector uses it (R3, below): marking a
  // Terms record inactive hides it from the default reference list but does NOT clear it from
  // the customers already assigned to it, and getCustomer() keeps returning that termsId. A
  // controlled <select> whose value matches no <option> falls back to rendering the blank
  // choice, which would claim no terms are assigned when in fact some are — and the next
  // interaction with the select would write that blank back over real data. Fetching inactive
  // rows too guarantees the assigned record is always present; it is labelled at render time so
  // it isn't mistaken for a normal pick. (Soft-DELETED terms can no longer be assigned at all —
  // assertRefExists in src/server/reference-guards.ts, called from createCustomer/updateCustomer
  // in src/server/customers.ts, rejects them on both create and update — so this list only has
  // to account for the inactive case.)
  useEffect(() => {
    api<Term[]>("/api/picklists/terms?includeInactive=1").then(setTerms)
      .catch((e) => addOptionsError(`Could not load terms: ${(e as Error).message}`));
  }, [addOptionsError]);
  // Parent-selector options: every OTHER non-deleted customer, fetched the same way terms are —
  // once, independent of `load()`, gated on the same customers.view permission that got the
  // user onto this page in the first place, so there's no permission mismatch to worry about
  // (unlike Terms/admin.view above). The current customer excludes itself at render time
  // (F4) rather than here, since `id` never changes for a mounted instance (see the `key={id}`
  // remount comment on CustomerDetailPage) but filtering at the call site keeps this effect
  // identical in shape to the Terms one above.
  //
  // includeInactive=1 (R3): the service permits an inactive customer as a parent and
  // getCustomer() keeps returning that parentId regardless of the parent's active flag. A
  // controlled <select> whose value matches no <option> silently renders as "— none —", which
  // would misrepresent stored data and risk clobbering a real (if inactive) parent on the next
  // interaction with the select. Fetching every non-deleted customer guarantees the assigned
  // parent is always present as an option; inactive ones are labelled at render time so they
  // aren't mistaken for active customers.
  //
  // A failed fetch produces exactly the "— none —" misread described above (the empty options
  // list has no entry matching c.parentId), and saveParent("") on the next interaction would
  // then write parentId: null over a real division link — so, like Terms above, the failure is
  // reported through `optionsError` (F4) rather than swallowed into a silent empty list.
  useEffect(() => {
    api<CustomerOption[]>("/api/customers?includeInactive=1").then(setCustomers)
      .catch((e) => addOptionsError(`Could not load parent options: ${(e as Error).message}`));
  }, [addOptionsError]);

  // Per-key request queue: guards against optimistic saves committing out of order. Without
  // this, two overlapping PUTs for the same field (an ordinary double-click on a checkbox before
  // the first request resolves) race on the network, and if the first happens to land last, the
  // database ends up holding the opposite of what the UI shows — the UI always reflects the LAST
  // optimistic update applied locally, but the database reflects whichever REQUEST happened to
  // be processed last, and those are not guaranteed to be the same request once two are in
  // flight at once. Serializing per key — never starting request N+1 for that key until request
  // N has settled — makes requests complete in the same order they were dispatched, so the last
  // one queued is always the last one to reach the database. A ref (not state) because this is
  // plumbing for in-flight requests, not something that should ever trigger a render.
  const queue = useRef<Map<string, Promise<unknown>>>(new Map());
  function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = queue.current.get(key) ?? Promise.resolve();
    // Chain onto the previous request's SETTLEMENT (success or failure), not its success alone —
    // one field's failed save must not permanently jam every later save to that same field.
    const next = prev.then(fn, fn);
    queue.current.set(key, next.catch(() => {}));
    return next;
  }

  // A keystroke into a guarded detail object types through this pure updater, never an object
  // built from the render's copy, so a server payload landing beside the keystroke is kept (#574).
  function patchDraft(patch: Partial<Customer>) {
    setC((cur) => (cur ? { ...cur, ...patch } : cur));
  }

  // Optimistic: apply the change to local state immediately so a single click always lands
  // visually, then persist it. A controlled checkbox bound only to post-round-trip server state
  // can revert mid-flight and silently swallow a click; updating first avoids that. Every field
  // this touches is bound to `c` as a controlled value (not defaultValue), so when a rejected
  // save rolls back via load() below, the input's displayed text follows the reverted state
  // instead of continuing to show the text that was just rejected (Fix C2).
  //
  // Returns whether the save succeeded (R2). This is the same contract call() already offers
  // its callers (F6): the caller decides what to do next instead of save() deciding for every
  // caller by reloading unconditionally. That matters here because save() already reloads (and
  // sets the error) on its own failure path — a caller that reloads *again* afterward, without
  // checking success, clears an error that was just set (load() resets `error` to null on
  // success). This is the third time that exact "a reload clears the error that was just set"
  // shape has bitten this page (see the History: C2's own fix comment above; toggleContactFlag
  // below is single-shot and never hits it only because nothing downstream of it reloads again,
  // and saveAddressField and saveContactField answer the same boolean for the callers that do
  // read again after them: saveAddressKind, setAddressActive, setContactActive). Returning a
  // boolean here, once, closes the door on every future caller making the same mistake — a caller
  // that wants to reload after success can simply check the return value first, and there is no
  // second reload path left to forget.
  // `display` (#227): a field whose WIRE value differs from its shown text — the percent-typed
  // salesTaxRate sends the fraction — passes the shown text here, or the optimistic set below
  // would flash the wire convention into the input (the PUT echoes {ok:true}, so nothing lands
  // later to correct it).
  async function save(body: Partial<Customer>, display?: Partial<Customer>): Promise<boolean> {
    setC((cur) => (cur ? { ...cur, ...body, ...display } : cur));
    const key = Object.keys(body).sort().join(",");
    const settled = serial(key, async () => {
      try {
        await api(`/api/customers/${id}`, { method: "PUT", body: JSON.stringify(body) });
        setError(null);
        // The one Saved mark (R7): each field this save carried reads Saved while its box shows it,
        // the shown text where it differs from the wire's (a Sales tax percent sent as its fraction).
        for (const field of Object.keys(body) as (keyof Customer)[]) {
          const shown = display && field in display ? display[field] : body[field];
          savedMarks.mark(field, String(shown ?? ""), { decimal: CUSTOMER_DECIMAL_FIELDS.has(field) });
        }
        // #220: the header PUT is `auditedUpdate("customer", …)` and this page mounts the
        // customer's own <HistoryPanel> — but only `call()` (the address/contact children) was
        // wired, so a credit-hold flip, the most consequential header edit, never appeared in
        // the panel directly below it until an unrelated child action or a remount. The parts
        // structural twin fires it here; the #158 census could not see the gap, being per-FILE
        // and this file already invalidating elsewhere. Success path, the #124/!131 ordering.
        invalidateHistory();
        return true;
      } catch (e) {
        // §5.13 rollback, detached: report first, then fire rollbackLoad() WITHOUT awaiting it
        // — awaiting from inside this queued fn deadlocks, since the reload waits for every
        // registered save chain (this one included) to settle before its GET dispatches. The
        // no-clear apply means the reload can never wipe this banner however late it lands, and
        // the settle-defer means its payload postdates every save queued behind this one (#3).
        setError((e as Error).message);
        void rollbackLoad().catch(() => {});
        return false;
      }
    });
    // Registered at save call time, beside the optimistic set above: reloads defer to this
    // save's whole chain and re-fetch if it was dispatched mid-fetch (save-scope.ts).
    saveScope.begin(settled);
    return settled;
  }
  // Parent selection needs one extra step beyond a plain save(): the header's "Division of X"
  // text and this row's own option list are both derived from OTHER customers' data, which a
  // bare PUT {parentId} response can't refresh (the PUT only echoes {ok:true}). Reloading is
  // only correct once save() has actually succeeded (R2) — save() already reloads and sets the
  // error itself on failure, so reloading again unconditionally would clear that error before
  // the user ever saw why their selection was rejected (self-parent, cycle, deleted parent; the
  // field-anchored 400 the service already raises, with no client-side re-implementation of
  // those checks needed here).
  async function saveParent(parentId: string) {
    if (await save({ parentId: parentId || null })) await load().catch(() => {});
  }
  // call() never optimistically mutates local state before the request (unlike save() and
  // toggleContactFlag() below), so its catch has nothing to roll back. It reports the write through
  // `report`, the setter of the card it serves (Addresses or Contacts), which no read clears; only
  // the page's own read after a landed write reports on the banner. Returns whether the mutation landed, so a
  // caller that holds a draft (add address/add contact, F6) can decide whether it's safe to
  // clear it — clearing unconditionally would wipe a form the user still needs to correct. A write
  // whose 2xx answer could not be read (`UnreadableAnswerError`, #547) committed, so it counts as
  // landed (the owner's answer of 2026-10-18, after the whole-branch review, as the spreadsheet
  // import's does): it takes the success path below, telling History and reading the page again,
  // and returns true, so an Add clears its form. Its sentence, the error's own message, goes up
  // AFTER that read, in the card. It goes up whether or not the read landed: the owner's answer
  // names that sentence alone, and it already asks for a reload (Back up now's shape). Every other
  // failure shows its message and returns false, telling and reading nothing.
  //
  // For an answer that landed, the mutation and the refresh are reported separately (round 6; a
  // lost answer shows only its write sentence, above). They used to share one try,
  // so a GET failing inside load() — a dropped connection a moment after the POST committed —
  // came back as `false` with an error banner, which kept the draft on screen and invited the
  // user to submit it again. The row was already there, so the retry created a duplicate. What
  // the user needs to be told in that case is that the save worked and the screen is stale, not
  // that the save failed.
  // In-flight guard for the row action links (delete, make default), keyed by path+method. The
  // server is now atomic about a repeated delete (auditedSoftDelete claims the row conditionally
  // and the loser gets a 404), so this is not what makes the data correct — it is what stops an
  // ordinary double-click turning into a pointless error banner about a row the user did in fact
  // just delete. A ref, not state, for the same reason the add-buttons use one: the second click
  // can arrive before React re-renders.
  const inFlight = useRef<Set<string>>(new Set());

  async function call(path: string, init: RequestInit, report: (message: string | null) => void): Promise<boolean> {
    const key = `${init.method ?? "GET"} ${path}`;
    if (inFlight.current.has(key)) return false;
    inFlight.current.add(key);
    // #547: the error when the 2xx answer could not be read. The write committed, so it takes the
    // success path below (the docblock above).
    let lost: UnreadableAnswerError | null = null;
    try {
      await api(path, init);
    } catch (e) {
      if (!(e instanceof UnreadableAnswerError)) {
        report((e as Error).message);
        inFlight.current.delete(key);
        return false;
      }
      lost = e;
    }
    // #14 item 1, extended by #153: every caller of `call()` writes a `customerAddress` or
    // `customerContact` row, both registered children of this page's panel, so each one moves a
    // history the panel is displaying. Wired HERE rather than at the five call sites because
    // this is the single success path they share (an answer that could not be read takes it too,
    // #547); on success, before the follow-up load.
    invalidateHistory();
    report(null);
    try {
      await load();
    } catch (e) {
      // The page's own read, so the banner's: the write landed and the card has nothing to refuse.
      if (!lost) setError(`Saved, but the page could not be refreshed — reload to see the current data. (${(e as Error).message})`);
    }
    // After the read, whether or not it landed (#547), in the card the write belongs to.
    if (lost) report(lost.message);
    inFlight.current.delete(key);
    return true;
  }

  // The Add address and Add contact rows. Each row's boxes are read before a request (ruling 17;
  // `customer-boxes.ts`): every refused box is a line of its own in the row's card, in the row's
  // order, nothing is sent, the button does not go busy and the row keeps what was typed.
  // F6: the draft is cleared only once the POST has actually succeeded (a 2xx whose answer could
  // not be read included, #547): call() reports success or failure, so a failed save leaves
  // everything the user typed in place to correct and resubmit, instead of wiping the form out
  // from under them before the response even comes back.
  async function addAddress() {
    if (addingAddressRef.current) return;
    const refused = addAddressRefusal(addrDraft);
    if (refused) { setAddressMessage(refused); return; }
    addingAddressRef.current = true;
    setAddingAddress(true);
    try {
      const before = rowsNow.current.addresses.map((a) => a.id);
      if (await call(`/api/customers/${id}/addresses`,
        { method: "POST", body: JSON.stringify(addrDraft) }, setAddressMessage)) {
        setAddrDraft(emptyAddrDraft);
        // Ruling 3: the cursor goes to the new address's first box, the one row the list did not
        // hold before the add (`call` answers no id).
        focusAddedRowOnceKnown(() => newRowKey(before, rowsNow.current.addresses.map((a) => a.id)));
      }
    } finally {
      addingAddressRef.current = false;
      setAddingAddress(false);
    }
  }
  async function addContact() {
    if (addingContactRef.current) return;
    const refused = addContactRefusal(contactDraft);
    if (refused) { setContactMessage(refused); return; }
    addingContactRef.current = true;
    setAddingContact(true);
    try {
      const before = rowsNow.current.contacts.map((c) => c.id);
      if (await call(`/api/customers/${id}/contacts`,
        { method: "POST", body: JSON.stringify(contactDraft) }, setContactMessage)) {
        setContactDraft(emptyContactDraft);
        // Ruling 3: the cursor goes to the new contact's first box (as Add address does).
        focusAddedRowOnceKnown(() => newRowKey(before, rowsNow.current.contacts.map((c) => c.id)));
      }
    } finally {
      addingContactRef.current = false;
      setAddingContact(false);
    }
  }

  // Blur-save guard (round 5/6). Every text field on this page saved unconditionally on blur, so
  // simply tabbing through the form sent a PUT per field and wrote an audit entry whose before
  // and after are identical — filling the history spec §9 promises with events that assert a
  // change nobody made. The snapshot-on-focus guard now lives in `editGuard` (use-edit-guard.ts,
  // the fix-wave notes-clobber trio — CertDetail.tsx and ShipmentDetail.tsx carry the same shape):
  // customer-bound fields register WHICH property is under the cursor (`noteFocusC`), so `load()`'s
  // merge above can preserve an in-flight edit when a failed sibling save's rollback (or any other
  // reload) lands mid-typing. Address/contact cells register WHICH COLLECTION, ROW (by id), and
  // field (`heldCell` → the keyed variant, #149) — they used to carry only the
  // plain no-op guard (`onFocusField(null)`), which left applyDetail's whole-array `setAddresses`/
  // `setContacts` free to reset the cell under the cursor whenever a reload landed mid-typing.
  // The collection names there must match applyDetail's mergeRows calls above — the scope is
  // what keeps the addresses merge from touching a contact cell's registration and vice versa.
  const noteFocusC = (key: keyof Customer & string) => editGuard.onFocusField(key);
  // `trim` mirrors the server's own zod .trim() on that specific field (customer code and name,
  // contact name). Applying it here as well keeps the input showing what was actually stored:
  // otherwise the server saved "Acme" while the box went on displaying " Acme " indefinitely,
  // since a successful save neither returns nor reloads the normalized row. Trimming also feeds
  // the no-op comparison, so adding and removing a trailing space is correctly seen as no change.
  function onBlurSave(
    e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>,
    opts: { trim?: boolean },
    commit: (value: string, atFocus: string) => void | false | string,
  ) {
    editGuard.onBlurSave(e, commit, opts);
  }
  // Enter commits a single-line box as its blur does, the cursor kept in it (owner ruling R7): the
  // same options and commit, through the guard, whose fresh session makes the blur after it send
  // nothing. A commit that puts a refused figure back answers `false`.
  function onEnterSave(
    e: React.KeyboardEvent<HTMLInputElement>,
    opts: { trim?: boolean },
    commit: (value: string, atFocus: string) => void | false | string,
  ) {
    editGuard.onEnterCommit(e, commit, opts);
  }
  // Customer code's and Customer name's blur commits (ruling 17, rows T-62 and T-64). A blank,
  // spaces alone included (the guard hands the text trimmed, as the schema trims it), is refused
  // BEFORE a request, in the box's own sentence (`customer-boxes.ts`): the banner says it, the box
  // goes back to what it held on entry (`atFocus`, the Credit limit's shape below) and nothing is
  // sent. Any other text is save()'s. A text past the box's limit never reaches these two: the
  // hold keeps it in its box before either is called (`headerHold`, below).
  function commitCustomerCode(v: string, atFocus: string) {
    const refused = customerHeaderRefusal("code", v);
    if (refused) {
      setC((cur) => (cur ? { ...cur, code: atFocus } : cur));
      setError(refused);
      return false; // the box is back on a value it was given (the guard's Enter contract)
    }
    void save({ code: v });
  }
  function commitCustomerName(v: string, atFocus: string) {
    const refused = customerHeaderRefusal("name", v);
    if (refused) {
      setC((cur) => (cur ? { ...cur, name: atFocus } : cur));
      setError(refused);
      return false; // the box is back on a value it was given (the guard's Enter contract)
    }
    void save({ name: v });
  }
  // Credit limit's blur commit. A blank clears the limit (null); anything else is read by the box's
  // own rule (`CREDIT_LIMIT`, the server's `creditLimitField`) BEFORE a request. A refused figure is
  // named and put back to what the box held on entry — `atFocus`, the guard's own snapshot, the
  // `requestDaysOverride` rollback's shape — and nothing is sent. An empty `atFocus` goes back as
  // "": that is how the box held a null limit. The one box on this page that rewrites its text.
  function commitCreditLimit(v: string, atFocus: string) {
    // A blank clears the limit, and the box shows "" (the text the guard's Enter learns).
    if (v.trim() === "") { void save({ creditLimit: null }); return ""; }
    const refused = decimalRefusal(CREDIT_LIMIT.label, v, CREDIT_LIMIT.box);
    if (refused) {
      setC((cur) => (cur ? { ...cur, creditLimit: atFocus } : cur));
      setError(refused);
      return false; // the box is back on a value it was given (the guard's Enter contract)
    }
    void save({ creditLimit: v });
  }
  // Finance charge's and Sales tax rate's blur commits: the Credit limit's shape. A blank saves null
  // (Sales tax: the plant rate applies); anything else is read by the box's own rule (`rate-boxes.ts`)
  // BEFORE a request, and a refused figure is named and put back to what the box held on entry. An
  // accepted Sales tax percent is still sent as its fraction, with the typed text shown.
  function commitFinanceCharge(v: string, atFocus: string) {
    if (v.trim() === "") { void save({ financeChargeRate: null }); return ""; }
    const refused = decimalRefusal(FINANCE_CHARGE.label, v, FINANCE_CHARGE.box);
    if (refused) {
      setC((cur) => (cur ? { ...cur, financeChargeRate: atFocus } : cur));
      setError(refused);
      return false; // the box is back on a value it was given (the guard's Enter contract)
    }
    void save({ financeChargeRate: v });
  }
  function commitSalesTaxRate(v: string, atFocus: string) {
    if (v.trim() === "") { void save({ salesTaxRate: null }, { salesTaxRate: null }); return ""; }
    const refused = decimalRefusal(SALES_TAX_RATE.label, v, SALES_TAX_RATE.box);
    if (refused) {
      setC((cur) => (cur ? { ...cur, salesTaxRate: atFocus } : cur));
      setError(refused);
      return false; // the box is back on a value it was given (the guard's Enter contract)
    }
    void save({ salesTaxRate: fractionFromPercent(v) }, { salesTaxRate: v });
  }
  // Invoice folder's blur commit (#588). The box sends what the server stores, the pasted text
  // normalised (`normalizeInvoiceFolder`, which the server applies again). The guard compares the
  // raw text, so a re-paste of the same folder with quotes or a trailing "\" reaches here: when it
  // normalises to what the box held on entry, the box takes the normalised text and nothing is
  // sent (a save would write an identical History entry, after waiting on the share's check for a
  // folder that is not blank). A paste past the box's limit once normalised never reaches here: the
  // hold keeps it in its box (`headerHold`, below). Otherwise
  // the notice clears as the save is sent and shows once it lands, for a non-blank folder (a blank
  // files nothing and is not checked), unless a newer save of the box was sent meanwhile. A refusal
  // is save()'s own: the red banner, and the box reloads to the stored folder.
  // Request days override's blur commit (owner ruling 19, 2026-10-22, G5-4): read by the
  // whole-number rule BEFORE a request, so `1e2` is refused where `Number()` took it as 100 and a
  // 4000 is refused here, in the owner's sentence, instead of as the server's zod path. A refused
  // box is named, nothing is sent, and the box goes back to what it held at focus (`atFocus`, the
  // guard's own snapshot). A blank clears the override, falling back to the plant default (spec
  // §7.1's chain — orders.ts).
  function commitRequestDaysOverride(v: string, atFocus: string) {
    if (v.trim() === "") { void save({ requestDaysOverride: null }); return ""; }
    const refused = wholeNumberRefusal(v, REQUEST_DAYS_OVERRIDE);
    if (refused) {
      setC((cur) => (cur ? { ...cur, requestDaysOverride: atFocus } : cur));
      setError(refused);
      return false; // the box is back on a value it was given (the guard's Enter contract)
    }
    const reading = readWholeNumber(v, REQUEST_DAYS_OVERRIDE);
    if (!reading.ok) return;
    void save({ requestDaysOverride: reading.value });
    return String(reading.value); // the box shows the number ("2" for "002")
  }
  function commitInvoiceFolder(v: string, atFocus: string) {
    const n = normalizeInvoiceFolder(v);
    if (n === normalizeInvoiceFolder(atFocus)) {
      patchDraft({ invoiceFolder: n });
      return;
    }
    const ticket = folderNotice.next();
    setFolderFoundFor(null);
    void save({ invoiceFolder: n }).then((saved) => {
      if (saved && n !== "" && folderNotice.isCurrent(ticket)) setFolderFoundFor(n);
    });
    return n; // the box shows the folder as normalised
  }
  // The eight header texts commit through the hold (ruling 17, PR 7b, rows T-63 and T-65 to T-71;
  // src/lib/held-boxes.ts says how a held box sits over the guard; the order hub's `headerHold` is
  // the same wiring). A text that fits goes to the commit the box always had, unedited
  // (`commitHeaderText`), so every refusal of such a text is that commit's or save()'s own: the
  // banner, and save()'s rollback read. A text past its box's limit is refused here, before
  // anything is sent: it is kept in `holds`, `c` is written back to the stored value through
  // `patchDraft`, and the box reads Not saved with its sentence under it until the text is
  // shortened and saved, typed back to the stored value, or restored. Each limit is the box's
  // (`CUSTOMER_HEADER_TEXTS`, which the server's schema reads), measured as that schema measures
  // what this page sends: trimmed for Customer code, Customer name and Phone, normalised for the
  // Invoice folder (`commitInvoiceFolder` sends it normalised), as typed for the rest.
  //
  // The page's own check answers ahead of the hold (`pageRefuses`): a blank Customer code or
  // Customer name is `commitCustomerCode`'s or `commitCustomerName`'s to refuse and put back. For
  // these two boxes that states the order and changes no outcome, since a blank is never too long:
  // what sends a blank to its commit is `commitHeaderText`.
  //
  // `headerHold` is the two commits, a blur and Enter, and is asked for by each as it runs, never
  // built in the render: what it closes over, the customer as this render holds it and this
  // render's commits, is what a handler of this render should see. `noteFocus` is the one piece a
  // render builds (`onFocus={noteFocus("code")}`), from the half of the same wiring that reaches no
  // save. Typing (`typeHeld`) and Restore (`restoreHeld`) are handed the store alone: neither can
  // send. The header's other boxes (the three figures and Request days override) are not texts
  // with a limit: they keep `noteFocusC`, `onBlurSave` and `onEnterSave` above, as the row cells do.
  function commitHeaderText(key: CustomerHeaderText, text: string, atFocus: string): void | false | string {
    if (key === "code") return commitCustomerCode(text, atFocus);
    if (key === "name") return commitCustomerName(text, atFocus);
    if (key === "invoiceFolder") return commitInvoiceFolder(text, atFocus);
    void save({ [key]: text });
  }
  const heldHeader = {
    store: holds.store,
    stored: (key: CustomerHeaderText) => c?.[key] ?? "",
    focus: (key: CustomerHeaderText) => editGuard.onFocusField(key),
  };
  const headerHold = () => heldBoxes<CustomerHeaderText>({
    ...heldHeader,
    guard: editGuard,
    box: (key) => CUSTOMER_HEADER_TEXTS[key].box,
    putBack: (key, stored) => patchDraft({ [key]: stored }),
    save: commitHeaderText,
    normalize: (key) => (key === "invoiceFolder" ? normalizeInvoiceFolder : undefined),
    pageRefuses: (key, text) => (key === "code" || key === "name") && customerHeaderRefusal(key, text) !== null,
  });
  const noteFocus = heldFocus<CustomerHeaderText>(heldHeader);
  function onBlurHeld(e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>, key: CustomerHeaderText) {
    headerHold().onBlur(e, key);
  }
  // Enter commits a single-line box as its blur does, the cursor kept in it (owner ruling R7). An
  // Enter the hold refuses keeps the cursor in the box too, over the held text.
  function onEnterHeld(e: React.KeyboardEvent<HTMLInputElement>, key: CustomerHeaderText) {
    headerHold().onEnter(e, key);
  }
  // Deliberately not routed through call(): call() reloads on success, and this record no longer
  // exists on success — the reload would 404 and replace the list we're navigating to with an
  // error. The failure path matters just as much as the success one here, because deleteCustomer
  // legitimately refuses in cases the user can act on (a customer that still has child
  // customers), and that 400 has to stay on screen instead of being swallowed by a navigation.
  // A reason, asked through the modal rather than a confirm, because spec §9 requires a reason on a destructive action,
  // and this is one on three counts: the addresses and contacts go with it, the code becomes
  // reusable by an unrelated future customer, and the row is invisible to every list afterwards.
  // The reason is what lets whoever reads the history later tell a typo cleanup from a real
  // removal. The server requires it too (deleteCustomer), so an empty one is rejected there as
  // well — this check only spares the user a round trip.
  async function removeCustomer() {
    if (!c) return;
    // The modal (ruling 5) holds a blank reason open with the sentence below; Cancel answers null.
    const reason = await askReason({
      question: `Delete customer "${c.code} — ${c.name}"?\n\n` +
        `Its addresses and contacts are deleted with it. The code can be reused later, ` +
        `which starts a fresh customer rather than restoring this one.`,
      verb: "deleting", blankRefusal: "A reason is required to delete a customer.",
    });
    if (reason === null) return; // cancelled
    // The modal holds a blank reason open with `blankRefusal` and never resolves one; this branch
    // stands as the caller's own check, as the other record pages keep theirs.
    if (!reason.trim()) {
      setError("A reason is required to delete a customer.");
      return;
    }
    try {
      await api(`/api/customers/${id}`, { method: "DELETE", body: JSON.stringify({ reason }) });
    } catch (e) {
      // #547 (owner ruling 2026-10-18): a 2xx proves the delete committed, and its answer holds
      // only `{ ok: true }`, so an answer that could not be read falls through to the navigation
      // below. Every other failure is shown here and stops.
      if (!(e instanceof UnreadableAnswerError)) {
        // H4: a refusal naming live parts is not a dead end (part-fields/page.tsx's blocked-delete
        // handler precedent) — fetch the list this message's count refers to and make it
        // exportable, rather than leaving the admin with only a number. Matched on "still has" plus
        // "part(s)", "live order(s)" (Task 15's own direct-orders guard, customers.ts), "live
        // quote(s)" (Task 7's quotes guard) or "live payment(s)" (#84's cash guard) so the unrelated
        // "still has child customers" refusal (no blockers route exists for that one) still falls
        // straight through to the plain error banner below. The blockers route itself always returns
        // the UNION of live parts, orders, quotes and payments (route comment,
        // src/app/api/customers/[id]/blockers/route.ts), so whichever guard fired first, the panel
        // still shows everything blocking the delete — never just the category that happened to throw.
        //
        // ⚠️ THIS LIST MUST GROW WITH THE SERVICE'S GUARDS. It is a message-text match, so a new guard
        // whose wording is not added here degrades silently to a bare error banner with no blocker
        // list and no export — a refusal with no route out, which is precisely the dead end §5.14
        // exists to prevent. #84 added the fourth guard and this line with it.
        const message = (e as Error).message;
        if (e instanceof ApiError && e.status === 400 && message.includes("still has")
          && (message.includes("part(s)") || message.includes("live order(s)")
            || message.includes("live quote(s)") || message.includes("live payment(s)"))) {
          try {
            const list = await api<Blocker[]>(`/api/customers/${id}/blockers`);
            if (list.length) { setBlocked({ list }); setError(null); return; }
          } catch (listErr) {
            setError(`${message} — the list of what's using it could not be loaded ` +
              `(${(listErr as Error).message}). Try again.`);
            return;
          }
        }
        setError(message);
        return;
      }
    }
    router.push("/customers");
  }
  async function toggleContactFlag(ct: Contact, key: (typeof CONTACT_FLAGS)[number]["key"], value: boolean) {
    setContacts((cur) => cur.map((row) => (row.id === ct.id ? { ...row, [key]: value } : row)));
    const settled = serial(`contact:${ct.id}:${key}`, async () => {
      try {
        await api(`/api/customers/${id}/contacts/${ct.id}`, { method: "PUT", body: JSON.stringify({ [key]: value }) });
        invalidateHistory(); // #14 item 1 — success path, before the rollback/refresh branches
        setContactMessage(null);
      } catch (e) {
        // Detached no-clear rollback, the save() shape above (§5.13; #15's cross-key clobber —
        // this GET must not revert a sibling row's in-flight optimistic toggle).
        setContactMessage((e as Error).message);
        void rollbackLoad().catch(() => {});
      }
    });
    saveScope.begin(settled);
    await settled;
  }
  // Same optimistic-then-persist shape as save()/toggleContactFlag(), scoped to one address or
  // contact row rather than the customer itself — this is what gives existing address/contact
  // rows a way to correct a scalar field (A1/A3) without a modal: type into the cell, blur it.
  // Reports success for the same reason save() does (R2): a caller that needs to refresh
  // server-derived state afterwards must be able to tell success from failure, because the
  // failure path here already reloads and sets the error — reloading again unconditionally
  // would clear that error before the user saw it.
  async function saveAddressField(a: Address, patch: Partial<Address>): Promise<boolean> {
    setAddresses((cur) => cur.map((row) => (row.id === a.id ? { ...row, ...patch } : row)));
    const key = `address:${a.id}:${Object.keys(patch).sort().join(",")}`;
    const settled = serial(key, async () => {
      try {
        await api(`/api/customers/${id}/addresses/${a.id}`, { method: "PUT", body: JSON.stringify(patch) });
        invalidateHistory(); // #14 item 1
        setAddressMessage(null);
        for (const [field, value] of Object.entries(patch)) savedMarks.mark(`address:${a.id}:${field}`, String(value ?? ""));
        return true;
      } catch (e) {
        // Detached no-clear rollback, the save() shape above (§5.13).
        setAddressMessage((e as Error).message);
        void rollbackLoad().catch(() => {});
        return false;
      }
    });
    saveScope.begin(settled);
    return settled;
  }
  // Changing an address's KIND needs the extra reload a scalar edit doesn't (same shape as
  // saveParent above): the server re-normalizes the default flag across both the kind being
  // joined and the kind being vacated, and listAddresses orders rows by kind — neither of which
  // the optimistic local patch can predict. Without the reload the badges and row order would
  // keep describing the old arrangement until something else refreshed the page.
  async function saveAddressKind(a: Address, kind: AddressKind) {
    if (await saveAddressField(a, { kind })) await load().catch(() => {});
  }
  // Answers whether the write landed, as `saveAddressField` does and for its reason (R2): the one
  // caller that reads the page again afterwards (`setContactActive`) must not do so over a save
  // that failed, whose own rollback read and message are already on their way.
  async function saveContactField(ct: Contact, patch: Partial<Contact>): Promise<boolean> {
    setContacts((cur) => cur.map((row) => (row.id === ct.id ? { ...row, ...patch } : row)));
    const key = `contact:${ct.id}:${Object.keys(patch).sort().join(",")}`;
    const settled = serial(key, async () => {
      try {
        await api(`/api/customers/${id}/contacts/${ct.id}`, { method: "PUT", body: JSON.stringify(patch) });
        invalidateHistory(); // #14 item 1
        setContactMessage(null);
        for (const [field, value] of Object.entries(patch)) savedMarks.mark(`contact:${ct.id}:${field}`, String(value ?? ""));
        return true;
      } catch (e) {
        // Detached no-clear rollback, the save() shape above (§5.13).
        setContactMessage((e as Error).message);
        void rollbackLoad().catch(() => {});
        return false;
      }
    });
    saveScope.begin(settled);
    return settled;
  }
  // A saved contact's Name and Email blur commits (ruling 17, rows T-82 and T-84). A blank Name
  // (spaces alone included) and an Email that is not an address are refused BEFORE a request, in
  // the row's sentence (`customer-boxes.ts`), in the Contacts card: the box goes back to what it
  // held on entry and nothing is sent. The sentence leads with the contact's name as the table
  // lists it. For the Name box that is `atFocus`: `ct` is the render's copy, whose name is the
  // refused text by now. A blank Email still saves (it clears the address). A text past either
  // box's limit that these two do not refuse never reaches them: the hold keeps it in its box
  // (`cellHold`, below). An Email that is too long AND not an address is refused here, as any
  // other text that is not one (the owner's answer 3 of 2026-11-29).
  function commitContactName(ct: Contact, name: string, atFocus: string) {
    const refused = savedContactNameRefusal(name, atFocus);
    if (refused) {
      setContacts((cur) => cur.map((row) => (row.id === ct.id ? { ...row, name: atFocus } : row)));
      setContactMessage(refused);
      return false; // the box is back on a value it was given (the guard's Enter contract)
    }
    void saveContactField(ct, { name });
  }
  function commitContactEmail(ct: Contact, email: string, atFocus: string) {
    const refused = savedContactEmailRefusal(email, ct.name);
    if (refused) {
      setContacts((cur) => cur.map((row) => (row.id === ct.id ? { ...row, email: atFocus } : row)));
      setContactMessage(refused);
      return false; // the box is back on a value it was given (the guard's Enter contract)
    }
    void saveContactField(ct, { email });
  }

  // The saved address and contact rows' text cells commit through the hold (ruling 17, PR 7b, rows
  // T-72 to T-76, T-83, T-85 and T-86; `headerHold` above is the same wiring over the customer's
  // own boxes, and src/lib/held-boxes.ts says how a held box sits over the guard). A text that fits
  // goes to the commit the cell always had, unedited (`saveAddressField`; for a contact
  // `commitContactName`, `commitContactEmail` or `saveContactField`), so every refusal of such a
  // text is that commit's own, in the row's card. A text past its box's limit is refused here,
  // before anything is sent: it is kept in `holds` under the cell's key, the row is written back
  // to the stored value, and the cell reads Not saved with its sentence under it until the text is
  // shortened and saved, typed back to the stored value, or restored.
  //
  // A cell is its list, its row as this render holds it and its field, with what follows from
  // them: its key (list, row id and field, so a row that moves keeps its text), its box (the limit
  // its schema reads, `trim` where that schema trims: a contact's Name alone) and the row's value
  // for it. The JSX builds one per attribute (`addressCell(a, "street")`), so it holds nothing
  // that reaches a save: the cell's two writes are `putBackCell` and `commitCell`, which only a
  // handler calls.
  //
  // The page's own checks answer AHEAD of the hold (`cellRefused`; PR 6, and the owner's answer 3):
  // a contact's Name left blank, and a contact's Email that is not an address, go to their commit
  // whatever their length, which says its sentence in the Contacts card and puts the box back. For
  // the Name that states the order and changes no outcome, since a blank is never too long; for
  // the Email it decides one: a text that is too long and not an address is refused as not an
  // address and is not kept.
  type RowCell = { key: string; box: TextBox; stored: string } & (
    | { list: "addresses"; row: Address; field: AddressText }
    | { list: "contacts"; row: Contact; field: ContactText });
  const addressCell = (a: Address, field: AddressText): RowCell =>
    ({ list: "addresses", row: a, field, key: heldKey("addresses", a.id, field), box: ADDRESS_TEXTS[field], stored: a[field] });
  const contactCell = (ct: Contact, field: ContactText): RowCell =>
    ({ list: "contacts", row: ct, field, key: heldKey("contacts", ct.id, field), box: CONTACT_TEXTS[field], stored: ct[field] });
  /** Writes the row's field back to the stored value: called on a cell's FIRST refusal only. */
  function putBackCell(cell: RowCell, stored: string) {
    const rowId = cell.row.id;
    const patch = { [cell.field]: stored };
    if (cell.list === "addresses") setAddresses((cur) => cur.map((row) => (row.id === rowId ? { ...row, ...patch } : row)));
    else setContacts((cur) => cur.map((row) => (row.id === rowId ? { ...row, ...patch } : row)));
  }
  /** The commit each cell always had, unedited. */
  function commitCell(cell: RowCell, text: string, atFocus: string): void | false | string {
    if (cell.list === "addresses") { void saveAddressField(cell.row, { [cell.field]: text }); return; }
    if (cell.field === "name") return commitContactName(cell.row, text, atFocus);
    if (cell.field === "email") return commitContactEmail(cell.row, text, atFocus);
    void saveContactField(cell.row, { phone: text });
  }
  /** Whether the page's own check refuses this text, and so answers ahead of the hold. */
  function cellRefused(cell: RowCell, text: string): boolean {
    if (cell.list !== "contacts") return false;
    if (cell.field === "name") return savedContactNameRefusal(text, cell.row.name) !== null;
    return cell.field === "email" && savedContactEmailRefusal(text, cell.row.name) !== null;
  }
  // As `heldHeader` and `headerHold`: `heldCell` is the half that reaches no save, which a render
  // builds `noteFocusCell` from; `cellHold` is the two commits, asked for by each handler as it
  // runs, over the cell its render built.
  const heldCell = (cell: RowCell) => ({
    store: holds.store,
    stored: () => cell.stored,
    focus: () => editGuard.onFocusCell(cell.list, cell.row.id, cell.field),
  });
  const cellHold = (cell: RowCell) => heldBoxes<string>({
    ...heldCell(cell),
    guard: editGuard,
    box: () => cell.box,
    putBack: (_key, stored) => putBackCell(cell, stored),
    save: (_key, text, atFocus) => commitCell(cell, text, atFocus),
    pageRefuses: (_key, text) => cellRefused(cell, text),
  });
  const noteFocusCell = (cell: RowCell) => heldFocus<string>(heldCell(cell))(cell.key);
  function onBlurCell(e: React.FocusEvent<HTMLInputElement>, cell: RowCell) {
    cellHold(cell).onBlur(e, cell.key);
  }
  function onEnterCell(e: React.KeyboardEvent<HTMLInputElement>, cell: RowCell) {
    cellHold(cell).onEnter(e, cell.key);
  }

  // A row that holds a text and would leave the list WITHOUT being deleted is asked about first
  // (the owner's answer 4 of 2026-11-29). Two controls do that: unticking Show inactive while an
  // inactive row of that list holds a text, and unticking a row's Active box while its list hides
  // inactive rows and that row holds a text. Each question names only the boxes it would discard
  // (`askDiscardNamed`), never a header box or a row that stays. It is decided at the click from
  // the hold's own store, never from the unsaved registry, which hears of a held box an effect
  // later, over the rows of the render that was clicked: the handler's own `addresses` and
  // `contacts`, never `rowsNow`, which an effect brings up to date a moment after a render. After
  // the answer the handler proves the page is still its own, reads the store again and the rows as
  // the newest render drew them (`rowsNow`), and drops those entries at once, before the list
  // changes or anything is sent: if the request is then refused the text stays discarded, as the
  // operator agreed. Cancel does
  // nothing, and the box stays ticked as it was (both boxes are controlled by state it did not
  // change). Nothing else asks: ticking Show inactive, ticking a row Active, and unticking a row
  // that holds no text, or whose list shows inactive rows, run as they always did, with no tick
  // of delay (neither function awaits before its write unless it asks).
  const drawnRows = (rows: RowLists, list: CustomerRowList): (DrawnRow & { active: boolean })[] => (list === "addresses"
    ? rows.addresses.map((row, index) => ({ id: row.id, place: addressPlace(index), active: row.active }))
    : rows.contacts.map((row) => ({ id: row.id, place: row.name, active: row.active })));
  const heldInInactiveRows = (rows: RowLists, list: CustomerRowList) =>
    heldRowBoxes(holds.store.get(), list, drawnRows(rows, list).filter((row) => !row.active));
  async function showInactiveRows(list: CustomerRowList, show: boolean) {
    const setShow = list === "addresses" ? setShowInactiveAddresses : setShowInactiveContacts;
    const asked = show ? [] : heldInInactiveRows({ addresses, contacts }, list);
    if (asked.length > 0) {
      if (!(await askDiscardNamed({ labels: asked.map((box) => box.label), action: HIDE_INACTIVE_QUESTION[list] }))) return;
      if (!mounted.current) return;
      const going = new Set(heldInInactiveRows(rowsNow.current, list).map((box) => box.key));
      pruneHeldWhere(holds.store, (key) => !going.has(key));
    }
    setShow(show);
  }
  /** Asks before row `rowId`, which holds a text, is marked inactive in a list that hides inactive
   *  rows. True once the operator agreed, with the row's entries dropped; false on Cancel, and for
   *  a page or a row that is gone by the time the answer lands. */
  async function agreedToDiscardRow(list: CustomerRowList, rowId: string): Promise<boolean> {
    const mine = (rows: RowLists) => drawnRows(rows, list).filter((row) => row.id === rowId);
    const clicked = mine({ addresses, contacts });
    const asked = heldRowBoxes(holds.store.get(), list, clicked);
    if (asked.length === 0) return true;
    if (!(await askDiscardNamed({ labels: asked.map((box) => box.label), action: markInactiveQuestion(clicked[0].place) }))) return false;
    if (!mounted.current || mine(rowsNow.current).length === 0) return false;
    pruneHeldUnder(holds.store, heldPrefix(list, rowId));
    return true;
  }
  const leavesHeld = (list: CustomerRowList, rowId: string, active: boolean) =>
    !active && !(list === "addresses" ? showInactiveAddresses : showInactiveContacts)
    && anyHeldUnder(holds.store.get(), heldPrefix(list, rowId));
  // Round 5: deactivating an address re-normalizes the kind's default flag server-side
  // (normalizeDefaultsIn drops the flag from an inactive row and promotes another), so this
  // reloads on success like the kind change does rather than trusting the optimistic patch.
  async function setAddressActive(a: Address, active: boolean) {
    if (leavesHeld("addresses", a.id, active) && !(await agreedToDiscardRow("addresses", a.id))) return;
    if (await saveAddressField(a, { active })) await load().catch(() => {});
  }
  // A contact's Active save reads the page's lists again once it has landed, as an address's does
  // (the owner's answer 2 of 2026-11-29): a contact marked inactive while inactive rows are hidden
  // leaves the list at once, where it used to stay drawn, inactive, until the next read. The read
  // is `load`, after the save and so after the ask and its prune; the landing prunes by the rows
  // that survive (`applyDetail`).
  async function setContactActive(ct: Contact, active: boolean) {
    if (leavesHeld("contacts", ct.id, active) && !(await agreedToDiscardRow("contacts", ct.id))) return;
    if (await saveContactField(ct, { active })) await load().catch(() => {});
  }

  if (!c) return <PageStatus error={error ?? permsError ?? optionsError} />;

  // What each of the eight header text boxes shows: its held text, else the stored value.
  const boxShows = (key: CustomerHeaderText) => shownText(holds.held, key, c[key]);
  // "Folder found." is drawn for the stored folder it was shown for, and never beside a held
  // Invoice folder box: the rule that keeps Saved from standing beside Not saved.
  const folderNoticeShows = savedUnlessHeld(holds.held, "invoiceFolder", folderFoundFor !== null);
  // The line under each of the eight: the box's sentence, Not saved and Restore, for as long as it
  // is held (it draws nothing otherwise, and its registration as unsaved work follows the same
  // test). It registers under the sentence's subject, which src/lib/customer-tabs.ts lists so the
  // box's tab badges, and is named for the box's accessible name. It goes after the box's <label>,
  // never inside it (HeldLine says why), so each box below sits in a <div> with its line.
  const heldLine = (key: CustomerHeaderText) => (
    <HeldLine id={heldSentenceId(key)} label={CUSTOMER_HEADER_TEXTS[key].box.label} boxName={CUSTOMER_HEADER_TEXTS[key].name}
              sentence={heldSentence(holds.held, key, CUSTOMER_HEADER_TEXTS[key].box)} onRestore={() => restoreHeld(holds.store, key)} />
  );
  // The same two for a row's cell. `place` is the row's name as the list draws it now (`Address 2`
  // by its place, a contact by its name as the row holds it now), which leads the sentence and the name the cell
  // registers under (`Address 2: Street`, the owner's answer 2): both are worded here, at render,
  // so a row that moves is named for where it is. A row's tab cannot list such a name, so the page
  // tells `RecordTabs` itself that the tab holds unsaved work (`alsoUnsaved`, below).
  const cellShows = (cell: RowCell) => shownText(holds.held, cell.key, cell.stored);
  const cellLine = (cell: RowCell, place: string) => (
    <HeldLine id={heldSentenceId(cell.key)} label={rowBoxLabel(place, cell.box)} boxName={rowBoxName(place, cell.box)}
              sentence={heldSentence(holds.held, cell.key, cell.box, place)} onRestore={() => restoreHeld(holds.store, cell.key)} />
  );
  const rowsHold = anyHeldUnder(holds.held, heldPrefix("addresses")) || anyHeldUnder(holds.held, heldPrefix("contacts"));

  return (
    <div className="min-w-0 p-3 sm:p-6">
      {/* The title row (spec §4.3; PR 8, owner 2026-11-01 on #823): the code and name as the title
          (editable in the Identity card below, R1), the active flag and a division's parent in the
          subtitle (src/lib/customer-tabs.ts), Delete customer the title-row danger action (ruling 8). */}
      <PageHeader title={`${c.code} — ${c.name}`} subtitle={customerSubtitle(c)}
        actions={
          <DangerButton onClick={() => void removeCustomer()} disabled={canDelete.disabled} title={canDelete.title}>
            Delete customer
          </DangerButton>
        } />
      {(error ?? permsError) && (
        <p className={`${NOTICE.refusal} mb-3`}>{error ?? permsError}</p>
      )}
      {/* F4: its own banner, its own state — a customer refresh (load(), which resets `error` to
          null on every success) must not be able to silently clear a report that the Terms or
          parent options failed to load, since the Terms/Parent <select>s below stay empty (and
          silently misrepresent stored data) until the page is reloaded. */}
      {optionsError && (
        <p className={`${NOTICE.warning} mb-3`}>{optionsError}</p>
      )}
      {blocked && (
        <BlockerPanel
          label="customer"
          rowName={`${c.code} — ${c.name}`}
          list={blocked.list}
          action="delete"
          exportHref={`/api/customers/${id}/blockers/export`}
          onDismiss={() => setBlocked(null)}
        />
      )}


      <div className="flex flex-col gap-6 min-[1360px]:flex-row min-[1360px]:items-start">
      <div className="min-w-0 flex-1">
      {/* Six tabs over the mounted sections (spec §4.4; src/lib/customer-tabs.ts): every section
          stays mounted, so the blur-saves, the Saved marks and the row actions are untouched. */}
      <RecordTabs label={CUSTOMER_TAB_LABEL} tabs={customerTabs()} alsoUnsaved={rowsHold ? ROW_TABS : undefined} panels={{
        overview: (
          <>
            {/* R1: code and name are editable in place — the only way to fix a typo in either used
                to be delete and re-create, which is blocked outright once the customer has children
                and discards its addresses/contacts either way. The same onChange-sets-local /
                onBlur-saves shape as every other box: `code` is the customer's unique identity and
                is trimmed/required server-side, so a duplicate comes back as a field-anchored 400
                through save()'s existing error path (Fix C2); a blank one is refused by the page
                first (commitCustomerCode, commitCustomerName), and one past its limit is kept in
                its box, marked Not saved (the hold: `headerHold`). The Saved mark reads the text
                the box shows and is never drawn for a held box (`savedUnlessHeld`), so no box
                reads Saved and Not saved together. */}
            <section id="identity" className={`${CARD} mb-6`}>
              <h2 className="mb-2 font-medium">Identity</h2>
              <div className="mb-2">
                <label className="block text-sm">
                  Customer code
                  <input value={boxShows("code")} aria-label="Customer code" onFocus={noteFocus("code")} readOnly={!canEdit.allowed}
                         onChange={(e) => { if (!typeHeld(holds.store, "code", e.target.value)) patchDraft({ code: e.target.value }); }}
                         onBlur={(e) => onBlurHeld(e, "code")}
                         onKeyDown={(e) => onEnterHeld(e, "code")}
                         {...heldBoxAttributes(holds.held, "code")}
                         className={`${INPUT_COMPACT} ml-2 w-40 font-mono read-only:bg-surface-50`} />
                  <SavedMark label="Customer code" show={savedUnlessHeld(holds.held, "code", savedMarks.shows("code", boxShows("code")))} />
                </label>
                {heldLine("code")}
              </div>
              <div className="mb-2">
                <label className="block text-sm">
                  Customer name
                  <input value={boxShows("name")} aria-label="Customer name" onFocus={noteFocus("name")} readOnly={!canEdit.allowed}
                         onChange={(e) => { if (!typeHeld(holds.store, "name", e.target.value)) patchDraft({ name: e.target.value }); }}
                         onBlur={(e) => onBlurHeld(e, "name")}
                         onKeyDown={(e) => onEnterHeld(e, "name")}
                         {...heldBoxAttributes(holds.held, "name")}
                         className={`${INPUT_COMPACT} ml-2 w-80 max-w-full read-only:bg-surface-50`} />
                  <SavedMark label="Customer name" show={savedUnlessHeld(holds.held, "name", savedMarks.shows("name", boxShows("name")))} />
                </label>
                {heldLine("name")}
              </div>
              <div>
                <label className="block text-sm">
                  Phone
                  <input value={boxShows("phone")} aria-label="Customer phone" onFocus={noteFocus("phone")} readOnly={!canEdit.allowed}
                         onChange={(e) => { if (!typeHeld(holds.store, "phone", e.target.value)) patchDraft({ phone: e.target.value }); }}
                         onBlur={(e) => onBlurHeld(e, "phone")}
                         onKeyDown={(e) => onEnterHeld(e, "phone")}
                         {...heldBoxAttributes(holds.held, "phone")}
                         className={`${INPUT_COMPACT} ml-2 w-48 read-only:bg-surface-50`} />
                  <SavedMark label="Phone" show={savedUnlessHeld(holds.held, "phone", savedMarks.shows("phone", boxShows("phone")))} />
                  <span className="ml-2 text-xs text-ink-500">Prints on the traveler.</span>
                </label>
                {heldLine("phone")}
              </div>
            </section>
      <section id="standing-notes" className={`${CARD} mb-6`}>
        <h2 className="mb-2 font-medium">Standing notes</h2>
        {STANDING_NOTES.map((key) => (
          <div key={key} className="mb-2">
            <label className="block text-sm">
              {CUSTOMER_HEADER_TEXTS[key].name}
              <textarea value={boxShows(key)} rows={2} onFocus={noteFocus(key)} readOnly={!canEdit.allowed}
                        onChange={(e) => { if (!typeHeld(holds.store, key, e.target.value)) patchDraft({ [key]: e.target.value }); }}
                        onBlur={(e) => onBlurHeld(e, key)}
                        {...heldBoxAttributes(holds.held, key)}
                        className={`${INPUT_COMPACT} mt-1 w-full read-only:bg-surface-50`} />
            </label>
            {heldLine(key)}
          </div>
        ))}
      </section>

          </>
        ),
        addresses: (
          <>
      <section id="addresses" className={`${CARD} mb-6`}>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-medium">Addresses</h2>
          <label className="flex items-center gap-1 text-sm">
            <input type="checkbox" checked={showInactiveAddresses}
                   onChange={(e) => void showInactiveRows("addresses", e.target.checked)} />
            Show inactive
          </label>
        </div>
        <FilteredList state={filteredListState({ landedFor: listsReadFor && String(listsReadFor.addresses), key: String(showInactiveAddresses), failed: listsFailed, count: addresses.length })}
                      words={{ sentence: inactiveEmptySentence("addresses", showInactiveAddresses), line: null }} className="mb-2">
        <table className="mb-2 w-full text-sm">
          <thead>
            <tr className="text-left">
              <th className="py-1">Use</th><th>Name</th><th>Street</th><th>City</th><th>State</th><th>Zip</th>
              <th className="px-1">Active</th><th className="px-1">Default</th><th />
            </tr>
          </thead>
          <tbody>
            {addresses.map((a, index) => (
              <tr key={a.id} data-row-first={a.id} className="border-t">
                {/* Editable rather than static text: an address typed as Bill To when it should
                    have been Ship To was previously correctable only by deleting the row and
                    re-keying all six fields, even though updateAddress() has always accepted a
                    kind change — and it handles the consequences properly, re-normalizing the
                    default flag for BOTH the kind being joined and the one being vacated, so a
                    moved default neither duplicates nor disappears. Same optimistic
                    onChange-saves shape as the scalar cells beside it. */}
                <td className="py-1">
                  <select value={a.kind} className={INPUT_COMPACT} disabled={!canEdit.allowed}
                          title={canEdit.title}
                          onChange={(e) => void saveAddressKind(a, e.target.value as AddressKind)}>
                    {ADDRESS_KINDS.map((k) => (
                      <option key={k} value={k}>{ADDRESS_KIND_LABELS[k]}</option>
                    ))}
                  </select>
                </td>
                <td>
                  <input value={cellShows(addressCell(a, "name"))} className={`${INPUT_COMPACT} w-40 read-only:bg-surface-50`}
                         onFocus={noteFocusCell(addressCell(a, "name"))} readOnly={!canEdit.allowed}
                         onChange={(e) => { const v = e.target.value; if (!typeHeld(holds.store, heldKey("addresses", a.id, "name"), v)) setAddresses((cur) =>
                           cur.map((row) => (row.id === a.id ? { ...row, name: v } : row))); }}
                         onBlur={(e) => onBlurCell(e, addressCell(a, "name"))}
                         onKeyDown={(e) => onEnterCell(e, addressCell(a, "name"))}
                         {...heldBoxAttributes(holds.held, heldKey("addresses", a.id, "name"))} />
                  <SavedMark label="Address name" show={savedUnlessHeld(holds.held, heldKey("addresses", a.id, "name"),
                    savedMarks.shows(`address:${a.id}:name`, cellShows(addressCell(a, "name"))))} />
                  {cellLine(addressCell(a, "name"), addressPlace(index))}
                </td>
                <td>
                  <input value={cellShows(addressCell(a, "street"))} className={`${INPUT_COMPACT} w-40 read-only:bg-surface-50`}
                         onFocus={noteFocusCell(addressCell(a, "street"))} readOnly={!canEdit.allowed}
                         onChange={(e) => { const v = e.target.value; if (!typeHeld(holds.store, heldKey("addresses", a.id, "street"), v)) setAddresses((cur) =>
                           cur.map((row) => (row.id === a.id ? { ...row, street: v } : row))); }}
                         onBlur={(e) => onBlurCell(e, addressCell(a, "street"))}
                         onKeyDown={(e) => onEnterCell(e, addressCell(a, "street"))}
                         {...heldBoxAttributes(holds.held, heldKey("addresses", a.id, "street"))} />
                  <SavedMark label="Street" show={savedUnlessHeld(holds.held, heldKey("addresses", a.id, "street"),
                    savedMarks.shows(`address:${a.id}:street`, cellShows(addressCell(a, "street"))))} />
                  {cellLine(addressCell(a, "street"), addressPlace(index))}
                </td>
                <td>
                  <input value={cellShows(addressCell(a, "city"))} className={`${INPUT_COMPACT} w-20 read-only:bg-surface-50`}
                         onFocus={noteFocusCell(addressCell(a, "city"))} readOnly={!canEdit.allowed}
                         onChange={(e) => { const v = e.target.value; if (!typeHeld(holds.store, heldKey("addresses", a.id, "city"), v)) setAddresses((cur) =>
                           cur.map((row) => (row.id === a.id ? { ...row, city: v } : row))); }}
                         onBlur={(e) => onBlurCell(e, addressCell(a, "city"))}
                         onKeyDown={(e) => onEnterCell(e, addressCell(a, "city"))}
                         {...heldBoxAttributes(holds.held, heldKey("addresses", a.id, "city"))} />
                  <SavedMark label="City" show={savedUnlessHeld(holds.held, heldKey("addresses", a.id, "city"),
                    savedMarks.shows(`address:${a.id}:city`, cellShows(addressCell(a, "city"))))} />
                  {cellLine(addressCell(a, "city"), addressPlace(index))}
                </td>
                <td>
                  <input value={cellShows(addressCell(a, "state"))} className={`${INPUT_COMPACT} w-12 read-only:bg-surface-50`}
                         onFocus={noteFocusCell(addressCell(a, "state"))} readOnly={!canEdit.allowed}
                         onChange={(e) => { const v = e.target.value; if (!typeHeld(holds.store, heldKey("addresses", a.id, "state"), v)) setAddresses((cur) =>
                           cur.map((row) => (row.id === a.id ? { ...row, state: v } : row))); }}
                         onBlur={(e) => onBlurCell(e, addressCell(a, "state"))}
                         onKeyDown={(e) => onEnterCell(e, addressCell(a, "state"))}
                         {...heldBoxAttributes(holds.held, heldKey("addresses", a.id, "state"))} />
                  <SavedMark label="State" show={savedUnlessHeld(holds.held, heldKey("addresses", a.id, "state"),
                    savedMarks.shows(`address:${a.id}:state`, cellShows(addressCell(a, "state"))))} />
                  {cellLine(addressCell(a, "state"), addressPlace(index))}
                </td>
                <td>
                  <input value={cellShows(addressCell(a, "zip"))} className={`${INPUT_COMPACT} w-16 read-only:bg-surface-50`}
                         onFocus={noteFocusCell(addressCell(a, "zip"))} readOnly={!canEdit.allowed}
                         onChange={(e) => { const v = e.target.value; if (!typeHeld(holds.store, heldKey("addresses", a.id, "zip"), v)) setAddresses((cur) =>
                           cur.map((row) => (row.id === a.id ? { ...row, zip: v } : row))); }}
                         onBlur={(e) => onBlurCell(e, addressCell(a, "zip"))}
                         onKeyDown={(e) => onEnterCell(e, addressCell(a, "zip"))}
                         {...heldBoxAttributes(holds.held, heldKey("addresses", a.id, "zip"))} />
                  <SavedMark label="ZIP" show={savedUnlessHeld(holds.held, heldKey("addresses", a.id, "zip"),
                    savedMarks.shows(`address:${a.id}:zip`, cellShows(addressCell(a, "zip"))))} />
                  {cellLine(addressCell(a, "zip"), addressPlace(index))}
                </td>
                {/* Unticked while the list hides inactive rows, over a row that holds a text marked
                    Not saved, it asks first (`setAddressActive`). */}
                <td className="px-1 text-center">
                  <input type="checkbox" checked={a.active} aria-label={`Address ${a.name} active`}
                         disabled={!canEdit.allowed} title={canEdit.title}
                         onChange={(e) => void setAddressActive(a, e.target.checked)} />
                </td>
                <td className="px-1">{a.isDefault && "Yes"}</td>
                <td className="text-right">
                  {!a.isDefault && (
                    <button className="mr-3 text-xs text-ink-500"
                            disabled={canEdit.disabled} title={canEdit.title}
                            onClick={() => call(`/api/customers/${id}/addresses/${a.id}`,
                              { method: "PUT", body: JSON.stringify({ isDefault: true }) }, setAddressMessage)}>
                      make default
                    </button>
                  )}
                  <button className="text-xs text-red-600"
                          disabled={canEdit.disabled} title={canEdit.title}
                          onClick={async () => {
                            // A Delete that landed takes the row's held texts with it, whether or
                            // not the read after it did (`call` answers true for both).
                            if (await call(`/api/customers/${id}/addresses/${a.id}`, { method: "DELETE" }, setAddressMessage)) {
                              pruneHeldUnder(holds.store, heldPrefix("addresses", a.id));
                            }
                          }}>
                    delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </FilteredList>
        <div className="flex flex-wrap gap-1">
          <select value={addrDraft.kind} className={INPUT_COMPACT} onKeyDown={(e) => addRowEnter(e, addingAddress || canEdit.disabled, addAddress)}
                  onChange={(e) => setAddrDraft({ ...addrDraft, kind: e.target.value as AddressKind })}>
            {ADDRESS_KINDS.map((k) => <option key={k} value={k}>{ADDRESS_KIND_LABELS[k]}</option>)}
          </select>
          <input value={addrDraft.name} placeholder="Name" className={`${INPUT_COMPACT} w-28`}
                 onChange={(e) => setAddrDraft({ ...addrDraft, name: e.target.value })}
                 onKeyDown={(e) => addRowEnter(e, addingAddress || canEdit.disabled, addAddress)} />
          <input value={addrDraft.street} placeholder="Street" className={`${INPUT_COMPACT} w-32`}
                 onChange={(e) => setAddrDraft({ ...addrDraft, street: e.target.value })}
                 onKeyDown={(e) => addRowEnter(e, addingAddress || canEdit.disabled, addAddress)} />
          <input value={addrDraft.city} placeholder="City" className={`${INPUT_COMPACT} w-24`}
                 onChange={(e) => setAddrDraft({ ...addrDraft, city: e.target.value })}
                 onKeyDown={(e) => addRowEnter(e, addingAddress || canEdit.disabled, addAddress)} />
          <input value={addrDraft.state} placeholder="State" className={`${INPUT_COMPACT} w-14`}
                 onChange={(e) => setAddrDraft({ ...addrDraft, state: e.target.value })}
                 onKeyDown={(e) => addRowEnter(e, addingAddress || canEdit.disabled, addAddress)} />
          <input value={addrDraft.zip} placeholder="Zip" className={`${INPUT_COMPACT} w-20`}
                 onChange={(e) => setAddrDraft({ ...addrDraft, zip: e.target.value })}
                 onKeyDown={(e) => addRowEnter(e, addingAddress || canEdit.disabled, addAddress)} />
          <button className={BUTTON_PRIMARY_COMPACT}
                  disabled={addingAddress || canEdit.disabled}
                  title={canEdit.disabled ? canEdit.title : undefined}
                  onClick={addAddress}>
            {addingAddress ? "Adding…" : "Add address"}
          </button>
        </div>
        <PanelMessage message={addressMessage} />
      </section>

      <section id="contacts" className={`${CARD} mb-6`}>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-medium">Contacts</h2>
          <label className="flex items-center gap-1 text-sm">
            <input type="checkbox" checked={showInactiveContacts}
                   onChange={(e) => void showInactiveRows("contacts", e.target.checked)} />
            Show inactive
          </label>
        </div>
        <FilteredList state={filteredListState({ landedFor: listsReadFor && String(listsReadFor.contacts), key: String(showInactiveContacts), failed: listsFailed, count: contacts.length })}
                      words={{ sentence: inactiveEmptySentence("contacts", showInactiveContacts), line: null }} className="mb-2">
        <table className="mb-2 w-full text-sm">
          <thead>
            <tr className="text-left">
              <th>Name</th><th>Email</th><th>Phone</th>
              {CONTACT_FLAGS.map((f) => <th key={f.key} className="px-1">{f.label}</th>)}
              <th className="px-1">Active</th><th />
            </tr>
          </thead>
          <tbody>
            {contacts.map((ct) => (
              <tr key={ct.id} data-row-first={ct.id} className="border-t">
                <td className="py-1">
                  <input value={cellShows(contactCell(ct, "name"))} className={`${INPUT_COMPACT} w-40 read-only:bg-surface-50`}
                         onFocus={noteFocusCell(contactCell(ct, "name"))} readOnly={!canEdit.allowed}
                         onChange={(e) => { const v = e.target.value; if (!typeHeld(holds.store, heldKey("contacts", ct.id, "name"), v)) setContacts((cur) =>
                           cur.map((row) => (row.id === ct.id ? { ...row, name: v } : row))); }}
                         onBlur={(e) => onBlurCell(e, contactCell(ct, "name"))}
                         onKeyDown={(e) => onEnterCell(e, contactCell(ct, "name"))}
                         {...heldBoxAttributes(holds.held, heldKey("contacts", ct.id, "name"))} />
                  <SavedMark label="Contact name" show={savedUnlessHeld(holds.held, heldKey("contacts", ct.id, "name"),
                    savedMarks.shows(`contact:${ct.id}:name`, cellShows(contactCell(ct, "name"))))} />
                  {cellLine(contactCell(ct, "name"), ct.name)}
                </td>
                <td>
                  <input value={cellShows(contactCell(ct, "email"))} className={`${INPUT_COMPACT} w-48 read-only:bg-surface-50`}
                         onFocus={noteFocusCell(contactCell(ct, "email"))} readOnly={!canEdit.allowed}
                         onChange={(e) => { const v = e.target.value; if (!typeHeld(holds.store, heldKey("contacts", ct.id, "email"), v)) setContacts((cur) =>
                           cur.map((row) => (row.id === ct.id ? { ...row, email: v } : row))); }}
                         onBlur={(e) => onBlurCell(e, contactCell(ct, "email"))}
                         onKeyDown={(e) => onEnterCell(e, contactCell(ct, "email"))}
                         {...heldBoxAttributes(holds.held, heldKey("contacts", ct.id, "email"))} />
                  <SavedMark label="Email" show={savedUnlessHeld(holds.held, heldKey("contacts", ct.id, "email"),
                    savedMarks.shows(`contact:${ct.id}:email`, cellShows(contactCell(ct, "email"))))} />
                  {cellLine(contactCell(ct, "email"), ct.name)}
                </td>
                <td>
                  <input value={cellShows(contactCell(ct, "phone"))} className={`${INPUT_COMPACT} w-24 read-only:bg-surface-50`}
                         onFocus={noteFocusCell(contactCell(ct, "phone"))} readOnly={!canEdit.allowed}
                         onChange={(e) => { const v = e.target.value; if (!typeHeld(holds.store, heldKey("contacts", ct.id, "phone"), v)) setContacts((cur) =>
                           cur.map((row) => (row.id === ct.id ? { ...row, phone: v } : row))); }}
                         onBlur={(e) => onBlurCell(e, contactCell(ct, "phone"))}
                         onKeyDown={(e) => onEnterCell(e, contactCell(ct, "phone"))}
                         {...heldBoxAttributes(holds.held, heldKey("contacts", ct.id, "phone"))} />
                  <SavedMark label="Contact phone" show={savedUnlessHeld(holds.held, heldKey("contacts", ct.id, "phone"),
                    savedMarks.shows(`contact:${ct.id}:phone`, cellShows(contactCell(ct, "phone"))))} />
                  {cellLine(contactCell(ct, "phone"), ct.name)}
                </td>
                {CONTACT_FLAGS.map((f) => (
                  <td key={f.key} className="px-1 text-center">
                    <input type="checkbox" checked={ct[f.key]} disabled={!canEdit.allowed} title={canEdit.title}
                           onChange={(e) => toggleContactFlag(ct, f.key, e.target.checked)} />
                  </td>
                ))}
                <td className="px-1 text-center">
                  <input type="checkbox" checked={ct.active} aria-label={`Contact ${ct.name} active`}
                         disabled={!canEdit.allowed} title={canEdit.title}
                         onChange={(e) => void setContactActive(ct, e.target.checked)} />
                </td>
                <td className="text-right">
                  <button className="text-xs text-red-600"
                          disabled={canEdit.disabled} title={canEdit.title}
                          onClick={async () => {
                            if (await call(`/api/customers/${id}/contacts/${ct.id}`, { method: "DELETE" }, setContactMessage)) {
                              pruneHeldUnder(holds.store, heldPrefix("contacts", ct.id));
                            }
                          }}>
                    delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </FilteredList>
        <div className="flex gap-1">
          <input value={contactDraft.name} placeholder="Name" className={`${INPUT_COMPACT} flex-1`}
                 onChange={(e) => setContactDraft({ ...contactDraft, name: e.target.value })}
                 onKeyDown={(e) => addRowEnter(e, addingContact || canEdit.disabled, addContact)} />
          <input value={contactDraft.email} placeholder="Email" className={`${INPUT_COMPACT} flex-1`}
                 onChange={(e) => setContactDraft({ ...contactDraft, email: e.target.value })}
                 onKeyDown={(e) => addRowEnter(e, addingContact || canEdit.disabled, addContact)} />
          <input value={contactDraft.phone} placeholder="Phone" className={`${INPUT_COMPACT} flex-1`}
                 onChange={(e) => setContactDraft({ ...contactDraft, phone: e.target.value })}
                 onKeyDown={(e) => addRowEnter(e, addingContact || canEdit.disabled, addContact)} />
          <button className={BUTTON_PRIMARY_COMPACT}
                  disabled={addingContact || canEdit.disabled}
                  title={canEdit.disabled ? canEdit.title : undefined}
                  onClick={addContact}>
            {addingContact ? "Adding…" : "Add contact"}
          </button>
        </div>
        <PanelMessage message={contactMessage} />
      </section>

          </>
        ),
        terms: (
          <>
      <section id="commercial" className={`${CARD} mb-6`}>
        <h2 className="mb-2 font-medium">Commercial settings</h2>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={c.creditHold} disabled={!canEdit.allowed} title={canEdit.title}
                   onChange={(e) => save({ creditHold: e.target.checked })} />
            Credit hold
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={c.taxable} disabled={!canEdit.allowed} title={canEdit.title}
                   onChange={(e) => save({ taxable: e.target.checked })} />
            Taxable
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={c.cod} disabled={!canEdit.allowed} title={canEdit.title}
                   onChange={(e) => save({ cod: e.target.checked })} />
            COD
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={c.active} disabled={!canEdit.allowed} title={canEdit.title}
                   onChange={(e) => save({ active: e.target.checked })} />
            Active
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={c.surchargeOptOut} disabled={!canEdit.allowed} title={canEdit.title}
                   onChange={(e) => save({ surchargeOptOut: e.target.checked })} />
            Surcharge opt-out
          </label>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <label className="block text-sm">
            Terms
            <select value={c.termsId ?? ""} disabled={!canEdit.allowed} title={canEdit.title}
                    onChange={(e) => save({ termsId: e.target.value || null })}
                    className={`${INPUT_COMPACT} ml-2`}>
              <option value="">—</option>
              {inMenuOrder(terms, (r) => r.name).map((t) => (
                <option key={t.id} value={t.id}>{t.name}{!t.active && " (inactive)"}</option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            Parent
            {/* Blank means no parent. The current customer is excluded from its own option
                list; everything else the service rejects (self-parent, cycle, deleted parent)
                is surfaced through saveParent()'s existing error path rather than re-checked
                here. */}
            <Combobox value={c.parentId ?? ""} disabled={!canEdit.allowed} title={canEdit.title}
                      options={customerOptions(customers.filter((x) => x.id !== id), { blank: "— none —", separator: " — ", markInactive: true })}
                      onSelect={(v) => void saveParent(v)} ariaLabel="Parent" className="ml-2 inline-block w-64 align-middle" />
          </label>
          <div>
            <label className="block text-sm">
              Default PO
              <input aria-label="Default PO" value={boxShows("defaultPo")} onFocus={noteFocus("defaultPo")} readOnly={!canEdit.allowed}
                     onChange={(e) => { if (!typeHeld(holds.store, "defaultPo", e.target.value)) patchDraft({ defaultPo: e.target.value }); }}
                     onBlur={(e) => onBlurHeld(e, "defaultPo")}
                     onKeyDown={(e) => onEnterHeld(e, "defaultPo")}
                     {...heldBoxAttributes(holds.held, "defaultPo")}
                     className={`${INPUT_COMPACT} ml-2 read-only:bg-surface-50`} />
              <SavedMark label="Default PO" show={savedUnlessHeld(holds.held, "defaultPo", savedMarks.shows("defaultPo", boxShows("defaultPo")))} />
            </label>
            {heldLine("defaultPo")}
          </div>
          <label className="block text-sm">
            Credit limit
            <input aria-label="Credit limit" value={c.creditLimit ?? ""} inputMode="decimal" onFocus={noteFocusC("creditLimit")} readOnly={!canEdit.allowed}
                   onChange={(e) => patchDraft({ creditLimit: e.target.value })}
                   onBlur={(e) => onBlurSave(e, {}, commitCreditLimit)}
                   onKeyDown={(e) => onEnterSave(e, {}, commitCreditLimit)}
                   className={`${INPUT_COMPACT} ml-2 w-32 read-only:bg-surface-50`} />
            <SavedMark label="Credit limit" show={savedMarks.shows("creditLimit", String(c.creditLimit ?? ""))} />
          </label>
          <label className="block text-sm">
            Finance charge (monthly %)
            <input aria-label="Finance charge (monthly %)" value={c.financeChargeRate ?? ""} inputMode="decimal" placeholder="1.5000" onFocus={noteFocusC("financeChargeRate")} readOnly={!canEdit.allowed}
                   onChange={(e) => patchDraft({ financeChargeRate: e.target.value })}
                   onBlur={(e) => onBlurSave(e, {}, commitFinanceCharge)}
                   onKeyDown={(e) => onEnterSave(e, {}, commitFinanceCharge)}
                   className={`${INPUT_COMPACT} ml-2 w-32 read-only:bg-surface-50`} />
            <SavedMark label="Finance charge (monthly %)" show={savedMarks.shows("financeChargeRate", String(c.financeChargeRate ?? ""))} />
          </label>
          <label className="block text-sm">
            {/* Overrides BillingConfig.salesTaxRate (P5A §4.4). Shown and typed as a PERCENT
                (#227), matching admin/billing/page.tsx; the STORED value stays the fraction, so
                the blur converts for the wire and passes the typed text as save()'s display
                override. Blank inherits the plant rate. */}
            Sales tax rate (%)
            <input aria-label="Sales tax rate (%)" value={c.salesTaxRate ?? ""} inputMode="decimal" placeholder="4.00"
                   onFocus={noteFocusC("salesTaxRate")} readOnly={!canEdit.allowed}
                   onChange={(e) => patchDraft({ salesTaxRate: e.target.value })}
                   onBlur={(e) => onBlurSave(e, {}, commitSalesTaxRate)}
                   onKeyDown={(e) => onEnterSave(e, {}, commitSalesTaxRate)}
                   className={`${INPUT_COMPACT} ml-2 w-32 read-only:bg-surface-50`} />
            <SavedMark label="Sales tax rate (%)" show={savedMarks.shows("salesTaxRate", String(c.salesTaxRate ?? ""))} />
            <span className="ml-2 text-xs text-ink-500">Blank uses the plant default.</span>
          </label>
          {/* #588: the folder a finalized invoice or credit print is filed in, pasted from Windows
              Explorer and checked by the server on save (commitInvoiceFolder, reached through the
              hold: a paste past the box's limit once normalised is kept, and never sent). */}
          <div className="col-span-2">
            <label className="block text-sm">
              {INVOICE_FOLDER_LABEL}
              <input aria-label={INVOICE_FOLDER_LABEL} value={boxShows("invoiceFolder")} onFocus={noteFocus("invoiceFolder")} readOnly={!canEdit.allowed}
                     title={canEdit.title}
                     onChange={(e) => { if (!typeHeld(holds.store, "invoiceFolder", e.target.value)) patchDraft({ invoiceFolder: e.target.value }); }}
                     onBlur={(e) => onBlurHeld(e, "invoiceFolder")}
                     onKeyDown={(e) => onEnterHeld(e, "invoiceFolder")}
                     {...heldBoxAttributes(holds.held, "invoiceFolder")}
                     className={`${INPUT_COMPACT} ml-2 w-[28rem] max-w-full read-only:bg-surface-50`} />
              <SavedMark label={INVOICE_FOLDER_LABEL} show={savedUnlessHeld(holds.held, "invoiceFolder", savedMarks.shows("invoiceFolder", boxShows("invoiceFolder")))} />
              {folderNoticeShows && <span role="status" className="ml-2 text-xs text-ink-800">{FOLDER_FOUND}</span>}
              <span className="mt-1 block text-xs text-ink-500">{INVOICE_FOLDER_HELP}</span>
            </label>
            {heldLine("invoiceFolder")}
          </div>
        </div>
      </section>


            <div id="surcharge-overrides">
              <SurchargeOverridesSection customerId={id} perms={perms} onOptionsError={addOptionsError} />
            </div>
          </>
        ),
        defaults: (
          <>
      {/* The order defaults (owner 2026-11-01 on #823): the four Commercial fields the file draws
          on Defaults & documents, moved whole with their blur-saves and refusal sentences; the
          Request days override keeps its name, which its refusal sentence speaks. */}
      <section id="order-defaults" className={`${CARD} mb-6`}>
        <h2 className="mb-2 font-medium">Order defaults</h2>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <label className="block text-sm">
            Request days override
            {/* A real int server-side (z.number().int().min(0).max(3650)), unlike the decimal
                fields above: read by the whole-number rule and sent as a number
                (`commitRequestDaysOverride`), the part page's precedent. */}
            <input aria-label="Request days override" value={c.requestDaysOverride ?? ""} inputMode="numeric" onFocus={noteFocusC("requestDaysOverride")}
                   readOnly={!canEdit.allowed} title={canEdit.title}
                   onChange={(e) => patchDraft({ requestDaysOverride: e.target.value })}
                   onBlur={(e) => onBlurSave(e, {}, commitRequestDaysOverride)}
                   onKeyDown={(e) => onEnterSave(e, {}, commitRequestDaysOverride)}
                   className={`${INPUT_COMPACT} ml-2 w-20 read-only:bg-surface-50`} />
            <SavedMark label="Request days override" show={savedMarks.shows("requestDaysOverride", String(c.requestDaysOverride ?? ""))} />
            <span className="ml-2 text-xs text-ink-500">Blank uses the plant default.</span>
          </label>
          {/* Certification chain (spec §6.1, Task 17): three-state, never a checkbox — an
              explicit "No" and "inherit the plant" are different answers, and a part can still
              override either way. The Inherit option names what it currently resolves to (the
              plant settings — `inheritedCert*`, computed server-side), the parts/[id]/
              IdentitySection sibling of the same control. */}
          <label className="block text-sm">
            Certification required
            <select value={c.certRequiredDefault === null ? "" : c.certRequiredDefault ? "yes" : "no"}
                    disabled={!canEdit.allowed} title={canEdit.title}
                    onChange={(e) => save({ certRequiredDefault: e.target.value === "" ? null : e.target.value === "yes" })}
                    className={`${INPUT_COMPACT} ml-2 disabled:bg-surface-50`}>
              <option value="">Inherit plant — currently {c.inheritedCertRequired ? "Yes" : "No"}</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </label>
          <label className="block text-sm">
            Certification scope
            <select value={c.certScopeDefault ?? ""} disabled={!canEdit.allowed} title={canEdit.title}
                    onChange={(e) => save({ certScopeDefault: e.target.value === "" ? null : e.target.value as CertScopeValue })}
                    className={`${INPUT_COMPACT} ml-2 disabled:bg-surface-50`}>
              <option value="">Inherit plant — currently {CERT_SCOPE_LABELS[c.inheritedCertScope]}</option>
              {CERT_SCOPES.map((s) => <option key={s} value={s}>{CERT_SCOPE_LABELS[s]}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={c.certChargeSuppressed} disabled={!canEdit.allowed} title={canEdit.title}
                   onChange={(e) => save({ certChargeSuppressed: e.target.checked })} />
            Suppress cert charge
          </label>
        </div>
      </section>

            <div id="document-templates">
              <TemplateAssignmentsSection customerId={id} perms={perms} onOptionsError={addOptionsError} />
            </div>
          </>
        ),
        receivables: (
          <div id="receivables">
            <ReceivablesSection
              customerId={id}
              viewGate={receivablesViewGate}
              applyGate={receivablesApplyGate}
              writeOffGate={receivablesWriteOffGate}
              voidGate={receivablesVoidGate}
              onBalance={setOpenBalance}
            />
          </div>
        ),
        history: (
          <div id="history">
            <HistoryPanel entity="customer" entityId={c.id} perms={perms} permsError={permsError} />
          </div>
        ),
      }} />
      </div>
      {/* The card (spec §4.4): Terms reads the terms option's name, "—" until the Terms read lands
          (a moment on a customer with terms) and for a customer without; Open balance is the
          Receivables section's Net, handed up, "—" before its read lands and after a failed one,
          and absent for a caller without receivables.view, who sees no figure anywhere. */}
      <AtAGlance rows={[
        { label: "Terms", value: terms.find((t) => t.id === c.termsId)?.name ?? "—" },
        { label: "Credit hold", value: yesNo(c.creditHold) },
        ...(receivablesViewGate.allowed ? [{ label: "Open balance", value: <span className="tabular-nums">{openBalanceText(openBalance)}</span> }] : []),
      ]} />
      </div>
    </div>
  );
}
