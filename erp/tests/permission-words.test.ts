// The one sentence for a missing permission (ruling 13; WORDING.md 2.2, approved 2026-11-27).
// Sentences are spelled out, not read from the leaf.
import { describe, expect, it } from "vitest";
import { areaWord, denialSentence, permissionPhrase, specialActionName } from "@/lib/permission-words";

describe("the denial sentence", () => {
  it.each([
    ["receivables.view", "Requires the Receivables view permission."],
    ["orders.edit", "Requires the Orders edit permission."],
    ["certs.delete", "Requires the Certs delete permission."],
    ["action.void_shipper", 'Requires the "void shipper" special action.'],
    ["void_shipper", 'Requires the "void shipper" special action.'],
    ["action.edit_cert_results_after_print", 'Requires the "edit cert results after print" special action.'],
  ])("%s → %s", (key, sentence) => {
    expect(denialSentence(key)).toBe(sentence);
  });
  it("names two permissions both needed", () => {
    expect(denialSentence(["parts.view", "processes.view"])).toBe("Requires the Parts view and Processes view permissions.");
  });
  it("names two permissions of which either is enough", () => {
    expect(denialSentence(["orders.view", "quotes.view"], true)).toBe("Requires the Orders view or Quotes view permission.");
  });
  it("gives the phrase alone for a sentence of its own", () => {
    expect(permissionPhrase(["orders.view"])).toBe("the Orders view permission");
    expect(permissionPhrase(["action.override_credit_hold"])).toBe('the "override credit hold" special action');
  });
  it("names words as the Roles page does", () => {
    expect([areaWord("receivables"), specialActionName("run_qbo_export")]).toEqual(["Receivables", "run qbo export"]);
  });
  it("refuses no key and a mix of kinds", () => {
    expect(() => permissionPhrase([])).toThrow();
    expect(() => permissionPhrase(["orders.view", "action.void_order"])).toThrow();
  });
});

// Ruling 13, the owner's answer of 2026-11-30: a gate decided before the permission read lands says
// Loading…, and after a failed read says the permissions could not be loaded, carrying why.
import { gate, gateDo, heldKeys, permissionsFailed } from "@/lib/permission-ui";
describe("a gate before the read lands, and after it fails", () => {
  it("is closed and says Loading… while the read is out", () => {
    expect(gate(undefined, "orders.view")).toEqual({ allowed: false, disabled: true, title: "Loading…", unread: { kind: "pending" } });
  });
  it("is closed and says the permissions could not be loaded after a failed read, carrying the error", () => {
    expect(gateDo({ failedRead: "Request failed (502)" }, "void_shipper")).toEqual({
      allowed: false, disabled: true, title: "Your permissions could not be loaded.", unread: { kind: "failed", error: "Request failed (502)" },
    });
  });
  it("decides from the keys once they land, with no unread mark", () => {
    expect(gate(["orders.view"], "orders.view")).toEqual({ allowed: true, disabled: false, title: undefined });
    expect(gate([], "orders.view")).toEqual({ allowed: false, disabled: true, title: "Requires the Orders view permission." });
  });
  it("never reads a failed read as keys", () => {
    expect(heldKeys({ failedRead: "x" })).toEqual([]);
    expect([permissionsFailed({ failedRead: "x" }), permissionsFailed([]), permissionsFailed(undefined)]).toEqual([true, false, false]);
  });
});
