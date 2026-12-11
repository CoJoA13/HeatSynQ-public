// Pure: plain data in, computed lines out. No Prisma, no I/O, no imports from ./ — this module
// must stay importable with zero side effects, which is what lets tests/pricing.test.ts run
// without a database and makes the math reviewable in one sitting.
//
// Money never passes through a float multiplication. Prices are scaled to ten-thousandths and
// quantities/weights to their own integer units, the products are integers, and the single
// division back to cents rounds half away from zero. `168 × 5.69 = 955.9200000000001` in IEEE
// 754; the invoice says $955.92.
//
// Three choices this module makes deliberately, because each is money and none is visible in the
// arithmetic on its own:
//
//   1. ROUNDING HAPPENS ONCE PER LINE, at the extension. The unit price keeps all four of its
//      decimals through the multiplication; only the product is rounded. Rounding the unit price
//      first and then multiplying is a different (wrong) number at quantity. Totals are then sums
//      of already-rounded line amounts — integer cents, so the sum is exact and never re-rounded.
//   2. A BREAK THRESHOLD IS READ IN THE UNIT THE ROW CARRIES NOW. Thresholds are pounds on an LB
//      row and pieces on every other unit (owner ruling, 2C-2 spec §3.1 — a per-100 row's breaks
//      are still counted in pieces). `updatePartPrice` lets a live row move among the non-LOT
//      units while its breaks stay put, so a stored threshold can predate its row's basis; the
//      engine does not convert it and does not remember the unit it was typed under. The row is
//      the single source of truth at compute time, and the only unit change that reinterprets a
//      threshold is one that crosses the LB boundary (Task 5 owns warning the user).
//   3. `needsPrice` IS A FLAG, NOT A SUPPRESSION. A row with no unit price and no minimum is
//      flagged, and whatever it *does* carry (a setup charge) still bills. Dropping money the
//      operator entered would be the silent failure §7.5 exists to prevent; the flag is how the
//      invoice says so out loud.
//
// There is no effective dating anywhere in here: `PartPrice` has no date columns, and what makes
// the winning row deterministic is the live partial unique `(partId, processStepCodeId)` plus the
// explicit `orderBy` upstream (`listPartPrices`, `listSurcharges`). This module therefore consumes
// every array in the order it is handed and re-sorts nothing — the `position` fields ride along as
// snapshot data. A second ordering rule here would compete with the first.
import type { PricePerValue } from "../lib/part-constants";
import type {
  InvoiceLineKindValue, PriceSourceValue, SurchargeKindValue, SurchargeScopeValue,
} from "../lib/invoice-constants";
import { isMinimumLine, minimumLineDescription, type MinimumLineShape } from "../lib/invoice-minimum-line";

export type PriceBreakInput = { threshold: number; price: number };
export type PriceRowInput = {
  processStepCodeId: string; stepCode: string; stepName: string; position: number;
  setupCharge: number | null; unitPrice: number | null; minimumCharge: number | null;
  pricePer: PricePerValue; breaks: PriceBreakInput[];
  glAccountId: string | null; glAccountName: string;
  // Phase 6 tier-1 pass-throughs (quoting spec §4.2). The engine does not DECIDE the source — it
  // emits what the row carries: the assembler stamps QUOTE + the quote number onto rows it built
  // from a quote line, and every part-price caller omits both (defaults PART_PRICE / null, so no
  // pre-Phase-6 caller changed). No math in this module reads either field.
  priceSource?: PriceSourceValue;
  sourceQuoteNumber?: number | null;
};
export type OrderLineInput = {
  orderLineId: string; position: number;
  partNumber: string; partName: string; partDescription: string; eachWeight: number;
  shippedQty: number; shippedWeight: number;
  prices: PriceRowInput[];
};
export type SurchargeInput = {
  surchargeId: string; name: string; kind: SurchargeKindValue;
  rate: number | null; amount: number | null; minimumAmount: number | null;
  scope: SurchargeScopeValue; stepCodeIds: string[]; position: number;
  glAccountId: string | null; glAccountName: string;
};
export type ChargeInput = { orderChargeId: string; position: number; description: string; amount: number | null };
export type GlRef = { glAccountId: string | null; glAccountName: string };
/** How a price row's minimum charge is applied (#1111, owner rulings 2026-12-03).
 *  - `PER_LINE`: each operation line is floored at its own row's minimum (Ruling 13). A quote's
 *    indicative estimate prices one part alone, so it keeps this (ruling 4).
 *  - `ONCE_PER_STEP`: an invoice. Each operation line bills its extended price and setup, and the
 *    minimum is applied once per step code over the order's lines (`minimumOnLines`), as one minimum
 *    line carrying the shortfall. */
export type MinimumRule = "PER_LINE" | "ONCE_PER_STEP";
export type PricingInput = {
  minimums: MinimumRule;
  lines: OrderLineInput[];
  surcharges: SurchargeInput[];
  charges: ChargeInput[];
  freight: (GlRef & { amount: number }) | null;
  cert: (GlRef & { amount: number; description: string }) | null;
  tax: (GlRef & { rate: number }) | null;
};
export type ComputedLine = {
  key: string; parentKey: string | null; kind: InvoiceLineKindValue;
  orderLineId: string | null; processStepCodeId: string | null;
  surchargeId: string | null; orderChargeId: string | null;
  glAccountId: string | null; glAccountName: string;
  partNumber: string; partName: string; partDescription: string; description: string;
  qty: number | null; weight: number | null; eachWeight: number | null;
  pricePer: PricePerValue | null;
  unitPrice: number | null; setupCharge: number | null; minimumCharge: number | null;
  breakThreshold: number | null; minimumApplied: boolean;
  rate: number | null; priceSource: PriceSourceValue | null; sourceQuoteNumber: number | null;
  needsPrice: boolean;
  amount: number;
};
export type PricingResult = {
  lines: ComputedLine[];
  subtotal: number; surchargeTotal: number; chargeTotal: number;
  certTotal: number; freightTotal: number; taxTotal: number; total: number;
};

/** Line labels the paper reads. `FREIGHT`/`TAX` have no caller-supplied description; the rest do. */
const FREIGHT_LABEL = "Freight";
const TAX_LABEL = "Sales tax";
const NEEDS_PRICE_LABEL = "Needs price";

/** `Surcharge.rate` and `BillingConfig.salesTaxRate` are `Decimal(9, 6)` — six decimals, so a rate
 *  scales to an integer by a million. Prices are `Decimal(12, 4)`, weights `Decimal(12, 2)`. */
const RATE_SCALE = 1_000_000;
const PRICE_SCALE = 10_000;

/** `numerator / divisor`, rounded half away from zero, in integers. */
function divideRound(numerator: number, divisor: number): number {
  const sign = numerator < 0 ? -1 : 1;
  const n = Math.abs(numerator);
  return sign * Math.floor((n * 2 + divisor) / (divisor * 2));
}

/** Dollars → integer cents, half away from zero. The `1 + Number.EPSILON` lift is what stops a
 *  value that is a hair BELOW a half-cent purely through float error (937.4399999999999, or
 *  `1.005 * 100 === 100.49999999999999`) rounding down. */
function toCents(value: number): number {
  const scaled = Math.abs(value) * 100 * (1 + Number.EPSILON);
  const cents = Math.round(scaled);
  return value < 0 ? -cents : cents;
}

function fromCents(cents: number): number {
  return cents / 100;
}

/** Half away from zero, to cents. Exported for the callers that have to round a dollar figure
 *  they did not get from here (a hand-typed invoice line, a credit's negation).
 *
 *  Assumes its input already carries at most 2 decimal places of real precision (a dollar
 *  figure, not an arbitrary float) — the `1 + Number.EPSILON` lift in `toCents` that correctly
 *  nudges a value like `1.005 * 100 === 100.49999999999999` up to the next cent can, for a value
 *  representing an actual half-cent-minus-a-hair boundary a few ulps further out (e.g.
 *  `12.344999999999999`), round it the wrong way (12.35, not 12.34). Every value this module
 *  itself feeds `toCents` is a 2- or 4-decimal `Decimal` and never lands that close to a
 *  boundary; a caller passing in a computed float should round to cents before calling this. */
export function roundCents(value: number): number {
  return fromCents(toCents(value));
}

/** The value a break threshold is compared against: weight for an LB row, quantity for every
 *  other unit (owner ruling 2026-08-01 — the break basis follows the row's price-per unit).
 *  A LOT row can never reach here with breaks: they are refused at entry (part-prices.ts). */
function breakBasis(pricePer: PricePerValue, qty: number, weight: number): number {
  return pricePer === "LB" ? weight : qty;
}

export function selectBreak(row: PriceRowInput, qty: number, weight: number): PriceBreakInput | null {
  const basis = breakBasis(row.pricePer, qty, weight);
  let best: PriceBreakInput | null = null;
  for (const b of row.breaks) {
    if (b.threshold > basis) continue;
    if (best === null || b.threshold > best.threshold) best = b;
  }
  return best;
}

/** Extended amount in CENTS. `price` carries 4 decimals, `qty` is an integer, `weight` 2. */
function extendedCents(pricePer: PricePerValue, qty: number, weight: number, price: number): number {
  const p = Math.round(price * PRICE_SCALE);
  switch (pricePer) {
    case "EACH":     return divideRound(qty * p, 100);
    case "PER_100":  return divideRound(qty * p, 100 * 100);
    case "PER_1000": return divideRound(qty * p, 100 * 1_000);
    case "LB":       return divideRound(Math.round(weight * 100) * p, 100 * 100);
    case "LOT":      return divideRound(p, 100);
  }
}

/** `base × rate` in cents, rounded half away from zero — surcharge percents and sales tax. */
function applyRate(baseCents: number, rate: number): number {
  return divideRound(baseCents * Math.round(rate * RATE_SCALE), RATE_SCALE);
}

/** The line kinds sales tax is computed over. Freight is excluded, and only freight (§5). Stated
 *  ONCE because two callers need it: `priceOrder`'s own TAX line below, and `taxOnLines` for a set
 *  the engine never saw. */
const TAXABLE_KINDS: readonly InvoiceLineKindValue[] = ["OPERATION", "SURCHARGE", "CHARGE", "CERT"];

/**
 * Sales tax over an ARBITRARY final line set, in dollars — the same base and the same rounding
 * `priceOrder` gives its own TAX line.
 *
 * The invoice's two seams need this (#61/#64), Save lines (`replaceInvoiceLines`) and Recalculate
 * (`recalculateInvoice`): a final set holding amounts typed on the invoice, and at Recalculate the
 * engine's lines with manual overrides substituted IN and preserved manual lines added, none of
 * which the engine ever priced. Recomputing over the engine's own output instead left a manually
 * added taxable charge untaxed and an overridden operation taxed at the figure the operator
 * overrode away.
 */
export function taxOnLines(
  lines: readonly { kind: InvoiceLineKindValue; amount: number }[], rate: number,
): number {
  const base = lines.reduce(
    (sum, l) => (TAXABLE_KINDS.includes(l.kind) ? sum + toCents(l.amount) : sum), 0);
  return fromCents(applyRate(base, rate));
}

/** What the surcharge rule reads of one surcharge. A seam that holds a line, not a
 *  `SurchargeInput`, builds it: kind from the line (rate !== null → PERCENT), rate and amount from
 *  the line, minimum, scope and step codes from Admin. */
export type SurchargeRule = Pick<SurchargeInput,
  "kind" | "rate" | "amount" | "minimumAmount" | "scope" | "stepCodeIds">;

/** Does this operation line fall inside the surcharge's scope? An operation line with no step code
 *  (such as the tier-3 Needs price line, typed or not, until a step is picked on it (#587)) can never
 *  be *listed*, so `INCLUDE` never matches it and `EXCLUDE` always does (owner ruling 586-2). */
function inScope(surcharge: SurchargeRule, processStepCodeId: string | null): boolean {
  if (surcharge.scope === "ALL") return true;
  const listed = processStepCodeId !== null && surcharge.stepCodeIds.includes(processStepCodeId);
  return surcharge.scope === "INCLUDE" ? listed : !listed;
}

/**
 * The surcharge rule, stated once: one surcharge over an ARBITRARY final line set, in dollars, or
 * `null` when no OPERATION line in the set is in its scope — then there is no line at all, because
 * a minimum must not conjure a surcharge onto an invoice the surcharge does not apply to. Only
 * OPERATION lines count, each judged by its own step code, so another SURCHARGE line never enters
 * the base. A PERCENT surcharge is its rate of their summed amounts, a FLAT one its amount; either
 * is floored at its minimum, and at zero when it has none.
 *
 * Three callers read it (#586): `priceOrder`'s own SURCHARGE lines below, and the invoice's two
 * seams, Save lines (`replaceInvoiceLines`) and Recalculate (`recalculateInvoice`), over a final
 * line set the engine never priced. Before it, an invoice's surcharge stayed the engine's, figured
 * over the engine's own operations, so a price typed on an operation line, the Needs price line's
 * included, never reached its base.
 */
export function surchargeOnLines(
  surcharge: SurchargeRule,
  lines: readonly { kind: InvoiceLineKindValue; processStepCodeId: string | null; amount: number }[],
): number | null {
  let qualifies = false;
  let base = 0;
  for (const l of lines) {
    if (l.kind !== "OPERATION" || !inScope(surcharge, l.processStepCodeId)) continue;
    qualifies = true;
    base += toCents(l.amount);
  }
  if (!qualifies) return null;
  const computed = surcharge.kind === "PERCENT"
    ? applyRate(base, surcharge.rate ?? 0)
    : toCents(surcharge.amount ?? 0);
  return fromCents(Math.max(computed, toCents(surcharge.minimumAmount ?? 0)));
}

/** One step code's minimum over a final line set (`minimumOnLines`), in dollars. */
export type StepMinimum = { processStepCodeId: string; minimum: number; shortfall: number };

/**
 * The minimum rule, stated once (#1111, owner rulings 2026-12-03): over an ARBITRARY final line set,
 * each step code's minimum and its shortfall, in the order the step codes first appear, one entry for
 * every step code whose lines carry a minimum above zero.
 *
 * The lines it reads are the OPERATION lines that name a step code and are not minimum lines
 * (`isMinimumLine`). Their WORK is each amount less its setup charge, never below zero, since the minimum is a floor on
 * the work and setup is billed on top (Ruling 13, kept by ruling 3): a typed amount counts the same
 * way, less the setup its line carries (the owner's answer of 2026-12-03). The minimum is the highest
 * `minimumCharge` among them (ruling 2), and the shortfall is the minimum less the work, never below
 * zero.
 *
 * Three callers read it, as three read `surchargeOnLines`: `priceOrder`'s own minimum lines, and the
 * invoice's two seams, Save lines and Recalculate, over line sets the engine never priced.
 */
export function minimumOnLines(
  lines: readonly {
    kind: InvoiceLineKindValue; orderLineId: string | null; processStepCodeId: string | null;
    pricePer: PricePerValue | null; minimumApplied: boolean;
    amount: number; setupCharge: number | null; minimumCharge: number | null;
  }[],
): StepMinimum[] {
  const byStep = new Map<string, { minimum: number; work: number }>();
  for (const l of lines) {
    if (l.kind !== "OPERATION" || l.processStepCodeId === null || isMinimumLine(l)) continue;
    const step = byStep.get(l.processStepCodeId) ?? { minimum: 0, work: 0 };
    step.minimum = Math.max(step.minimum, toCents(l.minimumCharge ?? 0));
    // Never below zero: a price typed under its line's setup (a no-charge part) is no work, not
    // negative work that would grow the minimum line.
    step.work += Math.max(0, toCents(l.amount) - toCents(l.setupCharge ?? 0));
    byStep.set(l.processStepCodeId, step);
  }
  return [...byStep].flatMap(([processStepCodeId, s]) => (s.minimum > 0
    ? [{ processStepCodeId, minimum: fromCents(s.minimum), shortfall: fromCents(Math.max(0, s.minimum - s.work)) }]
    : []));
}

/**
 * Where a step code's minimum line goes in a line set (#1133, owner rulings 2026-12-06, B2(i)): right
 * after the last operation line carrying that step code in the LAST part that carries it, by part
 * order, and tied to that part, so the screen, which lists lines in order, and the paper, which groups
 * prices by their part, both show it with the last part on its step, right after that step's price.
 * The part, not the line, is judged last: at Recalculate a typed line with no slot rides at the end
 * under its own part, which may come before another part still carrying the step. Null where no
 * operation of the step code is tied to a part of the set (its part line removed, say): the caller
 * then keeps the line after the part and operation lines, untied. A minimum line is never an anchor.
 * The tie is the anchor's own `parentKey`, named in the caller's key space (the engine's keys,
 * Recalculate's, or a Save's payload keys); `partOrder` holds that space's PART lines in part order.
 * Pure: `priceOrder`, `recalculateInvoice` and Save lines' `missingMinimums` each place by it.
 */
export function minimumPlacement(
  lines: readonly (MinimumLineShape & { parentKey: string | null })[],
  partOrder: readonly string[], processStepCodeId: string,
): { at: number; parentKey: string } | null {
  const rank = new Map(partOrder.map((key, i) => [key, i]));
  let best: { at: number; parentKey: string; rank: number } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.kind !== "OPERATION" || l.processStepCodeId !== processStepCodeId || isMinimumLine(l)) continue;
    const r = l.parentKey === null ? undefined : rank.get(l.parentKey);
    // A later line of the same part, or any line of a later part, moves the place.
    if (r !== undefined && (best === null || r >= best.rank)) best = { at: i + 1, parentKey: l.parentKey!, rank: r };
  }
  return best === null ? null : { at: best.at, parentKey: best.parentKey };
}

/** What a minimum line takes from the price row whose minimum won: its step, account and source. */
export type MinimumSource = Pick<PriceRowInput,
  "processStepCodeId" | "stepName" | "glAccountId" | "glAccountName" | "priceSource" | "sourceQuoteNumber">;

type LineFields = Omit<ComputedLine, "key" | "amount">;

function blank(kind: InvoiceLineKindValue): LineFields {
  return {
    kind, parentKey: null,
    orderLineId: null, processStepCodeId: null, surchargeId: null, orderChargeId: null,
    glAccountId: null, glAccountName: "",
    partNumber: "", partName: "", partDescription: "", description: "",
    qty: null, weight: null, eachWeight: null,
    pricePer: null, unitPrice: null, setupCharge: null, minimumCharge: null,
    breakThreshold: null, minimumApplied: false,
    rate: null, priceSource: null, sourceQuoteNumber: null, needsPrice: false,
  };
}

/** Every field of a SURCHARGE line but its key and amount — the one builder `priceOrder` and
 *  `surchargeLine` both use. */
function surchargeFields(surcharge: SurchargeInput): LineFields {
  return {
    ...blank("SURCHARGE"),
    surchargeId: surcharge.surchargeId, description: surcharge.name,
    glAccountId: surcharge.glAccountId, glAccountName: surcharge.glAccountName,
    rate: surcharge.kind === "PERCENT" ? surcharge.rate : null,
  };
}

/** A SURCHARGE line exactly as `priceOrder` writes it, under the caller's key, at the figure
 *  `surchargeOnLines` gave. */
export function surchargeLine(surcharge: SurchargeInput, amount: number, key: string): ComputedLine {
  return { ...surchargeFields(surcharge), key, amount };
}

/** Every field of a minimum line (`isMinimumLine`) but its key and amount: an OPERATION line with no
 *  order line, its step code, account and source those of the row whose minimum won, and as yet no
 *  part parent (where it goes and its tie are `minimumPlacement`'s). The one builder `priceOrder` and
 *  `minimumLine` both use. */
function minimumFields(source: MinimumSource, step: StepMinimum): LineFields {
  return {
    ...blank("OPERATION"),
    processStepCodeId: source.processStepCodeId, description: minimumLineDescription(source.stepName),
    glAccountId: source.glAccountId, glAccountName: source.glAccountName,
    minimumCharge: step.minimum, minimumApplied: true,
    priceSource: source.priceSource ?? "PART_PRICE", sourceQuoteNumber: source.sourceQuoteNumber ?? null,
  };
}

/** A minimum line exactly as `priceOrder` writes it, under the caller's key, at the shortfall
 *  `minimumOnLines` gave. */
export function minimumLine(source: MinimumSource, step: StepMinimum, key: string): ComputedLine {
  return { ...minimumFields(source, step), key, amount: step.shortfall };
}

/** The price row a step code's minimum line takes its fields from: the first row, in input order,
 *  for that step code whose minimum is the one charged, so the line's account and source are those
 *  of the row its minimum came from; else, where no row carries that minimum now (it came from a
 *  typed line whose row was since changed), the first row with the highest minimum. Undefined when
 *  no row names the step code. */
export function minimumSource(lines: readonly OrderLineInput[], step: StepMinimum): MinimumSource | undefined {
  const rows = lines.flatMap((l) => l.prices).filter((r) => r.processStepCodeId === step.processStepCodeId);
  const exact = rows.find((r) => toCents(r.minimumCharge ?? 0) === toCents(step.minimum));
  if (exact !== undefined) return exact;
  let best: PriceRowInput | undefined;
  for (const r of rows) if (best === undefined || (r.minimumCharge ?? 0) > (best.minimumCharge ?? 0)) best = r;
  return best;
}

export function priceOrder(input: PricingInput): PricingResult {
  const lines: ComputedLine[] = [];
  // Cents alongside the lines: the tax base and every total below sum integer cents, so no total is
  // ever rebuilt out of dollars that have already been rounded. The surcharge base reads the lines
  // themselves, through the one surcharge rule (`surchargeOnLines`); each amount there is whole
  // cents over 100, which `toCents` reads back unchanged.
  const cents: number[] = [];

  /** `key` is `${kind}-${index}` — stable within one computation, and only ever used to wire
   *  `parentLineId` when the caller writes the rows. */
  function push(amountCents: number, fields: LineFields): ComputedLine {
    const line: ComputedLine = {
      ...fields, key: `${fields.kind}-${lines.length}`, amount: fromCents(amountCents),
    };
    lines.push(line);
    cents.push(amountCents);
    return line;
  }

  function totalFor(kind: InvoiceLineKindValue): number {
    return lines.reduce((sum, line, i) => (line.kind === kind ? sum + cents[i] : sum), 0);
  }

  for (const orderLine of input.lines) {
    const identity = {
      orderLineId: orderLine.orderLineId,
      partNumber: orderLine.partNumber, partName: orderLine.partName,
      partDescription: orderLine.partDescription,
    };
    // Quantities live on the PART line, once; its OPERATIONs hang off it and carry the money.
    const part = push(0, {
      ...blank("PART"), ...identity,
      qty: orderLine.shippedQty, weight: orderLine.shippedWeight, eachWeight: orderLine.eachWeight,
    });

    if (orderLine.prices.length === 0) {
      // Tier 3 of the §7.5 chain: zero, flagged, never silently priced and never silently dropped.
      push(0, {
        ...blank("OPERATION"), ...identity,
        parentKey: part.key, description: NEEDS_PRICE_LABEL, needsPrice: true,
      });
      continue;
    }

    for (const row of orderLine.prices) {
      const chosen = selectBreak(row, orderLine.shippedQty, orderLine.shippedWeight);
      const price = chosen?.price ?? row.unitPrice;
      const extended = price === null
        ? 0
        : extendedCents(row.pricePer, orderLine.shippedQty, orderLine.shippedWeight, price);
      const minimum = toCents(row.minimumCharge ?? 0);
      const setup = toCents(row.setupCharge ?? 0);
      // Ruling 13: the minimum is a floor on the WORK; setup is added on top of it, never inside.
      // On an invoice (#1111) the floor is applied once per step code below, not on this line.
      const perLine = input.minimums === "PER_LINE";
      const amount = (perLine ? Math.max(extended, minimum) : extended) + setup;
      push(amount, {
        ...blank("OPERATION"), ...identity,
        parentKey: part.key, processStepCodeId: row.processStepCodeId, description: row.stepName,
        glAccountId: row.glAccountId, glAccountName: row.glAccountName,
        pricePer: row.pricePer, unitPrice: price,
        setupCharge: row.setupCharge, minimumCharge: row.minimumCharge,
        breakThreshold: chosen?.threshold ?? null, minimumApplied: perLine && minimum > extended,
        // The Phase 6 pass-through (§4.2): what the row carries, not a hardcoded PART_PRICE — a
        // quote-built row lands QUOTE + its quote number; a part-price row defaults as before.
        priceSource: row.priceSource ?? "PART_PRICE",
        sourceQuoteNumber: row.sourceQuoteNumber ?? null,
        needsPrice: price === null && row.minimumCharge === null,
      });
    }
  }

  // #1111: on an invoice, one minimum line per step code whose lines' work comes to less than its
  // minimum, above the surcharges, which count it as work. #1133: each goes right after its step's
  // operation line in the last part carrying the step, tied to that part (`minimumPlacement`); every
  // operation here is tied to its part, so none is left unplaced. Its key is minted as `push` mints
  // one, from the count of lines so far, so no key repeats.
  if (input.minimums === "ONCE_PER_STEP") {
    const partOrder = lines.filter((l) => l.kind === "PART").map((l) => l.key);
    for (const step of minimumOnLines(lines)) {
      if (step.shortfall <= 0) continue;
      const fields = minimumFields(minimumSource(input.lines, step)!, step);
      const spot = minimumPlacement(lines, partOrder, step.processStepCodeId);
      const at = spot?.at ?? lines.length;
      lines.splice(at, 0, { ...fields, parentKey: spot?.parentKey ?? null, key: `${fields.kind}-${lines.length}`, amount: step.shortfall });
      cents.splice(at, 0, toCents(step.shortfall));
    }
  }

  // The push order from here, surcharges then freight, charges, cert and tax, with the minimum lines
  // placed among the part lines above, is restated by `recalculateInvoice` (invoices.ts), which
  // places its rebuilt minimum lines by `minimumPlacement` too and puts its surcharge block above the
  // first of those four kinds; each names the other.
  for (const surcharge of input.surcharges) {
    // Over the lines pushed so far: the PARTs, their OPERATIONs (the tier-3 Needs price line among
    // them, at zero) and the SURCHARGE lines this loop has already pushed, which the rule never
    // counts. No line at all when nothing qualifies.
    const amount = surchargeOnLines(surcharge, lines);
    if (amount === null) continue;
    push(toCents(amount), surchargeFields(surcharge));
  }

  if (input.freight) {
    push(toCents(input.freight.amount), {
      ...blank("FREIGHT"), description: FREIGHT_LABEL,
      glAccountId: input.freight.glAccountId, glAccountName: input.freight.glAccountName,
    });
  }

  for (const charge of input.charges) {
    // The GL account an extra charge posts to is not part of this input (§4.5's
    // `otherChargeGlAccountId` lives on the billing config) — the caller owns that assignment.
    push(charge.amount === null ? 0 : toCents(charge.amount), {
      ...blank("CHARGE"),
      orderChargeId: charge.orderChargeId, description: charge.description,
      needsPrice: charge.amount === null,
    });
  }

  if (input.cert) {
    push(toCents(input.cert.amount), {
      ...blank("CERT"), description: input.cert.description,
      glAccountId: input.cert.glAccountId, glAccountName: input.cert.glAccountName,
    });
  }

  if (input.tax) {
    const base = TAXABLE_KINDS.reduce((sum, kind) => sum + totalFor(kind), 0);
    push(applyRate(base, input.tax.rate), {
      ...blank("TAX"), description: TAX_LABEL, rate: input.tax.rate,
      glAccountId: input.tax.glAccountId, glAccountName: input.tax.glAccountName,
    });
  }

  const buckets = {
    subtotal: totalFor("OPERATION"),
    surchargeTotal: totalFor("SURCHARGE"),
    chargeTotal: totalFor("CHARGE"),
    certTotal: totalFor("CERT"),
    freightTotal: totalFor("FREIGHT"),
    taxTotal: totalFor("TAX"),
  };
  const total = Object.values(buckets).reduce((sum, b) => sum + b, 0);
  return {
    lines,
    subtotal: fromCents(buckets.subtotal),
    surchargeTotal: fromCents(buckets.surchargeTotal),
    chargeTotal: fromCents(buckets.chargeTotal),
    certTotal: fromCents(buckets.certTotal),
    freightTotal: fromCents(buckets.freightTotal),
    taxTotal: fromCents(buckets.taxTotal),
    total: fromCents(total),
  };
}
