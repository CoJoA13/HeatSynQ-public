// Void order asks its reason in a dialog that lives in the Shell (Codex on PR #1194, the same gap as Mark
// settled): Back while it is open unmounts the hub and the answer still lands, so the handler proves the
// hub is mounted after the dialog and before the DELETE.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = readFileSync("src/app/orders/[id]/page.tsx", "utf8");

describe("the hub's Void order", () => {
  it("deletes only while the hub that asked is still mounted", () => {
    const body = page.slice(page.indexOf("async function voidAction()"), page.indexOf("async function settleAction()"));
    const asked = body.indexOf("await askReason(");
    const checked = body.indexOf("if (!mounted.current) return;");
    expect(asked).toBeGreaterThan(-1);
    expect(checked).toBeGreaterThan(asked);
    expect(body.indexOf('method: "DELETE"')).toBeGreaterThan(checked);
    expect(page).toContain("useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);");
  });
});
