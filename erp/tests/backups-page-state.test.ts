import { describe, it, expect } from "vitest";
import { archiveTableNote, CHECKING_ARCHIVES, NO_ARCHIVES, runControlState } from "@/app/admin/backups/run-control-state";

/**
 * Issue #123 — the practice copy rendered an ENABLED "Back up now".
 *
 * Phase 8C made the backup routes production-only, and that works: the page shows an honest refusal
 * and no red staleness bar appears. But the button still rendered enabled over it, and the folder
 * showed a `…` placeholder — a control that can never work, presented as available, which is the
 * §5.16 shape ("a control the user cannot use is disabled and says why").
 *
 * The owner's ruling kept the NAV entry and forbade teaching `nav.ts` about practice mode (§8 — the
 * flag is never read in a client component), so the fix lives entirely in what the page learns from
 * the server: any 403 on the view endpoint means this page's actions cannot work, whatever the
 * cause, and the server's own sentence becomes the tooltip.
 *
 * Driven directly rather than through a DOM, the way `advanceBannerState` is — this repo has no DOM
 * test environment and splits the decision out of the component instead of adding one.
 */

const PRACTICE = "Backups are managed on the production copy only — the practice database is not backed up.";
const NO_PERM = 'Requires the "manage backups" special action.';
const open = { disabled: false, title: undefined };

describe("runControlState — the Back up now gate (#123)", () => {
  it("is enabled with a grant, no refusal, and nothing running", () => {
    expect(runControlState(open, false, null, true)).toEqual({ disabled: false, title: undefined });
  });

  it("disables and explains on the practice copy, using the server's own sentence", () => {
    expect(runControlState(open, false, PRACTICE, true)).toEqual({ disabled: true, title: PRACTICE });
  });

  it("disables and explains on a permission refusal, through the SAME branch", () => {
    // One path for both causes: the page never asks WHICH 403 it got, only that it got one.
    expect(runControlState({ disabled: true, title: "Requires the \"manage backups\" special action." }, false, NO_PERM, true))
      .toEqual({ disabled: true, title: NO_PERM });
  });

  it("lets the refusal win the tooltip even when the permission gate is also closed", () => {
    // The refusal is the more specific fact AND the actionable one — "use the production copy"
    // beats a generic permission line for someone who does hold the grant on the other copy.
    const closed = { disabled: true, title: "Requires the \"manage backups\" special action." };
    expect(runControlState(closed, false, PRACTICE, true).title).toBe(PRACTICE);
  });

  it("keeps the pre-existing gate and in-flight behaviour when nothing has been refused", () => {
    expect(runControlState({ disabled: true, title: "Requires the \"manage backups\" special action." }, false, null, true))
      .toEqual({ disabled: true, title: "Requires the \"manage backups\" special action." });
    expect(runControlState(open, true, null, true)).toEqual({ disabled: true, title: undefined });
  });

  /**
   * Codex, MR !131 — closed while the VIEW is unresolved.
   *
   * `/api/auth/me` and the view request are independent, and on the practice copy the view carries
   * an extra round trip (`assertNotPracticeDatabase`'s database-identity query), so permissions
   * routinely land first — leaving the gate open with both `view` and `refusal` still null. The
   * control flashed ENABLED in that window and would fire a POST refused by construction.
   */
  it("stays disabled while the view request is in flight, even with a grant and no refusal yet", () => {
    expect(runControlState(open, false, null, false)).toEqual({ disabled: true, title: "Loading…" });
  });

  it("opens once the view SETTLES — the gate is a window, not a wall", () => {
    expect(runControlState(open, false, null, true).disabled).toBe(false);
  });

  /**
   * Codex, MR !131 — a regression in the first version of this gate, which keyed on
   * `view !== null`. A transient non-403 failure left `view` null forever, and with no retry on the
   * mounted page the control stayed disabled reading "Loading…" until the operator reloaded the
   * browser. Settled-but-failed is not a reason to forbid the attempt: the POST does its own
   * practice and permission checks, so it is authoritative, and a brief blip should not cost the
   * shop its backup button.
   */
  it("re-opens after a SETTLED but failed load — a transient error is not a permanent lock", () => {
    // No refusal (the failure was a 500 or a network blip, not a 403), request finished, no view.
    expect(runControlState(open, false, null, true)).toEqual({ disabled: false, title: undefined });
  });

  // Bite-proof: the pre-fix behaviour was "enabled regardless of the refusal", so a helper that
  // ignored `refusal` would still pass every case above that does not involve one. This pins that
  // the refusal ALONE — with a wide-open gate and nothing running — is what closes the control.
  it("a refusal alone closes the control, which is the whole bug", () => {
    expect(runControlState(open, false, null, true).disabled).toBe(false);
    expect(runControlState(open, false, PRACTICE, true).disabled).toBe(true);
  });
});

describe("archiveTableNote — the line under the archive table (#706)", () => {
  it("says the archives are being checked until the first view request settles", () => {
    expect(archiveTableNote(false, null)).toBe(CHECKING_ARCHIVES);
  });
  it("says nothing once a refused or failed view settles: never loading forever (#123)", () => {
    expect(archiveTableNote(true, null)).toBeNull();
  });
  it("names an empty folder, and says nothing over a list of archives", () => {
    expect(archiveTableNote(true, 0)).toBe(NO_ARCHIVES);
    expect(archiveTableNote(true, 3)).toBeNull();
  });
});
