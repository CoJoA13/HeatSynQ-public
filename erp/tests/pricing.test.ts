import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  priceOrder, selectBreak, roundCents, surchargeOnLines, surchargeLine, minimumOnLines, minimumPlacement,
  type PricingInput, type PriceRowInput, type OrderLineInput, type SurchargeInput, type SurchargeRule,
} from "@/server/pricing";
import type { InvoiceLineKindValue } from "@/lib/invoice-constants";

// Pure module, no DB: every case here is arithmetic over plain data. There is deliberately no
// `truncateAll` and no `prisma` import in this file — the last test asserts the module itself
// stays importable without either.

const GL = { glAccountId: "gl1", glAccountName: "4010" };

function row(over: Partial<PriceRowInput> = {}): PriceRowInput {
  return {
    processStepCodeId: "sc1", stepCode: "AUST", stepName: "Austemper", position: 1,
    setupCharge: null, unitPrice: 5.69, minimumCharge: 500, pricePer: "EACH", breaks: [],
    ...GL, ...over,
  };
}

// PER_LINE by default: these cases pin Ruling 13's per-line floor, which a quote keeps (#1111 ruling
// 4). The invoice's ONCE_PER_STEP rule has its own describe below.
function input(over: Partial<PricingInput> = {}): PricingInput {
  return {
    minimums: "PER_LINE",
    lines: [{
      orderLineId: "ol1", position: 1,
      partNumber: "DEMO-9001-000", partName: "CROSS ARM-FR ASSY", partDescription: "",
      eachWeight: 19, shippedQty: 168, shippedWeight: 3192, prices: [row()],
    }],
    surcharges: [], charges: [], freight: null, cert: null, tax: null,
    ...over,
  };
}

describe("pricing — the fixture invoice", () => {
  it("reproduces the fixture invoice's figures exactly", () => {
    const result = priceOrder(input({
      surcharges: [{
        surchargeId: "s1", name: "EnergyFee", kind: "PERCENT", rate: 0.04,
        amount: null, minimumAmount: null, scope: "ALL", stepCodeIds: [], position: 1,
        glAccountId: "gl2", glAccountName: "4200",
      }],
    }));
    const operation = result.lines.find((l) => l.kind === "OPERATION")!;
    expect(operation.amount).toBe(955.92);          // 168 × 5.69, above the 500 minimum
    expect(operation.minimumApplied).toBe(false);
    const surcharge = result.lines.find((l) => l.kind === "SURCHARGE")!;
    expect(surcharge.amount).toBe(38.24);           // 4% of 955.92 = 38.2368, half-up
    expect(result.subtotal).toBe(955.92);
    expect(result.total).toBe(994.16);
  });

  it("emits a PART line carrying quantities and no money", () => {
    const part = priceOrder(input()).lines.find((l) => l.kind === "PART")!;
    expect(part.qty).toBe(168);
    expect(part.weight).toBe(3192);
    expect(part.eachWeight).toBe(19);
    expect(part.amount).toBe(0);
    expect(part.parentKey).toBeNull();
  });

  it("hangs OPERATION lines off their PART line", () => {
    const { lines } = priceOrder(input());
    const part = lines.find((l) => l.kind === "PART")!;
    const op = lines.find((l) => l.kind === "OPERATION")!;
    expect(op.parentKey).toBe(part.key);
  });
});

describe("pricing — price-per bases", () => {
  const bases: [PriceRowInput["pricePer"], number][] = [
    ["EACH", 955.92],       // 168 × 5.69
    ["PER_100", 9.56],      // 168/100 × 5.69 = 9.5592 → 9.56
    ["PER_1000", 0.96],     // 168/1000 × 5.69 = 0.956 → 0.96
    ["LB", 18162.48],       // 3192 × 5.69
    ["LOT", 5.69],          // flat
  ];
  for (const [pricePer, expected] of bases) {
    it(`prices ${pricePer}`, () => {
      const result = priceOrder(input({
        lines: [{ ...input().lines[0], prices: [row({ pricePer, minimumCharge: null })] }],
      }));
      expect(result.lines.find((l) => l.kind === "OPERATION")!.amount).toBe(expected);
    });
  }
});

describe("pricing — breaks", () => {
  const breaks = [{ threshold: 100, price: 6.0 }, { threshold: 500, price: 5.0 }];

  it("takes the highest threshold at or below the basis", () => {
    expect(selectBreak(row({ breaks }), 99, 0)).toBeNull();
    expect(selectBreak(row({ breaks }), 100, 0)!.price).toBe(6);   // exactly on
    expect(selectBreak(row({ breaks }), 499, 0)!.price).toBe(6);
    expect(selectBreak(row({ breaks }), 500, 0)!.price).toBe(5);   // exactly on
    expect(selectBreak(row({ breaks }), 100000, 0)!.price).toBe(5);
  });

  it("compares an LB row against weight, every other unit against quantity", () => {
    expect(selectBreak(row({ breaks, pricePer: "LB" }), 10, 600)!.price).toBe(5);
    expect(selectBreak(row({ breaks, pricePer: "EACH" }), 10, 600)).toBeNull();
  });

  it("records the winning threshold on the line", () => {
    const result = priceOrder(input({
      lines: [{ ...input().lines[0], prices: [row({ breaks, minimumCharge: null })] }],
    }));
    const op = result.lines.find((l) => l.kind === "OPERATION")!;
    expect(op.breakThreshold).toBe(100);
    expect(op.unitPrice).toBe(6);
    expect(op.amount).toBe(1008);  // 168 × 6.00
  });
});

describe("pricing — minimum and setup", () => {
  it("floors at the minimum and flags it", () => {
    const result = priceOrder(input({
      lines: [{ ...input().lines[0], shippedQty: 10, shippedWeight: 190,
                prices: [row({ minimumCharge: 500 })] }],
    }));
    const op = result.lines.find((l) => l.kind === "OPERATION")!;
    expect(op.amount).toBe(500);         // 10 × 5.69 = 56.90, floored
    expect(op.minimumApplied).toBe(true);
  });

  it("adds setup ON TOP of the minimum, never inside it (ruling 13)", () => {
    const result = priceOrder(input({
      lines: [{ ...input().lines[0], shippedQty: 10, shippedWeight: 190,
                prices: [row({ minimumCharge: 500, setupCharge: 75 })] }],
    }));
    expect(result.lines.find((l) => l.kind === "OPERATION")!.amount).toBe(575);
  });
});

describe("pricing — needs price", () => {
  it("bills a line with no price rows at zero and flags it", () => {
    const result = priceOrder(input({ lines: [{ ...input().lines[0], prices: [] }] }));
    const op = result.lines.find((l) => l.kind === "OPERATION")!;
    expect(op.amount).toBe(0);
    expect(op.needsPrice).toBe(true);
    expect(op.processStepCodeId).toBeNull();
  });

  it("flags a priced row carrying neither a unit price nor a minimum", () => {
    const result = priceOrder(input({
      lines: [{ ...input().lines[0], prices: [row({ unitPrice: null, minimumCharge: null })] }],
    }));
    expect(result.lines.find((l) => l.kind === "OPERATION")!.needsPrice).toBe(true);
  });

  // Discriminates the resolved price (`price` at pricing.ts:227, break-or-list) from the row's raw
  // list price. A row with no list price and no minimum, priced entirely off a break the shipped
  // qty clears, has a real price — it must not be flagged, and the flag must not depend on which
  // field supplied that price.
  it("does not flag a row with no list price when a break resolves the price", () => {
    const o = op({ unitPrice: null, minimumCharge: null, breaks: [{ threshold: 100, price: 6 }] });
    expect(o.needsPrice).toBe(false);
    expect(o.unitPrice).toBe(6);
    expect(o.breakThreshold).toBe(100);
    expect(o.amount).toBe(1008); // 168 × 6.00, default shippedQty from `input()`
  });

  it("flags an extra charge with no amount", () => {
    const result = priceOrder(input({
      charges: [{ orderChargeId: "c1", position: 1, description: "Rush", amount: null }],
    }));
    const charge = result.lines.find((l) => l.kind === "CHARGE")!;
    expect(charge.needsPrice).toBe(true);
    expect(charge.amount).toBe(0);
  });
});

describe("pricing — surcharge scope", () => {
  const twoOps = {
    ...input().lines[0],
    prices: [
      row({ processStepCodeId: "sc1", stepCode: "AUST", unitPrice: 1, minimumCharge: null, position: 1 }),
      row({ processStepCodeId: "sc2", stepCode: "WASH", unitPrice: 2, minimumCharge: null, position: 2 }),
    ],
  };
  const surcharge = (over: object) => ({
    surchargeId: "s1", name: "S", kind: "PERCENT" as const, rate: 0.1,
    amount: null, minimumAmount: null, scope: "ALL" as const, stepCodeIds: [], position: 1,
    glAccountId: null, glAccountName: "", ...over,
  });

  it("ALL bills every operation line", () => {
    const r = priceOrder(input({ lines: [twoOps], surcharges: [surcharge({})] }));
    expect(r.surchargeTotal).toBe(50.4);        // 10% of (168 + 336)
  });

  it("INCLUDE bills only the listed step codes", () => {
    const r = priceOrder(input({ lines: [twoOps],
      surcharges: [surcharge({ scope: "INCLUDE", stepCodeIds: ["sc2"] })] }));
    expect(r.surchargeTotal).toBe(33.6);        // 10% of 336
  });

  it("EXCLUDE bills everything but the listed step codes", () => {
    const r = priceOrder(input({ lines: [twoOps],
      surcharges: [surcharge({ scope: "EXCLUDE", stepCodeIds: ["sc2"] })] }));
    expect(r.surchargeTotal).toBe(16.8);        // 10% of 168
  });

  it("applies a flat amount and floors at the minimum", () => {
    const flat = priceOrder(input({ lines: [twoOps],
      surcharges: [surcharge({ kind: "FLAT", rate: null, amount: 5 })] }));
    expect(flat.surchargeTotal).toBe(5);
    const floored = priceOrder(input({ lines: [twoOps],
      surcharges: [surcharge({ rate: 0.001, minimumAmount: 25 })] }));
    expect(floored.surchargeTotal).toBe(25);
  });

  it("emits nothing when no operation line qualifies, even with a minimum", () => {
    const r = priceOrder(input({ lines: [twoOps],
      surcharges: [surcharge({ scope: "INCLUDE", stepCodeIds: ["sc9"], minimumAmount: 25 })] }));
    expect(r.lines.some((l) => l.kind === "SURCHARGE")).toBe(false);
    expect(r.surchargeTotal).toBe(0);
  });
});

describe("pricing — tax", () => {
  it("taxes operations, surcharges, charges and cert — never freight", () => {
    const r = priceOrder(input({
      lines: [{ ...input().lines[0], prices: [row({ unitPrice: 1, minimumCharge: null })] }],  // 168.00
      surcharges: [], charges: [{ orderChargeId: "c1", position: 1, description: "Rush", amount: 10 }],
      cert: { amount: 25, description: "Certification", ...GL },
      freight: { amount: 100, ...GL },
      tax: { rate: 0.04, ...GL },
    }));
    expect(r.taxTotal).toBe(8.12);        // 4% of (168 + 10 + 25) = 8.12 — freight excluded
    expect(r.total).toBe(311.12);         // 168 + 10 + 25 + 100 + 8.12
  });

  it("emits no TAX line when there is no tax config", () => {
    expect(priceOrder(input()).lines.some((l) => l.kind === "TAX")).toBe(false);
  });
});

describe("roundCents", () => {
  it("rounds half away from zero and survives float error", () => {
    expect(roundCents(955.9200000000001)).toBe(955.92);
    expect(roundCents(38.2368)).toBe(38.24);
    expect(roundCents(0.125)).toBe(0.13);
    expect(roundCents(-0.125)).toBe(-0.13);
    expect(roundCents(0.124999999)).toBe(0.12);
  });
});

describe("pricing — line ordering", () => {
  it("orders PART → its OPERATIONs → SURCHARGE → FREIGHT → CHARGE → CERT → TAX", () => {
    const r = priceOrder(input({
      surcharges: [{ surchargeId: "s1", name: "S", kind: "FLAT", rate: null, amount: 5,
                     minimumAmount: null, scope: "ALL", stepCodeIds: [], position: 1,
                     glAccountId: null, glAccountName: "" }],
      charges: [{ orderChargeId: "c1", position: 1, description: "Rush", amount: 10 }],
      cert: { amount: 25, description: "Certification", ...GL },
      freight: { amount: 100, ...GL },
      tax: { rate: 0.04, ...GL },
    }));
    expect(r.lines.map((l) => l.kind)).toEqual(
      ["PART", "OPERATION", "SURCHARGE", "FREIGHT", "CHARGE", "CERT", "TAX"]);
  });
});

// ---------------------------------------------------------------------------------------------
// Everything below is this task's own coverage, on top of the plan's. Each case is written so a
// *plausible* wrong implementation fails it: rounding the unit price before multiplying, banker's
// rounding, re-rounding a sum of rounded lines, compounding one surcharge onto another, or reading
// a break threshold in a unit the row no longer carries.
// ---------------------------------------------------------------------------------------------

function line(over: Partial<OrderLineInput> = {}): OrderLineInput {
  return { ...input().lines[0], ...over };
}

function sur(over: Partial<SurchargeInput> = {}): SurchargeInput {
  return {
    surchargeId: "s1", name: "EnergyFee", kind: "PERCENT", rate: 0.1, amount: null,
    minimumAmount: null, scope: "ALL", stepCodeIds: [], position: 1,
    glAccountId: "gl2", glAccountName: "4200", ...over,
  };
}

/** The one OPERATION line of a single-priced-row order. */
function op(over: Partial<PriceRowInput>, lineOver: Partial<OrderLineInput> = {}) {
  const r = priceOrder(input({ lines: [line({ ...lineOver, prices: [row(over)] })] }));
  return r.lines.find((l) => l.kind === "OPERATION")!;
}

describe("pricing — rounding happens once, at the extension", () => {
  // [what it is, pricePer, qty, weight, unit price, cents]  — the comment names the wrong answer
  // each case discriminates against.
  const cases: [string, PriceRowInput["pricePer"], number, number, number, number][] = [
    ["4-decimal price × qty",     "EACH", 7, 0, 0.3333, 2.33],        // per-unit rounding → 2.31
    ["half a cent lands up",      "EACH", 3, 0, 6.515, 19.55],        // per-unit rounding → 19.53/19.56
    ["exactly 2.5 cents",         "EACH", 1, 0, 0.025, 0.03],         // banker's → 0.02
    ["exactly half a cent",       "EACH", 1, 0, 0.005, 0.01],         // banker's → 0.00
    ["per-100 half cent",         "PER_100", 50, 0, 0.05, 0.03],      // banker's → 0.02
    ["per-lb half cent",          "LB", 0, 0.5, 0.05, 0.03],          // banker's → 0.02
    ["per-lb fractional weight",  "LB", 0, 1234.56, 2.5, 3086.4],     // float drift → 3086.3999…
    ["a million pieces",          "EACH", 1_000_000, 0, 5.69, 5_690_000],
  ];
  for (const [what, pricePer, qty, weight, unitPrice, expected] of cases) {
    it(what, () => {
      expect(op({ pricePer, unitPrice, minimumCharge: null },
                { shippedQty: qty, shippedWeight: weight }).amount).toBe(expected);
    });
  }
});

describe("pricing — totals sum already-rounded lines", () => {
  it("never re-rounds the sum", () => {
    // Three operations at 0.125 each: each line rounds to 0.13, so the subtotal is 0.39.
    // Summing first and rounding once would say 0.38.
    const r = priceOrder(input({
      lines: [line({
        shippedQty: 1,
        prices: [1, 2, 3].map((n) => row({
          processStepCodeId: `sc${n}`, position: n, unitPrice: 0.125, minimumCharge: null,
        })),
      })],
    }));
    expect(r.lines.filter((l) => l.kind === "OPERATION").map((l) => l.amount)).toEqual([0.13, 0.13, 0.13]);
    expect(r.subtotal).toBe(0.39);
    expect(r.total).toBe(0.39);
  });
});

describe("pricing — the minimum floor", () => {
  it("does not claim the floor won on a tie", () => {
    const o = op({ unitPrice: 6, minimumCharge: 600 }, { shippedQty: 100 });   // 600.00 exactly
    expect(o.amount).toBe(600);
    expect(o.minimumApplied).toBe(false);
  });

  it("floors one cent under and leaves one cent over alone", () => {
    expect(op({ unitPrice: 5.9999, minimumCharge: 600 }, { shippedQty: 100 }))
      .toMatchObject({ amount: 600, minimumApplied: true });                   // 599.99 floored
    expect(op({ unitPrice: 6.0001, minimumCharge: 600 }, { shippedQty: 100 }))
      .toMatchObject({ amount: 600.01, minimumApplied: false });
  });

  it("bills the minimum plus setup at zero shipped quantity", () => {
    // Task 11 only feeds lines with a non-zero net shipped total, so this is the formula stated
    // (§5, ruling 13) rather than a carve-out: max(0, minimum) + setup.
    expect(op({ minimumCharge: 500, setupCharge: 75 }, { shippedQty: 0, shippedWeight: 0 }))
      .toMatchObject({ amount: 575, minimumApplied: true });
    expect(op({ minimumCharge: null, setupCharge: 75 }, { shippedQty: 0, shippedWeight: 0 }))
      .toMatchObject({ amount: 75, minimumApplied: false });
  });
});

describe("pricing — what a needs-price line still bills", () => {
  it("keeps a setup charge the operator typed, and flags the row", () => {
    // needsPrice is a FLAG, not a suppression: dropping money already entered would be the
    // silent failure. The warning names the row; the setup still bills.
    const o = op({ unitPrice: null, minimumCharge: null, setupCharge: 75 });
    expect(o.needsPrice).toBe(true);
    expect(o.amount).toBe(75);
  });

  it("bills a minimum-only row at its minimum without flagging it", () => {
    const o = op({ unitPrice: null, minimumCharge: 500 });
    expect(o.needsPrice).toBe(false);
    expect(o.amount).toBe(500);
    expect(o.minimumApplied).toBe(true);
  });

  it("empties every price field on the no-rows line", () => {
    const o = priceOrder(input({ lines: [line({ prices: [] })] }))
      .lines.find((l) => l.kind === "OPERATION")!;
    expect(o).toMatchObject({
      description: "Needs price", processStepCodeId: null, pricePer: null, unitPrice: null,
      setupCharge: null, minimumCharge: null, breakThreshold: null, minimumApplied: false,
      priceSource: null, glAccountId: null, glAccountName: "", amount: 0,
    });
  });
});

describe("pricing — a break threshold reads in the unit the row carries NOW", () => {
  // Owner ruling (2C-2 spec §3.1): a per-lb row's thresholds are POUNDS; per-each / per-100 /
  // per-1000 rows' thresholds are PIECES. `updatePartPrice` lets a live row move among the
  // non-LOT units while its breaks stay put, so a stored threshold can predate its row's current
  // basis. The engine never converts and never remembers the unit a threshold was typed under.
  const breaks = [{ threshold: 100, price: 6.0 }, { threshold: 500, price: 5.0 }];

  it("counts pieces on a PER_100 row, not hundreds", () => {
    expect(selectBreak(row({ breaks, pricePer: "PER_100" }), 500, 0)!.price).toBe(5);
    expect(selectBreak(row({ breaks, pricePer: "PER_100" }), 99, 0)).toBeNull();
  });

  it("counts pieces on a PER_1000 row, not thousands", () => {
    expect(selectBreak(row({ breaks, pricePer: "PER_1000" }), 500, 0)!.price).toBe(5);
  });

  it("re-reads the same thresholds as pounds once the row moves to LB", () => {
    const stale = { breaks, unitPrice: 9, minimumCharge: null };
    expect(selectBreak(row({ ...stale, pricePer: "EACH" }), 600, 10)!.price).toBe(5);
    expect(selectBreak(row({ ...stale, pricePer: "LB" }), 600, 10)).toBeNull();
    // …and the arithmetic follows the same choice, not just the selector.
    expect(op({ ...stale, pricePer: "EACH" }, { shippedQty: 600, shippedWeight: 10 }).unitPrice).toBe(5);
    expect(op({ ...stale, pricePer: "LB" }, { shippedQty: 600, shippedWeight: 10 }).unitPrice).toBe(9);
  });

  it("prices a PER_100 row off the break it selected", () => {
    // 500 pieces clears the 500 threshold → $5.00 per 100 → 5 × 5.00 = 25.00
    expect(op({ breaks, pricePer: "PER_100", minimumCharge: null }, { shippedQty: 500 }))
      .toMatchObject({ amount: 25, unitPrice: 5, breakThreshold: 500 });
  });

  it("selects nothing from an empty break list, and the single break it has", () => {
    expect(selectBreak(row({ breaks: [] }), 1_000_000, 1_000_000)).toBeNull();
    expect(selectBreak(row({ breaks: [{ threshold: 168, price: 3 }] }), 168, 0)!.price).toBe(3);
    expect(selectBreak(row({ breaks: [{ threshold: 168, price: 3 }] }), 167, 0)).toBeNull();
  });
});

describe("pricing — how surcharges compose", () => {
  const oneHundred = line({ shippedQty: 100, prices: [row({ unitPrice: 1, minimumCharge: null })] });

  it("computes every surcharge on the operations alone — they never compound", () => {
    const r = priceOrder(input({
      lines: [oneHundred],
      surcharges: [sur({ surchargeId: "s1" }), sur({ surchargeId: "s2", name: "Second", position: 2 })],
    }));
    // Compounding would make the second 10% of 110.00 = 11.00.
    expect(r.lines.filter((l) => l.kind === "SURCHARGE").map((l) => l.amount)).toEqual([10, 10]);
    expect(r.surchargeTotal).toBe(20);
  });

  it("computes on the operation amount as billed — minimum and setup included", () => {
    const r = priceOrder(input({
      lines: [line({ shippedQty: 10, prices: [row({ minimumCharge: 500, setupCharge: 75 })] })],
      surcharges: [sur()],
    }));
    expect(r.subtotal).toBe(575);
    expect(r.surchargeTotal).toBe(57.5);        // 10% of 575, not of 56.90
  });

  it("ignores freight, charges and the certification charge", () => {
    const r = priceOrder(input({
      lines: [oneHundred],
      surcharges: [sur()],
      charges: [{ orderChargeId: "c1", position: 1, description: "Rush", amount: 500 }],
      cert: { amount: 25, description: "Certification", ...GL },
      freight: { amount: 100, ...GL },
    }));
    expect(r.surchargeTotal).toBe(10);          // 10% of 100.00 only
  });

  it("emits a qualifying surcharge even when the qualifying operations bill nothing", () => {
    // The rule is qualification, not a non-zero base: an unpriced operation still IS an operation
    // line, so an ALL (or EXCLUDE) surcharge applies to it and its minimum stands.
    const unpriced = input({ lines: [line({ prices: [] })], surcharges: [sur({ minimumAmount: 25 })] });
    expect(priceOrder(unpriced).surchargeTotal).toBe(25);
    expect(priceOrder({ ...unpriced, surcharges: [sur({ scope: "EXCLUDE", stepCodeIds: ["sc1"], minimumAmount: 25 })] })
      .surchargeTotal).toBe(25);
    // INCLUDE can never match a line with no step code at all.
    const included = priceOrder({
      ...unpriced, surcharges: [sur({ scope: "INCLUDE", stepCodeIds: ["sc1"], minimumAmount: 25 })],
    });
    expect(included.lines.some((l) => l.kind === "SURCHARGE")).toBe(false);
    expect(included.surchargeTotal).toBe(0);
  });

  it("snapshots the percent rate and leaves it null on a flat surcharge", () => {
    const percent = priceOrder(input({ lines: [oneHundred], surcharges: [sur({ rate: 0.0425 })] }));
    expect(percent.lines.find((l) => l.kind === "SURCHARGE")!.rate).toBe(0.0425);
    expect(percent.surchargeTotal).toBe(4.25);
    const flat = priceOrder(input({
      lines: [oneHundred], surcharges: [sur({ kind: "FLAT", rate: null, amount: 5 })] }));
    expect(flat.lines.find((l) => l.kind === "SURCHARGE")!.rate).toBeNull();
  });
});

describe("pricing — one surcharge rule (#586)", () => {
  // `surchargeOnLines` is the rule `priceOrder` and the invoice's Save lines and Recalculate share:
  // it reads a final line set the engine may never have priced (a typed operation price included).
  const rule = (over: Partial<SurchargeRule> = {}): SurchargeRule => ({
    kind: "PERCENT", rate: 0.05, amount: null, minimumAmount: null, scope: "ALL", stepCodeIds: [],
    ...over,
  });
  const ln = (kind: InvoiceLineKindValue, processStepCodeId: string | null, amount: number) =>
    ({ kind, processStepCodeId, amount });
  const opA = (amount: number) => [ln("OPERATION", "A", amount)];

  it("figures a percent surcharge over an operation in scope, and no line over one out of it", () => {
    expect(surchargeOnLines(rule(), opA(150))).toBe(7.5);                                     // 5% of 150.00
    expect(surchargeOnLines(rule({ scope: "INCLUDE", stepCodeIds: ["B"] }), opA(150))).toBeNull();
  });

  it("only OPERATION lines count", () => {
    const others = (["PART", "SURCHARGE", "CHARGE", "CERT", "FREIGHT", "TAX"] as const)
      .map((kind) => ln(kind, "A", 100));
    expect(surchargeOnLines(rule(), others)).toBeNull();
    expect(surchargeOnLines(rule({ scope: "INCLUDE", stepCodeIds: ["A"] }), others)).toBeNull();
    expect(surchargeOnLines(rule({ scope: "EXCLUDE", stepCodeIds: ["B"] }), others)).toBeNull();
    // Beside an operation they add nothing to its base: 5% of 150.00 alone, never of 750.00.
    expect(surchargeOnLines(rule(), [...others, ...opA(150)])).toBe(7.5);
  });

  it("counts an operation with no step code under All except these, never under Only these", () => {
    const needsPrice = [ln("OPERATION", null, 100)];
    expect(surchargeOnLines(rule({ scope: "INCLUDE", stepCodeIds: ["A"] }), needsPrice)).toBeNull();
    expect(surchargeOnLines(rule({ scope: "EXCLUDE", stepCodeIds: ["A"] }), needsPrice)).toBe(5);
    expect(surchargeOnLines(rule(), needsPrice)).toBe(5);
  });

  it("sums the operations in scope, each judged by its own step code", () => {
    const three = [ln("OPERATION", "A", 100), ln("OPERATION", "B", 50), ln("OPERATION", null, 20)];
    expect(surchargeOnLines(rule(), three)).toBe(8.5);                                        // 5% of 170.00
    expect(surchargeOnLines(rule({ scope: "INCLUDE", stepCodeIds: ["B"] }), three)).toBe(2.5); // 5% of 50.00
    expect(surchargeOnLines(rule({ scope: "EXCLUDE", stepCodeIds: ["B"] }), three)).toBe(6);   // 5% of 120.00
    expect(surchargeOnLines(rule({ scope: "EXCLUDE", stepCodeIds: ["A", "B"] }), opA(100))).toBeNull();
  });

  it("floors a percent surcharge at its minimum, and at zero without one", () => {
    expect(surchargeOnLines(rule({ minimumAmount: 10 }), opA(100))).toBe(10);                 // 5.00 floored
    expect(surchargeOnLines(rule({ minimumAmount: 10 }), opA(300))).toBe(15);                 // above it
    // A negative typed price lowers the base; the surcharge is then a line at zero, never below.
    expect(surchargeOnLines(rule(), opA(-50))).toBe(0);
  });

  it("takes a flat amount as it is, floored at its minimum", () => {
    const flat = rule({ kind: "FLAT", rate: null, amount: 25 });
    expect(surchargeOnLines(flat, opA(150))).toBe(25);
    expect(surchargeOnLines({ ...flat, minimumAmount: 30 }, opA(150))).toBe(30);
  });

  it("rounds a positive half cent up", () => {
    expect(surchargeOnLines(rule(), opA(0.1))).toBe(0.01);                                    // 5% of 0.10 = 0.005
  });

  it("priceOrder writes each SURCHARGE line as surchargeLine builds it, at surchargeOnLines' figure (a pin)", () => {
    // Its figures are held by the rule's scope, floor and line-kind mutations; that each line equals
    // `surchargeLine`'s is true by construction.
    const twoOps = {
      ...input().lines[0],
      prices: [
        row({ processStepCodeId: "sc1", stepCode: "AUST", unitPrice: 1, minimumCharge: null, position: 1 }),
        row({ processStepCodeId: "sc2", stepCode: "WASH", unitPrice: 2, minimumCharge: null, position: 2 }),
      ],
    };
    const surcharges = [
      sur({ surchargeId: "all" }),
      sur({ surchargeId: "inc", scope: "INCLUDE", stepCodeIds: ["sc2"], position: 2 }),
      sur({ surchargeId: "exc", scope: "EXCLUDE", stepCodeIds: ["sc2"], position: 3 }),
      sur({ surchargeId: "flat", kind: "FLAT", rate: null, amount: 5, minimumAmount: 25, position: 4,
            glAccountId: null, glAccountName: "" }),
      sur({ surchargeId: "none", scope: "INCLUDE", stepCodeIds: ["sc9"], minimumAmount: 25, position: 5 }),
    ];
    const r = priceOrder(input({ lines: [twoOps], surcharges }));
    const lines = r.lines.filter((l) => l.kind === "SURCHARGE");
    expect(lines.map((l) => [l.surchargeId, l.amount])).toEqual(
      [["all", 50.4], ["inc", 33.6], ["exc", 16.8], ["flat", 25]]);
    for (const l of lines) {
      const s = surcharges.find((x) => x.surchargeId === l.surchargeId)!;
      expect(l).toEqual(surchargeLine(s, l.amount, l.key));
      expect(l.amount).toBe(surchargeOnLines(s, r.lines));
    }
    expect(surchargeOnLines(surcharges[4], r.lines)).toBeNull();
  });
});

describe("pricing — how tax composes", () => {
  const oneHundred = line({ shippedQty: 100, prices: [row({ unitPrice: 1, minimumCharge: null })] });

  it("includes surcharges in its base", () => {
    const r = priceOrder(input({
      lines: [oneHundred], surcharges: [sur()], tax: { rate: 0.1, ...GL },
    }));
    expect(r.taxTotal).toBe(11);                // 10% of (100.00 + 10.00)
    expect(r.total).toBe(121);
  });

  it("rounds its own half cent away from zero", () => {
    // 100.24 × 6.25% = 6.2650 → 6.27 (banker's would say 6.26).
    const r = priceOrder(input({
      lines: [line({ shippedQty: 8, prices: [row({ unitPrice: 12.53, minimumCharge: null })] })],
      tax: { rate: 0.0625, ...GL },
    }));
    expect(r.subtotal).toBe(100.24);
    expect(r.taxTotal).toBe(6.27);
    expect(r.lines.find((l) => l.kind === "TAX")!.rate).toBe(0.0625);
  });
});

describe("pricing — what each line snapshots", () => {
  const full = () => priceOrder(input({
    lines: [line({ prices: [row({ setupCharge: 75 })] })],
    surcharges: [sur({ glAccountId: "gl2", glAccountName: "4200" })],
    charges: [{ orderChargeId: "c1", position: 1, description: "Rush", amount: 10 }],
    cert: { amount: 25, description: "Certification", glAccountId: "gl3", glAccountName: "4300" },
    freight: { amount: 100, glAccountId: "gl4", glAccountName: "4400" },
    tax: { rate: 0.04, glAccountId: "gl5", glAccountName: "2200" },
  }));

  it("gives every line a unique key and hangs operations off their own part", () => {
    const r = priceOrder(input({
      lines: [
        line({ orderLineId: "ol1", partNumber: "P1" }),
        line({ orderLineId: "ol2", partNumber: "P2", prices: [row({ processStepCodeId: "sc2" })] }),
      ],
    }));
    expect(new Set(r.lines.map((l) => l.key)).size).toBe(r.lines.length);
    const parts = r.lines.filter((l) => l.kind === "PART");
    const ops = r.lines.filter((l) => l.kind === "OPERATION");
    expect(r.lines.map((l) => l.kind)).toEqual(["PART", "OPERATION", "PART", "OPERATION"]);
    expect(ops.map((o) => o.parentKey)).toEqual([parts[0].key, parts[1].key]);
    expect(ops.every((o) => o.orderLineId !== null)).toBe(true);
  });

  it("labels each line the way the paper reads it", () => {
    expect(full().lines.map((l) => l.description)).toEqual(
      ["", "Austemper", "EnergyFee", "Freight", "Rush", "Certification", "Sales tax"]);
  });

  it("carries the GL account each revenue line posts to", () => {
    expect(full().lines.map((l) => [l.kind, l.glAccountName])).toEqual([
      ["PART", ""],            // the part line is quantities only — no money, no account
      ["OPERATION", "4010"],   // the step code's account, off the price row
      ["SURCHARGE", "4200"],
      ["FREIGHT", "4400"],
      ["CHARGE", ""],          // ChargeInput carries no GL — see the task report
      ["CERT", "4300"],
      ["TAX", "2200"],
    ]);
  });

  it("marks only a priced operation as sourced from a part price", () => {
    expect(full().lines.map((l) => l.priceSource)).toEqual(
      [null, "PART_PRICE", null, null, null, null, null]);
    expect(priceOrder(input({ lines: [line({ prices: [] })] }))
      .lines.map((l) => l.priceSource)).toEqual([null, null]);
  });

  it("snapshots the price inputs that explain an operation's amount", () => {
    const o = full().lines.find((l) => l.kind === "OPERATION")!;
    expect(o).toMatchObject({
      pricePer: "EACH", unitPrice: 5.69, setupCharge: 75, minimumCharge: 500,
      breakThreshold: null, processStepCodeId: "sc1", orderLineId: "ol1", surchargeId: null,
      orderChargeId: null, amount: 1030.92,                       // 955.92 + 75.00
    });
    // Quantities live on the PART line, once, and the OPERATION hangs off it.
    expect(o).toMatchObject({ qty: null, weight: null, eachWeight: null });
  });

  it("names the ids a written line needs to point back at", () => {
    const r = full();
    expect(r.lines.find((l) => l.kind === "SURCHARGE")!.surchargeId).toBe("s1");
    expect(r.lines.find((l) => l.kind === "CHARGE")!.orderChargeId).toBe("c1");
    expect(r.lines.find((l) => l.kind === "PART")!.orderLineId).toBe("ol1");
    expect(r.lines.filter((l) => !["PART", "OPERATION"].includes(l.kind))
      .every((l) => l.parentKey === null)).toBe(true);
  });

  it("bucket totals and the grand total agree", () => {
    const r = full();
    expect(r).toMatchObject({
      subtotal: 1030.92, surchargeTotal: 103.09, chargeTotal: 10, certTotal: 25, freightTotal: 100,
    });
    expect(r.taxTotal).toBe(46.76);   // 4% of (1030.92 + 103.09 + 10 + 25) = 46.7604
    expect(r.total).toBe(1315.77);
  });
});

// #1111 (owner rulings 2026-12-03): an invoice charges a step code's minimum once per order. Each part's
// operation line bills its extended price and setup; one minimum line carries the shortfall.
describe("pricing — the minimum once per step code (ONCE_PER_STEP)", () => {
  const LB = (over: Partial<PriceRowInput> = {}) =>
    row({ pricePer: "LB", unitPrice: 0.25, minimumCharge: 175, ...over });
  function invoice(over: Partial<PricingInput> = {}): PricingInput {
    return input({
      minimums: "ONCE_PER_STEP",
      lines: [
        line({ orderLineId: "ol1", partNumber: "P1", shippedWeight: 10, prices: [LB()] }),
        line({ orderLineId: "ol2", partNumber: "P2", shippedWeight: 12, prices: [LB()] }),
        line({ orderLineId: "ol3", partNumber: "P3", shippedWeight: 8, prices: [LB()] }),
      ],
      ...over,
    });
  }
  const ops = (r: ReturnType<typeof priceOrder>) => r.lines.filter((l) => l.kind === "OPERATION");

  it("bills three parts on one step one minimum, not three (the #1111 order)", () => {
    const r = priceOrder(invoice({ surcharges: [sur({ rate: 0.04 })] }));
    const lines = ops(r);
    expect(lines.map((l) => l.amount)).toEqual([2.5, 3, 2, 167.5]);
    expect(lines.slice(0, 3).every((l) => !l.minimumApplied)).toBe(true);
    expect(r.subtotal).toBe(175);
    // The surcharge counts the minimum as work: 4% of 175.
    expect(r.lines.find((l) => l.kind === "SURCHARGE")!.amount).toBe(7);
  });

  it("writes the minimum line as an operation of the step, under the last part on it and no order line", () => {
    const r = priceOrder(invoice({ surcharges: [sur({})] }));
    const minimum = ops(r).at(-1)!;
    const lastPart = r.lines.filter((l) => l.kind === "PART").at(-1)!;
    expect(minimum).toMatchObject({
      kind: "OPERATION", parentKey: lastPart.key, orderLineId: null, processStepCodeId: "sc1",
      description: "Minimum charge, Austemper", minimumCharge: 175, minimumApplied: true,
      glAccountId: "gl1", glAccountName: "4010", pricePer: null, unitPrice: null, needsPrice: false,
      priceSource: "PART_PRICE", partNumber: "",
    });
    // #1133 (owner ruling B2(i), 2026-12-06): right after that part's operation on the step, and so
    // above the surcharges here, where the last part's only operation ends the part lines.
    expect(r.lines.map((l) => l.kind)).toEqual(["PART", "OPERATION", "PART", "OPERATION", "PART", "OPERATION", "OPERATION", "SURCHARGE"]);
    expect(r.lines.indexOf(minimum)).toBe(r.lines.indexOf(lastPart) + 2);
  });

  // #1133 (owner rulings 2026-12-06, B2(i)): each minimum line goes right after its step's operation
  // line in the LAST part that carries that step, tied to that part, so a step on the first and last
  // parts puts its minimum in the last, and a step on the middle part alone puts its own there.
  it("places a minimum line by the last operation of its step that is tied to a part of the set (#1133)", () => {
    const op = (key: string, step: string | null, parentKey: string | null, over: object = {}) => ({
      key, kind: "OPERATION", orderLineId: "ol", processStepCodeId: step, pricePer: "LB" as const,
      minimumApplied: false, parentKey, ...over,
    });
    const part = (key: string) => ({ ...op(key, null, null), kind: "PART" });
    const lines = [
      part("p1"), op("a", "sc1", "p1"), op("b", "sc2", "p1"),
      part("p2"), op("c", "sc1", "p2"),
      op("d", "sc1", "gone"), // its part line removed: tied to no part of the set
      op("e", "sc1", null), // untied
      op("m", "sc1", "p2", { orderLineId: null, pricePer: null, minimumApplied: true }), // a minimum line
    ];
    const parts = ["p1", "p2"];
    expect(minimumPlacement(lines, parts, "sc1")).toEqual({ at: 5, parentKey: "p2" });
    expect(minimumPlacement(lines, parts, "sc2")).toEqual({ at: 3, parentKey: "p1" });
    expect(minimumPlacement(lines, parts, "sc3")).toBeNull();
    expect(minimumPlacement(lines, [], "sc1")).toBeNull();
    // The last PART, not the last line: a line of an earlier part riding at the end does not move it,
    // and the last line of the last part wins.
    const trailing = [...lines, op("f", "sc1", "p1"), op("g", "sc2", "p1")];
    expect(minimumPlacement(trailing, parts, "sc1")).toEqual({ at: 5, parentKey: "p2" });
    expect(minimumPlacement(trailing, parts, "sc2")).toEqual({ at: 10, parentKey: "p1" });
    expect(minimumPlacement(trailing, ["p2", "p1"], "sc1")).toEqual({ at: 9, parentKey: "p1" });
  });

  it("puts each minimum line after its step's operation in the last part carrying the step (#1133)", () => {
    const quench = (over: Partial<PriceRowInput> = {}) =>
      LB({ processStepCodeId: "sc7", stepName: "Quench", unitPrice: 0.4, minimumCharge: 60, ...over });
    const draw = LB({ processStepCodeId: "sc8", stepName: "Draw", unitPrice: 0.3, minimumCharge: 45 });
    const r = priceOrder(invoice({
      lines: [
        line({ orderLineId: "ol1", partNumber: "Q1", shippedWeight: 20, prices: [quench()] }),
        line({ orderLineId: "ol2", partNumber: "Q2", shippedWeight: 20, prices: [draw, quench({ minimumCharge: 0 })] }),
        line({ orderLineId: "ol3", partNumber: "Q3", shippedWeight: 20, prices: [quench(), draw] }),
      ],
      surcharges: [sur({})],
    }));
    const part = (n: string) => r.lines.find((l) => l.kind === "PART" && l.partNumber === n)!.key;
    expect(r.lines.map((l) => [l.kind, l.description, l.parentKey])).toEqual([
      ["PART", "", null],
      ["OPERATION", "Quench", part("Q1")],
      ["PART", "", null],
      ["OPERATION", "Draw", part("Q2")],
      ["OPERATION", "Quench", part("Q2")],
      ["PART", "", null],
      ["OPERATION", "Quench", part("Q3")],
      ["OPERATION", "Minimum charge, Quench", part("Q3")],
      ["OPERATION", "Draw", part("Q3")],
      ["OPERATION", "Minimum charge, Draw", part("Q3")],
      ["SURCHARGE", "EnergyFee", null],
    ]);
    // The money is the rule's, wherever the line sits: Quench's work 3 × 8.00 under 60, Draw's 2 × 6.00 under 45.
    expect(ops(r).filter((l) => l.orderLineId === null).map((l) => l.amount)).toEqual([36, 33]);
  });

  it("takes the highest minimum among the step's lines, and that row's source", () => {
    const r = priceOrder(invoice({
      lines: [
        line({ orderLineId: "ol1", shippedWeight: 10, prices: [LB({ minimumCharge: 175 })] }),
        line({ orderLineId: "ol2", shippedWeight: 10,
               prices: [LB({ minimumCharge: 275, priceSource: "QUOTE", sourceQuoteNumber: 42, glAccountId: "gl9" })] }),
      ],
    }));
    expect(ops(r).at(-1)).toMatchObject({ amount: 270, minimumCharge: 275, priceSource: "QUOTE", sourceQuoteNumber: 42, glAccountId: "gl9" });
  });

  it("keeps each step code's minimum apart", () => {
    const r = priceOrder(invoice({
      lines: [
        line({ orderLineId: "ol1", shippedWeight: 10, prices: [LB(), LB({ processStepCodeId: "sc2", stepName: "Temper", minimumCharge: 100 })] }),
        line({ orderLineId: "ol2", shippedWeight: 10, prices: [LB()] }),
      ],
    }));
    const minimums = ops(r).filter((l) => l.orderLineId === null);
    // Each in its own place (#1133): Temper's after part 1's Temper, Austemper's after part 2's.
    expect(minimums.map((l) => [l.processStepCodeId, l.amount])).toEqual([["sc2", 97.5], ["sc1", 170]]);
  });

  it("writes no minimum line where the step's work reaches its minimum", () => {
    const r = priceOrder(invoice({
      lines: [line({ orderLineId: "ol1", shippedWeight: 400, prices: [LB()] }),
              line({ orderLineId: "ol2", shippedWeight: 300, prices: [LB()] })],
    }));
    expect(ops(r).map((l) => l.amount)).toEqual([100, 75]);
  });

  it("bills setup on top: setup does not count toward the minimum", () => {
    const r = priceOrder(invoice({
      lines: [line({ orderLineId: "ol1", shippedWeight: 10, prices: [LB({ setupCharge: 50 })] })],
    }));
    // 2.50 of work and 50 of setup on the part line; the minimum line tops the work up to 175.
    expect(ops(r).map((l) => l.amount)).toEqual([52.5, 172.5]);
    expect(r.subtotal).toBe(225);
  });

  it("bills a flat fee entered as $0/lb with the fee as its minimum once per order (ruling 7)", () => {
    const flat = (over: Partial<PriceRowInput> = {}) => LB({ unitPrice: 0, minimumCharge: 275, ...over });
    const r = priceOrder(invoice({
      lines: [line({ orderLineId: "ol1", prices: [flat()] }), line({ orderLineId: "ol2", prices: [flat()] }),
              line({ orderLineId: "ol3", prices: [flat()] })],
    }));
    expect(r.subtotal).toBe(275);
  });

  it("leaves a quote's per-line floor alone (PER_LINE)", () => {
    const r = priceOrder(invoice({ minimums: "PER_LINE" }));
    expect(ops(r).map((l) => l.amount)).toEqual([175, 175, 175]);
    expect(ops(r).every((l) => l.orderLineId !== null)).toBe(true);
  });
});

describe("pricing — minimumOnLines over a final line set", () => {
  const op = (over: Partial<Parameters<typeof minimumOnLines>[0][number]> = {}) => ({
    kind: "OPERATION" as InvoiceLineKindValue, orderLineId: "ol1" as string | null, processStepCodeId: "sc1" as string | null,
    pricePer: "LB" as PriceRowInput["pricePer"] | null,
    minimumApplied: false, amount: 10, setupCharge: null as number | null, minimumCharge: 175 as number | null, ...over,
  });

  it("counts a typed amount less its setup as work (the owner's answer of 2026-12-03)", () => {
    expect(minimumOnLines([op({ amount: 60, setupCharge: 50 }), op({ orderLineId: "ol2", amount: 100 })]))
      .toEqual([{ processStepCodeId: "sc1", minimum: 175, shortfall: 65 }]);
  });

  it("never counts a minimum line, a line with no step code, or another kind", () => {
    expect(minimumOnLines([
      op(),
      op({ orderLineId: null, pricePer: null, minimumApplied: true, amount: 165 }),
      op({ orderLineId: "ol2", processStepCodeId: null, amount: 500 }),
      op({ kind: "SURCHARGE", orderLineId: null, amount: 500 }),
    ])).toEqual([{ processStepCodeId: "sc1", minimum: 175, shortfall: 165 }]);
  });

  it("counts a price typed under its setup as no work, never negative work", () => {
    expect(minimumOnLines([op({ amount: 0, setupCharge: 50 }), op({ orderLineId: "ol2", amount: 100 })]))
      .toEqual([{ processStepCodeId: "sc1", minimum: 175, shortfall: 75 }]);
  });

  it("counts a part line floored under the old rule whose order line is gone as work, not as a minimum line", () => {
    // Its order line deleted under a draft (`onDelete: SetNull`): it keeps its basis, so it is no
    // minimum line, and its 175 meets the minimum.
    expect(minimumOnLines([op({ orderLineId: null, minimumApplied: true, amount: 175 })]))
      .toEqual([{ processStepCodeId: "sc1", minimum: 175, shortfall: 0 }]);
  });

  it("answers a step with work past its minimum at zero, and leaves out one with no minimum", () => {
    expect(minimumOnLines([op({ amount: 200 }), op({ processStepCodeId: "sc2", minimumCharge: null })]))
      .toEqual([{ processStepCodeId: "sc1", minimum: 175, shortfall: 0 }]);
  });
});

describe("pricing — the caller's order is the paper order", () => {
  it("consumes each array as given and re-sorts nothing", () => {
    // `listPartPrices` / `listSurcharges` already order by `position asc, id asc`; re-deriving an
    // order here would be a second, competing rule (Task 4 review carry-in 1).
    const r = priceOrder({
      minimums: "PER_LINE",
      lines: [
        line({ orderLineId: "ol2", position: 9, partNumber: "P2" }),
        line({ orderLineId: "ol1", position: 1, partNumber: "P1",
               prices: [row({ processStepCodeId: "sc9", stepName: "Second", position: 9 }),
                        row({ processStepCodeId: "sc1", stepName: "First", position: 1 })] }),
      ],
      surcharges: [sur({ surchargeId: "s9", name: "Nine", position: 9 }),
                   sur({ surchargeId: "s1", name: "One", position: 1 })],
      charges: [{ orderChargeId: "c9", position: 9, description: "Nine", amount: 1 },
                { orderChargeId: "c1", position: 1, description: "One", amount: 1 }],
      freight: null, cert: null, tax: null,
    });
    expect(r.lines.filter((l) => l.kind === "PART").map((l) => l.partNumber)).toEqual(["P2", "P1"]);
    expect(r.lines.filter((l) => l.kind === "OPERATION").map((l) => l.description))
      .toEqual(["Austemper", "Second", "First"]);
    expect(r.lines.filter((l) => l.kind === "SURCHARGE").map((l) => l.description)).toEqual(["Nine", "One"]);
    expect(r.lines.filter((l) => l.kind === "CHARGE").map((l) => l.orderChargeId)).toEqual(["c9", "c1"]);
  });
});

describe("pricing — nothing to price", () => {
  it("returns no lines and zero totals", () => {
    const r = priceOrder({
      minimums: "ONCE_PER_STEP", lines: [], surcharges: [], charges: [], freight: null, cert: null, tax: null,
    });
    expect(r.lines).toEqual([]);
    expect(r).toMatchObject({
      subtotal: 0, surchargeTotal: 0, chargeTotal: 0, certTotal: 0, freightTotal: 0, taxTotal: 0, total: 0,
    });
  });
});

describe("pricing — the priceSource / sourceQuoteNumber pass-through (Phase 6 §4.2)", () => {
  // The engine does not DECIDE the source — it emits what the row carries. The assembler
  // (invoices.ts) stamps QUOTE + the quote number onto rows it builds from a quote line; every
  // pre-Phase-6 caller omits both and gets the old hardcoded PART_PRICE/null. No math reads
  // either field — the amounts in these cases are pinned identical to the defaulted ones.
  it("defaults to PART_PRICE with no quote number when the row carries neither", () => {
    const op = priceOrder(input()).lines.find((l) => l.kind === "OPERATION")!;
    expect(op.priceSource).toBe("PART_PRICE");
    expect(op.sourceQuoteNumber).toBeNull();
  });

  it("emits a supplied QUOTE source and quote number onto the OPERATION line, math untouched", () => {
    const result = priceOrder(input({
      lines: [{ ...input().lines[0],
                prices: [row({ priceSource: "QUOTE", sourceQuoteNumber: 2418 })] }],
    }));
    const op = result.lines.find((l) => l.kind === "OPERATION")!;
    expect(op.priceSource).toBe("QUOTE");
    expect(op.sourceQuoteNumber).toBe(2418);
    expect(op.amount).toBe(955.92); // identical to the defaulted fixture case — no math change
  });

  it("the needs-price line of a rowless order line still carries no source at all", () => {
    const result = priceOrder(input({ lines: [{ ...input().lines[0], prices: [] }] }));
    const op = result.lines.find((l) => l.kind === "OPERATION")!;
    expect(op.priceSource).toBeNull();
    expect(op.sourceQuoteNumber).toBeNull();
  });
});

describe("roundCents — the rest of its contract", () => {
  it("survives the classic float-representation cases", () => {
    expect(roundCents(2.675)).toBe(2.68);        // 2.675 is 2.67499999999999982 in IEEE 754
    expect(roundCents(1.005)).toBe(1.01);        // 1.005 × 100 is 100.49999999999999
    expect(roundCents(0)).toBe(0);
    expect(Math.abs(roundCents(-0.004))).toBe(0);
    expect(roundCents(-38.2368)).toBe(-38.24);    // credits are negative money
    expect(roundCents(1234.567)).toBe(1234.57);
  });
});

describe("pricing — the module is pure", () => {
  it("imports nothing from the server or the database", () => {
    const src = readFileSync(join(process.cwd(), "src/server/pricing.ts"), "utf8");
    const imports = [...src.matchAll(/^import\s+(?:type\s+)?.*?from\s+"([^"]+)"/gm)].map((m) => m[1]);
    expect(imports.length).toBeGreaterThan(0);
    expect(imports.every((i) => i.startsWith("../lib/"))).toBe(true);
    // Static `import ... from "..."` is only one way to pull in a module. Guard the forms that
    // slip past it too: `require(...)` and dynamic `import(...)` — either would still let a
    // callable path to the database into a module this suite runs with no DB reachable.
    expect(/\brequire\s*\(/.test(src)).toBe(false);
    expect(/\bimport\s*\(/.test(src)).toBe(false);
  });
});
