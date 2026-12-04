// A read owns its error line and an action owns its own; a row's refusal shows beside its row
// (CLAUDE.md: "Every read owns its line and a success clears only its own", and ruling R1 of the
// 2026-10-22 review). Five sites the 2026-11-26 screen review found sharing one state or writing
// the page banner:
//
//   - the order hub's Invoices section: the list read and Create invoice;
//   - the Orders board: the board read and Save view, Set as default, Delete view;
//   - the quotes list: the list read and a row's follow-up date;
//   - the receipt batch: Void payment, a row's action, on the banner;
//   - the customer page: Addresses' and Contacts' row actions and cells, on the banner.
//
// vitest has no renderer for these pages, so the wiring is read from the parsed source, as
// tests/money-panel-messages.test.ts reads the invoice's and the batch's.
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { component, nestedFunction, panelMessages, stateSlots } from "./helpers/panel-slots";

/** The text of `const <name> = …` declared in the component. */
function declared(fn: ts.FunctionDeclaration, file: ts.SourceFile, name: string): string {
  let text = "";
  const walk = (n: ts.Node) => {
    if (!text && ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name) text = n.getText(file);
    ts.forEachChild(n, walk);
  };
  walk(fn.body!);
  if (!text) throw new Error(`Missing declaration ${name}`);
  return text;
}

/** Every call of the bare identifier `name` in the component, as its argument texts. */
function callsOf(fn: ts.FunctionDeclaration, file: ts.SourceFile, name: string): string[][] {
  const out: string[][] = [];
  const walk = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === name) out.push(n.arguments.map((a) => a.getText(file)));
    ts.forEachChild(n, walk);
  };
  walk(fn.body!);
  return out;
}

const writesBanner = /\bsetError\(/;

describe("the order hub's Invoices section: the list read and Create invoice", () => {
  const { file, fn } = component("app/orders/[id]/InvoicesSection.tsx", "InvoicesSection");
  it("keeps a slot for the read apart from the create's", () => {
    expect(stateSlots(fn, file)).toContainEqual(["loadError", "setLoadError"]);
    expect(stateSlots(fn, file)).toContainEqual(["error", "setError"]);
  });
  it("the read writes and clears its own slot alone", () => {
    const load = declared(fn, file, "load");
    expect(load).toContain("setLoadError((e as Error).message)");
    expect(load).toContain("setLoadError(null)");
    expect(load).not.toMatch(writesBanner);
  });
  it("Create invoice writes its own slot alone, cleared when a create is sent", () => {
    const create = nestedFunction(fn, file, "createInvoice");
    expect(create).toMatch(writesBanner);
    expect(create).toContain("setError(null)");
    expect(create).not.toContain("setLoadError(");
  });
  it("the button closes for a failed read, never for a refused create", () => {
    for (const name of ["hasLiveInvoice", "createTitle"]) {
      const text = declared(fn, file, name);
      expect(text, name).toContain("loadError");
      expect(text.replace(/loadError/g, ""), name).not.toMatch(/\berror\b/);
    }
  });
  it("draws the create's refusal beside its button", () => {
    expect(panelMessages(fn, file)).toEqual(["error"]);
  });
});

describe("the Orders board: the board read and the saved-view actions", () => {
  const { file, fn } = component("app/page.tsx", "OrdersPage");
  it.each(["saveView", "setSelectedDefault", "updateSelectedView", "deleteSelectedView"])("%s reports in the views bar", (action) => {
    const text = nestedFunction(fn, file, action);
    expect(text).toContain("setViewError(");
    expect(text).not.toMatch(writesBanner);
  });
  it("the board read keeps the banner, and never touches the bar's line", () => {
    const load = declared(fn, file, "load");
    expect(load).toMatch(writesBanner);
    expect(load).not.toContain("setViewError(");
  });
});

describe("the quotes list: the list read and a row's follow-up date", () => {
  const { file, fn } = component("app/quotes/Quotes.tsx", "Quotes");
  it("a follow-up change reports on its row, never the banner", () => {
    expect(stateSlots(fn, file)).toContainEqual(["followUpMessages", "setFollowUpMessages"]);
    const bump = nestedFunction(fn, file, "bumpFollowUp");
    expect(bump).toContain("setFollowUpMessages(");
    expect(bump).toContain("startingRowAction(");
    expect(bump).not.toMatch(writesBanner);
  });
  it("the list read never touches a row's message", () => {
    const load = declared(fn, file, "loadList");
    expect(load).toMatch(writesBanner);
    expect(load).not.toContain("setFollowUpMessages(");
  });
  it("draws a row's message under the row, and an unlisted row's beside the table", () => {
    expect(panelMessages(fn, file)).toEqual([
      "unlistedRowMessages(followUpMessages, rows.map((r) => r.id))",
      "rowMessageText(followUpMessages, r.id)",
    ]);
  });
});

describe("the receipt batch: Void payment", () => {
  const { file, fn } = component("app/receivables/batches/[id]/BatchDetail.tsx", "BatchDetail");
  it("reports on the payment's row, never the banner", () => {
    expect(stateSlots(fn, file)).toContainEqual(["paymentMessages", "setPaymentMessages"]);
    const text = nestedFunction(fn, file, "voidPaymentAction");
    expect(text).toContain("setPaymentMessages(");
    expect(text).toContain("startingRowAction(");
    expect(text).not.toMatch(writesBanner);
  });
  it("draws it under the payment, and an unlisted payment's under the table", () => {
    expect(panelMessages(fn, file)).toEqual([
      "addPaymentMessage",
      "rowMessageText(paymentMessages, p.id)",
      "unlistedRowMessages(paymentMessages, batch.payments.map((p) => p.id))",
    ]);
  });
});

describe("the customer page: Addresses and Contacts", () => {
  const { file, fn } = component("app/customers/[id]/page.tsx", "CustomerDetail");
  it("each card holds its own slot and draws it", () => {
    expect(stateSlots(fn, file)).toContainEqual(["addressMessage", "setAddressMessage"]);
    expect(stateSlots(fn, file)).toContainEqual(["contactMessage", "setContactMessage"]);
    expect(panelMessages(fn, file)).toEqual(["addressMessage", "contactMessage"]);
  });
  it("every row action goes through call() with its card's setter", () => {
    const calls = callsOf(fn, file, "call");
    expect(calls).toHaveLength(5);
    const cardOf = (path: string) => (path.includes("/addresses") ? "setAddressMessage" : path.includes("/contacts") ? "setContactMessage" : "?");
    for (const args of calls) expect(args[2], args[0]).toBe(cardOf(args[0]));
    expect(calls.filter((a) => a[2] === "setAddressMessage")).toHaveLength(3);
    expect(calls.filter((a) => a[2] === "setContactMessage")).toHaveLength(2);
  });
  it("call() reports the write to the card; only the page's read after it stays on the banner", () => {
    const text = nestedFunction(fn, file, "call");
    expect(text).toContain("report((e as Error).message)");
    expect(text).toContain("report(null)");
    expect(text).toContain("report(lost.message)");
    expect(text.match(/\bsetError\(/g)).toHaveLength(1);
    expect(text).toContain("setError(`Saved, but the page could not be refreshed");
  });
  it.each([
    ["saveAddressField", "setAddressMessage"], ["saveContactField", "setContactMessage"], ["toggleContactFlag", "setContactMessage"],
  ])("%s reports in its card", (name, setter) => {
    const text = nestedFunction(fn, file, name);
    expect(text).toContain(`${setter}((e as Error).message)`);
    expect(text).toContain(`${setter}(null)`);
    expect(text).not.toMatch(writesBanner);
  });
});
