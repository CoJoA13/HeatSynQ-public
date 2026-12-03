import { describe, expect, it, vi } from "vitest";
import { callback } from "./helpers/lift-callback";
import { SETTINGS, type SettingKey } from "@/server/settings";
import { SETTING_NUMBER_BOXES, settingNumberBox, settingNumberRefusal } from "@/lib/setting-boxes";
import { HIDDEN_SETTING_KEYS } from "@/lib/admin-tabs";
import { coerceForSubmit, widgetKindFor } from "@/lib/settings-ui";

// Owner ruling 17 of the 2026-11-26 screen review, PR 6 Task 1 (rows T-4 to T-42 of
// docs/execution/2026-11-26-ux-review/WORDING-TABLE.md, and WORDING.md 1.6 row 14): a number
// setting's box is stated once, in src/lib/setting-boxes.ts, the registry's schema and label are
// built from it, and the Settings page refuses the number it would send before sending it, in the
// box's one sentence. Every sentence and bound below is a literal copied from the table, never read
// from the leaf: a bound moved in the leaf must red a test here.

const INT4 = 2_147_483_647;
/** The thirteen boxes the form shows: key, the table's sentence, floor, ceiling (null: none). */
const SHOWN: [SettingKey, string, number, number | null][] = [
  ["order_number_next", "Next order must be a whole number from 1 to 2,147,483,647.", 1, INT4],
  ["shipper_number_next", "Next packing list must be a whole number from 1 to 2,147,483,647.", 1, INT4],
  ["credit_number_next", "Next credit must be a whole number from 1 to 2,147,483,647.", 1, INT4],
  ["quote_number_next", "Next quote must be a whole number from 1 to 2,147,483,647.", 1, INT4],
  ["bol_number_next", "Next BOL must be a whole number from 1 to 2,147,483,647.", 1, INT4],
  ["receipt_batch_number_next", "Next receipt batch must be a whole number from 1 to 2,147,483,647.", 1, INT4],
  ["gl_export_batch_number_next", "Next GL export batch must be a whole number from 1 to 2,147,483,647.", 1, INT4],
  ["request_days_default", "Default request days must be a whole number from 0 to 3650.", 0, 3650],
  ["quote_valid_days", "Quote validity (days) must be a whole number from 1 to 3650.", 1, 3650],
  ["traffic_may_miss_days", "May-miss window (days) must be a whole number of at least 0.", 0, null],
  ["traffic_will_miss_days", "Will-miss window (days) must be a whole number of at least 0.", 0, null],
  ["session_timeout_minutes", "Session timeout (minutes) must be a whole number from 5 to 1440.", 5, 1440],
  ["backup_stale_hours", "Backup stale after (hours) must be a whole number from 1 to 8760.", 1, 8760],
];
/** The two counters that issue nothing and stay off the form: key, label, floor, ceiling. */
const HIDDEN: [SettingKey, string, number, number][] = [
  ["invoice_number_next", "Next invoice number", 1, INT4],
  ["cert_number_next", "Next certification number", 1, INT4],
];
/** One past a safe integer: the smallest figure a box with no ceiling refuses from above. */
const PAST_SAFE = "9007199254740992";
const BOUNDS: [SettingKey, number, number | null][] = [
  ...SHOWN.map(([key, , min, max]): [SettingKey, number, number | null] => [key, min, max]),
  ...HIDDEN.map(([key, , min, max]): [SettingKey, number, number | null] => [key, min, max]),
];

describe("the number settings' boxes", () => {
  it("every number setting has a box, and every box is a number setting: fifteen", () => {
    const numbered = (Object.keys(SETTINGS) as SettingKey[]).filter((k) => typeof SETTINGS[k].default === "number").sort();
    expect(Object.keys(SETTING_NUMBER_BOXES).sort()).toEqual(numbered);
    expect(numbered).toEqual(BOUNDS.map(([key]) => key).sort());
    expect(numbered.length).toBe(15);
  });

  it("the form shows thirteen of them; the two it leaves out are the counters that issue nothing", () => {
    const shown = Object.keys(SETTING_NUMBER_BOXES).filter((k) => !HIDDEN_SETTING_KEYS.has(k)).sort();
    expect(shown).toEqual(SHOWN.map(([key]) => key).sort());
    expect(HIDDEN.map(([key]) => key).sort()).toEqual([...HIDDEN_SETTING_KEYS].sort());
  });

  it("the registry's label is the box's, and each is the label the screen shows", () => {
    for (const [key] of BOUNDS) expect(SETTINGS[key].label, key).toBe(settingNumberBox(key)?.label);
    for (const [key, sentence] of SHOWN) expect(sentence.startsWith(`${SETTINGS[key].label} must be a whole number `), key).toBe(true);
    for (const [key, label] of HIDDEN) expect(SETTINGS[key].label).toBe(label);
  });

  it("a key that is no number setting has no box, a prototype key included", () => {
    for (const key of ["company_name", "cert_required_default", "toString", "__proto__", "constructor", ""]) {
      expect(settingNumberBox(key), key).toBeNull();
    }
  });

  it.each(BOUNDS)("%s: the schema accepts and refuses exactly at the box's bounds", (key, min, max) => {
    const takes = (n: number) => SETTINGS[key].schema.safeParse(n).success;
    expect(takes(min - 1)).toBe(false);
    expect(takes(min)).toBe(true);
    expect(takes(min + 0.5)).toBe(false);
    if (max === null) {
      expect(takes(Number.MAX_SAFE_INTEGER)).toBe(true);
      expect(takes(Number(PAST_SAFE))).toBe(false);
    } else {
      expect(takes(max)).toBe(true);
      expect(takes(max + 1)).toBe(false);
    }
  });
});

describe("the judge of the number the page would send", () => {
  const box = { label: "Box", min: 2, max: 9 };
  const open = { label: "Open", min: 0 };
  const says = "Box must be a whole number from 2 to 9.";
  it("fits: a whole number within the box", () => {
    for (const [typed, sent] of [["2", 2], ["9", 9], [" 5 ", 5], ["5.0", 5], ["5e0", 5]] as const) {
      expect(settingNumberRefusal(box, typed, sent), typed).toBeNull();
    }
    expect(settingNumberRefusal(open, "0", 0)).toBeNull();
    expect(settingNumberRefusal(open, "9007199254740991", Number.MAX_SAFE_INTEGER)).toBeNull();
  });
  it("blank, spaces alone included, though Number of it is 0", () => {
    expect(settingNumberRefusal(open, "", 0)).toBe("Open must be a whole number of at least 0.");
    expect(settingNumberRefusal(open, "   ", 0)).toBe("Open must be a whole number of at least 0.");
  });
  it("not a number, a fraction, below, above: the one sentence", () => {
    expect(settingNumberRefusal(box, "x", Number.NaN)).toBe(says);
    expect(settingNumberRefusal(box, "5.5", 5.5)).toBe(says);
    expect(settingNumberRefusal(box, "1", 1)).toBe(says);
    expect(settingNumberRefusal(box, "10", 10)).toBe(says);
    expect(settingNumberRefusal(box, "Infinity", Number.POSITIVE_INFINITY)).toBe(says);
    // What the page would send is judged, never the text alone: a value that is no number at all.
    expect(settingNumberRefusal(box, "5", "5")).toBe(says);
  });
  it("a box with no ceiling refuses a figure past a safe integer", () => {
    expect(settingNumberRefusal(open, PAST_SAFE, Number(PAST_SAFE))).toBe("Open must be a whole number of at least 0.");
  });
});

describe("Settings: a number box is judged before it is sent", () => {
  const PAGE = "app/admin/settings/page.tsx";
  type Row = { key: string; label: string; group: string; value: unknown };
  /** The page's own `save` and `commitSetting`, over the page's own reading of a number (the real
   *  `widgetKindFor` and `coerceForSubmit`) and the real leaf. `api` is every request `save` sends. */
  function lift() {
    const api = vi.fn(async () => ({})); const setError = vi.fn(); const load = vi.fn();
    const savedMarks = { mark: vi.fn() };
    const save = callback<(row: Row, raw: string | boolean) => Promise<boolean>>(PAGE, "SettingsPage", "save", {
      api, setError, load, widgetKindFor, coerceForSubmit, settingNumberBox, settingNumberRefusal,
      invalidateSetupBanner: vi.fn(), savedMarks,
    });
    const landed = { current: {} as Record<string, { text: string; attempt: number }> };
    const commit = callback<(row: Row) => (value: string) => Promise<string | false>>(PAGE, "SettingsPage", "commitSetting",
      { save, landed, newest: { current: {} }, attempts: { current: 0 } });
    return { api, setError, load, savedMarks, landed, commit };
  }
  /** The row GET /api/admin/settings answers for a setting at its default. */
  const rowOf = (key: SettingKey): Row => ({ key, label: SETTINGS[key].label, group: SETTINGS[key].group, value: SETTINGS[key].default });
  /** A refused commit: the sentence in the banner, no request, no mark, nothing learned as landed,
   *  and the commit answering false, on which the box's record goes back to its text at focus. */
  async function refused(key: SettingKey, typed: string, sentence: string) {
    const r = lift();
    await expect(r.commit(rowOf(key))(typed), `${key} ${JSON.stringify(typed)}`).resolves.toBe(false);
    expect(r.setError.mock.calls, `${key} ${JSON.stringify(typed)}`).toEqual([[sentence]]);
    expect(r.api).not.toHaveBeenCalled();
    expect(r.savedMarks.mark).not.toHaveBeenCalled();
    expect(r.landed.current).toEqual({});
  }
  /** A sent commit: one PUT of the number, the box marked, the commit answering the typed text. */
  async function sent(key: SettingKey, typed: string, value: number) {
    const r = lift();
    await expect(r.commit(rowOf(key))(typed), `${key} ${typed}`).resolves.toBe(typed);
    expect(r.api.mock.calls, `${key} ${typed}`).toEqual([["/api/admin/settings", { method: "PUT", body: JSON.stringify({ key, value }) }]]);
    expect(r.setError.mock.calls).toEqual([[null]]);
    expect(r.savedMarks.mark).toHaveBeenCalledWith(key, typed);
  }

  it.each(SHOWN)("%s, blank: its sentence, nothing sent", async (key, sentence) => {
    await refused(key, "", sentence);
    await refused(key, "  ", sentence);
  });
  it.each(SHOWN)("%s, a fraction inside its bounds: its sentence, nothing sent", async (key, sentence, min) => {
    await refused(key, String(min + 0.5), sentence);
  });
  it.each(SHOWN)("%s, one below its floor: its sentence, nothing sent", async (key, sentence, min) => {
    await refused(key, String(min - 1), sentence);
  });
  it.each(SHOWN)("%s, one above its ceiling, or past a safe integer where it has none: its sentence, nothing sent", async (key, sentence, _min, max) => {
    await refused(key, max === null ? PAST_SAFE : String(max + 1), sentence);
  });
  it.each(SHOWN)("%s, not a number: its sentence, nothing sent", async (key, sentence) => {
    await refused(key, "abc", sentence);
  });
  it.each(SHOWN)("%s, its floor and its ceiling: each is sent", async (key, _sentence, min, max) => {
    await sent(key, String(min), min);
    const top = max === null ? Number.MAX_SAFE_INTEGER : max;
    await sent(key, String(top), top);
  });

  it("the page reads a number as it did: Number() of the text, so 1e2 is 100 and spaces around a figure are dropped", async () => {
    await sent("session_timeout_minutes", "1e2", 100);
    await sent("order_number_next", " 1234 ", 1234);
    await sent("request_days_default", "7.0", 7);
    await sent("backup_stale_hours", "0x10", 16);
    // The same reading puts 1e4 outside Session timeout's box, and it says so.
    await refused("session_timeout_minutes", "1e4", "Session timeout (minutes) must be a whole number from 5 to 1440.");
  });

  it("a refusal reads the rows again, as the blank box's refusal always did", async () => {
    const r = lift();
    await r.commit(rowOf("quote_valid_days"))("0");
    expect(r.load).toHaveBeenCalledTimes(1);
  });

  it("a box that is not a number is not judged: text, a checkbox and a select go as they are", async () => {
    const r = lift();
    await expect(r.commit(rowOf("company_name"))("")).resolves.toBe("");
    await expect(r.commit(rowOf("invoice_number_prefix"))("1.5")).resolves.toBe("1.5");
    expect(r.api.mock.calls.map((c) => (c as unknown[])[1])).toEqual([
      { method: "PUT", body: JSON.stringify({ key: "company_name", value: "" }) },
      { method: "PUT", body: JSON.stringify({ key: "invoice_number_prefix", value: "1.5" }) },
    ]);
  });

  it("a number row with no box (none exists) never sends a blank as 0: the blank text goes, which the server refuses", async () => {
    const r = lift();
    await r.commit({ key: "no_such_number_setting", label: "None", group: "System", value: 3 })(" ");
    expect(r.api.mock.calls).toEqual([["/api/admin/settings", { method: "PUT", body: JSON.stringify({ key: "no_such_number_setting", value: " " }) }]]);
    const schema = SETTINGS.session_timeout_minutes.schema;
    expect(schema.safeParse(" ").success).toBe(false);
  });
});
