// What an empty filtered list says (ruling 7 of the 2026-11-26 screen review; WORDING.md 3.2, the
// owner's choice 5, and 3.3, approved 2026-11-27). A pure, client-safe leaf.
//
// A list as it opens says what it holds in plain words (`No open orders.`). Once any filter differs
// from the setting the page starts with, it says that nothing matches and, under that, a `Filters:`
// line naming every filter in force, in the Invoice register PDF's form: a filter by its label and
// its value as the screen spells them, joined by ` · `. A lit tab is named by its own words; a
// hand-picked mix that lights no tab is named filter by filter. A search is `Search: "4471"`; a date
// range `from 11/01/2026`, `through 11/30/2026` or `11/01/2026 – 11/30/2026`; a tick box only while
// ticked. A setting that changes how rows are drawn and not which count (a report's Group by) is
// never named. The board's built-in Open orders setting is its "as it opens"; a default saved view
// with any other setting gets the filtered sentence (the owner's answer of 2026-12-01), and a
// report's date range is named by the report's basis (`Received: from 11/01/2026`, the same day).
//
// Each list words its filters from the filters its LANDED read was made under, never the boxes as
// typed, so the sentence never names a filter whose read has not answered.
import { formatDate } from "./format";

/** A part of the line: one filter's name and value, or nothing for a filter not in force. */
export type FilterPart = string | null | false | undefined;

/** `Label: value`, or nothing when the value is blank. */
export function named(label: string, value: string | null | undefined): FilterPart {
  const v = (value ?? "").trim();
  return v === "" ? null : `${label}: ${v}`;
}

/** A search box's part, `Search: "4471"`, its text trimmed; nothing when blank. */
export function searched(text: string | null | undefined, label = "Search"): FilterPart {
  const v = (text ?? "").trim();
  return v === "" ? null : `${label}: "${v}"`;
}

/** A tick box's part: its label, only while ticked. */
export function ticked(label: string, on: boolean): FilterPart {
  return on ? label : null;
}

/** A date range's text from its two ISO boxes: `from X`, `through Y` or `X – Y`; null when both are
 *  blank. */
export function dateRange(from: string | null | undefined, to: string | null | undefined): string | null {
  const f = (from ?? "").trim(); const t = (to ?? "").trim();
  if (f && t) return `${formatDate(f)} – ${formatDate(t)}`;
  if (f) return `from ${formatDate(f)}`;
  if (t) return `through ${formatDate(t)}`;
  return null;
}

/** A date range's part, `Received: from 11/01/2026`; nothing when both boxes are blank. */
export function ranged(label: string, from: string | null | undefined, to: string | null | undefined): FilterPart {
  return named(label, dateRange(from, to));
}

/** The line, `Filters: a · b`, or null when no part is in force. */
export function filtersLine(parts: readonly FilterPart[]): string | null {
  const shown = parts.filter((p): p is string => typeof p === "string" && p !== "");
  return shown.length === 0 ? null : `Filters: ${shown.join(" · ")}`;
}

/** What an empty list says: its opening sentence while every filter is at the page's own starting
 *  setting, else its filtered sentence and the line. */
export type EmptyWords = { sentence: string; line: string | null };

export function emptyWords(atOpening: boolean, opening: string, filtered: string, parts: readonly FilterPart[]): EmptyWords {
  return atOpening ? { sentence: opening, line: null } : { sentence: filtered, line: filtersLine(parts) };
}

/** What a picker holds, for the line: null for the blank choice (no filter), the option's own words
 *  for a value its options hold, and "" for a value they do not hold (the list not read yet, or not
 *  readable without a permission). The filter is in force either way: the read sends the value. */
export function pickedLabel(options: readonly { value: string; label: string }[], value: string | null | undefined): string | null {
  if (!value) return null;
  return options.find((o) => o.value === value)?.label ?? "";
}

/** A picker's part: nothing for no filter, `Customer: ACME · Acme Corp` for a value named, and the
 *  label alone, `Customer`, for a value set whose words are not on the page (Codex on #1106: a saved
 *  view's customer is still in force when the customer list has not been read). */
export function picked(label: string, value: string | null): FilterPart {
  if (value === null) return null;
  return value === "" ? label : `${label}: ${value}`;
}

/** Where a filtered list stands. Its rows show whenever it holds any (only a read puts them there),
 *  and stay while a newer read for other filters is out (the worklists' long-standing way); its
 *  empty words only for
 *  a read that landed for the filters now in force (`landedFor === key`), and `Loading…` while that
 *  read is out, so no sentence names filters whose read has not answered; nothing beside a failed
 *  read with no rows, whose own line says why. */
export type FilteredListState = "loading" | "none" | "empty" | "rows";

export function filteredListState({ landedFor, key, failed, count }: {
  landedFor: string | null; key: string | null; failed: boolean; count: number;
}): FilteredListState {
  if (count > 0) return "rows";
  if (failed) return "none";
  if (landedFor === null || landedFor !== key) return "loading";
  return "empty";
}
