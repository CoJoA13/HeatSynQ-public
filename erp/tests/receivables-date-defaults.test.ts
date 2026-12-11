// #1145 (owner rulings 2026-12-05): New batch's Deposit date and Add payment's Received date start
// at today's date, shown in the box and editable, the app's UTC day (`todayDateOnly`, #526), kept
// from the moment the form opened (the New shipment, Statements and Aging precedent); after Add
// payment lands the Received date goes back to the then-current today. Each case runs the
// component's own source: the `useState` initializer as written, and `addPayment` through
// helpers/lift-callback.
//
// The clock is set to 03:30 UTC on 5 December, which is still 4 December in Central time, and the
// process's zone to the plant's, so a default read on the local day reads 2026-12-04 and fails.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ts from "typescript";
import { formatDateOnly, todayDateOnly } from "../src/lib/business-days";
import { decimalRefusal } from "../src/lib/decimal-entry";
import { PAYMENT_AMOUNT, PAYMENT_REFERENCE } from "../src/lib/money-boxes";
import { textRefusal } from "../src/lib/text-entry";
import { callback, source } from "./helpers/lift-callback";
import { all, run } from "./helpers/source-lift";

const LIST = "app/receivables/ReceivablesList.tsx";
const BATCH = "app/receivables/batches/[id]/BatchDetail.tsx";
const EVENING_UTC = "2026-12-05T03:30:00Z"; // 9:30 PM Central on 4 December
const UTC_DAY = "2026-12-05";

let zone: string | undefined;
beforeEach(() => {
  zone = process.env.TZ;
  process.env.TZ = "America/Chicago";
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(EVENING_UTC));
});
afterEach(() => {
  vi.useRealTimers();
  if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
});

/** The value `const [name, …] = useState(init)` starts with, inside the component `owner`: `init`
 *  run over `environment`, and called when it is a function (React's lazy initializer). */
function initialState(path: string, owner: string, name: string, environment: Record<string, unknown>): unknown {
  const file = source(path);
  const component = file.statements.find((s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === owner);
  if (!component) throw new Error(`Missing production component ${owner}`);
  const declaration = all(component, ts.isVariableDeclaration).find((d) =>
    ts.isArrayBindingPattern(d.name) && d.name.elements[0] !== undefined && ts.isBindingElement(d.name.elements[0])
    && ts.isIdentifier(d.name.elements[0].name) && d.name.elements[0].name.text === name);
  const init = declaration?.initializer;
  if (!init || !ts.isCallExpression(init) || init.expression.getText(file) !== "useState") throw new Error(`Missing useState for ${name}`);
  const arg = init.arguments[0];
  if (!arg) return undefined;
  const value = run<unknown>(arg.getText(file), environment);
  return typeof value === "function" ? (value as () => unknown)() : value;
}

const DATE_ENV = { formatDateOnly, todayDateOnly };

describe("#1145 the date boxes start at today's date", () => {
  it("the zone is the plant's and the clock is past 6 PM there, so the UTC and local days differ", () => {
    expect(new Date().getDate()).toBe(4);
    expect(formatDateOnly(todayDateOnly())).toBe(UTC_DAY);
  });
  it("New batch's Deposit date starts at the app's UTC day", () => {
    expect(initialState(LIST, "ReceivablesList", "depositDate", DATE_ENV)).toBe(UTC_DAY);
  });
  it("Add payment's Received date starts at the app's UTC day", () => {
    expect(initialState(BATCH, "BatchDetail", "payReceivedDate", DATE_ENV)).toBe(UTC_DAY);
  });
});

describe("#1145 after Add payment lands, the Received date goes back to today", () => {
  async function addPayment(received: string, outcome: "lands" | "refused") {
    const setPayReceivedDate = vi.fn(); const setAddPaymentMessage = vi.fn();
    const api = vi.fn(async () => { if (outcome === "refused") throw new Error("The accounting period 2026-12 is closed — reopen it to make this change"); return {}; });
    const applyMutation = vi.fn(async (go: () => Promise<unknown>) => go());
    await callback<() => Promise<void>>(BATCH, "BatchDetail", "addPayment", {
      payCustomerId: "c1", payTypeId: "t1", payAmount: "10.00", payReceivedDate: received, payReference: "",
      id: "batch-1", api, applyMutation, setAddPaymentMessage, setAddingPayment: vi.fn(), setPayCustomerId: vi.fn(),
      setPayTypeId: vi.fn(), setPayAmount: vi.fn(), setPayReference: vi.fn(), setPayReceivedDate, decimalRefusal,
      PAYMENT_AMOUNT, textRefusal, PAYMENT_REFERENCE, focusWhenShown: vi.fn(), payerRef: { current: null }, ...DATE_ENV,
    })();
    return { setPayReceivedDate, api };
  }
  const sent = (api: ReturnType<typeof vi.fn>) => JSON.parse((api.mock.calls[0] as unknown as [string, { body: string }])[1].body);

  it("a back-dated payment is sent with the date the box shows, and the box then reads today", async () => {
    const r = await addPayment("2026-11-30", "lands");
    expect(sent(r.api).receivedDate).toBe("2026-11-30");
    expect(r.setPayReceivedDate.mock.calls).toEqual([[UTC_DAY]]);
  });
  it("the reset takes the then-current today, not the day the page opened", async () => {
    vi.setSystemTime(new Date("2026-12-06T15:00:00Z"));
    const r = await addPayment(UTC_DAY, "lands");
    expect(r.setPayReceivedDate.mock.calls).toEqual([["2026-12-06"]]);
  });
  it("a refused add leaves the box as it is", async () => {
    const r = await addPayment("2026-11-30", "refused");
    expect(r.setPayReceivedDate).not.toHaveBeenCalled();
  });
});
