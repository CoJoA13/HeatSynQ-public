"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/fetcher";
import { formatDateTime } from "@/lib/format";
import { useLatest } from "@/lib/use-latest";
import { PageHeader } from "@/components/PageHeader";
import { FilteredList } from "@/components/PageStatus";
import { filteredListState } from "@/lib/list-filters";
import { auditEmptyWords } from "@/lib/filtered-list-words";
import { AUDIT_ENTITY_OPTIONS, auditActionLabel, auditEntityLabel } from "@/lib/audit-words";
import { BUTTON_PRIMARY, CARD, CARD_FLUSH, INPUT_COMPACT, NOTICE, TABLE_CELL, TABLE_HEAD } from "@/lib/ui-classes";

type Entry = { id: string; at: string; actorName: string; entity: string; entityId: string; action: string; reason: string | null };

export default function AuditPage() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [entity, setEntity] = useState("");
  const [actor, setActor] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Ruling 7: the two boxes as the Search that put the shown rows on screen sent them (null until a
  // read lands), which the empty words name; whether the newest search failed, which says none; and
  // which search was sent last and which landed (Codex on #1106), so an empty list says `Loading…`
  // while a newer Search is out, never the last one's words. Typing in the boxes sends nothing.
  const [shownFor, setShownFor] = useState<{ entity: string; actor: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const searches = useRef(0);
  const [sentSearch, setSentSearch] = useState(0);
  const [landedSearch, setLandedSearch] = useState<number | null>(null);

  // Ticket-gated (the customers/page.tsx load shape): two Searches with different filters used to
  // land in arrival order, permanently showing A's rows under B's filter text. The success-path
  // `setError(null)` moved BEHIND the ticket check — a stale response must not clear a newer
  // failure either (§5.13).
  const latest = useLatest();
  async function load() {
    const ticket = latest.next();
    const sent = { entity, actor };
    const search = ++searches.current;
    setSentSearch(search);
    try {
      const params = new URLSearchParams();
      if (entity) params.set("entity", entity);
      if (actor) params.set("actor", actor);
      const data = await api<Entry[]>(`/api/admin/audit?${params}`);
      if (!latest.isCurrent(ticket)) return; // a slower, now-superseded search lost the state race
      setEntries(data);
      setShownFor(sent);
      setLandedSearch(search);
      setFailed(false);
      setError(null);
    } catch (e) {
      // F7 (customers/page.tsx): a superseded search's rejection must not clobber current state.
      if (!latest.isCurrent(ticket)) return;
      setError((e as Error).message);
      setFailed(true);
    }
  }
  useEffect(() => { void load(); /* eslint-disable-line react-hooks/exhaustive-deps */ }, []);

  return (
    <div className="p-6">
      <PageHeader title="Audit log" subtitle="Newest 200 matching events." actions={
        <button onClick={load} className={BUTTON_PRIMARY}>Search</button>} />
      {error && <p className={`${NOTICE.refusal} mb-3`}>{error}</p>}
      <div className={`${CARD} mb-3`}>
        <h2 className="mb-2 text-[17px] font-semibold text-ink-800">Filters</h2>
        <div className="flex gap-2 text-sm">
          {/* #1172: the entities by name; the value sent is the stored entity. */}
          <select aria-label="Entity" value={entity} onChange={(e) => setEntity(e.target.value)} className={INPUT_COMPACT}>
            <option value="">All entities</option>
            {AUDIT_ENTITY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <input placeholder="Actor name" value={actor} onChange={(e) => setActor(e.target.value)}
                 className={INPUT_COMPACT} />
        </div>
      </div>
      <div className={`${CARD_FLUSH} overflow-x-auto`}>
        <FilteredList state={filteredListState({ landedFor: landedSearch === null ? null : String(landedSearch), key: String(sentSearch), failed, count: entries.length })}
                      words={auditEmptyWords(shownFor ?? { entity: "", actor: "" })} className="p-4">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left">
            <th className={`${TABLE_HEAD} p-2`}>When</th><th className={`${TABLE_HEAD} p-2`}>Who</th><th className={`${TABLE_HEAD} p-2`}>Entity</th>
            <th className={`${TABLE_HEAD} p-2`}>Action</th><th className={`${TABLE_HEAD} p-2`}>Reason</th>
          </tr></thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id} className="border-t">
                <td className={TABLE_CELL}>{formatDateTime(e.at)}</td>
                <td className={TABLE_CELL}>{e.actorName}</td>
                <td className={TABLE_CELL}>{auditEntityLabel(e.entity)} <span title={e.entityId} className="text-ink-500">{e.entityId.length > 8 ? `${e.entityId.slice(0, 8)}…` : e.entityId}</span></td>
                <td className={TABLE_CELL}>{auditActionLabel(e.action)}</td>
                <td className={TABLE_CELL}>{e.reason ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </FilteredList>
      </div>
    </div>
  );
}
