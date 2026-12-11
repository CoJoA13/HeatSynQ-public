// The order hub offers Mark settled (#1180, owner rulings 2026-12-10) only when the order read says the
// order is settleable, behind the unlock_invoice special action, asking a reason first.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = readFileSync("src/app/orders/[id]/page.tsx", "utf8");
const squeezed = (text: string) => text.replace(/\s+/g, "");

describe("the hub's Mark settled", () => {
  it("is in More actions only while the read says settleable, gated on unlock_invoice", () => {
    expect(squeezed(page)).toContain(squeezed(`...(settleable ? [{ label: "Mark settled", sub: "Returns the order to Invoiced", disabled: settleGate.disabled,
              title: settleGate.title, onSelect: () => void settleAction() }] : [])`));
    expect(page).toContain('const settleGate = gateDo(perms, "unlock_invoice");');
    expect(page).toContain("setSettleable(o.settleable);");
  });

  it("asks a reason with the approved sentence, then posts it", () => {
    expect(page).toContain("`Order #${order.orderNumber} returns to Invoiced and leaves Backlog and Open orders.`");
    expect(page).toContain('blankRefusal: "A reason is required to mark an order settled."');
    expect(page).toContain("api(`/api/orders/${id}/settle`, { method: \"POST\", body: JSON.stringify({ reason }) })");
  });

  // Codex on PR #1194: the dialog lives in the Shell, so Back while it is open unmounts the hub and the
  // answer still lands; the handler proves the hub is mounted after the dialog, before the POST.
  it("posts only while the hub that asked is still mounted", () => {
    const body = page.slice(page.indexOf("async function settleAction()"), page.indexOf("const [linkInput"));
    const asked = body.indexOf("await askReason(");
    const checked = body.indexOf("if (!mounted.current) return;");
    expect(asked).toBeGreaterThan(-1);
    expect(checked).toBeGreaterThan(asked);
    expect(body.indexOf("/settle`")).toBeGreaterThan(checked);
    expect(page).toContain("useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);");
  });
});
