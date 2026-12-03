// The quote page's Save checks every decimal box through the one rule (decimal entry, #517 pull
// request 2, Task 2): each refused box is named by its place, `Line N, operation M, break K,
// <label>`, counted from 1 in the form's array order, and every refusal is listed in screen order,
// the three existing line refusals included. Pure: `linesPayload` reads only its argument.
//
// Ruling 17 (the sentences approved 2026-11-27, WORDING-TABLE.md rows T47 to T51): a free-text
// line's Part number, Name and Description, an operation's Quote notes and the quoted quantity's
// ceiling are refused here too, each named by its label after the row's place and a colon, and
// each measured as the server's schema measures it (`src/lib/quote-boxes.ts`).
//
// Owner ruling 7 of 2026-11-27: every refusal also answers the box it names (`fieldIds`, one id a
// sentence, in the sentences' order), for the jump to the first refused box. A row's box is named
// by the row's own key (`src/lib/quote-box-ids.ts`), so the cases below give their rows keys.
import { describe, expect, it } from "vitest";
import { linesPayload, type BreakForm, type LineForm, type PriceForm } from "../src/app/quotes/quote-form";
import { quoteBreakBoxId as B, quoteLineBoxId as L, quoteOperationBoxId as O } from "../src/lib/quote-box-ids";

let seq = 0;
const nextKey = () => `k-${++seq}`;

function brk(threshold: string, price: string, key = nextKey()): BreakForm {
  return { key, threshold, price };
}
function price(over: Partial<PriceForm> = {}): PriceForm {
  return {
    key: nextKey(), processStepCodeId: "step-a", stepCode: "HT", stepName: "Heat treat",
    setupCharge: "", unitPrice: "", minimumCharge: "", pricePer: "EACH", notes: "", breaks: [],
    ...over,
  };
}
function line(over: Partial<LineForm> = {}): LineForm {
  return {
    key: nextKey(), partId: null,
    partNumberText: "FT-1", partNameText: "", partDescriptionText: "", materialId: null, materialText: "",
    eachWeight: "", quotedQty: "", quotedUnlimited: false, prices: [], linkedOrders: [],
    ...over,
  };
}

describe("linesPayload refusals", () => {
  it("lists every refused box, in screen order, named by position", () => {
    const result = linesPayload([
      line({ key: "L1", partId: null, partNumberText: "FT-1", eachWeight: "0", prices: [
        price({ key: "O1", unitPrice: "$4.50", setupCharge: "-1" }),
        price({ key: "O2", minimumCharge: "1.005", breaks: [brk("100", "4.00", "B1"), brk("0", "abc", "B2")] }),
      ] }),
      line({ key: "L2", partId: "p1", eachWeight: "garbage-never-sent", prices: [price({ key: "O3", unitPrice: "123456789" })] }),
    ]);
    expect(result).toEqual({ ok: false, errors: [
      "Line 1, Each weight (lb): must be greater than zero.",
      "Line 1, operation 1, Setup charge: cannot be negative.",
      "Line 1, operation 1, Unit price: enter a number without $ or commas, such as 0.36.",
      "Line 1, operation 2, Minimum charge: use at most 2 digits after the point.",
      "Line 1, operation 2, break 2, Threshold: must be greater than zero.",
      "Line 1, operation 2, break 2, Price: enter a number without $ or commas, such as 0.36.",
      "Line 2, operation 1, Unit price: must be less than 100,000,000.",
    ], fieldIds: [
      L("L1", "eachWeight"), O("O1", "setupCharge"), O("O1", "unitPrice"), O("O2", "minimumCharge"),
      B("B2", "threshold"), B("B2", "price"), O("O3", "unitPrice"),
    ] });
  });

  it("keeps the three line refusals in their place and words", () => {
    // Line 1: a blank free-text part number beside an Each weight fault. Line 2: a quantity of 1.5
    // beside a Unit price fault. Line 3: a blank break cell beside a fault in the same break's
    // other cell, and an operation-1 break fault ahead of an operation-2 box fault, so the list is
    // in screen order (an operation's boxes, then its breaks, then the next operation's).
    const result = linesPayload([
      line({ key: "L1", partNumberText: "  ", eachWeight: "1234567" }),
      line({ key: "L2", quotedQty: "1.5", prices: [price({ key: "O1", unitPrice: "0.12345" })] }),
      line({ key: "L3", prices: [
        price({ key: "O2", breaks: [brk("", "abc", "B1"), brk("1e2", "2", "B2")] }),
        price({ key: "O3", setupCharge: "12345678901" }),
      ] }),
    ]);
    expect(result).toEqual({ ok: false, errors: [
      "Line 1: pick a part or enter a free-text part number.",
      "Line 1, Each weight (lb): must be less than 1,000,000.",
      "Line 2: quoted quantity must be a whole number from 1 to 2,147,483,647.",
      "Line 2, operation 1, Unit price: use at most 4 digits after the point.",
      "Line 3, operation 1, break 1, Price: enter a number without $ or commas, such as 0.36.",
      "Line 3, operation 1, break 2, Threshold: enter a number without $ or commas, such as 0.36.",
      "Line 3, operation 2, Setup charge: must be less than 10,000,000,000.",
      "Line 3: a price break needs both a threshold and a price — delete the break instead of blanking it.",
    ], fieldIds: [
      // No part and no number: the free-text line's own Part number box.
      L("L1", "partNumber"), L("L1", "eachWeight"), L("L2", "quotedQty"), O("O1", "unitPrice"),
      B("B1", "price"), B("B2", "threshold"), O("O3", "setupCharge"),
      // The blanked break: its first blank cell, the Threshold of operation 1's first break.
      B("B1", "threshold"),
    ] });
  });

  it("takes .36, 36., trailing and leading zeros, and blanks where a box takes none", () => {
    const typed = [
      line({ eachWeight: "000001.5000", quotedQty: "10", prices: [
        price({ setupCharge: ".36", unitPrice: "36.", minimumCharge: "", breaks: [brk("0100.00", "0.36000")] }),
        price({ setupCharge: "", unitPrice: " 4.50 ", minimumCharge: "0" }),
      ] }),
      line({ eachWeight: "" }),
    ];
    const result = linesPayload(typed);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The text is sent as typed: the server's rule trims and reads it.
    expect(result.lines[0]).toMatchObject({
      eachWeight: "000001.5000", quotedQty: 10,
      prices: [
        { setupCharge: ".36", unitPrice: "36.", minimumCharge: null, breaks: [{ threshold: "0100.00", price: "0.36000" }] },
        { setupCharge: null, unitPrice: " 4.50 ", minimumCharge: "0" },
      ],
    });
    expect(result.lines[1]).toMatchObject({ eachWeight: null, quotedQty: null });
  });

  it("never checks a linked line's hidden Each weight", () => {
    const result = linesPayload([line({ partId: "p1", partNumberText: "", eachWeight: "abc" })]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lines[0]).toMatchObject({ partId: "p1", eachWeight: null });
  });

  // ---- Ruling 17: T47 to T51 ----------------------------------------------------------------

  it("refuses a quoted quantity above the ceiling in the box's one sentence, and takes the ceiling itself", () => {
    const over = linesPayload([line({ key: "L1", quotedQty: "2147483648" })]);
    expect(over).toEqual({ ok: false, errors: [
      "Line 1: quoted quantity must be a whole number from 1 to 2,147,483,647.",
    ], fieldIds: [L("L1", "quotedQty")] });
    expect(linesPayload([line({ key: "L1", quotedQty: "0" })])).toEqual({ ok: false, errors: [
      "Line 1: quoted quantity must be a whole number from 1 to 2,147,483,647.",
    ], fieldIds: [L("L1", "quotedQty")] });
    const at = linesPayload([line({ quotedQty: "2147483647" })]);
    expect(at.ok).toBe(true);
    if (!at.ok) return;
    expect(at.lines[0]).toMatchObject({ quotedQty: 2147483647 });
  });

  it("names a free-text line's too-long texts and an operation's too-long notes, in screen order among the line's other refusals", () => {
    // The screen draws a free-text line as Part number, Name, (Material), Each weight, Description,
    // then the quoted quantity; an operation as Setup charge, Unit price, Minimum charge, (Price
    // per), Quote notes, then its breaks. Line 2 is here so a later row is named by its own number.
    const result = linesPayload([
      line({
        key: "L1", partNumberText: "P".repeat(61), partNameText: "N".repeat(201), eachWeight: "0",
        partDescriptionText: "D".repeat(4001), quotedQty: "1.5",
        prices: [
          price({ key: "O1", minimumCharge: "abc", notes: "Q".repeat(501), breaks: [brk("0", "1", "B1")] }),
          price({ key: "O2", notes: "Q".repeat(501) }),
        ],
      }),
      line({ key: "L2", partNameText: "N".repeat(201), prices: [price({ key: "O3" }), price({ key: "O4", notes: "Q".repeat(501) })] }),
    ]);
    expect(result).toEqual({ ok: false, errors: [
      "Line 1: Part number must be at most 60 characters.",
      "Line 1: Name must be at most 200 characters.",
      "Line 1, Each weight (lb): must be greater than zero.",
      "Line 1: Description must be at most 4,000 characters.",
      "Line 1: quoted quantity must be a whole number from 1 to 2,147,483,647.",
      "Line 1, operation 1, Minimum charge: enter a number without $ or commas, such as 0.36.",
      "Line 1, operation 1: Quote notes must be at most 500 characters.",
      "Line 1, operation 1, break 1, Threshold: must be greater than zero.",
      "Line 1, operation 2: Quote notes must be at most 500 characters.",
      "Line 2: Name must be at most 200 characters.",
      "Line 2, operation 2: Quote notes must be at most 500 characters.",
    ], fieldIds: [
      L("L1", "partNumber"), L("L1", "name"), L("L1", "eachWeight"), L("L1", "description"), L("L1", "quotedQty"),
      O("O1", "minimumCharge"), O("O1", "notes"), B("B1", "threshold"), O("O2", "notes"),
      L("L2", "name"), O("O4", "notes"),
    ] });
  });

  it("takes each text exactly at its limit, measured as the server measures it", () => {
    const at = linesPayload([line({
      // Part number's schema trims before it measures: 60 characters inside spaces fit.
      partNumberText: `  ${"P".repeat(60)}  `, partNameText: "N".repeat(200),
      partDescriptionText: "D".repeat(4000), prices: [price({ notes: "Q".repeat(500) })],
    })]);
    expect(at.ok).toBe(true);
    if (!at.ok) return;
    // Sent as typed: the server's rule trims.
    expect(at.lines[0]).toMatchObject({ partNumberText: `  ${"P".repeat(60)}  ` });
    // Name, Description and Quote notes are measured as typed: a trailing space counts.
    expect(linesPayload([line({
      key: "L1", partNameText: `${"N".repeat(200)} `, partDescriptionText: `${"D".repeat(4000)} `,
      prices: [price({ key: "O1", notes: `${"Q".repeat(500)} ` })],
    })])).toEqual({ ok: false, errors: [
      "Line 1: Name must be at most 200 characters.",
      "Line 1: Description must be at most 4,000 characters.",
      "Line 1, operation 1: Quote notes must be at most 500 characters.",
    ], fieldIds: [L("L1", "name"), L("L1", "description"), O("O1", "notes")] });
  });

  it("never checks a linked line's free-text columns, which are not sent, and still checks its operations' notes", () => {
    const linked = line({
      partId: "p1", partNumberText: "P".repeat(61), partNameText: "N".repeat(201),
      partDescriptionText: "D".repeat(4001),
    });
    const result = linesPayload([linked]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lines[0]).toMatchObject({ partId: "p1", partNumberText: "", partNameText: "", partDescriptionText: "" });
    expect(linesPayload([{ ...linked, prices: [price({ key: "O1", notes: "Q".repeat(501) })] }])).toEqual({ ok: false, errors: [
      "Line 1, operation 1: Quote notes must be at most 500 characters.",
    ], fieldIds: [O("O1", "notes")] });
  });

  it("puts a line's Each weight refusal ahead of its quoted quantity's, as the screen draws the boxes", () => {
    expect(linesPayload([line({ key: "L1", eachWeight: "0", quotedQty: "bad" })])).toEqual({ ok: false, errors: [
      "Line 1, Each weight (lb): must be greater than zero.",
      "Line 1: quoted quantity must be a whole number from 1 to 2,147,483,647.",
    ], fieldIds: [L("L1", "eachWeight"), L("L1", "quotedQty")] });
  });

  // ---- Owner ruling 7 of 2026-11-27: the box each refusal names ------------------------------

  it("answers one box a sentence, in the sentences' order, for every kind of refusal", () => {
    // One line holding one of each kind, so each sentence can be read beside its box.
    const result = linesPayload([line({
      key: "L1", partNumberText: "P".repeat(61), partNameText: "N".repeat(201), eachWeight: "x",
      partDescriptionText: "D".repeat(4001), quotedQty: "0",
      prices: [price({ key: "O1", setupCharge: "x", unitPrice: "x", minimumCharge: "x", notes: "Q".repeat(501),
        breaks: [brk("x", "x", "B1")] })],
    })]);
    const NUMBER = "enter a number without $ or commas, such as 0.36.";
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.fieldIds.length).toBe(result.errors.length);
    expect(result.errors.map((sentence, i) => [sentence, result.fieldIds[i]])).toEqual([
      ["Line 1: Part number must be at most 60 characters.", "quote-line-L1-partNumber"],
      ["Line 1: Name must be at most 200 characters.", "quote-line-L1-name"],
      [`Line 1, Each weight (lb): ${NUMBER}`, "quote-line-L1-eachWeight"],
      ["Line 1: Description must be at most 4,000 characters.", "quote-line-L1-description"],
      ["Line 1: quoted quantity must be a whole number from 1 to 2,147,483,647.", "quote-line-L1-quotedQty"],
      [`Line 1, operation 1, Setup charge: ${NUMBER}`, "quote-operation-O1-setupCharge"],
      [`Line 1, operation 1, Unit price: ${NUMBER}`, "quote-operation-O1-unitPrice"],
      [`Line 1, operation 1, Minimum charge: ${NUMBER}`, "quote-operation-O1-minimumCharge"],
      ["Line 1, operation 1: Quote notes must be at most 500 characters.", "quote-operation-O1-notes"],
      [`Line 1, operation 1, break 1, Threshold: ${NUMBER}`, "quote-break-B1-threshold"],
      [`Line 1, operation 1, break 1, Price: ${NUMBER}`, "quote-break-B1-price"],
    ]);
  });

  it("points 'pick a part' at the free-text line's Part number box", () => {
    expect(linesPayload([line({ key: "L1", partNumberText: "" })])).toEqual({ ok: false,
      errors: ["Line 1: pick a part or enter a free-text part number."], fieldIds: [L("L1", "partNumber")] });
  });

  it("points the blanked-break sentence at the line's first blank cell, in the order the screen draws them", () => {
    const blanked = (prices: PriceForm[]) => {
      const result = linesPayload([line({ key: "L1", prices })]);
      return result.ok ? null : result;
    };
    const SENTENCE = "Line 1: a price break needs both a threshold and a price — delete the break instead of blanking it.";
    // A blank Threshold is its break's first cell.
    expect(blanked([price({ breaks: [brk("", "1", "B1")] })])).toEqual({ ok: false, errors: [SENTENCE], fieldIds: [B("B1", "threshold")] });
    // A typed Threshold beside a blank Price: the Price.
    expect(blanked([price({ breaks: [brk("5", "", "B1")] })])).toEqual({ ok: false, errors: [SENTENCE], fieldIds: [B("B1", "price")] });
    // Both blank: the Threshold, which the row draws first.
    expect(blanked([price({ breaks: [brk("", "", "B1")] })])).toEqual({ ok: false, errors: [SENTENCE], fieldIds: [B("B1", "threshold")] });
    // Several blanked breaks, on two operations: one sentence, and the first on the screen.
    expect(blanked([
      price({ breaks: [brk("5", "1", "B1"), brk("6", "", "B2")] }),
      price({ breaks: [brk("", "1", "B3")] }),
    ])).toEqual({ ok: false, errors: [SENTENCE], fieldIds: [B("B2", "price")] });
  });

  it("names a row's box by its key, so a moved row keeps its box under its new number", () => {
    const first = line({ key: "L-first", partNameText: "N".repeat(201) });
    const second = line({ key: "L-second", quotedQty: "0", prices: [price({ key: "O-a" }), price({ key: "O-b", unitPrice: "x" })] });
    expect(linesPayload([first, second])).toEqual({ ok: false, errors: [
      "Line 1: Name must be at most 200 characters.",
      "Line 2: quoted quantity must be a whole number from 1 to 2,147,483,647.",
      "Line 2, operation 2, Unit price: enter a number without $ or commas, such as 0.36.",
    ], fieldIds: [L("L-first", "name"), L("L-second", "quotedQty"), O("O-b", "unitPrice")] });
    // The lines swapped and the second line's operations swapped: the numbers follow the screen,
    // the boxes follow the rows.
    expect(linesPayload([{ ...second, prices: [...second.prices].reverse() }, first])).toEqual({ ok: false, errors: [
      "Line 1: quoted quantity must be a whole number from 1 to 2,147,483,647.",
      "Line 1, operation 1, Unit price: enter a number without $ or commas, such as 0.36.",
      "Line 2: Name must be at most 200 characters.",
    ], fieldIds: [L("L-second", "quotedQty"), O("O-b", "unitPrice"), L("L-first", "name")] });
  });
});
