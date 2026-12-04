// The Settings screen's whole-number boxes, each stated once: its label as the screen shows it and
// its bounds (owner ruling 17 of the 2026-11-26 screen review, rows T-4 to T-42 of
// docs/execution/2026-11-26-ux-review/WORDING-TABLE.md). The registry (`src/server/settings.ts`)
// builds each number setting's schema AND its label from the box here, so the sentence the page
// refuses with is true of what the server would refuse, and no bound or label is typed twice.
// Client-safe: no server imports.
//
// Every number setting is here, the two counters that issue nothing included
// (`invoice_number_next`, `cert_number_next`: `HIDDEN_SETTING_KEYS` keeps them off the form, the
// registry keeps them). tests/setting-boxes.test.ts holds the keys to the registry's.
import { INT4_MAX } from "./order-constants";
import { sentWholeNumberRefusal, type WholeNumberBox } from "./whole-number-entry";

/** A numbering counter: at least 1, and no more than Postgres's INTEGER holds, the column every
 *  allocated number is stored into (`Order.orderNumber` and the rest). */
const counter = (label: string) => ({ label, min: 1, max: INT4_MAX }) satisfies WholeNumberBox;

export const SETTING_NUMBER_BOXES = {
  order_number_next: counter("Next order"),
  shipper_number_next: counter("Next packing list"),
  credit_number_next: counter("Next credit"),
  // Unused by design (the registry's note): certifications carry no number, and an invoice's is its
  // order's. Off the form, so their sentence is never shown.
  invoice_number_next: counter("Next invoice number"),
  cert_number_next: counter("Next certification number"),
  quote_number_next: counter("Next quote"),
  bol_number_next: counter("Next BOL"),
  receipt_batch_number_next: counter("Next receipt batch"),
  gl_export_batch_number_next: counter("Next GL export batch"),
  // Capped to match addBusinessDays' own guard (src/lib/business-days.ts): the value feeds its
  // day-at-a-time loop as the plant-wide default.
  request_days_default: { label: "Default request days", min: 0, max: 3650 },
  // Positive (a quote effective for zero days is a contradiction) and capped like the request
  // days: the value feeds date arithmetic.
  quote_valid_days: { label: "Quote validity (days)", min: 1, max: 3650 },
  // No ceiling: the schema's own is the largest safe integer, which the judge below states too.
  traffic_may_miss_days: { label: "May-miss window (days)", min: 0 },
  traffic_will_miss_days: { label: "Will-miss window (days)", min: 0 },
  session_timeout_minutes: { label: "Session timeout (minutes)", min: 5, max: 1440 },
  // Capped at a year, floored at 1 (a zero-hour window is permanently red).
  backup_stale_hours: { label: "Backup stale after (hours)", min: 1, max: 8760 },
} satisfies Record<string, WholeNumberBox>;

export type NumberSettingBoxKey = keyof typeof SETTING_NUMBER_BOXES;

/** The box of the number setting `key` names, or null when it names none. The Settings page holds
 *  its rows' keys as plain strings (GET /api/admin/settings), so a prototype key is no box. */
export function settingNumberBox(key: string): WholeNumberBox | null {
  return Object.hasOwn(SETTING_NUMBER_BOXES, key) ? SETTING_NUMBER_BOXES[key as NumberSettingBoxKey] : null;
}

/**
 * The box's sentence when the page must not send, else null. The page keeps its own reading of the
 * typed text (`Number()`, through `coerceForSubmit`), so what is judged is `sent`, the number it
 * would send, never a second reading of `typed`: `1e2` is 100 here because it is 100 there. The
 * judge is the whole-number leaf's (`sentWholeNumberRefusal`), which a surcharge's Position asks
 * too: blank, not a number, a fraction, below the floor, or above the ceiling (the largest safe
 * integer where the box has none) is the box's one sentence.
 */
export function settingNumberRefusal(box: WholeNumberBox, typed: string, sent: unknown): string | null {
  return sentWholeNumberRefusal(box, typed, sent);
}
