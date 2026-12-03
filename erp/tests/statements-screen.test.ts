import ts from "typescript";
import { describe, it, expect, vi } from "vitest";
import { previewPaneLine, printControlTitle, type StatementPreview } from "@/app/receivables/statements/Statements";
import { AS_OF_DATE, asOfRefusal, withoutAsOfRefusal } from "@/lib/statement-boxes";
import { callback, runNode, source } from "./helpers/lift-callback";

/**
 * Issue #137, defects 1 and 2 — the Print gate on the statements screen.
 *
 * Driven directly rather than through a DOM, the way `runControlState`
 * (tests/backups-page-state.test.ts) is: this repo has no DOM test environment
 * (`vitest.config.ts` sets `environment: "node"`) and the established answer is to split the
 * DECISION out of the component rather than add one.
 *
 * Defect 1: `loadPreview`'s catch set `loaded` back to true without clearing `preview`, and the
 * title chain never looked at either the error or the preview — so a preview that FAILED for the
 * new customer/date/options re-displayed the PREVIOUS one with Print live. The operator reviewed
 * the old result and archived statements for the new inputs.
 *
 * Defect 2: `familyKnown` only became true when the customer-options fetch SUCCEEDED, and that
 * fetch needs `customers.view` — so a `receivables.view`-only user arriving on a bookmarked
 * `?customerId=` had printing disabled forever, making a statement permission depend on an
 * unrelated one. The tri-state keeps round 4's protection while the lookup can still answer
 * ("pending") and falls open when it never can ("unknown").
 */

const PREVIEW: StatementPreview = {
  asOf: "2026-08-08",
  customer: { code: "ACME", name: "Acme Heat Treat", billTo: ["Acme Heat Treat"] },
  openItems: [],
  aging: {
    customerId: "c1", customerCode: "ACME", customerName: "Acme Heat Treat",
    current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, unapplied: 0, net: 0,
  },
  financeCharge: null,
  totalDue: 0,
};

/** The all-clear: every gate open, the family known, a matching preview on screen. */
const ready = {
  viewAllowed: true, viewTitle: undefined,
  customerId: "c1", asOf: "2026-11-27", familyLookup: "known" as const, loaded: true, preview: PREVIEW,
  perDivisionMode: false, runAllowed: true, runTitle: undefined, printing: false,
};

const PREVIEW_FAILED = "This customer's statement could not be loaded — try again before printing";

describe("printControlTitle — the Print gate (#137)", () => {
  it("enables Print when everything has landed", () => {
    expect(printControlTitle(ready)).toBeUndefined();
  });

  // (e) The two outermost branches still win first — a caller without receivables.view, and a
  // caller who has not picked anyone, are answered before anything about previews or families.
  it("still answers a missing permission and a missing customer FIRST", () => {
    expect(printControlTitle({ ...ready, viewAllowed: false, viewTitle: "Requires the Receivables view permission." }))
      .toBe("Requires the Receivables view permission.");
    // Even with everything else broken, the permission line is the one that shows.
    expect(printControlTitle({
      ...ready, viewAllowed: false, viewTitle: "Requires the Receivables view permission.",
      customerId: "", familyLookup: "pending", loaded: false, preview: null,
    })).toBe("Requires the Receivables view permission.");
    expect(printControlTitle({ ...ready, customerId: "" })).toBe("Pick a customer first");
    // ...and it beats the family/preview branches too.
    expect(printControlTitle({ ...ready, customerId: "", familyLookup: "pending", preview: null }))
      .toBe("Pick a customer first");
  });

  // (c) The lookup can still answer — hold the control, exactly as round 4 did. Which print path
  // is correct depends on whether this customer has divisions, and only that list knows.
  it("holds Print while the family lookup is PENDING", () => {
    expect(printControlTitle({ ...ready, familyLookup: "pending" }))
      .toBe("Checking whether this customer has divisions…");
  });

  // (b) THE #137 DEFECT 2 FIX. The lookup can never answer (no `customers.view`, or it failed), so
  // holding the control forever makes a statement permission depend on an unrelated one. Since
  // #136 the SERVER refuses an un-combined print for a customer with live divisions, so the client
  // gate is belt-and-braces and can fall open: a permanent lockout becomes an occasional refusal.
  it("falls OPEN when the family lookup can never answer", () => {
    expect(printControlTitle({ ...ready, familyLookup: "unknown" })).toBeUndefined();
    // Specifically NOT the pending sentence — that was the lockout.
    expect(printControlTitle({ ...ready, familyLookup: "unknown" }))
      .not.toBe("Checking whether this customer has divisions…");
  });

  // Falling open is not falling through: an unknown family still waits for the preview.
  it("still waits for the preview when the family lookup is unknown", () => {
    expect(printControlTitle({ ...ready, familyLookup: "unknown", loaded: false, preview: null }))
      .toBe("Loading this customer's statement…");
  });

  it("holds Print while the preview for the current inputs is still in flight", () => {
    expect(printControlTitle({ ...ready, loaded: false })).toBe("Loading this customer's statement…");
  });

  // (a) THE #137 DEFECT 1 FIX. `loadPreview`'s catch now clears `preview` inside its own
  // `isCurrent` guard, so a settled-but-empty preview is exactly "the request for THESE inputs
  // failed". Gating on `preview === null` rather than on `error` is deliberate: `error` is a
  // SHARED bucket the customers-options catch also writes, so gating on it would re-disable Print
  // for precisely the `customers.view`-less user defect 2 opens up.
  it("disables Print when the preview FAILED, instead of printing over the stale one", () => {
    expect(printControlTitle({ ...ready, preview: null })).toBe(PREVIEW_FAILED);
  });

  it("keeps the failed preview disabled even when everything else is ready to print", () => {
    // The pre-fix behaviour: `loaded` back to true, the previous customer's tables still on
    // screen, Print live. Every one of these would have been ENABLED.
    expect(printControlTitle({ ...ready, preview: null, familyLookup: "unknown" })).toBe(PREVIEW_FAILED);
    expect(printControlTitle({ ...ready, preview: null, perDivisionMode: true })).toBe(PREVIEW_FAILED);
    expect(printControlTitle({ ...ready, preview: null, printing: true })).toBe(PREVIEW_FAILED);
  });

  // (d) Unchanged: per-division printing archives N documents, so it needs `receivables.create` —
  // the same grant its endpoint requires. A view-only user must not see an ENABLED button, confirm
  // a multi-document print, and get a 403 (§5.16).
  it("keeps the per-division run-gate precedence exactly as it was", () => {
    const runClosed = { runAllowed: false, runTitle: "Requires the Receivables create permission." };
    expect(printControlTitle({ ...ready, perDivisionMode: true, ...runClosed }))
      .toBe("Requires the Receivables create permission.");
    // Only in per-division mode — the ordinary single print is gated on `view`, not `create`.
    expect(printControlTitle({ ...ready, perDivisionMode: false, ...runClosed })).toBeUndefined();
    // ...and it still beats the in-flight branch below it.
    expect(printControlTitle({ ...ready, perDivisionMode: true, ...runClosed, printing: true }))
      .toBe("Requires the Receivables create permission.");
  });

  it("reports an in-flight print last, as before", () => {
    expect(printControlTitle({ ...ready, printing: true })).toBe("Printing…");
  });
});

// Ruling 17 of the 2026-11-26 screen review, T63: the As of box cleared. Four things on this screen
// send the date: the preview read, Print statement, Print per division, and Run for everyone with a
// balance. Each used to send `""` and show the server's `"" is not a valid date (yyyy-mm-dd) for
// As-of date`. Now none sends anything while the box is blank, and each says `As of date is
// required.` where its own refusal already showed: the read on the read's line (`error`), the two
// prints on `printError`, the run on `runError`. Each handler is the component's own, run from its
// source over a hand-built environment (helpers/lift-callback).
describe("the As of box cleared (ruling 17, T63)", () => {
  const SCREEN = "app/receivables/statements/Statements.tsx";
  const REQUIRED = "As of date is required.";

  it("the leaf: a blank date is refused by the box's name, a date is not", () => {
    expect(AS_OF_DATE).toBe("As of date");
    expect(asOfRefusal("")).toBe(REQUIRED);
    expect(asOfRefusal("2026-11-27")).toBeNull();
  });

  /** The `useCallback` argument the screen declares as `loadPreview`, closed over `environment`. */
  function loadPreview(environment: Record<string, unknown>) {
    const file = source(SCREEN); let found: ts.Node | undefined;
    const walk = (n: ts.Node) => {
      if (ts.isVariableDeclaration(n) && n.name.getText(file) === "loadPreview" && n.initializer) found = n.initializer;
      ts.forEachChild(n, walk);
    };
    walk(file);
    if (!found) throw new Error("loadPreview is no longer declared in Statements.tsx");
    return runNode<() => Promise<void>>(found, file, { useCallback: (fn: unknown) => fn, ...environment });
  }
  function preview(asOf: string, customerId = "c1") {
    const api = vi.fn(async () => ({ customer: { code: "ACME" } }));
    const setError = vi.fn(); const setPreview = vi.fn(); const setLoaded = vi.fn();
    const load = loadPreview({
      latest: { next: () => 1, isCurrent: () => true }, viewAllowed: true, customerId, asOf,
      combineFamily: false, assessFinanceCharges: false, api, setError, setPreview, setLoaded, asOfRefusal, withoutAsOfRefusal,
    });
    return { load, api, setError, setPreview, setLoaded };
  }

  describe("the preview read", () => {
    it("a blank date sends no read, and lands as a refused read does: the sentence on the read's line, no preview, settled", async () => {
      const r = preview("");
      await r.load();
      expect(r.api).not.toHaveBeenCalled();
      expect(r.setError.mock.calls).toEqual([[REQUIRED]]);
      expect(r.setPreview.mock.calls).toEqual([[null]]);
      expect(r.setLoaded.mock.calls.at(-1)).toEqual([true]);
    });
    it("a date is read, and its landing clears the line", async () => {
      const r = preview("2026-11-27");
      await r.load();
      expect(r.api.mock.calls).toEqual([["/api/receivables/statements?customerId=c1&asOf=2026-11-27&combineFamily=false&assessFinanceCharges=false"]]);
      expect(r.setError.mock.calls).toEqual([[withoutAsOfRefusal], [null]]);
    });
    // Second review, a remaining case: with a customer picked and the date filled again, the read
    // is sent, and until it lands the line still held `As of date is required.` over a filled box
    // (for as long as a stalled read takes: the fetcher sets no timeout). The read gives up that
    // sentence, and only it, as it starts; its landing then writes the line as before.
    it("a date's read takes the As of sentence off its line as it starts, before it lands", async () => {
      let land: (value: { customer: { code: string } }) => void = () => {};
      const r = preview("2026-11-27");
      r.api.mockImplementationOnce(() => new Promise((resolve) => { land = resolve; }));
      const running = r.load();
      await Promise.resolve();
      expect(r.api).toHaveBeenCalledOnce();
      expect(r.setError.mock.calls).toEqual([[withoutAsOfRefusal]]);
      expect(withoutAsOfRefusal("Request failed (503)")).toBe("Request failed (503)");
      land({ customer: { code: "ACME" } });
      await running;
      expect(r.setError.mock.calls).toEqual([[withoutAsOfRefusal], [null]]);
    });
    // Review fix (a): the sentence stood on the read's line after the customer was cleared, and
    // stayed over a refilled date until a customer was picked again. With no customer no read is
    // wanted, so no refusal of one stands: the read's own path takes exactly that sentence off its
    // line, through an updater, and leaves any other message (a read the server refused) as it is.
    it.each(["", "2026-11-27"])("with no customer picked nothing is read and nothing new is said (date %j), and only the As of sentence leaves the read's line", async (asOf) => {
      const r = preview(asOf, "");
      await r.load();
      expect(r.api).not.toHaveBeenCalled();
      expect(r.setPreview.mock.calls).toEqual([[null]]); expect(r.setLoaded.mock.calls).toEqual([[false]]);
      expect(r.setError).toHaveBeenCalledOnce();
      const updater = r.setError.mock.calls[0][0] as (current: string | null) => string | null;
      expect(typeof updater).toBe("function");
      expect(updater(REQUIRED)).toBeNull();
      expect(updater("Request failed (503)")).toBe("Request failed (503)");
      expect(updater(null)).toBeNull();
    });
  });

  // Review fix: a line that holds exactly the As of sentence may be cleared once the box holds a
  // date; nothing else on it may.
  describe("the leaf: withoutAsOfRefusal", () => {
    it("answers null for exactly the sentence", () => {
      expect(withoutAsOfRefusal(REQUIRED)).toBeNull();
      expect(withoutAsOfRefusal(asOfRefusal(""))).toBeNull();
    });
    it("answers any other message unchanged, and null as null", () => {
      const server = '"" is not a valid date (yyyy-mm-dd) for As-of date';
      for (const message of [server, "Request failed (503)", "Print failed (500)", `${REQUIRED} `, `Run: ${REQUIRED}`, ""]) {
        expect(withoutAsOfRefusal(message)).toBe(message);
      }
      expect(withoutAsOfRefusal(null)).toBeNull();
    });
  });

  // Review fix (b): Run or a Print clicked with the box blank left the sentence on `runError` /
  // `printError` until the next run or print, over a box that by then held a date. The box's own
  // change handler, given a date, takes exactly that sentence off the two action lines. It writes
  // neither line otherwise and never the read's line: the environment hands it no `setError`, so a
  // write to it would throw here.
  describe("the As of box's change handler", () => {
    function change(next: string) {
      const setAsOf = vi.fn(); const setRunError = vi.fn(); const setPrintError = vi.fn();
      callback<(next: string) => void>(SCREEN, "StatementsScreen", "changeAsOf", {
        setAsOf, setRunError, setPrintError, asOfRefusal, withoutAsOfRefusal,
      })(next);
      return { setAsOf, setRunError, setPrintError };
    }
    it("given a date: the box takes it, and only the As of sentence leaves the run's line and the prints' line", () => {
      const r = change("2026-11-27");
      expect(r.setAsOf.mock.calls).toEqual([["2026-11-27"]]);
      for (const setter of [r.setRunError, r.setPrintError]) {
        expect(setter).toHaveBeenCalledOnce();
        const updater = setter.mock.calls[0][0] as (current: string | null) => string | null;
        expect(typeof updater).toBe("function");
        expect(updater(REQUIRED)).toBeNull();
        expect(updater("The browser blocked the print window — the document was archived and is in Saved statements.")).toBe(
          "The browser blocked the print window — the document was archived and is in Saved statements.");
        expect(updater("Request failed (503)")).toBe("Request failed (503)");
        expect(updater(null)).toBeNull();
      }
    });
    it("cleared: the box takes the blank and neither line is written, so a sentence standing there stays", () => {
      const r = change("");
      expect(r.setAsOf.mock.calls).toEqual([[""]]);
      expect(r.setRunError).not.toHaveBeenCalled(); expect(r.setPrintError).not.toHaveBeenCalled();
    });
    it("the box's onChange is that handler", () => {
      const text = source(SCREEN).getFullText();
      expect(text).toContain('<input type="date" value={asOf} onChange={(e) => changeAsOf(e.target.value)}');
    });
  });

  describe("Print statement", () => {
    async function print(asOf: string) {
      const trackedFetch = vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ error: "refused by the server" }) }));
      const setPrinting = vi.fn(); const setPrintError = vi.fn();
      await callback<() => Promise<void>>(SCREEN, "StatementsScreen", "printSingle", {
        asOf, customerId: "c1", combineFamily: false, assessFinanceCharges: false,
        trackedFetch, setPrinting, setPrintError, setDocsRefresh: vi.fn(), asOfRefusal,
      })();
      return { trackedFetch, setPrinting, setPrintError };
    }
    it("a blank date sends no print and says so on the print's own line", async () => {
      const r = await print("");
      expect(r.trackedFetch).not.toHaveBeenCalled(); expect(r.setPrinting).not.toHaveBeenCalled();
      expect(r.setPrintError.mock.calls).toEqual([[REQUIRED]]);
    });
    it("a date is sent", async () => {
      const r = await print("2026-11-27");
      expect(r.trackedFetch).toHaveBeenCalledOnce();
      expect(JSON.parse((r.trackedFetch.mock.calls[0] as unknown as [string, { body: string }])[1].body).asOf).toBe("2026-11-27");
    });
  });

  describe("Print per division", () => {
    async function print(asOf: string) {
      const api = vi.fn(async () => []); const askConfirm = vi.fn(async () => true);
      const setPrinting = vi.fn(); const setPrintError = vi.fn();
      await callback<() => Promise<void>>(SCREEN, "StatementsScreen", "printPerDivision", {
        asOf, customerId: "c1", assessFinanceCharges: false, familyMembers: [{ id: "c2", code: "DIV", active: true }],
        askConfirm, perDivisionConfirm: () => ({ title: "t", body: "b" }), api,
        setPrinting, setPrintError, setPerDivision: vi.fn(), setDocsRefresh: vi.fn(), asOfRefusal,
      })();
      return { api, askConfirm, setPrinting, setPrintError };
    }
    it("a blank date asks nothing, sends nothing and says so on the print's own line", async () => {
      const r = await print("");
      expect(r.askConfirm).not.toHaveBeenCalled(); expect(r.api).not.toHaveBeenCalled(); expect(r.setPrinting).not.toHaveBeenCalled();
      expect(r.setPrintError.mock.calls).toEqual([[REQUIRED]]);
    });
    it("a date is asked about and sent", async () => {
      const r = await print("2026-11-27");
      expect(r.askConfirm).toHaveBeenCalledOnce(); expect(r.api).toHaveBeenCalledOnce();
      expect(JSON.parse((r.api.mock.calls[0] as unknown as [string, { body: string }])[1].body).asOf).toBe("2026-11-27");
    });
  });

  describe("Run for everyone with a balance", () => {
    async function runIt(asOf: string) {
      const api = vi.fn(async () => []); const askConfirm = vi.fn(async () => true);
      const setRunning = vi.fn(); const setRunError = vi.fn();
      await callback<() => Promise<void>>(SCREEN, "StatementsScreen", "runForEveryone", {
        asOf, assessFinanceCharges: false, askConfirm, runConfirm: () => ({ title: "t", body: "b" }), api,
        setRunning, setRunError, setRunResult: vi.fn(), setDocsRefresh: vi.fn(), asOfRefusal,
      })();
      return { api, askConfirm, setRunning, setRunError };
    }
    it("a blank date asks nothing, sends nothing and says so on the run's own line", async () => {
      const r = await runIt("");
      expect(r.askConfirm).not.toHaveBeenCalled(); expect(r.api).not.toHaveBeenCalled(); expect(r.setRunning).not.toHaveBeenCalled();
      expect(r.setRunError.mock.calls).toEqual([[REQUIRED]]);
    });
    it("a date is asked about and sent", async () => {
      const r = await runIt("2026-11-27");
      expect(r.askConfirm).toHaveBeenCalledOnce(); expect(r.api).toHaveBeenCalledOnce();
      expect(JSON.parse((r.api.mock.calls[0] as unknown as [string, { body: string }])[1].body).asOf).toBe("2026-11-27");
    });
  });
});

// Owner, 2026-11-27 (ruling 17's plan, PR 3 Task 0b). With a customer picked and the As of box
// blank, Print's title and the Preview pane both said the statement "could not be loaded", though
// no read was tried. The owner's words: the title `Enter an As of date first`, the pane `Enter an
// As of date to see this customer's statement.` in the history pane's muted grey. Both are decided
// from the box (`asOfRefusal`), never from the banner's text; "could not be loaded" stays for a
// read that was sent and failed.
describe("a customer picked and the As of box blank (Task 0b)", () => {
  const BLANK_TITLE = "Enter an As of date first";
  const BLANK_PANE = "Enter an As of date to see this customer's statement.";
  const SCREEN_TEXT = () => source("app/receivables/statements/Statements.tsx").getFullText();

  describe("Print's title", () => {
    // What the screen holds once the preview read has landed a blank date: settled, no preview.
    const blank = { ...ready, asOf: "", loaded: true, preview: null };
    it("names the date, where it said the statement could not be loaded", () => {
      expect(printControlTitle(blank)).toBe(BLANK_TITLE);
    });
    it("names the date whatever the two async facts say: no read is wanted for a blank date", () => {
      for (const familyLookup of ["pending", "known", "unknown"] as const) {
        for (const loaded of [false, true]) {
          for (const preview of [null, PREVIEW]) {
            expect(printControlTitle({ ...blank, familyLookup, loaded, preview }), `${familyLookup} ${loaded} ${preview === null}`).toBe(BLANK_TITLE);
          }
        }
      }
    });
    it("closes Print in the render the box goes blank, the old preview still on screen", () => {
      // Before this rung the title was undefined here until the read's effect cleared the preview.
      expect(printControlTitle({ ...ready, asOf: "" })).toBe(BLANK_TITLE);
    });
    it("comes ahead of the per-division grant and the in-flight print", () => {
      expect(printControlTitle({ ...blank, preview: PREVIEW, perDivisionMode: true, runAllowed: false, runTitle: "Requires the Receivables create permission." })).toBe(BLANK_TITLE);
      expect(printControlTitle({ ...blank, preview: PREVIEW, printing: true })).toBe(BLANK_TITLE);
    });
    it("the permission and the customer still answer first", () => {
      expect(printControlTitle({ ...blank, viewAllowed: false, viewTitle: "Requires the Receivables view permission." })).toBe("Requires the Receivables view permission.");
      expect(printControlTitle({ ...blank, customerId: "" })).toBe("Pick a customer first");
    });
    it("with a date, every title is as it was", () => {
      expect(printControlTitle(ready)).toBeUndefined();
      expect(printControlTitle({ ...ready, familyLookup: "pending" })).toBe("Checking whether this customer has divisions…");
      expect(printControlTitle({ ...ready, loaded: false })).toBe("Loading this customer's statement…");
      expect(printControlTitle({ ...ready, preview: null })).toBe(PREVIEW_FAILED);
      expect(printControlTitle({ ...ready, perDivisionMode: true, runAllowed: false, runTitle: "Requires the Receivables create permission." })).toBe("Requires the Receivables create permission.");
      expect(printControlTitle({ ...ready, printing: true })).toBe("Printing…");
    });
    it("the screen hands the title its date", () => {
      expect(SCREEN_TEXT()).toMatch(/printControlTitle\(\{\s*viewAllowed, viewTitle: viewGate\.title, customerId, asOf, familyLookup, loaded, preview,/);
    });
  });

  describe("the Preview pane's line", () => {
    const REQUIRED = "As of date is required.";
    const FAILED = { text: "This customer's statement could not be loaded.", refusal: true };
    const pane = (over: Partial<Parameters<typeof previewPaneLine>[0]>) =>
      previewPaneLine({ asOf: "2026-11-27", loaded: true, preview: PREVIEW, error: null, ...over });

    it("a blank date: the owner's sentence, not a refusal, as the read's landing leaves the screen", () => {
      expect(pane({ asOf: "", loaded: true, preview: null, error: REQUIRED })).toEqual({ text: BLANK_PANE, refusal: false });
    });
    it("a blank date says so whatever else the screen holds", () => {
      for (const loaded of [false, true]) {
        for (const preview of [null, PREVIEW]) {
          for (const error of [null, REQUIRED, "Request failed (503)"]) {
            expect(pane({ asOf: "", loaded, preview, error }), `${loaded} ${preview === null} ${error}`).toEqual({ text: BLANK_PANE, refusal: false });
          }
        }
      }
    });
    it("a read that was sent and failed still says so, in red", () => {
      expect(pane({ loaded: true, preview: null, error: "Request failed (503)" })).toEqual(FAILED);
      expect(pane({ loaded: true, preview: null, error: null })).toEqual(FAILED);
      // Decided from the box, never from the banner: the As of sentence standing on the banner
      // over a box that holds a date does not make a failed read read as a blank date.
      expect(pane({ loaded: true, preview: null, error: REQUIRED })).toEqual(FAILED);
    });
    it("a read still out says Loading…, and a preview that landed needs no line", () => {
      expect(pane({ loaded: false, preview: null, error: null })).toEqual({ text: "Loading…", refusal: false });
      expect(pane({ loaded: false, preview: null, error: "Request failed (503)" })).toBeNull();
      expect(pane({ loaded: true, preview: PREVIEW, error: null })).toBeNull();
    });
    it("the pane draws that line, grey as the history pane's own line unless it is a refusal, and no statement beside a blank date", () => {
      const text = SCREEN_TEXT();
      expect(text).toContain('<p className="text-sm text-ink-500">Pick a customer to see its statement history.</p>');
      expect(text).toContain('{paneLine && <p className={paneLine.refusal ? "text-sm text-red-700" : "text-sm text-ink-500"}>{paneLine.text}</p>}');
      expect(text).toContain("const paneLine = previewPaneLine({ asOf, loaded, preview, error });");
      expect(text).toContain("{paneLine === null && loaded && preview && (");
      expect(text).not.toContain("could not be loaded.</p>");
    });
  });
});
