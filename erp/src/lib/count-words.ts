// A count and its noun, one in the singular (#1147 item 2, owner ruling 2026-12-07). Client-safe.
import { formatNumber } from "./format";

/** `1 traveler`, `2 travelers`, `0 travelers`; the figure through `formatNumber`, which shows a
 *  missing count as a dash (`— travelers`, as before). */
export function countOf(n: number | null, one: string, many: string): string {
  return `${formatNumber(n)} ${n === 1 ? one : many}`;
}

/** New order's Save & Print: the count only once the plan is read. */
export function savePrintLabel(travelerCount: number | null): string {
  return travelerCount === null ? "Save & Print" : `Save & Print ${countOf(travelerCount, "traveler", "travelers")}`;
}

/** The Travelers list's first option, the whole plan. */
export function allLoadsOption(loads: number): string {
  return loads === 1 ? "The 1 load" : `All ${formatNumber(loads)} loads`;
}
