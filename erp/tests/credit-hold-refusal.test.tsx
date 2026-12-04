// R5 of the 2026-11-26 screen review's wording (WORDING-TABLE.md, section R): the saved shipment
// shows the server's credit-hold refusal as New shipment does,
//
//   ACME · Acme Corp is on credit hold — see their record to lift it.
//
// with the customer's record linked, where it printed the server's sentence raw, a path holding the
// customer's internal id included. The server's sentence is the transport and is unchanged: it is
// stated once, in the leaf `src/lib/credit-hold-refusal.ts`, which also reads it back, and one
// element (`RefusalText`) draws what the leaf read. New shipment's banner, the saved shipment's
// banner (Add order's refusals) and `PanelMessage` (Save lines' refusals) all draw through it.
//
// vitest has no DOM, so no click runs here. The leaf and the two elements are rendered on their
// own, and the three pages are read as syntax trees for which element draws each message. That
// the server's three doors answer the sentence the leaf reads is in tests/shipper-children.test.ts
// and tests/shippers.test.ts, which feed each real refusal through the leaf. No flow drives a
// refused Add order or Save lines on a held customer: a browser would have to place the hold after
// the page was read (the page closes both controls up front for an actor without the override).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PanelMessage } from "@/components/PanelMessage";
import { RefusalText } from "@/components/RefusalText";
import { creditHoldRefusal, readCreditHoldRefusal } from "@/lib/credit-hold-refusal";
import { jsxTags } from "./helpers/jsx-source";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ACME = { id: "cm123abc", code: "ACME", name: "Acme Corp" };
const SERVER = "ACME · Acme Corp is on credit hold — see /customers/cm123abc to lift it";
const SHOWN = "ACME · Acme Corp is on credit hold — see their record to lift it.";
const LINK = '<a class="underline" href="/customers/cm123abc">see their record</a>';

const textOf = (markup: string): string => markup.replace(/<[^>]+>/g, "");
const source = (path: string): string => readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), "utf8");

describe("the credit-hold refusal's leaf", () => {
  it("states the server's sentence once: the customer named, and the path to their record", () => {
    expect(creditHoldRefusal(ACME)).toBe(SERVER);
  });

  it("reads that sentence back as the words before the link and the record's path", () => {
    expect(readCreditHoldRefusal(SERVER)).toEqual({ lead: "ACME · Acme Corp is on credit hold", href: "/customers/cm123abc" });
    // Whatever the customer is called, a name holding the sentence's own dash included.
    const odd = { id: "c-9", code: "A — B", name: "see /customers/x to lift it Ltd" };
    expect(readCreditHoldRefusal(creditHoldRefusal(odd)))
      .toEqual({ lead: "A — B · see /customers/x to lift it Ltd is on credit hold", href: "/customers/c-9" });
  });

  it.each([
    ["another refusal", "A reason is required to override a credit hold"],
    ["the order entry warning, which names no record", "ACME · Acme Corp is on credit hold"],
    ["the sentence inside a list of refusals", `Line 1: ship-now quantity must be a whole number.\n${SERVER}`],
    ["a path that is not a customer's", "ACME · Acme Corp is on credit hold — see /orders/o1 to lift it"],
    ["a path with a space in it", "ACME · Acme Corp is on credit hold — see /customers/a b to lift it"],
    // The link's target is a customer's id and nothing more: a path that could climb, carry a
    // query or a fragment, or go deeper is not this sentence, so it shows as text with no link.
    ["a path that climbs", "ACME · Acme Corp is on credit hold — see /customers/../admin to lift it"],
    ["a path with a query", "ACME · Acme Corp is on credit hold — see /customers/cm1?next=x to lift it"],
    ["a path with a fragment", "ACME · Acme Corp is on credit hold — see /customers/cm1#x to lift it"],
    ["a deeper path", "ACME · Acme Corp is on credit hold — see /customers/cm1/edit to lift it"],
    ["the sentence with anything after it", `${SERVER}. Ask the office.`],
    ["the sentence already as a screen shows it", SHOWN],
    ["nothing", ""],
  ])("reads nothing from %s", (_what, message) => {
    expect(readCreditHoldRefusal(message)).toBeNull();
  });
});

describe("RefusalText", () => {
  it("shows the credit-hold refusal as the approved sentence, word for word, with no path in it", () => {
    const html = renderToStaticMarkup(createElement(RefusalText, { message: SERVER }));
    expect(textOf(html)).toBe(SHOWN);
    expect(html).not.toContain("see /customers/");
  });

  it("links the customer's record from the words New shipment has always linked", () => {
    expect(renderToStaticMarkup(createElement(RefusalText, { message: SERVER })))
      .toBe(`ACME · Acme Corp is on credit hold — ${LINK} to lift it.`);
  });

  it.each([
    ["Customer is required."],
    ["First.\nSecond."],
    ["A reason is required to override a credit hold"],
    [""],
  ])("shows any other message as it is: %j", (message) => {
    expect(renderToStaticMarkup(createElement(RefusalText, { message }))).toBe(message);
  });
});

describe("PanelMessage", () => {
  it("draws the credit-hold refusal inside its own alert: the same element, the same classes, the link within", () => {
    expect(renderToStaticMarkup(createElement(PanelMessage, { message: SERVER })))
      .toBe(`<p role="alert" class="mt-1 whitespace-pre-line text-sm text-red-700">ACME · Acme Corp is on credit hold — ${LINK} to lift it.</p>`);
  });

  it("still draws nothing for no message, and any other message as text", () => {
    expect(renderToStaticMarkup(createElement(PanelMessage, { message: null }))).toBe("");
    expect(renderToStaticMarkup(createElement(PanelMessage, { message: "Refused for a reason." })))
      .toBe('<p role="alert" class="mt-1 whitespace-pre-line text-sm text-red-700">Refused for a reason.</p>');
  });
});

describe("where the credit-hold refusal is drawn", () => {
  const NEW = "src/app/shipping/new/NewShipment.tsx";
  const SAVED = "src/app/shipping/[id]/ShipmentDetail.tsx";
  const PANEL = "src/app/shipping/[id]/ShipmentOrderPanel.tsx";
  const drawn = (file: string) => jsxTags(file).filter((t) => t.name === "RefusalText").map((t) => t.attr("message"));

  it("New shipment's banner draws through the shared element, and keeps no copy of its own", () => {
    expect(drawn(NEW)).toEqual(['error ?? permsError ?? ""']);
    expect(source(NEW)).not.toMatch(/ErrorText|to lift it/);
  });

  it("the saved shipment's banner, where Add order's refusals show, draws through it too", () => {
    expect(drawn(SAVED)).toEqual(['error ?? permsError ?? ""']);
    // The banner is still the one refusal paragraph it was, shown while either sentence stands.
    expect(source(SAVED).replace(/\s+/g, " ")).toContain(
      '{(error ?? permsError) && ( <p className={`${NOTICE.refusal} mb-3`}><RefusalText message={error ?? permsError ?? ""} /></p> )}');
  });

  it("Save lines' refusals show in the Lines grid's PanelMessage, which draws through it", () => {
    // The grid's slot is pinned by tests/shipment-panel-messages.test.ts (`PanelMessage:saveMessage`).
    expect(source(PANEL)).toContain('import { PanelMessage } from "@/components/PanelMessage";');
    expect(jsxTags("src/components/PanelMessage.tsx").filter((t) => t.name === "RefusalText").map((t) => t.attr("message")))
      .toEqual(["message"]);
  });

  it("no page builds the path itself: the sentence and its reading live in the leaf alone", () => {
    for (const file of [NEW, SAVED, PANEL, "src/components/PanelMessage.tsx", "src/components/RefusalText.tsx", "src/server/shippers.ts"]) {
      expect(source(file), file).not.toMatch(/to lift it\$|see \/customers\//);
    }
    expect(source("src/server/shippers.ts")).toContain("throw new HttpError(400, creditHoldRefusal(customer));");
  });
});
