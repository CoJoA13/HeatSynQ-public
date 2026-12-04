import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import {
  assertProcessSize, documentSteps, insertProcessStep, moveProcessStep, normalizeUnit, parametersFromSuggestions, parseProcessDocument, sameProcessContent,
  PROCESS_DOCUMENT_MAX_BYTES, PROCESS_TOO_LONG, PROVISIONAL_KEY, ProcessDocumentRefusal, unnamedParameterLines,
  type ProcessDraftStep, type ProcessEditorCode, type ProcessParameterInput,
} from "@/lib/process-document";

const UUID = "11111111-1111-4111-8111-111111111111";
const param = (key: string, over: Partial<ProcessParameterInput> = {}): ProcessParameterInput =>
  ({ key, label: "Load", type: "TEXT", unit: null, value: "", ...over });
const row = (id: string, parameters: ProcessParameterInput[] = []): ProcessDraftStep =>
  ({ clientId: id, stepId: id, codeId: "code", instruction: id, parameters });
const parse = (steps: unknown[]) => parseProcessDocument({ expectedBaselineToken: "token", steps });

describe("process document contract (pure)", () => {
  it("documentSteps names each added step's code from the catalog it is handed, and nothing else (R11, #659)", () => {
    const codes = [{ id: "code", code: "HT", name: "Heat" }];
    const added = { ...row("x"), clientId: `new:${UUID}`, stepId: null, codeSeen: { code: "OLD", name: "Old" } };
    const unlisted = { ...added, clientId: `new:${UUID.replace("1111-4", "2222-4")}`, codeId: "gone" };
    const existing = { ...row("a"), codeSeen: { code: "HT", name: "Heat" } };
    expect(documentSteps([added, unlisted, existing], codes)).toEqual([
      { ...added, codeSeen: { code: "HT", name: "Heat" } },
      { clientId: unlisted.clientId, stepId: null, codeId: "gone", instruction: "x", parameters: [] },
      row("a"),
    ]);
  });
  it("moves and inserts complete rows without mutating the source", () => {
    const rows = ["a", "b", "c"].map(id => row(id));
    expect(moveProcessStep(rows, 2, 0)).toEqual([rows[2], rows[0], rows[1]]);
    expect(rows.map(s => s.clientId)).toEqual(["a", "b", "c"]);
    expect(moveProcessStep(rows, 0, 0)).toEqual(rows);
    expect(insertProcessStep(rows, 1, row("d"))).toEqual([rows[0], row("d"), rows[1], rows[2]]);
    expect(() => moveProcessStep(rows, -1, 0)).toThrow();
    expect(() => insertProcessStep(rows, 5, row("d"))).toThrow();
  });

  it("accepts a provisional hand-added row, trims labels and units, and turns an empty unit into null", () => {
    const submitted = row("a", [param(`new:${UUID}`, { label: "  Load  ", unit: "  ", value: "" })]);
    const parsed = parse([submitted]).steps[0];
    expect(parsed.parameters).toEqual([{ key: `new:${UUID}`, label: "Load", type: "TEXT", unit: null, value: "" }]);
    expect(PROVISIONAL_KEY.test(`new:${UUID}`)).toBe(true);
    expect(PROVISIONAL_KEY.test("saved-key")).toBe(false);
    const unit = parse([row("a", [param("k", { unit: " °F " })])]).steps[0].parameters[0].unit;
    expect(unit).toBe("°F");
    // Multiline instructions and decimal strings survive parsing verbatim.
    const step = { ...row("b", [param("n", { type: "NUMBER", value: "1.200" })]), instruction: "\n\n" };
    expect(parse([step]).steps[0]).toEqual(step);
  });

  it("refuses a missing or empty key, a long label, a long unit, a long value and duplicate keys", () => {
    const refuses = (steps: unknown[]) => expect(() => parse(steps)).toThrow(ZodError);
    refuses([{ ...row("a"), parameters: [{ label: "Load", type: "TEXT", unit: null, value: "" }] }]);
    refuses([row("a", [param("")])]);
    refuses([row("a", [param("k", { label: "x".repeat(61) })])]);
    refuses([row("a", [param("k", { unit: "u".repeat(21) })])]);
    refuses([row("a", [param("k", { value: "v".repeat(501) })])]);
    refuses([row("a", [param("k"), param("k", { label: "Other" })])]);
    refuses([{ ...row("a"), parameters: [{ ...param("k"), extra: true }] }]);
    // The limits themselves are accepted.
    expect(() => parse([row("a", [param("k", { label: "x".repeat(60), unit: "u".repeat(20), value: "v".repeat(500) })])])).not.toThrow();
  });

  it("rejects duplicate identities, unknown keys and aggregate UTF-8 excess", () => {
    expect(() => parse([row("a"), row("a")])).toThrow();
    expect(() => parse([{ ...row("a"), extra: true }])).toThrow();
    expect(() => parse([{ ...row("a"), instruction: "x".repeat(4001) }])).toThrow();
    expect(() => parse(Array.from({ length: 100 }, (_, i) => ({ ...row(String(i)), instruction: "界".repeat(4000) })))).toThrow(PROCESS_TOO_LONG);
  });

  // Owner ruling 17 of the 2026-11-26 screen review, WORDING-TABLE.md rows T-1 to T-3: the two
  // refusals a screen can reach are the owner's sentences, never a ZodError (whose `message` is a
  // block of JSON, which the section printed).
  describe("an unnamed parameter is refused in the owner's sentence, one line each (T-1, T-2)", () => {
    const lines = (steps: unknown[]): string | null => {
      try { parse(steps); return null; }
      catch (error) { expect(error).toBeInstanceOf(ProcessDocumentRefusal); expect(error).not.toBeInstanceOf(ZodError); return (error as Error).message; }
    };
    it("names the step and the parameter, each counted from 1", () => {
      expect(lines([row("a", [param("k", { label: "" })])])).toBe("Step 1, parameter 1 needs a name.");
      expect(lines([row("a"), row("b", [param("k"), param("l"), param("m", { label: "" })])])).toBe("Step 2, parameter 3 needs a name.");
    });
    it("a name of spaces alone is no name: the schema trims before it measures", () => {
      expect(lines([row("a", [param("k", { label: "   " })])])).toBe("Step 1, parameter 1 needs a name.");
      expect(lines([row("a", [param("k", { label: " \t\u00a0" })])])).toBe("Step 1, parameter 1 needs a name.");
      expect(lines([row("a", [param("k", { label: " x " })])])).toBeNull();
    });
    it("lists every unnamed parameter in the order the table draws them: by step, then by parameter", () => {
      expect(lines([
        row("a", [param("k1"), param("k2", { label: "" })]),
        row("b"),
        row("c", [param("k3", { label: "  " }), param("k4"), param("k5", { label: "" })]),
      ])).toBe("Step 1, parameter 2 needs a name.\nStep 3, parameter 1 needs a name.\nStep 3, parameter 3 needs a name.");
    });
    it("the numbers are the submitted places, so they follow a reorder and a removal", () => {
      const a = row("a", [param("k1", { label: "" })]), b = row("b"), c = row("c", [param("k2"), param("k3", { label: "" })]);
      expect(lines([a, b, c])).toBe("Step 1, parameter 1 needs a name.\nStep 3, parameter 2 needs a name.");
      expect(lines(moveProcessStep([a, b, c], 2, 0))).toBe("Step 1, parameter 2 needs a name.\nStep 2, parameter 1 needs a name.");
      expect(lines([b, { ...c, parameters: [c.parameters[1]] }])).toBe("Step 2, parameter 1 needs a name.");
    });
    it("the sentences come first: an unnamed parameter beside a fault with no sentence answers its own lines", () => {
      expect(lines([row("a", [param("k1", { label: "x".repeat(61) }), param("k2", { label: "" })])])).toBe("Step 1, parameter 2 needs a name.");
    });
    it("the lines are put in the table's order whatever order the issues arrive in, and only a parameter's name makes one", () => {
      const at = (step: number, parameter: number, field = "label", code = "too_small") => ({ code, path: ["steps", step, "parameters", parameter, field] }) as Parameters<typeof unnamedParameterLines>[0][number];
      expect(unnamedParameterLines([at(2, 0), at(0, 10), at(0, 2), at(1, 1)])).toEqual([
        "Step 1, parameter 3 needs a name.", "Step 1, parameter 11 needs a name.", "Step 2, parameter 2 needs a name.", "Step 3, parameter 1 needs a name.",
      ]);
      expect(unnamedParameterLines([at(0, 0, "key"), at(0, 0, "label", "too_big"), at(0, 0, "label", "invalid_type"),
        { code: "too_small", path: ["steps", 0, "clientId"] }, { code: "too_small", path: ["expectedBaselineToken"] }, { code: "custom", path: [] }])).toEqual([]);
    });
    it("a name that is too long, or not text at all, has no sentence and stays a ZodError", () => {
      expect(() => parse([row("a", [param("k", { label: "x".repeat(61) })])])).toThrow(ZodError);
      expect(() => parse([{ ...row("a"), parameters: [{ ...param("k"), label: null }] }])).toThrow(ZodError);
      expect(() => parse([{ ...row("a"), parameters: [{ ...param("k"), label: 7 }] }])).toThrow(ZodError);
    });
  });

  describe("a document over 1 MiB of UTF-8 text is refused in the owner's sentence (T-3)", () => {
    // The limit is measured on the whole document as JSON, token included. 250 full instruction
    // boxes carry the bulk, as a screen would; the token is padded to the exact byte.
    const steps = Array.from({ length: 250 }, (_, i) => ({ ...row(String(i)), instruction: "x".repeat(4000) }));
    const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
    const sized = (total: number, token = (n: number) => "t".repeat(n)) => {
      const empty = bytes({ expectedBaselineToken: "", steps });
      const document = { expectedBaselineToken: token(total - empty), steps };
      return document;
    };
    it("says the sentence, as its own kind of refusal", () => {
      expect(PROCESS_TOO_LONG).toBe("The process steps are too long to save. Shorten the instructions.");
      const refused = (() => { try { parseProcessDocument(sized(PROCESS_DOCUMENT_MAX_BYTES + 1)); } catch (error) { return error; } })();
      expect(refused).toBeInstanceOf(ProcessDocumentRefusal); expect(refused).not.toBeInstanceOf(ZodError);
      expect((refused as Error).message).toBe(PROCESS_TOO_LONG);
      expect(() => assertProcessSize(sized(PROCESS_DOCUMENT_MAX_BYTES + 1))).toThrow(PROCESS_TOO_LONG);
    });
    it("accepts a document of exactly the limit and refuses one byte more", () => {
      const at = sized(PROCESS_DOCUMENT_MAX_BYTES);
      expect(bytes(at)).toBe(1024 * 1024);
      expect(parseProcessDocument(at).steps).toHaveLength(250);
      const over = sized(PROCESS_DOCUMENT_MAX_BYTES + 1);
      expect(bytes(over)).toBe(1024 * 1024 + 1);
      expect(() => parseProcessDocument(over)).toThrow(PROCESS_TOO_LONG);
    });
    it("counts bytes, not characters: a two-byte character in place of a one-byte one is one byte over", () => {
      // The same number of characters as the accepted document, one byte longer.
      const accented = sized(PROCESS_DOCUMENT_MAX_BYTES, n => `é${"t".repeat(n - 1)}`);
      expect(accented.expectedBaselineToken).toHaveLength(sized(PROCESS_DOCUMENT_MAX_BYTES).expectedBaselineToken.length);
      expect(bytes(accented)).toBe(1024 * 1024 + 1);
      expect(() => parseProcessDocument(accented)).toThrow(PROCESS_TOO_LONG);
      // And fewer characters at exactly the limit are accepted: one three-byte character for three.
      const wide = sized(PROCESS_DOCUMENT_MAX_BYTES, n => `界${"t".repeat(n - 3)}`);
      expect(bytes(wide)).toBe(1024 * 1024);
      expect(() => parseProcessDocument(wide)).not.toThrow();
    });
    it("says the caller's sentence at each of its two checks: as sent, and as parsed", () => {
      // The preview hands its own (src/server/process-traveler-preview.ts). As sent:
      expect(() => parseProcessDocument(sized(PROCESS_DOCUMENT_MAX_BYTES + 1), "Too long for this caller.")).toThrow("Too long for this caller.");
      expect(() => assertProcessSize(sized(PROCESS_DOCUMENT_MAX_BYTES + 1), "Too long for this caller.")).toThrow("Too long for this caller.");
      // As parsed: an empty unit is written as null, two bytes more a row, so a document of exactly
      // the limit can be over it once read. The table never sends an empty unit.
      const rows = Array.from({ length: 30 }, (_, i) => param(`k${i}`, { unit: "", value: "v".repeat(500) }));
      const grown = (count: number, pad = 0) => ({ expectedBaselineToken: "t", steps: Array.from({ length: count }, (_, i) =>
        ({ ...row(String(i), rows), instruction: "x".repeat(Math.max(0, Math.min(4000, pad - i * 4000))) })) });
      let count = 1; while (bytes(grown(count + 1)) <= PROCESS_DOCUMENT_MAX_BYTES) count += 1;
      const at = grown(count, PROCESS_DOCUMENT_MAX_BYTES - bytes(grown(count)));
      expect(bytes(at)).toBe(1024 * 1024);
      expect(() => assertProcessSize(at)).not.toThrow();
      expect(() => parseProcessDocument(at, "Too long for this caller.")).toThrow("Too long for this caller.");
      expect(() => parseProcessDocument(at)).toThrow(PROCESS_TOO_LONG);
    });
    it("is asked before the names: a document that is too long says so, whatever else is wrong with it", () => {
      const over = sized(PROCESS_DOCUMENT_MAX_BYTES + 1);
      expect(() => parseProcessDocument({ ...over, steps: [{ ...steps[0], parameters: [param("k", { label: "" })] }, ...steps.slice(1)] })).toThrow(PROCESS_TOO_LONG);
    });
  });

  it("compares parameters in order, trims values and labels, and compares keys unless told to ignore them", () => {
    const a = row("a", [param("k1", { label: "Temp", value: "1500" }), param("k2", { label: "Soak", value: "30" })]);
    const swapped = { ...a, parameters: [a.parameters[1], a.parameters[0]] };
    expect(sameProcessContent([a], [swapped])).toBe(false);
    const trimmed = { ...a, clientId: "other", stepId: null, parameters: a.parameters.map(p => ({ ...p, label: ` ${p.label} `, value: `${p.value} `, unit: p.unit ?? "  " })) };
    expect(sameProcessContent([a], [trimmed])).toBe(true);
    const rekeyed = { ...a, parameters: a.parameters.map((p, i) => i === 0 ? { ...p, key: "elsewhere" } : p) };
    expect(sameProcessContent([a], [rekeyed])).toBe(false);
    expect(sameProcessContent([a], [rekeyed], { ignoreKeys: true })).toBe(true);
    expect(sameProcessContent([a], [{ ...a, instruction: "" }])).toBe(false);
    expect(sameProcessContent([a], [{ ...a, parameters: a.parameters.map(p => ({ ...p, type: "NUMBER" as const })) }])).toBe(false);
    expect(sameProcessContent([a], [{ ...a, parameters: a.parameters.map(p => ({ ...p, unit: "F" })) }])).toBe(false);
  });

  it("copies a code's suggestions in order as parameters keyed by suggestion ID with empty values", () => {
    const code: ProcessEditorCode = { id: "code", code: "HT", name: "Heat", active: true, defaultInstruction: "",
      fields: [{ id: "s-2", label: "Soak", type: "NUMBER", unit: " min ", sort: 1 }, { id: "s-1", label: "Temp", type: "NUMBER", unit: "°F", sort: 0 }, { id: "s-3", label: "Media", type: "TEXT", unit: "", sort: 2 }] };
    expect(parametersFromSuggestions(code)).toEqual([
      { key: "s-2", label: "Soak", type: "NUMBER", unit: "min", value: "" },
      { key: "s-1", label: "Temp", type: "NUMBER", unit: "°F", value: "" },
      { key: "s-3", label: "Media", type: "TEXT", unit: null, value: "" },
    ]);
  });

  it("normalizes units through one rule: trimmed, and empty means none", () => {
    expect(normalizeUnit(undefined)).toBeNull();
    expect(normalizeUnit(null)).toBeNull();
    expect(normalizeUnit("")).toBeNull();
    expect(normalizeUnit(" \t ")).toBeNull();
    expect(normalizeUnit(" °F ")).toBe("°F");
  });
});
