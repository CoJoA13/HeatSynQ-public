// Owner ruling 17 of the 2026-11-26 screen review, rows T-164 to T-169: the templates list's two name
// boxes and the template editor's three type sizes and its column widths refuse a figure the server
// would refuse, in the box's own sentence, before anything is sent. The leaf is
// src/lib/template-boxes.ts. The list page's handlers and the editor's Save gate are run from their
// own source (`callback`, `runNode`), over an environment the test builds; the panels are rendered.
// Every sentence and figure is spelled out here, never read from the leaf.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { LogoPanel, LogoWidthBox } from "@/app/admin/templates/[id]/edit/LogoPanel";
import { FontsPanel, TypographyCard, WidthsPanel } from "@/app/admin/templates/[id]/edit/panels";
import { DESIGNER_WORDS } from "@/lib/canvas-designer";
import { ApiError } from "@/lib/fetcher";
import { oneShotHold } from "@/lib/single-flight";
import {
  FONT_SIZE_BOXES, TEMPLATE_NAME, boxBoundsError, columnWidthLabel, columnWidthRefusal, columnWidthRefusals,
  boxTypingAfter, fontSizeLines, fontSizeRefusal, fontSizeRefusals, logoWidthLine, logoWidthRefusal, sizeTypingAfter,
  type FontSizeKey,
} from "@/lib/template-boxes";
import {
  CONTAINER_TAG_CONTRACT, CONTAINER_TAG_DEFAULT_CONFIG, CONTENT_WIDTH, FONT_SIZE_MAX, FONT_SIZE_MIN, TEMPLATE_DOC_TYPES,
  TRAVELER_CONTRACT, TRAVELER_DEFAULT_CONFIG, configSchema, contractFor, defaultConfigFor,
  type TemplateConfig, type TemplateContract,
} from "@/lib/template-contracts";
import {
  canvasSaveBlock, clearLogoPlacement, lockIndex, parseMeasure, seedFailureMessage, seedRequest, setFieldWidth, setFonts, setLayout,
  setLogoPlacement, setLogoWidth, toggleFieldVisible, toggleSectionVisible, widthBudgetError,
} from "@/lib/template-editor";
import { textRefusal } from "@/lib/text-entry";
import { makeLatestGate } from "@/lib/use-latest";
import { standardLayout } from "./helpers/canvas-fixtures";
import { callback, runNode, source } from "./helpers/lift-callback";
import { all } from "./helpers/source-lift";

const x = (n: number) => "x".repeat(n);
const traveler = () => structuredClone(TRAVELER_DEFAULT_CONFIG);
const NAME_TOO_LONG = "Template name must be at most 200 characters.";
const BODY = "Body (pt) must be a number from 4 to 72.";
const HEADING = "Heading (pt) must be a number from 4 to 72.";
const SMALL = "Small text (pt) must be a number from 4 to 72.";
const widthOf = (name: string) => `Width for ${name} must be a number above 0 and at most 564.`;
// The owner's sentence of 2026-11-27 for the logo's Width (pt) box (ruling 1 of the sixteen).
const LOGO = "Logo width (pt) must be a number above 0 and at most 564.";
/** `config` with a logo placed at header left, `width` points wide. */
const withLogo = (width: number, config: TemplateConfig = traveler()) => setLogoWidth(setLogoPlacement(config, "header-left"), width);

describe("template-boxes: the leaf", () => {
  it("states the name box once, trimmed as the service's schema trims", () => {
    expect(TEMPLATE_NAME).toEqual({ label: "Template name", max: 200, trim: true });
  });

  it("reads the sizes' and the width's bounds from the config schema's own constants", () => {
    expect([FONT_SIZE_MIN, FONT_SIZE_MAX, CONTENT_WIDTH]).toEqual([4, 72, 564]);
    expect(FONT_SIZE_BOXES).toEqual([
      { key: "baseSize", label: "Body (pt)" },
      { key: "headingSize", label: "Heading (pt)" },
      { key: "smallSize", label: "Small text (pt)" },
    ]);
  });

  describe("a type size: a number from 4 to 72, half points and any other fraction included", () => {
    it.each<[number, boolean]>([
      [4, true], [72, true], [4.5, true], [4.01, true], [71.99, true], [36, true],
      [3.9, false], [3.999, false], [72.5, false], [72.001, false], [0, false], [-8, false],
      [Number.NaN, false], [Number.POSITIVE_INFINITY, false],
    ])("%s", (size, taken) => {
      expect(fontSizeRefusal("Body (pt)", size)).toBe(taken ? null : BODY);
      expect(fontSizeRefusal("Heading (pt)", size)).toBe(taken ? null : HEADING);
      expect(fontSizeRefusal("Small text (pt)", size)).toBe(taken ? null : SMALL);
    });

    // The server's own schema, parsed here: the page refuses exactly the figures it refuses.
    it.each([4, 72, 4.5, 4.01, 71.99, 3.9, 3.999, 72.5, 72.001, 0, -8])("the schema agrees at %s, on each of the three", (size) => {
      for (const { key, label } of FONT_SIZE_BOXES) {
        const parsed = configSchema(TRAVELER_CONTRACT).safeParse(setFonts(traveler(), { [key]: size }));
        expect(`${key} ${size}: ${parsed.success}`).toBe(`${key} ${size}: ${fontSizeRefusal(label, size) === null}`);
      }
    });
  });

  describe("a column width: a number above 0 and at most 564, or none", () => {
    it.each<[number | null, boolean]>([
      [null, true], [564, true], [563.5, true], [0.5, true], [0.001, true], [78, true],
      [0, false], [-1, false], [-0.5, false], [564.5, false], [564.001, false], [600, false],
      [Number.NaN, false], [Number.POSITIVE_INFINITY, false],
    ])("%s", (width, taken) => {
      expect(columnWidthRefusal("Step instruction", width)).toBe(taken ? null : widthOf("Step instruction"));
    });

    // `configSchema`, not `validateConfig`: at 564 the second throws the budget rule, which is not the bound.
    it.each([null, 564, 563.5, 0.5, 0.001, 0, -1, 564.5, 564.001, 600])("the schema agrees at %s", (width) => {
      const parsed = configSchema(TRAVELER_CONTRACT).safeParse(setFieldWidth(traveler(), "steps", "step_instruction", width));
      expect(`${width}: ${parsed.success}`).toBe(`${width}: ${columnWidthRefusal("Step instruction", width) === null}`);
    });

    it("names the box as its spoken name reads", () => {
      expect(columnWidthLabel("Order totals")).toBe("Width for Order totals");
    });
  });

  describe("a config's refusals, in the editor's own order", () => {
    it("refuses nothing of any built-in config: a box nobody touched closes no save", () => {
      for (const docType of TEMPLATE_DOC_TYPES) {
        const contract = contractFor(docType); const config = defaultConfigFor(docType);
        expect(columnWidthRefusals(contract, config), docType).toEqual([]);
        expect(fontSizeRefusals(contract, config), docType).toEqual([]);
        expect(boxBoundsError(contract, config), docType).toBeNull();
      }
    });

    it("names each refused size, Body then Heading then Small text", () => {
      const config = setFonts(traveler(), { smallSize: 3.9, baseSize: 72.5, headingSize: 0 });
      expect(fontSizeRefusals(TRAVELER_CONTRACT, config)).toEqual([
        { key: "baseSize", sentence: BODY }, { key: "headingSize", sentence: HEADING }, { key: "smallSize", sentence: SMALL },
      ]);
      expect(fontSizeRefusals(TRAVELER_CONTRACT, setFonts(traveler(), { headingSize: 73 }))).toEqual([{ key: "headingSize", sentence: HEADING }]);
    });

    it("judges no size the editor does not show (the container tag withholds Small text)", () => {
      const config = setFonts(structuredClone(CONTAINER_TAG_DEFAULT_CONFIG), { smallSize: 2, baseSize: 2 });
      expect(fontSizeRefusals(CONTAINER_TAG_CONTRACT, config)).toEqual([{ key: "baseSize", sentence: BODY }]);
    });

    it("names each refused width by its column's name, table by table in the panel's order", () => {
      let config = setFieldWidth(traveler(), "steps", "step_instruction", 0);
      config = setFieldWidth(config, "quantities", "gross_weight", 564.5);
      config = setFieldWidth(config, "lines", "line_qty", -3);
      config = setFieldWidth(config, "quantities", "order_qty", 564); // exactly the ceiling: taken
      expect(columnWidthRefusals(TRAVELER_CONTRACT, config)).toEqual([
        { table: "lines", sectionKey: "lines", fieldKey: "line_qty", sentence: widthOf("Part quantity") },
        { table: "quantities", sectionKey: "quantities", fieldKey: "gross_weight", sentence: widthOf("Order totals") },
        { table: "steps", sectionKey: "steps", fieldKey: "step_instruction", sentence: widthOf("Step instruction") },
      ]);
    });

    it("judges a hidden column and a hidden section's column: the schema refuses them by shape", () => {
      // The budget rule counts neither, so this is the one way a width past 564 reached the server raw.
      const hiddenColumn = toggleFieldVisible(setFieldWidth(traveler(), "quantities", "gross_weight", 600), "quantities", "gross_weight");
      const hiddenSection = toggleSectionVisible(setFieldWidth(traveler(), "quantities", "gross_weight", 600), "quantities");
      for (const config of [hiddenColumn, hiddenSection]) {
        expect(widthBudgetError(TRAVELER_CONTRACT, config)).toBeNull();
        expect(configSchema(TRAVELER_CONTRACT).safeParse(config).success).toBe(false);
        expect(boxBoundsError(TRAVELER_CONTRACT, config)).toBe(widthOf("Order totals"));
      }
    });

    it("lists every refusal in one line, the widths before the sizes, as the tabs stand", () => {
      const config = setFonts(setFieldWidth(setFieldWidth(traveler(), "lines", "line_qty", 0), "steps", "step_eq", 565), { headingSize: 3, baseSize: 80 });
      expect(boxBoundsError(TRAVELER_CONTRACT, config))
        .toBe(`${widthOf("Part quantity")} ${widthOf("EQ# box")} ${BODY} ${HEADING}`);
    });
  });
});

// ------------------------------------------------------------------------------------------------
// The panels: each sentence on the screen, beside the box it names
// ------------------------------------------------------------------------------------------------

const panelProps = (contract: TemplateContract, config: TemplateConfig) => ({
  contract, config, apply: () => {}, disabled: false, editTitle: undefined, locks: lockIndex(contract),
});
const alertsOf = (html: string) => [...html.matchAll(/<p\b[^>]*role="alert"[^>]*>([^<]*)<\/p>/g)].map((m) => m[1].replaceAll("&#x27;", "'"));

describe("Typography: a refused size is named under its own row (T-166 to T-168)", () => {
  /** Each size row as shown: its label, its box's spoken name, and the alerts under it. */
  function rows(contract: TemplateContract, config: TemplateConfig) {
    const html = renderToStaticMarkup(<FontsPanel {...panelProps(contract, config)} />);
    return html.split("<label").slice(1)
      .map((chunk) => ({
        label: /<span\b[^>]*>([^<]*)<\/span>/.exec(chunk)?.[1],
        spoken: /<input\b[^>]*aria-label="([^"]*)"/.exec(chunk)?.[1],
        alerts: alertsOf(chunk),
      }))
      .filter((row) => row.spoken !== undefined);
  }

  it("shows no alert while every size is in range, the bounds included", () => {
    for (const fonts of [{}, { baseSize: 4, headingSize: 72, smallSize: 4.5 }]) {
      expect(rows(TRAVELER_CONTRACT, setFonts(traveler(), fonts))).toEqual([
        { label: "Body (pt)", spoken: "Body (pt)", alerts: [] },
        { label: "Heading (pt)", spoken: "Heading (pt)", alerts: [] },
        { label: "Small text (pt)", spoken: "Small text (pt)", alerts: [] },
      ]);
    }
  });

  it("names each refused size under its own row, in red, and no other", () => {
    expect(rows(TRAVELER_CONTRACT, setFonts(traveler(), { baseSize: 3.9 }))).toEqual([
      { label: "Body (pt)", spoken: "Body (pt)", alerts: [BODY] },
      { label: "Heading (pt)", spoken: "Heading (pt)", alerts: [] },
      { label: "Small text (pt)", spoken: "Small text (pt)", alerts: [] },
    ]);
    expect(rows(TRAVELER_CONTRACT, setFonts(traveler(), { headingSize: 72.5, smallSize: 0 })).map((r) => r.alerts))
      .toEqual([[], [HEADING], [SMALL]]);
    const html = renderToStaticMarkup(<FontsPanel {...panelProps(TRAVELER_CONTRACT, setFonts(traveler(), { baseSize: 3.9 }))} />);
    const alert = /<p\b[^>]*\brole="alert"[^>]*>/.exec(html)![0];
    expect(alert).toMatch(/\bclass="[^"]*\btext-red-700\b/);
  });

  it("names the box by the label its row shows: the sentence opens with it", () => {
    const refused = rows(TRAVELER_CONTRACT, setFonts(traveler(), { baseSize: 1, headingSize: 1, smallSize: 1 }));
    expect(refused.length).toBe(3);
    for (const row of refused) expect(row.alerts).toEqual([`${row.label} must be a number from 4 to 72.`]);
  });

  it("shows nothing of a size the editor withholds", () => {
    const config = setFonts(structuredClone(CONTAINER_TAG_DEFAULT_CONFIG), { smallSize: 2 });
    expect(rows(CONTAINER_TAG_CONTRACT, config).map((r) => [r.label, r.alerts]))
      .toEqual([["Body (pt)", []], ["Heading (pt)", []]]);
  });
});

// The line under a size box waits for the box to be left (review fix 3): typing `12` passes through
// `1`, and most sizes start with 1, 2 or 3. The panel keeps the boxes being typed in from a figure
// in bounds; a refused box's line shows unless its box is one of them. Save draft's gate reads none
// of this and closes on every keystroke, as above.
describe("Typography: the line under a size box waits until the box is left", () => {
  const none: ReadonlySet<FontSizeKey> = new Set();
  const typing = (...keys: FontSizeKey[]): ReadonlySet<FontSizeKey> => new Set(keys);

  describe("the boxes being typed in", () => {
    it("takes a box focused while its figure is in bounds, and not one focused out of bounds", () => {
      expect([...sizeTypingAfter(none, "baseSize", "focus", true)]).toEqual(["baseSize"]);
      expect([...sizeTypingAfter(none, "baseSize", "focus", false)]).toEqual([]);
      // A box whose line shows keeps it while the cursor goes back in to mend it.
      expect([...sizeTypingAfter(typing("headingSize"), "baseSize", "focus", false)]).toEqual(["headingSize"]);
    });
    it("takes a box whose typed figure is in bounds, and leaves the set alone on one out of bounds", () => {
      expect([...sizeTypingAfter(none, "baseSize", "change", true)]).toEqual(["baseSize"]);
      expect([...sizeTypingAfter(none, "baseSize", "change", false)]).toEqual([]);
      expect([...sizeTypingAfter(typing("baseSize"), "baseSize", "change", false)]).toEqual(["baseSize"]);
    });
    it("drops a box once it is left, in bounds or out", () => {
      expect([...sizeTypingAfter(typing("baseSize", "smallSize"), "baseSize", "blur", false)]).toEqual(["smallSize"]);
      expect([...sizeTypingAfter(typing("baseSize"), "baseSize", "blur", true)]).toEqual([]);
    });
    it("hands back the set it was given when nothing changes, and never changes that set", () => {
      const held = typing("baseSize");
      expect(sizeTypingAfter(held, "baseSize", "focus", true)).toBe(held);
      expect(sizeTypingAfter(held, "baseSize", "change", false)).toBe(held);
      expect(sizeTypingAfter(held, "headingSize", "blur", false)).toBe(held);
      sizeTypingAfter(held, "headingSize", "focus", true); sizeTypingAfter(held, "baseSize", "blur", true);
      expect([...held]).toEqual(["baseSize"]);
    });
    it("typing 12 over a size in bounds shows nothing at 1, and leaving the box at 1 does", () => {
      const lines = (set: ReadonlySet<FontSizeKey>, baseSize: number) =>
        fontSizeLines(TRAVELER_CONTRACT, setFonts(traveler(), { baseSize }), set).map((r) => r.sentence);
      let set = sizeTypingAfter(none, "baseSize", "focus", true);       // the cursor goes into a box at 9
      set = sizeTypingAfter(set, "baseSize", "change", false);            // 1
      expect(lines(set, 1)).toEqual([]);
      set = sizeTypingAfter(set, "baseSize", "change", true);             // 12
      expect(lines(set, 12)).toEqual([]);
      set = sizeTypingAfter(set, "baseSize", "change", false);            // 120
      expect(lines(set, 120)).toEqual([]);
      set = sizeTypingAfter(set, "baseSize", "blur", false);              // left at 120
      expect(lines(set, 120)).toEqual([BODY]);
      set = sizeTypingAfter(set, "baseSize", "focus", false);             // back in to mend it
      expect(lines(set, 120)).toEqual([BODY]);
      set = sizeTypingAfter(set, "baseSize", "change", true);             // 12: in bounds, the line goes
      expect(lines(set, 12)).toEqual([]);
      set = sizeTypingAfter(set, "baseSize", "change", false);            // 1 again, still being typed
      expect(lines(set, 1)).toEqual([]);
    });
  });

  it("shows a refused size's line unless its box is being typed in, each box by itself", () => {
    const config = setFonts(traveler(), { baseSize: 1, headingSize: 99, smallSize: 2 });
    expect(fontSizeLines(TRAVELER_CONTRACT, config, none).map((r) => r.key)).toEqual(["baseSize", "headingSize", "smallSize"]);
    expect(fontSizeLines(TRAVELER_CONTRACT, config, typing("headingSize"))).toEqual([
      { key: "baseSize", sentence: BODY }, { key: "smallSize", sentence: SMALL },
    ]);
    // Save draft's reason reads no such set: it names all three whatever is being typed.
    expect(boxBoundsError(TRAVELER_CONTRACT, config)).toBe(`${BODY} ${HEADING} ${SMALL}`);
  });

  const card = (config: TemplateConfig, set: ReadonlySet<FontSizeKey>, over: object = {}) =>
    ({ ...panelProps(TRAVELER_CONTRACT, config), typing: set, onSizeBox: () => {}, ...over });
  const alertsUnder = (html: string) => html.split("<label").slice(1).map((chunk) => alertsOf(chunk)).slice(1);

  it("the card draws no line under a box being typed in, and the line of every other refused box", () => {
    const config = setFonts(traveler(), { baseSize: 1, headingSize: 99 });
    expect(alertsUnder(renderToStaticMarkup(<TypographyCard {...card(config, none)} />))).toEqual([[BODY], [HEADING], []]);
    expect(alertsUnder(renderToStaticMarkup(<TypographyCard {...card(config, typing("baseSize"))} />))).toEqual([[], [HEADING], []]);
    expect(alertsUnder(renderToStaticMarkup(<TypographyCard {...card(config, typing("baseSize", "headingSize"))} />))).toEqual([[], [], []]);
  });

  it("the panel starts with no box being typed in: a draft that comes back out of bounds shows its line", () => {
    const html = renderToStaticMarkup(<FontsPanel {...panelProps(TRAVELER_CONTRACT, setFonts(traveler(), { headingSize: 2 }))} />);
    expect(alertsUnder(html)).toEqual([[], [HEADING], []]);
  });

  /** Every element under `node`, the card's own tree as it hands it to React (no component is run). */
  function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
    if (Array.isArray(node)) return node.flatMap(elements);
    if (!isValidElement<Record<string, unknown>>(node)) return [];
    return [node, ...elements(node.props.children as ReactNode)];
  }
  function box(config: TemplateConfig, label: string) {
    const onSizeBox = vi.fn(); const apply = vi.fn();
    const tree = TypographyCard(card(config, none, { onSizeBox, apply }));
    const input = elements(tree).find((e) => e.type === "input" && e.props["aria-label"] === label)!;
    const on = input.props as { onFocus: () => void; onBlur: () => void; onChange: (e: { target: { value: string } }) => void };
    return { on, onSizeBox, apply };
  }

  it("each size box reports its focus and its blur with whether the figure it holds is in bounds", () => {
    const inBounds = box(traveler(), "Heading (pt)");
    inBounds.on.onFocus(); inBounds.on.onBlur();
    expect(inBounds.onSizeBox.mock.calls).toEqual([["headingSize", "focus", true], ["headingSize", "blur", true]]);
    const out = box(setFonts(traveler(), { smallSize: 2 }), "Small text (pt)");
    out.on.onFocus(); out.on.onBlur();
    expect(out.onSizeBox.mock.calls).toEqual([["smallSize", "focus", false], ["smallSize", "blur", false]]);
    expect(out.apply).not.toHaveBeenCalled();
  });

  it("each keystroke reports the typed figure's bounds and still goes straight into the config", () => {
    const body = box(traveler(), "Body (pt)");
    for (const typed of ["1", "12", "120", "4", "72", "3.9", ""]) body.on.onChange({ target: { value: typed } });
    expect(body.onSizeBox.mock.calls).toEqual([
      ["baseSize", "change", false], ["baseSize", "change", true], ["baseSize", "change", false], ["baseSize", "change", true],
      ["baseSize", "change", true], ["baseSize", "change", false], ["baseSize", "change", false],
    ]);
    // The box's own reading is untouched: every figure, the blank's 0 included, is applied as typed.
    const applied = body.apply.mock.calls.map(([change]) => (change as (c: TemplateConfig) => TemplateConfig)(traveler()).fonts.baseSize);
    expect(applied).toEqual([1, 12, 120, 4, 72, 3.9, 0]);
  });

  it("the panel keeps the set through the leaf's rule", () => {
    const file = source("app/admin/templates/[id]/edit/panels.tsx");
    const panel = file.statements.find((st): st is ts.FunctionDeclaration => ts.isFunctionDeclaration(st) && st.name?.text === "FontsPanel")!;
    const handed = all(panel, ts.isJsxAttribute).find((a) => a.name.getText(file) === "onSizeBox")!;
    const setTyping = vi.fn();
    const report = runNode<(key: FontSizeKey, event: "focus" | "change" | "blur", inBounds: boolean) => void>(
      (handed.initializer as ts.JsxExpression).expression!, file, { setTyping, sizeTypingAfter });
    report("baseSize", "focus", true);
    const update = setTyping.mock.calls[0][0] as (cur: ReadonlySet<FontSizeKey>) => ReadonlySet<FontSizeKey>;
    expect([...update(none)]).toEqual(["baseSize"]);
    report("baseSize", "blur", false);
    expect([...(setTyping.mock.calls[1][0] as typeof update)(typing("baseSize"))]).toEqual([]);
  });
});

describe("Fields & widths: a refused width is named under its own table (T-169)", () => {
  /** One block per table: its alerts, and each row's shown name and its box's spoken name. */
  function tables(config: TemplateConfig) {
    const html = renderToStaticMarkup(<WidthsPanel {...panelProps(TRAVELER_CONTRACT, config)} />);
    return html.split('<span class="text-xs font-semibold uppercase tracking-wide text-ink-500">').slice(1).map((block) => ({
      table: block.slice(0, block.indexOf("<")),
      alerts: alertsOf(block.slice(0, block.indexOf("<ul"))),
      rows: [...block.matchAll(/<li\b[^>]*><span\b[^>]*>([^<]*)<\/span><input\b[^>]*aria-label="([^"]*)"/g)]
        .map((m) => ({ name: m[1], spoken: m[2] })),
    }));
  }
  const alerts = (config: TemplateConfig) => Object.fromEntries(tables(config).map((t) => [t.table, t.alerts]));

  it("shows no alert at the bounds a width may hold", () => {
    // A hidden column, so the budget rule (which a visible 564 pt column trips) says nothing either.
    const hidden = toggleFieldVisible(traveler(), "quantities", "gross_weight");
    for (const width of [564, 0.5, null]) {
      expect(alerts(setFieldWidth(hidden, "quantities", "gross_weight", width)))
        .toEqual({ lines: [], quantities: [], inspections: [], steps: [] });
    }
  });

  it.each([0, -1, 564.5, 600])("names a refused width of %s under its table alone, above the columns", (width) => {
    const hidden = toggleFieldVisible(traveler(), "quantities", "gross_weight");
    expect(alerts(setFieldWidth(hidden, "quantities", "gross_weight", width)))
      .toEqual({ lines: [], quantities: [widthOf("Order totals")], inspections: [], steps: [] });
  });

  it("names the column as its row names it, and as the box's spoken name does", () => {
    for (const [sectionKey, fieldKey, table] of [["lines", "line_qty", "lines"], ["inspections", "inspection_min", "inspections"], ["steps", "step_eq", "steps"]] as const) {
      const block = tables(setFieldWidth(traveler(), sectionKey, fieldKey, 0)).find((t) => t.table === table)!;
      const sentence = block.alerts.find((a) => a.startsWith("Width for "))!;
      const field = TRAVELER_CONTRACT.sections.find((s) => s.key === sectionKey)!.fields.find((f) => f.key === fieldKey)!;
      const row = block.rows.find((r) => r.name === field.name)!;
      expect(sentence).toBe(`${row.spoken} must be a number above 0 and at most 564.`);
      expect(row.spoken).toBe(`Width for ${row.name}`);
    }
  });

  it("names a hidden column without the row's hidden mark, as its box's spoken name leaves it out", () => {
    const hidden = setFieldWidth(toggleFieldVisible(traveler(), "quantities", "gross_weight"), "quantities", "gross_weight", 0);
    const block = tables(hidden).find((t) => t.table === "quantities")!;
    expect(block.rows.at(-1)).toEqual({ name: "Order totals (hidden)", spoken: "Width for Order totals" });
    expect(block.alerts).toEqual([widthOf("Order totals")]);
  });

  it("stands above the table's own budget refusal, which keeps its words", () => {
    const over = tables(setFieldWidth(traveler(), "quantities", "gross_weight", 600)).find((t) => t.table === "quantities")!;
    expect(over.alerts.length).toBe(2);
    expect(over.alerts[0]).toBe(widthOf("Order totals"));
    expect(over.alerts[1]).toMatch(/^The visible columns of “quantities” total \d+pt, past the 564pt budget\./);
  });
});

// ------------------------------------------------------------------------------------------------
// Save draft: closed on a refused box, before the editor's own two checks
// ------------------------------------------------------------------------------------------------

describe("the editor's Save draft is closed on a refused size or width", () => {
  const EDITOR = "app/admin/templates/[id]/edit/TemplateEditor.tsx";
  const file = source(EDITOR);
  /** The page's own `saveBlock` rule (the function `useMemo` is handed), run over the real checks. */
  function saveBlock(contract: TemplateContract | null, config: TemplateConfig | null): string | null {
    const declaration = all(file, ts.isVariableDeclaration).find((d) => d.name.getText(file) === "saveBlock")!;
    const memo = declaration.initializer as ts.CallExpression;
    expect(memo.expression.getText(file)).toBe("useMemo");
    return runNode<() => string | null>(memo.arguments[0], file, { contract, config, boxBoundsError, widthBudgetError, canvasSaveBlock })();
  }

  it("is open on a config nobody changed, and on none at all", () => {
    expect(saveBlock(TRAVELER_CONTRACT, traveler())).toBeNull();
    expect(saveBlock(null, null)).toBeNull();
    expect(saveBlock(TRAVELER_CONTRACT, setFonts(traveler(), { baseSize: 4, headingSize: 72, smallSize: 4.5 }))).toBeNull();
  });

  it.each([
    ["Body", { baseSize: 3.9 }, BODY], ["Heading", { headingSize: 72.5 }, HEADING], ["Small text", { smallSize: 0 }, SMALL],
  ] as const)("names a refused %s size", (_box, fonts, sentence) => {
    expect(saveBlock(TRAVELER_CONTRACT, setFonts(traveler(), fonts))).toBe(sentence);
  });

  it.each([0, 564.5])("names a refused width of %s", (width) => {
    const hidden = toggleFieldVisible(traveler(), "quantities", "gross_weight");
    expect(saveBlock(TRAVELER_CONTRACT, setFieldWidth(hidden, "quantities", "gross_weight", width))).toBe(widthOf("Order totals"));
  });

  it("names the box before the width budget, which a shown column past 564 pt always trips", () => {
    const config = setFieldWidth(traveler(), "quantities", "gross_weight", 600);
    expect(widthBudgetError(TRAVELER_CONTRACT, config)).toMatch(/^Over the column-width budget/);
    expect(saveBlock(TRAVELER_CONTRACT, config)).toBe(widthOf("Order totals"));
  });

  it("leaves the budget's own refusal as it was once every box is in range", () => {
    const config = setFieldWidth(traveler(), "quantities", "gross_weight", 564);
    expect(boxBoundsError(TRAVELER_CONTRACT, config)).toBeNull();
    expect(saveBlock(TRAVELER_CONTRACT, config)).toBe(widthBudgetError(TRAVELER_CONTRACT, config));
    expect(saveBlock(TRAVELER_CONTRACT, config)).toMatch(/^Over the column-width budget/);
  });

  it("Save draft reads that rule: closed while it holds a sentence, which is the button's title", () => {
    const save = all(file, ts.isJsxElement).find((e) => e.children.some((c) => c.getText(file).includes('"Save draft"')) && e.openingElement.tagName.getText(file) === "button")!;
    const attrs = Object.fromEntries(save.openingElement.attributes.properties
      .filter(ts.isJsxAttribute).map((a) => [a.name.getText(file), a.initializer?.getText(file)]));
    expect(attrs.disabled).toBe("{blocked || saving || !dirty || saveBlock !== null}");
    expect(attrs.title).toBe("{canEdit.title ?? saveBlock ?? undefined}");
  });
});

// ------------------------------------------------------------------------------------------------
// The templates list: Create and Rename
// ------------------------------------------------------------------------------------------------

describe("the templates list names a refused template name (T-164, T-165)", () => {
  const PAGE = "app/admin/templates/page.tsx";

  describe("Create template", () => {
    function lift(newName: string, api: () => Promise<unknown> = () => Promise.resolve({ id: "t-new" })) {
      const sent = vi.fn(api); const setError = vi.fn(); const setNewName = vi.fn(); const setSelected = vi.fn();
      // The page's own hold, its `run` counted: a refused name must not reach it.
      const load = vi.fn(async () => undefined); const held = vi.fn(oneShotHold().run);
      const createTemplate = callback<() => Promise<void>>(PAGE, "TemplatesPage", "createTemplate", {
        newName, newDocType: "TRAVELER", api: sent, createHold: { run: held }, setError, setNewName, setSelected, load, textRefusal, TEMPLATE_NAME,
        setFocusEditDraftOf: vi.fn(),
      });
      return { createTemplate, api: sent, setError, setNewName, setSelected, load, held };
    }

    it.each([x(201), ` ${x(201)} `, x(5000)])("a name past 200 characters is named, nothing is sent and the box keeps it: %#", async (typed) => {
      const t = lift(typed);
      await t.createTemplate();
      expect(t.setError.mock.calls).toEqual([[NAME_TOO_LONG]]);
      expect(t.api).not.toHaveBeenCalled();
      expect(t.setNewName).not.toHaveBeenCalled();
      expect(t.setSelected).not.toHaveBeenCalled();
      expect(t.load).not.toHaveBeenCalled();
      expect(t.held).not.toHaveBeenCalled();
    });

    it.each([[x(200), x(200)], [`  ${x(200)} `, x(200)], [" House style ", "House style"]])("a name of at most 200 characters once trimmed is sent trimmed: %#", async (typed, sent) => {
      const t = lift(typed);
      await t.createTemplate();
      expect(t.api.mock.calls).toEqual([["/api/templates", { method: "POST", body: JSON.stringify({ docType: "TRAVELER", name: sent }) }]]);
      expect(t.setError.mock.calls).toEqual([[null]]);
      expect(t.setNewName.mock.calls).toEqual([[""]]);
      expect(t.setSelected.mock.calls).toEqual([["t-new"]]);
      expect(t.held).toHaveBeenCalledTimes(1);
    });

    it.each(["", "   "])("a blank name keeps its own sentence: %#", async (typed) => {
      const t = lift(typed);
      await t.createTemplate();
      expect(t.setError.mock.calls).toEqual([["A template name is required"]]);
      expect(t.api).not.toHaveBeenCalled();
    });

    it("a refusal only the server can make still lands on the same line", async () => {
      const t = lift("House style", () => Promise.reject(new ApiError("A template with that name already exists", 400)));
      await t.createTemplate();
      expect(t.api).toHaveBeenCalledTimes(1);
      expect(t.setError.mock.calls).toEqual([["A template with that name already exists"]]);
      expect(t.setNewName).not.toHaveBeenCalled();
    });
  });

  describe("Rename", () => {
    function lift(renaming: string, api: () => Promise<unknown> = () => Promise.resolve({})) {
      const sent = vi.fn(api); const setError = vi.fn(); const setRenaming = vi.fn();
      const refresh = vi.fn(async () => undefined);
      const rename = callback<(id: string) => Promise<void>>(PAGE, "TemplatesPage", "rename", {
        renaming, api: sent, setError, setRenaming, refresh, textRefusal, TEMPLATE_NAME,
      });
      return { rename, api: sent, setError, setRenaming, refresh };
    }

    it.each([x(201), ` ${x(201)} `])("a name past 200 characters is named, nothing is sent and the box keeps it: %#", async (typed) => {
      const t = lift(typed);
      await t.rename("t-1");
      expect(t.setError.mock.calls).toEqual([[NAME_TOO_LONG]]);
      expect(t.api).not.toHaveBeenCalled();
      expect(t.setRenaming).not.toHaveBeenCalled();
      expect(t.refresh).not.toHaveBeenCalled();
    });

    it.each([[x(200), x(200)], [` ${x(200)}  `, x(200)]])("a name of at most 200 characters once trimmed is sent trimmed: %#", async (typed, sent) => {
      const t = lift(typed);
      await t.rename("t-1");
      expect(t.api.mock.calls).toEqual([["/api/templates/t-1", { method: "PATCH", body: JSON.stringify({ name: sent }) }]]);
      expect(t.setError.mock.calls).toEqual([[null]]);
      expect(t.setRenaming.mock.calls).toEqual([[""]]);
      expect(t.refresh.mock.calls).toEqual([["t-1"]]);
    });

    it("a blank name keeps its own sentence", async () => {
      const t = lift("  ");
      await t.rename("t-1");
      expect(t.setError.mock.calls).toEqual([["A template name is required"]]);
      expect(t.api).not.toHaveBeenCalled();
    });
  });
});

// ------------------------------------------------------------------------------------------------
// The other two senders of the working config (review fix 2): the preview and Design on a canvas
// ------------------------------------------------------------------------------------------------

describe("the preview holds a refused size or width: nothing is sent, and the pane's line names the box", () => {
  const PANE = "app/admin/templates/[id]/edit/PreviewPane.tsx";
  const file = source(PANE);
  type Sent = { url: string; body: { recordId: string; config: TemplateConfig } };
  /** The pane's own `runPreview` (the function `useCallback` is handed), over the real gate and rule. */
  function pane(over: { recordId?: string } = {}) {
    const declaration = all(file, ts.isVariableDeclaration).find((d) => d.name.getText(file) === "runPreview")!;
    const sent: Sent[] = []; const answers: ((ok: boolean) => void)[] = [];
    const trackedFetch = vi.fn((url: string, init: { body: string }) => new Promise((resolve) => {
      sent.push({ url, body: JSON.parse(init.body) });
      answers.push((ok) => resolve(ok
        ? { ok: true, blob: async () => ({}), headers: { get: () => null } }
        : { ok: false, status: 400, json: async () => ({ error: "The server's own refusal" }) }));
    }));
    const env = {
      gate: { current: makeLatestGate() }, recordId: over.recordId ?? "order-1", docType: "TRAVELER", templateId: "t-1",
      spec: { kind: "order" }, asOf: "", combineFamily: false, allLoads: false,
      setRendering: vi.fn(), setError: vi.fn(), setPreviewUrl: vi.fn(), onMeasure: vi.fn(), urlRef: { current: null as string | null },
      trackedFetch, parseMeasure, boxBoundsError, contractFor,
      URL: { createObjectURL: () => "blob:page", revokeObjectURL: () => {} },
    };
    const run = runNode<(config: TemplateConfig) => Promise<void>>((declaration.initializer as ts.CallExpression).arguments[0], file, env);
    return { run, sent, answers, ...env };
  }

  it.each([
    ["a Body size under 4", setFonts(traveler(), { baseSize: 3.9 }), BODY],
    ["a Heading size over 72", setFonts(traveler(), { headingSize: 72.5 }), HEADING],
    ["a width of 0", setFieldWidth(traveler(), "steps", "step_eq", 0), widthOf("EQ# box")],
    ["a hidden column past 564", toggleFieldVisible(setFieldWidth(traveler(), "quantities", "gross_weight", 600), "quantities", "gross_weight"), widthOf("Order totals")],
  ] as const)("%s: lands as a refused preview does", async (_name, config, sentence) => {
    const p = pane();
    await p.run(config);
    expect(p.trackedFetch).not.toHaveBeenCalled();
    expect(p.setError.mock.calls).toEqual([[sentence]]);
    expect(p.onMeasure.mock.calls).toEqual([[null]]);
    expect(p.setRendering.mock.calls).toEqual([[false]]);
    // The page already shown stays, as it does when the server refuses a render.
    expect(p.setPreviewUrl).not.toHaveBeenCalled();
  });

  it("sends a config whose boxes are in bounds, the bounds included, as it always has", async () => {
    const p = pane();
    const config = setFonts(setFieldWidth(traveler(), "steps", "step_eq", 0.5), { baseSize: 4, headingSize: 72, smallSize: 4.5 });
    const running = p.run(config);
    expect(p.sent).toEqual([{ url: "/api/templates/t-1/preview", body: { recordId: "order-1", config } }]);
    expect(p.setError.mock.calls).toEqual([[null]]);
    p.answers[0](true);
    await running;
    expect(p.setPreviewUrl.mock.calls).toEqual([["blob:page"]]);
    expect(p.setRendering.mock.calls).toEqual([[true], [false]]);
  });

  it("says nothing with no record picked: nothing was going to be sent", async () => {
    const p = pane({ recordId: "" });
    await p.run(setFonts(traveler(), { baseSize: 1 }));
    expect(p.trackedFetch).not.toHaveBeenCalled();
    expect(p.setError).not.toHaveBeenCalled();
    expect(p.onMeasure).not.toHaveBeenCalled();
  });

  it.each([[true, "its page"], [false, "its refusal"]])("a preview still out for the config before it lands nothing over the refusal (%s, %s)", async (ok) => {
    const p = pane();
    const earlier = p.run(traveler());
    expect(p.sent.length).toBe(1);
    await p.run(setFonts(traveler(), { baseSize: 1 }));
    expect(p.sent.length).toBe(1);
    p.answers[0](ok);
    await earlier;
    // The earlier run's start, then the refusal's own three: nothing of the earlier answer.
    expect(p.setError.mock.calls).toEqual([[null], [BODY]]);
    expect(p.setRendering.mock.calls).toEqual([[true], [false]]);
    expect(p.onMeasure.mock.calls).toEqual([[null]]);
    expect(p.setPreviewUrl).not.toHaveBeenCalled();
  });

  it("previews again once the figure is mended, the refusal cleared by the run", async () => {
    const p = pane();
    await p.run(setFonts(traveler(), { baseSize: 1 }));
    const running = p.run(setFonts(traveler(), { baseSize: 12 }));
    expect(p.sent.length).toBe(1);
    expect(p.sent[0].body.config.fonts.baseSize).toBe(12);
    p.answers[0](true);
    await running;
    expect(p.setError.mock.calls).toEqual([[BODY], [null]]);
    expect(p.setPreviewUrl.mock.calls).toEqual([["blob:page"]]);
  });

  it("the live page runs it on the debounced config alone, so a figure passed through while typing is never judged", () => {
    const src = file.getFullText();
    expect(src).toMatch(/useEffect\(\(\) => \{\s*if \(!autoRun\) return;\s*void runPreview\(debouncedConfig\);/);
    const deps = ((all(file, ts.isVariableDeclaration).find((d) => d.name.getText(file) === "runPreview")!.initializer as ts.CallExpression)
      .arguments[1] as ts.ArrayLiteralExpression).elements.map((e) => e.getText(file));
    expect(deps).toContain("docType");
  });
});

describe("Design on a canvas holds a refused size or width: nothing is sent, and the Sections panel names the box", () => {
  const EDITOR = "app/admin/templates/[id]/edit/TemplateEditor.tsx";
  /** The editor's own `designOnCanvas`. `configs` is what the draft holds each time it is read. */
  function seed(configs: TemplateConfig[], confirmed = true, answer: (discards: { current: number }) => Promise<unknown> = async () => standardLayout()) {
    const reads = [...configs];
    const binding = { getSnapshot: () => ({ current: { data: { config: reads.length > 1 ? reads.shift()! : reads[0] } } }) };
    const discards = { current: 0 };
    const api = vi.fn(async () => answer(discards)); const askConfirm = vi.fn(async () => confirmed);
    const setSeeding = vi.fn(); const setSeedMessage = vi.fn(); const apply = vi.fn(); const openDesign = vi.fn();
    const designOnCanvas = callback<() => Promise<void>>(EDITOR, "TemplateEditor", "designOnCanvas", {
      previewRecord: { id: "order-1", label: "#1001", recordNumber: "1001" }, liveCheck: () => () => true, binding,
      detail: { docType: "TRAVELER" }, blocked: false, seeding: false, templateId: "t-1",
      askConfirm, DESIGNER_WORDS, setSeeding, setSeedMessage, api, apply, openDesign, seedRequest, setLayout, seedFailureMessage,
      boxBoundsError, contractFor, discards,
    });
    return { designOnCanvas, api, askConfirm, setSeeding, setSeedMessage, apply, openDesign };
  }

  it.each([
    ["a Small text size of 0", setFonts(traveler(), { smallSize: 0 }), SMALL],
    ["a width past 564", setFieldWidth(traveler(), "steps", "step_eq", 564.5), widthOf("EQ# box")],
  ] as const)("%s: named without the question being asked", async (_name, config, sentence) => {
    const t = seed([config]);
    await t.designOnCanvas();
    expect(t.askConfirm).not.toHaveBeenCalled();
    expect(t.api).not.toHaveBeenCalled();
    expect(t.setSeedMessage.mock.calls).toEqual([[sentence]]);
    expect(t.setSeeding).not.toHaveBeenCalled();
    expect(t.apply).not.toHaveBeenCalled();
    expect(t.openDesign).not.toHaveBeenCalled();
  });

  it("a figure that went out of bounds while the question stood is not sent either", async () => {
    const t = seed([traveler(), setFonts(traveler(), { baseSize: 80 })]);
    await t.designOnCanvas();
    expect(t.askConfirm).toHaveBeenCalledTimes(1);
    expect(t.api).not.toHaveBeenCalled();
    expect(t.setSeedMessage.mock.calls).toEqual([[BODY]]);
    expect(t.setSeeding).not.toHaveBeenCalled();
  });

  it("sends the config the draft holds once every box is in bounds, the bounds included", async () => {
    const config = setFonts(setFieldWidth(traveler(), "steps", "step_eq", 564), { baseSize: 4, headingSize: 72 });
    const t = seed([config]);
    await t.designOnCanvas();
    expect(t.askConfirm).toHaveBeenCalledTimes(1);
    expect(t.api.mock.calls).toEqual([["/api/templates/t-1/draft/canvas", { method: "POST", body: JSON.stringify(seedRequest(config, "order-1")) }]]);
    expect(t.setSeedMessage.mock.calls).toEqual([[null]]);
    expect(t.openDesign).toHaveBeenCalledTimes(1);
  });

  // "Save keeps it, Discard undoes it": a Discard while the seed is out leaves its layout unapplied.
  it("a Discard while the seed is out: its answer is not applied and the Design tab does not open", async () => {
    const t = seed([traveler()], true, async (discards) => { discards.current += 1; return standardLayout(); });
    await t.designOnCanvas();
    expect(t.api).toHaveBeenCalledTimes(1);
    expect(t.apply).not.toHaveBeenCalled();
    expect(t.openDesign).not.toHaveBeenCalled();
    expect(t.setSeeding.mock.calls).toEqual([[true], [false]]);
  });

  it("a declined question sends nothing and says nothing", async () => {
    const t = seed([traveler()], false);
    await t.designOnCanvas();
    expect(t.api).not.toHaveBeenCalled();
    expect(t.setSeedMessage).not.toHaveBeenCalled();
  });
});

// ------------------------------------------------------------------------------------------------
// The logo's Width (pt) box (owner ruling 1 of 2026-11-27): the last figure the three senders sent raw
// ------------------------------------------------------------------------------------------------

describe("the logo's width: a number above 0 and at most 564, judged when a logo is placed", () => {
  it.each<[number, boolean]>([
    [564, true], [563.5, true], [0.5, true], [0.001, true], [120, true],
    [0, false], [-1, false], [-0.5, false], [564.5, false], [564.001, false],
    [Number.NaN, false], [Number.POSITIVE_INFINITY, false],
  ])("%s", (width, taken) => {
    expect(logoWidthRefusal(withLogo(width))).toBe(taken ? null : LOGO);
  });

  // The server's own schema, parsed here: the page refuses exactly the widths it refuses.
  it.each([564, 563.5, 0.5, 0.001, 120, 0, -1, -0.5, 564.5, 564.001])("the schema agrees at %s", (width) => {
    const parsed = configSchema(TRAVELER_CONTRACT).safeParse(withLogo(width));
    expect(`${width}: ${parsed.success}`).toBe(`${width}: ${logoWidthRefusal(withLogo(width)) === null}`);
  });

  it("judges nothing while no logo is placed: the schema takes a config with none, whatever width was typed before", () => {
    // Not printed drops the logo block, width and all, so there is no width left to refuse.
    const cleared = clearLogoPlacement(withLogo(0));
    expect(cleared.logo).toBeNull();
    expect(configSchema(TRAVELER_CONTRACT).safeParse(cleared).success).toBe(true);
    expect(logoWidthRefusal(cleared)).toBeNull();
    expect(boxBoundsError(TRAVELER_CONTRACT, cleared)).toBeNull();
  });

  it("is judged on a canvas config too, where the schema still parses it, though the panel shows no box", () => {
    const canvas = setLayout(withLogo(0), standardLayout());
    expect(configSchema(TRAVELER_CONTRACT).safeParse(canvas).success).toBe(false);
    expect(boxBoundsError(TRAVELER_CONTRACT, canvas)).toBe(LOGO);
  });

  it("a placed logo within its bounds closes nothing, the bounds included", () => {
    for (const width of [564, 0.5, 120]) expect(boxBoundsError(TRAVELER_CONTRACT, withLogo(width))).toBeNull();
  });

  it("is listed last, after the widths and the sizes, as the Footer and logo card stands after Typography", () => {
    const config = withLogo(0, setFonts(setFieldWidth(traveler(), "lines", "line_qty", 0), { headingSize: 3 }));
    expect(boxBoundsError(TRAVELER_CONTRACT, config)).toBe(`${widthOf("Part quantity")} ${HEADING} ${LOGO}`);
  });

  describe("its line waits for the box to be left, by the size boxes' rule", () => {
    it("one box: being typed in from a figure in bounds until it is left", () => {
      expect(boxTypingAfter(false, "focus", true)).toBe(true);
      expect(boxTypingAfter(false, "focus", false)).toBe(false);
      expect(boxTypingAfter(false, "change", true)).toBe(true);
      expect(boxTypingAfter(false, "change", false)).toBe(false);
      expect(boxTypingAfter(true, "change", false)).toBe(true);
      expect(boxTypingAfter(true, "blur", false)).toBe(false);
      expect(boxTypingAfter(true, "blur", true)).toBe(false);
    });
    it("shows no line while the box is being typed in, and the sentence once it is not", () => {
      expect(logoWidthLine(withLogo(0), true)).toBeNull();
      expect(logoWidthLine(withLogo(0), false)).toBe(LOGO);
      expect(logoWidthLine(withLogo(120), false)).toBeNull();
      expect(logoWidthLine(traveler(), false)).toBeNull();
    });
  });
});

describe("Footer and logo: a refused logo width is named under its box", () => {
  const panel = (config: TemplateConfig, over: object = {}) => renderToStaticMarkup(
    <LogoPanel templateId="t-1" logoMimeType={null} config={config} apply={() => {}} disabled={false}
               editTitle={undefined} onLogoChanged={() => {}} {...over} />);

  it("draws the sentence in red under the placement and width row, and nothing while the width is in bounds", () => {
    const html = panel(withLogo(0));
    expect(alertsOf(html)).toEqual([LOGO]);
    expect(html.indexOf(LOGO)).toBeGreaterThan(html.indexOf('aria-label="Logo width"'));
    expect(/<p\b[^>]*\brole="alert"[^>]*>/.exec(html)![0]).toMatch(/\bclass="[^"]*\btext-red-700\b/);
    for (const width of [564, 0.5, 120]) expect(alertsOf(panel(withLogo(width)))).toEqual([]);
    expect(alertsOf(panel(traveler()))).toEqual([]);
  });

  it("draws no line where it draws no box: a canvas template, and a contract that withholds the placement", () => {
    const canvas = setLayout(withLogo(0), standardLayout());
    expect(panel(canvas)).not.toContain('aria-label="Logo width"');
    expect(alertsOf(panel(canvas))).toEqual([]);
    expect(panel(withLogo(0), { placementWithheld: true })).not.toContain('aria-label="Logo width"');
    expect(alertsOf(panel(withLogo(0), { placementWithheld: true }))).toEqual([]);
  });

  function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
    if (Array.isArray(node)) return node.flatMap(elements);
    if (!isValidElement<Record<string, unknown>>(node)) return [];
    return [node, ...elements(node.props.children as ReactNode)];
  }
  function box(config: TemplateConfig) {
    const onBox = vi.fn(); const apply = vi.fn();
    const tree = LogoWidthBox({ logo: config.logo, apply, disabled: false, editTitle: undefined, onBox });
    const input = elements(tree).find((e) => e.type === "input" && e.props["aria-label"] === "Logo width")!;
    const on = input.props as { onFocus: () => void; onBlur: () => void; onChange: (e: { target: { value: string } }) => void };
    return { on, onBox, apply, input };
  }

  it("the box reports its focus and its blur with whether the width it holds is in bounds", () => {
    const inBounds = box(withLogo(120));
    inBounds.on.onFocus(); inBounds.on.onBlur();
    expect(inBounds.onBox.mock.calls).toEqual([["focus", true], ["blur", true]]);
    const out = box(withLogo(0));
    out.on.onFocus(); out.on.onBlur();
    expect(out.onBox.mock.calls).toEqual([["focus", false], ["blur", false]]);
  });

  it("each keystroke reports the figure that goes into the config, clamped to 564 as the box always clamped it", () => {
    const b = box(withLogo(120));
    for (const typed of ["1", "12", "0", "", "-3", "564", "600", "0.5"]) b.on.onChange({ target: { value: typed } });
    expect(b.onBox.mock.calls).toEqual([
      ["change", true], ["change", true], ["change", false], ["change", false], ["change", false], ["change", true], ["change", true], ["change", true],
    ]);
    const applied = b.apply.mock.calls.map(([change]) => (change as (c: TemplateConfig) => TemplateConfig)(withLogo(120)).logo!.width);
    // The box's own reading is untouched: every figure as typed, a blank as 0, the top held to 564.
    expect(applied).toEqual([1, 12, 0, 0, -3, 564, 564, 0.5]);
  });

  it("the box is closed, with its reason, until a placement is chosen", () => {
    const closed = box(traveler()).input.props;
    expect([closed.disabled, closed.title, closed.value]).toEqual([true, "Choose a placement first", ""]);
  });

  it("the panel keeps whether the box is being typed in through the leaf's rule", () => {
    const file = source("app/admin/templates/[id]/edit/LogoPanel.tsx");
    const handed = all(file, ts.isJsxAttribute).find((a) => a.name.getText(file) === "onBox")!;
    const setTypingWidth = vi.fn();
    const report = runNode<(event: "focus" | "change" | "blur", inBounds: boolean) => void>(
      (handed.initializer as ts.JsxExpression).expression!, file, { setTypingWidth, boxTypingAfter });
    report("focus", true);
    expect((setTypingWidth.mock.calls[0][0] as (cur: boolean) => boolean)(false)).toBe(true);
    report("blur", false);
    expect((setTypingWidth.mock.calls[1][0] as (cur: boolean) => boolean)(true)).toBe(false);
  });
});

describe("every holder of the rule holds a refused logo width", () => {
  it("Save draft: closed on it, named after the widths and the sizes", () => {
    const file = source("app/admin/templates/[id]/edit/TemplateEditor.tsx");
    const memo = all(file, ts.isVariableDeclaration).find((d) => d.name.getText(file) === "saveBlock")!.initializer as ts.CallExpression;
    const saveBlock = (config: TemplateConfig) => runNode<() => string | null>(memo.arguments[0], file,
      { contract: TRAVELER_CONTRACT, config, boxBoundsError, widthBudgetError, canvasSaveBlock })();
    expect(saveBlock(withLogo(0))).toBe(LOGO);
    expect(saveBlock(withLogo(0, setFonts(traveler(), { baseSize: 1 })))).toBe(`${BODY} ${LOGO}`);
    expect(saveBlock(withLogo(564))).toBeNull();
  });

  it("the preview: not sent, and the pane's line names the box", async () => {
    const file = source("app/admin/templates/[id]/edit/PreviewPane.tsx");
    const declaration = all(file, ts.isVariableDeclaration).find((d) => d.name.getText(file) === "runPreview")!;
    const trackedFetch = vi.fn(async () => ({ ok: true, blob: async () => ({}), headers: { get: () => null } }));
    const env = {
      gate: { current: makeLatestGate() }, recordId: "order-1", docType: "TRAVELER", templateId: "t-1",
      spec: { kind: "order" }, asOf: "", combineFamily: false, allLoads: false,
      setRendering: vi.fn(), setError: vi.fn(), setPreviewUrl: vi.fn(), onMeasure: vi.fn(), urlRef: { current: null as string | null },
      trackedFetch, parseMeasure, boxBoundsError, contractFor, URL: { createObjectURL: () => "blob:page", revokeObjectURL: () => {} },
    };
    const run = runNode<(config: TemplateConfig) => Promise<void>>((declaration.initializer as ts.CallExpression).arguments[0], file, env);
    await run(withLogo(-1));
    expect(trackedFetch).not.toHaveBeenCalled();
    expect(env.setError.mock.calls).toEqual([[LOGO]]);
    await run(withLogo(564));
    expect(trackedFetch).toHaveBeenCalledTimes(1);
    expect(env.setError.mock.calls).toEqual([[LOGO], [null]]);
  });

  it("Design on a canvas: not asked, not sent, and the Sections panel names the box", async () => {
    const run = (config: TemplateConfig) => {
      const api = vi.fn(async () => standardLayout()); const askConfirm = vi.fn(async () => true); const setSeedMessage = vi.fn();
      const designOnCanvas = callback<() => Promise<void>>("app/admin/templates/[id]/edit/TemplateEditor.tsx", "TemplateEditor", "designOnCanvas", {
        previewRecord: { id: "order-1", label: "#1001", recordNumber: "1001" }, liveCheck: () => () => true,
        binding: { getSnapshot: () => ({ current: { data: { config } } }) },
        detail: { docType: "TRAVELER" }, blocked: false, seeding: false, templateId: "t-1",
        askConfirm, DESIGNER_WORDS, setSeeding: vi.fn(), setSeedMessage, api, apply: vi.fn(), openDesign: vi.fn(), seedRequest, setLayout,
        seedFailureMessage, boxBoundsError, contractFor, discards: { current: 0 },
      });
      return { designOnCanvas, api, askConfirm, setSeedMessage };
    };
    const refused = run(withLogo(0));
    await refused.designOnCanvas();
    expect(refused.askConfirm).not.toHaveBeenCalled();
    expect(refused.api).not.toHaveBeenCalled();
    expect(refused.setSeedMessage.mock.calls).toEqual([[LOGO]]);
    const taken = run(withLogo(564));
    await taken.designOnCanvas();
    expect(taken.api).toHaveBeenCalledTimes(1);
  });
});
