"use client";
// Client-safe UI shared by every /reports screen (Phase 8A Codex fixes 2 & 5). No src/server/**
// imports — a client component pulling from there drags node:async_hooks and Prisma into the
// browser bundle (CLAUDE.md "Constraints that will bite you"; the permission-ui.ts precedent).
import type { ReactNode } from "react";
import { LINK } from "@/lib/ui-classes";
import type { Gate } from "@/lib/permission-ui";
import { PermissionNotice } from "@/components/PermissionNotice";

/**
 * What a /reports screen (and the A/R and Setup screens that share it) shows in place of its body
 * when the caller cannot see it yet: the one permission notice (ruling 13; `PermissionNotice`), under
 * the screen's own chrome. Its three states, decided by the gate: `Loading…` while the permission
 * read is out, `Your permissions could not be loaded: …` after it failed (never the denial, Codex
 * fix 2's point), and the denial sentence.
 * `header` carries the screen's own chrome (its back-link + heading) so the notice sits under it.
 */
export function GateNotice({ header, gate }: { header: ReactNode; gate: Gate }): ReactNode {
  return (
    <div className="min-w-0 p-3 sm:p-6">
      {header}
      <PermissionNotice gate={gate} />
    </div>
  );
}

/**
 * The export link ("Export to Excel" unless `label` names another file, as the Invoicing list's
 * Export to PDF does, #592), built from `query` — which every screen passes as the query of the
 * CURRENTLY-DISPLAYED result (`appliedQuery`), never the live filter state (Codex fix 5). It is a
 * live link only when `ready` AND `query` is non-null: `query === null` is the "no successful load
 * yet" sentinel (Codex fix 6), and `ready` is false is unreachable-but-defended. Inert otherwise —
 * exporting a never-loaded or filter-mismatched view would hand back a file the on-screen table does
 * not show, breaking the screen==export guarantee. The inert form reads the same words: a closed
 * button where the page handed in a button's class, so the one `button:disabled` rule draws it and
 * it carries no opacity of its own (owner ruling 4 of 2026-10-30), and a muted span where it is a
 * text link.
 */
export function ExportLink({ base, query, ready, label = "Export to Excel", className }: {
  base: string;
  query: string | null;
  ready: boolean;
  label?: string;
  /** A page header's action reads as a button (the UX redesign PR 10); without one, a text link. */
  className?: string;
}): ReactNode {
  if (!ready || query === null) {
    const title = "Loading the current view…";
    if (className) return <button type="button" disabled title={title} className={className}>{label}</button>;
    return (
      <span aria-disabled="true" title={title} className="cursor-not-allowed text-ink-500 underline">
        {label}
      </span>
    );
  }
  return (
    <a href={`${base}${query ? `?${query}` : ""}`} className={className ?? LINK}>
      {label}
    </a>
  );
}
