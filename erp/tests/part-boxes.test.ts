import { describe, expect, it } from "vitest";
import { EACH_WEIGHT_LB } from "@/lib/weight-terms";
import {
  EACH_WEIGHT, INSPECTION_LOCATION, INSPECTION_MAX, INSPECTION_MIN, INSPECTION_SAMPLE_QTY, LOAD_WEIGHT, PART_DESCRIPTION,
  PART_NAME, PART_NUMBER, PART_PASTE_LABELS, PART_PROCESS_NAME, READING_VALUE,
  READINGS_PER_REQUIREMENT, addInspectionRefusal, addPartRefusal, minAboveMax, pastedPartRefusal,
} from "@/lib/part-boxes";

describe("part boxes", () => {
  it.each([
    [EACH_WEIGHT, EACH_WEIGHT_LB, { intDigits: 6, scale: 4, min: "positive" }],
    [LOAD_WEIGHT, "Load weight (lb)", { intDigits: 8, scale: 2, min: "positive" }],
    [INSPECTION_MIN, "Min", { intDigits: 6, scale: 4, min: "nonnegative" }],
    [INSPECTION_MAX, "Max", { intDigits: 6, scale: 4, min: "nonnegative" }],
    [READING_VALUE, "Value", { intDigits: 6, scale: 4, min: "nonnegative" }],
  ] as const)("%j", (partBox, label, box) => {
    expect(partBox).toEqual({ label, box });
  });

  it("Max is Min's box", () => {
    expect(INSPECTION_MAX.box).toBe(INSPECTION_MIN.box);
  });

  // Ruling 17 (T43): the most readings one requirement holds, as `REQUIREMENT_PATCH` held it.
  it("a requirement holds at most 500 readings", () => {
    expect(READINGS_PER_REQUIREMENT).toBe(500);
  });
});

// Owner ruling 17 of the 2026-11-26 screen review, rows T-92 to T-94, T-115, T-118 and T-120: the
// parts list's Add row and a part's Inspections Add row. Sentences and figures are spelled out.
describe("part boxes: the Add rows' texts (ruling 17)", () => {
  it("states each text box once: its label, its limit, and whether its schema trims", () => {
    expect(PART_NUMBER).toEqual({ label: "Part number", max: 60, trim: true });
    expect(INSPECTION_SAMPLE_QTY).toEqual({ label: "Sample qty", max: 60 });
    expect(INSPECTION_LOCATION).toEqual({ label: "Location", max: 200 });
  });

  describe("the parts list's Add row: the first refused box, Customer, Part number, Each weight", () => {
    const fits = { customerId: "c1", partNumber: "P-1", eachWeight: ".5" };
    it.each([
      [fits, null],
      [{ ...fits, partNumber: "9".repeat(60) }, null],
      [{ ...fits, partNumber: ` ${"9".repeat(60)} ` }, null],
      [{ ...fits, customerId: "" }, "Pick a customer."],
      [{ ...fits, partNumber: "" }, "Part number is required."],
      [{ ...fits, partNumber: "  " }, "Part number is required."],
      [{ ...fits, partNumber: "9".repeat(61) }, "Part number must be at most 60 characters."],
      [{ ...fits, eachWeight: "" }, "Each weight (lb): must be greater than zero."],
      [{ ...fits, eachWeight: "1e2" }, "Each weight (lb): enter a number without $ or commas, such as 0.36."],
      [{ customerId: "", partNumber: "", eachWeight: "" }, "Pick a customer."],
      [{ customerId: "c1", partNumber: "", eachWeight: "" }, "Part number is required."],
    ])("%#", (draft, sentence) => {
      expect(addPartRefusal(draft)).toBe(sentence);
    });
  });

  describe("Min above Max", () => {
    it.each([
      ["40", "30", true], ["30.0001", "30", true], ["1", ".5", true], [" 40 ", "30.", true],
      ["30", "30", false], ["30", "30.0", false], ["9", "10", false], ["0", "0", false],
      // A bound left blank is none, and a text that is no figure is its own box's refusal.
      ["40", "", false], ["", "30", false], ["", "", false], ["  ", "30", false], ["x", "30", false], ["40", "1e1", false], ["40", "-1", false],
    ])("minAboveMax(%j, %j) is %j", (min, max, above) => {
      expect(minAboveMax(min, max)).toBe(above);
    });
  });

  describe("the Inspections Add row: every refused box, Min, Max, the pair, Sample qty, Location", () => {
    const blank = { min: "", max: "", sampleQty: "", location: "" };
    it.each([
      [blank, null],
      [{ min: "40", max: "45", sampleQty: "9".repeat(60), location: "9".repeat(200) }, null],
      [{ ...blank, min: "40", max: "30" }, "Min cannot be more than Max."],
      [{ ...blank, sampleQty: "9".repeat(61) }, "Sample qty must be at most 60 characters."],
      [{ ...blank, sampleQty: `${"9".repeat(60)} ` }, "Sample qty must be at most 60 characters."],
      [{ ...blank, location: "9".repeat(201) }, "Location must be at most 200 characters."],
      [{ ...blank, min: "-1" }, "Min: cannot be negative."],
      [{ ...blank, min: "50", max: "x" }, "Max: enter a number without $ or commas, such as 0.36."],
      [{ min: "40", max: "30", sampleQty: "9".repeat(61), location: "9".repeat(201) },
        "Min cannot be more than Max.\nSample qty must be at most 60 characters.\nLocation must be at most 200 characters."],
      [{ min: "-1", max: "x", sampleQty: "", location: "9".repeat(201) },
        "Min: cannot be negative.\nMax: enter a number without $ or commas, such as 0.36.\nLocation must be at most 200 characters."],
    ])("%#", (draft, sentence) => {
      expect(addInspectionRefusal(draft)).toBe(sentence);
    });
  });
});

// Owner ruling 17, PR 5, Task 2 (rows T-95 to T-107): the Parts paste's cells. Three text boxes
// the part schema reads, and the row's rule: the first refused cell in the order the columns are
// pasted, Part number, Name, Description, Process name, Each weight, Load weight.
describe("part boxes: the Parts paste's cells (ruling 17, PR 5)", () => {
  it("states the three texts once, none trimmed, as the schema does not trim them", () => {
    expect(PART_NAME).toEqual({ label: "Name", max: 200 });
    expect(PART_DESCRIPTION).toEqual({ label: "Description", max: 4000 });
    expect(PART_PROCESS_NAME).toEqual({ label: "Process name", max: 200 });
  });

  it("the paste's labels read the boxes' own", () => {
    expect(PART_PASTE_LABELS.slice(1, 5)).toEqual([PART_NUMBER.label, PART_NAME.label, PART_DESCRIPTION.label, PART_PROCESS_NAME.label]);
  });

  const fits = { partNumber: "P-1", name: "", description: "", processName: "", eachWeight: "1", loadWeight: "" };
  const sentence = (text: string) => ({ kind: "sentence", text });
  const cell = (text: string) => ({ kind: "cell", text });
  it.each([
    [fits, null],
    [{ partNumber: "9".repeat(60), name: "n".repeat(200), description: "d".repeat(4000), processName: "p".repeat(200),
      eachWeight: "999999.9999", loadWeight: "99999999.99" }, null],
    [{ ...fits, partNumber: "" }, sentence("Part number is required.")],
    [{ ...fits, partNumber: "9".repeat(61) }, sentence("Part number must be at most 60 characters.")],
    [{ ...fits, name: "n".repeat(201) }, sentence("Name must be at most 200 characters.")],
    [{ ...fits, description: "d".repeat(4001) }, sentence("Description must be at most 4,000 characters.")],
    [{ ...fits, processName: "p".repeat(201) }, sentence("Process name must be at most 200 characters.")],
    // A blank Each weight is no figure, as the schema reads it: not the Add row's "must be greater than zero."
    [{ ...fits, eachWeight: "" }, cell("Each weight (lb): enter a number without $ or commas, such as 0.36.")],
    [{ ...fits, eachWeight: "0" }, cell("Each weight (lb): must be greater than zero.")],
    [{ ...fits, eachWeight: "0.12345" }, cell("Each weight (lb): use at most 4 digits after the point.")],
    [{ ...fits, eachWeight: "1000000" }, cell("Each weight (lb): must be less than 1,000,000.")],
    [{ ...fits, loadWeight: "abc" }, cell("Load weight (lb): enter a number without $ or commas, such as 0.36.")],
    [{ ...fits, loadWeight: "0" }, cell("Load weight (lb): must be greater than zero.")],
    [{ ...fits, loadWeight: "1.234" }, cell("Load weight (lb): use at most 2 digits after the point.")],
    [{ ...fits, loadWeight: "100000000" }, cell("Load weight (lb): must be less than 100,000,000.")],
    // The first refused cell, in column order.
    [{ partNumber: "", name: "n".repeat(201), description: "d".repeat(4001), processName: "p".repeat(201),
      eachWeight: "", loadWeight: "0" }, sentence("Part number is required.")],
    [{ ...fits, name: "n".repeat(201), description: "d".repeat(4001) }, sentence("Name must be at most 200 characters.")],
    [{ ...fits, description: "d".repeat(4001), processName: "p".repeat(201) }, sentence("Description must be at most 4,000 characters.")],
    [{ ...fits, processName: "p".repeat(201), eachWeight: "" }, sentence("Process name must be at most 200 characters.")],
    [{ ...fits, eachWeight: "0", loadWeight: "0" }, cell("Each weight (lb): must be greater than zero.")],
  ])("%#", (row, refusal) => {
    expect(pastedPartRefusal(row)).toEqual(refusal);
  });
});
