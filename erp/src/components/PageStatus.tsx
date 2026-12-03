// The two shared load-state renders (P6 step 3; #634, #632 bug a). Client-safe.
//
// `PageStatus` is a detail page's pre-load branch: "Loading…" while its first read is out, and a
// failed read in the red the page's own banner uses once loaded, where it used to print as bare
// text in the look of "Loading…". It never carries `whitespace-pre-line`, so the E2E readers that
// find a page's refusal list by that class (`e2e/lib/refusal-lines.mjs`) never take it for one.
// Each page passes its own `??` chain as `error`, so which state owns the message is unchanged
// (CLAUDE.md "Initial page-load errors and action errors have separate owners").
//
// `ListStatus` draws a read-backed list's every state but its rows, from `listStatus`
// (src/lib/list-status.ts): the caller's denial and empty sentences, its error, and "Loading…"
// until a read for the list's key has landed, never the empty sentence before then.
import type { ReactNode } from "react";
import type { ListStatus as Status } from "@/lib/list-status";
import type { EmptyWords, FilteredListState } from "@/lib/list-filters";
import { NOTICE, TEXT_MUTED } from "@/lib/ui-classes";
import type { Gate } from "@/lib/permission-ui";
import { PermissionNotice } from "./PermissionNotice";

export function PageStatus({ error, children }: { error?: string | null; children?: ReactNode }) {
  return (
    <div className="p-6">
      {error
        ? <p role="alert" className={NOTICE.refusal}>{error}</p>
        : <p className={TEXT_MUTED}>Loading…</p>}
      {children}
    </div>
  );
}

export function ListStatus({ status, gate, error, empty }: {
  status: Exclude<Status, "rows">;
  /** The list's view gate. A list denied by it shows the one permission notice (ruling 13): while
   *  the permission read is out `Loading…`, after it failed the failure, else the denial sentence. */
  gate?: Gate;
  error?: string | null;
  empty: string;
}) {
  if (status === "denied") return gate ? <PermissionNotice gate={gate} /> : null;
  if (status === "error") return error ? <p className="text-sm text-red-700">{error}</p> : null;
  if (status === "loading") return <p className={TEXT_MUTED}>Loading…</p>;
  return <p className={TEXT_MUTED}>{empty}</p>;
}

/** A list that reads its rows itself and draws them as a table (ruling 7 of the 2026-11-26 screen
 *  review; WORDING.md 3.3): `Loading…` until its first read lands, its empty sentence in place of the
 *  table when the read holds no row, else the table (`children`). A first read that failed draws
 *  nothing here: the page's own line says why (`failed`). `className` places the sentence where the
 *  table sat (a flush card's padding). */
export function LoadedList({ loaded, failed = false, count, empty, filters = null, className = "", children }: {
  loaded: boolean; failed?: boolean; count: number; empty: string;
  /** A filtered list's `Filters:` line, drawn under the empty sentence (`emptyWords`,
   *  src/lib/list-filters.ts); null as the list opens. */
  filters?: string | null;
  className?: string; children: ReactNode;
}) {
  if (!loaded) return failed ? null : <p className={`${TEXT_MUTED} ${className}`.trim()}>Loading…</p>;
  if (count === 0) return <EmptyList sentence={empty} line={filters} className={className} />;
  return <>{children}</>;
}

/** An empty list's sentence and, under it, its `Filters:` line when it has one (ruling 7; WORDING.md
 *  3.2). For a list that draws its states itself, as a row above an Add row. */
export function EmptyList({ sentence, line = null, className = "" }: { sentence: string; line?: string | null; className?: string }) {
  return (
    <div className={className || undefined}>
      <p className={TEXT_MUTED}>{sentence}</p>
      {line && <p className="mt-1 text-xs text-ink-500">{line}</p>}
    </div>
  );
}

/** A filtered list (ruling 7; WORDING.md 3.2): `Loading…`, nothing beside a failed read, its empty
 *  sentence and `Filters:` line in place of the table, or the table (`children`), as
 *  `filteredListState` (src/lib/list-filters.ts) decides. */
export function FilteredList({ state, words, className = "", children }: {
  state: FilteredListState; words: EmptyWords; className?: string; children: ReactNode;
}) {
  if (state === "rows") return <>{children}</>;
  if (state === "none") return null;
  if (state === "loading") return <p className={`${TEXT_MUTED} ${className}`.trim()}>Loading…</p>;
  return <EmptyList sentence={words.sentence} line={words.line} className={className} />;
}

/** The same states as a table row, for a list whose Add row is a row of its table: drawing the
 *  sentence in place of the table would hide the Add row (PR 3's state row above the Add row). */
export function FilteredStateRow({ state, words, colSpan }: { state: FilteredListState; words: EmptyWords; colSpan: number }) {
  if (state === "rows" || state === "none") return null;
  return (
    <tr className="border-t">
      <td colSpan={colSpan} className="p-4">
        {state === "loading" ? <p className={TEXT_MUTED}>Loading…</p> : <EmptyList sentence={words.sentence} line={words.line} />}
      </td>
    </tr>
  );
}
