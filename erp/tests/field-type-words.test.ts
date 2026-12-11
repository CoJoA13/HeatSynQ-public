// A field's Type reads in plain words on Part fields and on Process step codes' Suggested
// parameters (#1147 item 5c, owner ruling 2026-12-07): Text, Number, Date, Checkbox. The stored
// value stays the option's value.
import { describe, expect, it } from "vitest";
import { jsxTexts } from "./helpers/jsx-source";
import { PART_FIELD_TYPE_LABELS, PART_FIELD_TYPES } from "@/lib/part-constants";
import { STEP_FIELD_TYPE_LABELS, STEP_FIELD_TYPES } from "@/lib/step-field-constants";

describe("the type words", () => {
  it("name every type", () => {
    const words = { TEXT: "Text", NUMBER: "Number", DATE: "Date", CHECKBOX: "Checkbox" };
    expect(PART_FIELD_TYPE_LABELS).toEqual(words);
    expect(STEP_FIELD_TYPE_LABELS).toEqual(words);
    expect(Object.keys(PART_FIELD_TYPE_LABELS).sort()).toEqual([...PART_FIELD_TYPES].sort());
    expect(Object.keys(STEP_FIELD_TYPE_LABELS).sort()).toEqual([...STEP_FIELD_TYPES].sort());
  });

  it.each<[page: string, label: string]>([
    ["src/app/admin/part-fields/page.tsx", "{PART_FIELD_TYPE_LABELS[t]}"],
    ["src/app/admin/step-codes/page.tsx", "{STEP_FIELD_TYPE_LABELS[t]}"],
  ])("%s draws each Type option by its word, in both lists", (page, label) => {
    const options = jsxTexts(page, "option");
    expect(options.filter((text) => text === label)).toHaveLength(2);
    expect(options).not.toContain("{t}");
  });
});

describe("the hub's Certifications table (#1147 item 5d)", () => {
  it("reads Printed as Yes / No through yesNo", () => {
    const cells = jsxTexts("src/app/orders/[id]/CertificationsSection.tsx", "td");
    expect(cells).toContain("{yesNo(r.printedAt !== null)}");
    expect(cells.filter((text) => /"yes"|"no"/.test(text))).toEqual([]);
  });
});
