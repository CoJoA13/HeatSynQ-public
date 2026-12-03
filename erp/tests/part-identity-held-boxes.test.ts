// Ruling 17, PR 7b, Task 3 (WORDING-TABLE.md rows T-111 to T-114): the part page's Part number,
// Name, Description and Process name KEEP a text that is too long. Nothing is sent, the text stays
// in its box marked Not saved, and the part the page holds goes on holding the stored value.
//
// What runs here is the page's own code. Each box's `onFocus`, `onChange`, `onBlur`, `onKeyDown`
// and `value` are read from the Identity section's JSX and run as written; the section's
// `heldIdentity`, `identityHold`, `noteHeld`, `onBlurHeld`, `onEnterHeld`, `boxShows`,
// `commitIdentityText`, `commitPartNumber` and `save`, and the page's `save`, `serial`,
// `patchDraft`, `fetchPart`, `applyPart`, `load` and `rollbackLoad`, are lifted from their source
// (tests/helpers/source-lift.ts says why); and under them run the real edit guard, the real hold
// (src/lib/held-boxes.ts over src/lib/held-texts.ts) and the real save scope. Only the network is
// a stand-in: `api` answers a promise the case settles by hand, so a payload lands exactly where
// the case says.
//
// A "render" here is the scope the handlers close over, rebuilt before every event from the state
// as it then stands: the part, and the overlay's snapshot. That is what React hands a handler.
//
// What it does not prove. No browser runs and nothing is drawn: the mark, Restore and the sentence
// are tests/held-mark.test.tsx. React's update queue is not run either: a state setter here applies
// at once. The server's own limits, bound for bound, are tests/part-text-server.test.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { all, run } from "./helpers/source-lift";
import { jsxTags, mentions, type JsxTag } from "./helpers/jsx-source";
import { makeEditGuard } from "../src/lib/use-edit-guard";
import { heldBoxAttributes, heldBoxes, heldFocus, heldSentenceId, makeHeldStore, restoreHeld, typeHeld } from "../src/lib/held-boxes";
import { heldSentence, savedUnlessHeld, shownText } from "../src/lib/held-texts";
import {
  PART_DESCRIPTION, PART_IDENTITY_TEXTS, PART_NAME, PART_NUMBER, PART_PROCESS_NAME, blankPartNumberRefusal, type PartIdentityText,
} from "../src/lib/part-boxes";
import { partTabs } from "../src/lib/part-tabs";
import { tabsWithUnsaved } from "../src/lib/record-tabs";
import { makeSaveScope } from "../src/lib/save-scope";
import { ApiError } from "../src/lib/fetcher";
import { recordSaved, savedShows, type SavedRecord } from "../src/lib/saved-mark";
import { clearUnsaved, markUnsaved, unsavedLabels } from "../src/lib/unsaved-guard";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const PAGE = "app/parts/[id]/page.tsx";
const SECTION = "app/parts/[id]/IdentitySection.tsx";
const SECTION_FILE = `src/${SECTION}`;
const PAGE_FILE = `src/${PAGE}`;

const parsed = new Map<string, ts.SourceFile>();
function parse(file: string): ts.SourceFile {
  if (!parsed.has(file)) {
    parsed.set(file, ts.createSourceFile(file, readFileSync(join(SRC, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
  }
  return parsed.get(file)!;
}
/** The one function declaration named `name` in `file`, run over `environment`. */
function fn<T>(file: string, name: string, environment: Record<string, unknown>): T {
  const source = parse(file);
  const found = all(source, ts.isFunctionDeclaration).filter((f) => f.name?.text === name);
  expect(found, `${file} declares function ${name} once`).toHaveLength(1);
  return run<T>(found[0].getText(source), environment);
}
/** The one `const name = …` in `file`, its initializer run over `environment`. */
function constant<T>(file: string, name: string, environment: Record<string, unknown>): T {
  const source = parse(file);
  const found = all(source, ts.isVariableDeclaration).filter((d) => ts.isIdentifier(d.name) && d.name.text === name && d.initializer);
  expect(found, `${file} declares const ${name} once`).toHaveLength(1);
  return run<T>(found[0].initializer!.getText(source), environment);
}
const oneLine = (text: string | undefined) => text?.replace(/\s+/g, " ");

/** The one `<input>` or `<textarea>` whose `onFocus` registers `key` through the hold. */
function boxTag(key: PartIdentityText): JsxTag {
  const found = jsxTags(SECTION_FILE).filter((tag) => ["input", "textarea"].includes(tag.name) && tag.attr("onFocus") === `noteHeld("${key}")`);
  expect(found.map((tag) => tag.text), `the box whose onFocus is noteHeld("${key}")`).toHaveLength(1);
  return found[0];
}
/** The one HeldLine the section draws, for whichever box `heldLine(key)` is asked about. */
function heldLineTag(): JsxTag {
  const found = jsxTags(SECTION_FILE).filter((tag) => tag.name === "HeldLine");
  expect(found, "the section's one HeldLine").toHaveLength(1);
  return found[0];
}

type Part = { id: string; partNumber: string; name: string; description: string; processName: string; eachWeight: string; other: string };
const STORED: Part = {
  id: "part-1", partNumber: "12345", name: "Bracket", description: "a stored description", processName: "Austemper",
  eachWeight: "1.5", other: "o0",
};
type Request = { url: string; init?: { method?: string; body?: string }; resolve: (answer: unknown) => void; reject: (error: unknown) => void };

/** Lets every promise the handlers left running settle. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const enterKey = (value: string) => ({ key: "Enter", currentTarget: { value }, preventDefault() {} });
const x = (n: number) => "x".repeat(n);

function partPage(stored: Part = STORED) {
  const editGuard = makeEditGuard();
  const store = makeHeldStore();
  let part: Part | null = { ...stored };
  const setPart = vi.fn((next: Part | null | ((cur: Part | null) => Part | null)) => {
    part = typeof next === "function" ? next(part) : next;
  });
  const setError = vi.fn();
  const requests: Request[] = [];
  const api = vi.fn((url: string, init?: Request["init"]) =>
    new Promise((resolve, reject) => { requests.push({ url, init, resolve, reject }); }));
  let saved: SavedRecord = {};
  const savedMarks = {
    mark: vi.fn((key: string, value: string, options?: { decimal?: boolean }) => { saved = recordSaved(saved, key, value, options?.decimal ?? false); }),
    shows: (key: string, text: string) => savedShows(saved, key, text),
  };
  const scope = makeSaveScope();
  const saveScope = { begin: vi.fn(scope.begin), reload: vi.fn(scope.reload) };
  const page = {
    id: "part-1", editGuard, setPart, setError, api, saveScope, useCallback: <T>(callback: T) => callback,
    invalidateHistory: vi.fn(), queue: { current: new Map<string, Promise<unknown>>() },
  };
  // The page's own reads and writes, each behind a spy that counts its calls.
  const fetchPart = constant<() => Promise<unknown>>(PAGE, "fetchPart", page);
  const applyPart = constant<(data: unknown) => void>(PAGE, "applyPart", page);
  const reads = { ...page, fetchPart, applyPart };
  const load = vi.fn(constant<() => Promise<void>>(PAGE, "load", reads));
  const rollbackLoad = vi.fn(constant<() => Promise<void>>(PAGE, "rollbackLoad", reads));
  const serial = vi.fn(fn<(key: string, send: () => Promise<boolean>) => Promise<boolean>>(PAGE, "serial", page));
  const patchDraft = vi.fn(fn<(patch: Partial<Part>) => void>(PAGE, "patchDraft", page));
  const pageSave = vi.fn(fn<(body: Partial<Part>) => Promise<boolean>>(PAGE, "save", { ...page, serial, rollbackLoad }));
  // The section's own: its save (the page's, then the Saved mark), and its commits.
  const section = { editGuard, patchDraft, saveField: pageSave, savedMarks, onError: setError, blankPartNumberRefusal };
  const save = vi.fn(fn<(patch: Partial<Part>) => Promise<boolean>>(SECTION, "save", section));
  const commits = { ...section, save };
  const commitPartNumber = vi.fn(fn<(text: string, atFocus: string) => void | false>(SECTION, "commitPartNumber", commits));
  const commitIdentityText = vi.fn(fn<(key: PartIdentityText, text: string, atFocus: string) => void | false | string>(
    SECTION, "commitIdentityText", { ...commits, commitPartNumber }));

  /** One render's scope: what the handlers of that render close over. */
  const render = (key: PartIdentityText) => {
    const base = {
      editGuard, holds: { store, held: store.get() }, part, key, patchDraft, commitIdentityText, savedMarks,
      heldBoxes, heldFocus, typeHeld, restoreHeld, shownText, heldSentence, savedUnlessHeld, heldBoxAttributes, heldSentenceId,
      PART_IDENTITY_TEXTS, blankPartNumberRefusal,
    };
    const wiring = { ...base, heldIdentity: constant<object>(SECTION, "heldIdentity", base) };
    const withHold = { ...wiring, identityHold: constant<() => object>(SECTION, "identityHold", wiring) };
    return {
      ...withHold,
      noteHeld: constant(SECTION, "noteHeld", withHold),
      onBlurHeld: fn(SECTION, "onBlurHeld", withHold),
      onEnterHeld: fn(SECTION, "onEnterHeld", withHold),
      boxShows: constant(SECTION, "boxShows", withHold),
    };
  };
  function box(key: PartIdentityText) {
    const tag = boxTag(key);
    const attr = (name: string): string => {
      const text = tag.attr(name);
      expect(text, `${key}: an ${name}`).toBeDefined();
      return text!;
    };
    const line = heldLineTag();
    const shown = () => run<string>(attr("value"), render(key));
    return {
      shown,
      focus: () => run<(e: unknown) => void>(attr("onFocus"), render(key))({ target: { value: shown() } }),
      type: (text: string) => run<(e: unknown) => void>(attr("onChange"), render(key))({ target: { value: text } }),
      blur: () => run<(e: unknown) => void>(attr("onBlur"), render(key))({ target: { value: shown() } }),
      enter: () => run<(e: unknown) => void>(attr("onKeyDown"), render(key))(enterKey(shown())),
      restore: () => run<() => void>(line.attr("onRestore")!, render(key))(),
      /** The held text, or undefined for a box that is not held. */
      held: () => store.get().get(key),
      /** The sentence the section hands the box's HeldLine in this render: its own expression. */
      sentence: () => run<string | null>(line.attr("sentence")!, render(key)),
      /** The name the section hands the box's HeldLine to register under. */
      registersAs: () => run<string>(line.attr("label")!, render(key)),
    };
  }
  const patches = () => requests.filter((r) => r.init?.method === "PATCH");
  const gets = () => requests.filter((r) => r.init === undefined);
  return {
    box, store, state: () => part, setPart, setError, api, requests, patches, gets, savedMarks, saveScope,
    save, pageSave, serial, patchDraft, load, rollbackLoad, commitIdentityText, commitPartNumber,
    /** Answers the newest read of the part. */
    answerRead: async (fresh: Part) => {
      gets().at(-1)!.resolve(fresh);
      await settled();
    },
  };
}
type Page = ReturnType<typeof partPage>;

/** Nothing of a save ran: no call of either save, no queue entry, no request, no registered save,
 *  no rollback read, no banner line and no Saved mark. */
function nothingSent(page: Page) {
  expect(page.save).not.toHaveBeenCalled();
  expect(page.pageSave).not.toHaveBeenCalled();
  expect(page.serial).not.toHaveBeenCalled();
  expect(page.api).not.toHaveBeenCalled();
  expect(page.saveScope.begin).not.toHaveBeenCalled();
  expect(page.rollbackLoad).not.toHaveBeenCalled();
  expect(page.load).not.toHaveBeenCalled();
  expect(page.setError).not.toHaveBeenCalled();
  expect(page.savedMarks.mark).not.toHaveBeenCalled();
}

/** The four boxes: the field each PATCHes, its limit, whether the page sends it trimmed, and two
 *  literals copied from WORDING-TABLE.md: its sentence and the name it registers under (the
 *  sentence's subject, which is the box's accessible name too). */
type Row = {
  row: string; key: PartIdentityText; max: number; trims: boolean; sentence: string; label: string;
  tooLong: string; atLimit: string; fits: string;
};
const BOXES: Row[] = [
  { row: "T-111", key: "partNumber", max: 60, trims: true, sentence: "Part number must be at most 60 characters.", label: "Part number", tooLong: x(61), atLimit: x(60), fits: "98765" },
  { row: "T-112", key: "name", max: 200, trims: true, sentence: "Name must be at most 200 characters.", label: "Name", tooLong: x(201), atLimit: x(200), fits: "Hub" },
  { row: "T-113", key: "description", max: 4000, trims: false, sentence: "Description must be at most 4,000 characters.", label: "Description", tooLong: x(4001), atLimit: x(4000), fits: "a new description" },
  { row: "T-114", key: "processName", max: 200, trims: true, sentence: "Process name must be at most 200 characters.", label: "Process name", tooLong: x(201), atLimit: x(200), fits: "Carburize" },
];
const INPUTS = BOXES.filter((b) => b.key !== "description");
const patch = (body: object) => ["/api/parts/part-1", "PATCH", JSON.stringify(body)];
const sent = (page: Page) => page.patches().map((r) => [r.url, r.init?.method, r.init?.body]);

describe.each(BOXES)("$row: the part page's $label, a text past $max characters", ({ key, sentence, tooLong, atLimit, trims, max }) => {
  it(`is held under ${JSON.stringify(sentence)}: nothing is sent, the box keeps the text, and the part is put back to the stored value`, async () => {
    const page = partPage(); const box = page.box(key);
    box.focus(); box.type(tooLong);
    // While it is typed the text is in the part, as every Identity box's is.
    expect(page.state()?.[key]).toBe(tooLong);
    box.blur();
    await settled();
    nothingSent(page);
    expect(box.held()).toBe(tooLong);
    expect(box.sentence()).toBe(sentence);
    expect(box.shown()).toBe(tooLong);
    expect(page.state()).toEqual(STORED);
  });

  it("a text exactly at the limit is saved as before, through the page's save, and is not held", async () => {
    const page = partPage(); const box = page.box(key);
    box.focus(); box.type(atLimit); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(box.sentence()).toBeNull();
    expect(page.save.mock.calls).toEqual([[{ [key]: atLimit }]]);
    expect(page.pageSave.mock.calls).toEqual([[{ [key]: atLimit }]]);
    expect(sent(page)).toEqual([patch({ [key]: atLimit })]);
    page.patches()[0].resolve({ ok: true });
    await settled();
    expect(page.state()?.[key]).toBe(atLimit);
    expect(page.savedMarks.mark.mock.calls).toEqual([[key, atLimit, { decimal: false }]]);
    expect(page.setError.mock.calls).toEqual([[null]]);
    expect(page.rollbackLoad).not.toHaveBeenCalled();
  });

  it(trims
    ? "the text is measured as the page sends it, trimmed: spaces around a text at the limit are not counted, and it is sent trimmed"
    : "the text is measured as typed, as the page sends it: spaces count, as the server's schema counts them", async () => {
    const page = partPage(); const box = page.box(key);
    const padded = trims ? `  ${x(max)}  ` : `${x(max)} `;
    box.focus(); box.type(padded); box.blur();
    await settled();
    if (trims) {
      expect(box.held()).toBeUndefined();
      expect(sent(page)).toEqual([patch({ [key]: x(max) })]);
    } else {
      nothingSent(page);
      expect(box.held()).toBe(padded);
      expect(box.sentence()).toBe(sentence);
    }
  });

  if (trims) {
    it("a text past the limit with spaces around it is held as the box will send it, trimmed", async () => {
      const page = partPage(); const box = page.box(key);
      box.focus(); box.type(` ${tooLong} `); box.blur();
      await settled();
      nothingSent(page);
      expect(box.held()).toBe(tooLong);
      expect(page.state()).toEqual(STORED);
    });
  }
});

describe.each(BOXES)("$row: $label held, visited again", ({ key, sentence, tooLong, fits }) => {
  /** A page whose box already holds a text too long, the cursor elsewhere, with every spy
   *  cleared: what the cases below count is what happens after the hold. */
  function heldBox(stored: Part = STORED) {
    const page = partPage(stored); const box = page.box(key);
    box.focus(); box.type(tooLong); box.blur();
    expect(box.held()).toBe(tooLong);
    for (const spy of [page.setPart, page.patchDraft, page.commitIdentityText]) spy.mockClear();
    return { page, box };
  }

  it("typing in it writes the overlay, never the part, and a second refusal keeps it held with the text now in the box", async () => {
    const { page, box } = heldBox();
    const longer = `${tooLong}more`;
    box.focus(); box.type(longer);
    expect(page.patchDraft).not.toHaveBeenCalled();
    expect(page.state()).toEqual(STORED);
    expect(box.shown()).toBe(longer);
    box.blur();
    await settled();
    expect(box.held()).toBe(longer);
    expect(box.sentence()).toBe(sentence);
    // Not one write of the part across the whole second visit: not the typed text, and not a
    // second put-back either (the commit's at-focus argument is not what decides it).
    expect(page.setPart).not.toHaveBeenCalled();
    expect(page.commitIdentityText).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("tabbing through it sends nothing, keeps the text and its mark, and changes nothing at all", async () => {
    const { page, box } = heldBox();
    const before = page.store.get();
    box.focus(); box.blur();
    await settled();
    expect(page.store.get()).toBe(before);
    expect(box.shown()).toBe(tooLong);
    expect(page.setPart).not.toHaveBeenCalled();
    expect(page.commitIdentityText).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("typed back to the stored value it is released, and nothing is sent", async () => {
    const { page, box } = heldBox();
    box.focus(); box.type(STORED[key]); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(page.store.get().size).toBe(0);
    expect(box.shown()).toBe(STORED[key]);
    expect(page.setPart).not.toHaveBeenCalled();
    expect(page.commitIdentityText).not.toHaveBeenCalled();
    nothingSent(page);
  });

  it("shortened to a text that fits, it is released and saved once through the page's own save, with the text as the page sends it", async () => {
    const { page, box } = heldBox();
    box.focus(); box.type(fits); box.blur();
    // Released and handed to the section's commit in the blur's own run; the queue sends it a tick later.
    expect(box.held()).toBeUndefined();
    expect(page.commitIdentityText.mock.calls).toEqual([[key, fits, STORED[key]]]);
    expect(page.save.mock.calls).toEqual([[{ [key]: fits }]]);
    await settled();
    expect(page.serial).toHaveBeenCalledOnce();
    expect(page.saveScope.begin).toHaveBeenCalledOnce();
    expect(sent(page)).toEqual([patch({ [key]: fits })]);
    // The save's own optimistic write shows the text while the request is out.
    expect(box.shown()).toBe(fits);
    page.patches()[0].resolve({ ok: true });
    await settled();
    expect(page.state()).toEqual({ ...STORED, [key]: fits });
    expect(page.savedMarks.mark.mock.calls).toEqual([[key, fits, { decimal: false }]]);
    expect(page.setError.mock.calls).toEqual([[null]]);
  });

  it("Restore puts the stored value back in the box and sends nothing, and leaving the box after it sends nothing either", async () => {
    const { page, box } = heldBox();
    // The cursor in the box, as Restore's pointer-down keeps it.
    box.focus(); box.type(`${tooLong}!`);
    box.restore();
    expect(box.held()).toBeUndefined();
    expect(page.store.get().size).toBe(0);
    expect(box.shown()).toBe(STORED[key]);
    box.blur();
    await settled();
    expect(page.setPart).not.toHaveBeenCalled();
    expect(page.commitIdentityText).not.toHaveBeenCalled();
    nothingSent(page);
    expect(page.state()).toEqual(STORED);
  });

  it("a reload that lands while the cursor is in it lands whole: the part takes the new stored value and the box keeps its text", async () => {
    const { page, box } = heldBox();
    box.focus(); box.type(`${tooLong}!`);
    const fresh = { ...STORED, [key]: fits, other: "o1" };
    const reading = page.load();
    await settled();
    await page.answerRead(fresh);
    await reading;
    expect(page.state()).toEqual(fresh);
    expect(box.shown()).toBe(`${tooLong}!`);
    // A second reload still lands whole: the guard learned the first one's value.
    const again = { ...STORED, [key]: STORED[key], other: "o2" };
    const second = page.load();
    await settled();
    await page.answerRead(again);
    await second;
    expect(page.state()).toEqual(again);
    expect(box.shown()).toBe(`${tooLong}!`);
    box.blur();
    await settled();
    expect(box.held()).toBe(`${tooLong}!`);
    expect(page.save).not.toHaveBeenCalled();
  });

  it("a reload that lands while the cursor is elsewhere takes the part and leaves the held text, its sentence and its mark", async () => {
    const { page, box } = heldBox();
    const fresh = { ...STORED, [key]: fits, other: "o1" };
    const reading = page.rollbackLoad();
    await settled();
    await page.answerRead(fresh);
    await reading;
    expect(page.state()).toEqual(fresh);
    expect(box.shown()).toBe(tooLong);
    expect(box.sentence()).toBe(sentence);
    // The stored value it is compared with is the one the part holds now.
    box.focus(); box.type(fits); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(page.save).not.toHaveBeenCalled();
  });

  it("a sibling box's refused save rolls the page back under it: the read lands in the part, the banner keeps the save's sentence, and the held text is still in its box", async () => {
    const { page, box } = heldBox();
    const siblingKey = key === "name" ? "processName" : "name";
    const sibling = page.box(siblingKey);
    sibling.focus(); sibling.type("changed"); sibling.blur();
    await settled();
    expect(sent(page)).toEqual([patch({ [siblingKey]: "changed" })]);
    page.patches()[0].reject(new ApiError("Part not found", 404));
    await settled();
    // The page's own rollback read (the save's catch), through the save scope and the guard.
    expect(page.rollbackLoad).toHaveBeenCalledOnce();
    await page.answerRead({ ...STORED, other: "o1" });
    expect(page.state()).toEqual({ ...STORED, other: "o1" });
    expect(page.setError.mock.calls).toEqual([["Part not found"]]);
    expect(box.shown()).toBe(tooLong);
    expect(box.sentence()).toBe(sentence);
    expect(sibling.held()).toBeUndefined();
  });
});

describe("a held single-line box and Enter", () => {
  it.each(INPUTS)("$label: a refused Enter holds the text with the cursor still in the box; shortened and entered it is saved once, and the blur after it sends nothing more", async ({ key, tooLong, fits, sentence }) => {
    const page = partPage(); const box = page.box(key);
    box.focus(); box.type(tooLong); box.enter();
    expect(box.held()).toBe(tooLong);
    expect(box.sentence()).toBe(sentence);
    expect(page.state()).toEqual(STORED);
    nothingSent(page);
    page.setPart.mockClear();
    // Typing on writes the overlay; Enter over the same text changes nothing.
    box.type(`${tooLong}!`);
    expect(page.setPart).not.toHaveBeenCalled();
    box.enter();
    expect(box.held()).toBe(`${tooLong}!`);
    nothingSent(page);
    box.type(fits); box.enter();
    expect(box.held()).toBeUndefined();
    expect(page.save.mock.calls).toEqual([[{ [key]: fits }]]);
    await settled();
    page.patches()[0].resolve({ ok: true });
    await settled();
    box.blur();
    await settled();
    expect(page.save).toHaveBeenCalledOnce();
    expect(page.state()).toEqual({ ...STORED, [key]: fits });
  });

  it.each(INPUTS)("$label: typed back to the stored value and Enter pressed, it is released; leaving the box then sends nothing", async ({ key, tooLong }) => {
    const page = partPage(); const box = page.box(key);
    box.focus(); box.type(tooLong); box.blur();
    box.focus(); box.type(STORED[key]); box.enter();
    expect(box.held()).toBeUndefined();
    box.blur();
    await settled();
    nothingSent(page);
    expect(page.state()).toEqual(STORED);
  });

  it("a payload that lands under a text a refused Enter held still lands whole", async () => {
    const page = partPage(); const number = page.box("partNumber");
    number.focus(); number.type(x(61)); number.enter();
    const reading = page.load();
    await settled();
    await page.answerRead({ ...STORED, partNumber: "777", other: "o1" });
    await reading;
    expect(page.state()).toEqual({ ...STORED, partNumber: "777", other: "o1" });
    expect(number.shown()).toBe(x(61));
  });

  it("Description is a textarea and takes no Enter commit: Enter is a new line", () => {
    const tag = boxTag("description");
    expect(tag.name).toBe("textarea");
    expect(tag.attr("onKeyDown")).toBeUndefined();
  });
});

describe("the page's own check answers ahead of the hold (ruling 17, PR 6: row T-110)", () => {
  const SENTENCE = "Part number is required.";

  it("Part number left blank is refused in the page's banner as before, sends nothing, and is put back, not held", async () => {
    for (const typed of ["", "   "]) {
      const page = partPage(); const box = page.box("partNumber");
      box.focus(); box.type(typed); box.blur();
      await settled();
      expect(page.setError.mock.calls).toEqual([[SENTENCE]]);
      expect(page.commitPartNumber).toHaveBeenCalledOnce();
      expect(page.save).not.toHaveBeenCalled();
      expect(page.api).not.toHaveBeenCalled();
      expect(box.held()).toBeUndefined();
      expect(box.sentence()).toBeNull();
      expect(box.shown()).toBe(STORED.partNumber);
      expect(page.state()).toEqual(STORED);
    }
  });

  it("Part number held, then emptied: the held text goes, the blank is refused in the page's sentence, and the box shows the stored value", async () => {
    const page = partPage(); const box = page.box("partNumber");
    box.focus(); box.type(x(61)); box.blur();
    expect(box.held()).toBe(x(61));
    box.focus(); box.type("  "); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    expect(page.setError.mock.calls).toEqual([[SENTENCE]]);
    expect(page.save).not.toHaveBeenCalled();
    expect(page.api).not.toHaveBeenCalled();
    expect(box.shown()).toBe(STORED.partNumber);
    expect(page.state()).toEqual(STORED);
  });

  it("a blank Enter is refused as the blur is, and leaving the box after it sends and says nothing more", async () => {
    const page = partPage(); const box = page.box("partNumber");
    box.focus(); box.type(""); box.enter();
    expect(page.setError.mock.calls).toEqual([[SENTENCE]]);
    expect(box.shown()).toBe(STORED.partNumber);
    box.blur();
    await settled();
    expect(page.setError.mock.calls).toEqual([[SENTENCE]]);
    expect(page.save).not.toHaveBeenCalled();
  });

  it("the other three take a blank: it fits, and is saved as a blank always was", async () => {
    for (const key of ["name", "description", "processName"] as const) {
      const page = partPage(); const box = page.box(key);
      box.focus(); box.type(""); box.blur();
      await settled();
      expect(box.held()).toBeUndefined();
      expect(page.commitPartNumber).not.toHaveBeenCalled();
      expect(page.save.mock.calls).toEqual([[{ [key]: "" }]]);
    }
  });
});

describe("every other refusal of these boxes is the page's save's, as before", () => {
  it.each(BOXES)("$label: a text that fits and the server refuses is sent, rolled back by the save's own read, and said in the banner; nothing is held", async ({ key, fits }) => {
    const page = partPage(); const box = page.box(key);
    box.focus(); box.type(fits); box.blur();
    await settled();
    expect(sent(page)).toEqual([patch({ [key]: fits })]);
    page.patches()[0].reject(new ApiError("A part with that part number already exists for this customer", 400));
    await settled();
    expect(page.rollbackLoad).toHaveBeenCalledOnce();
    await page.answerRead(STORED);
    expect(page.setError.mock.calls).toEqual([["A part with that part number already exists for this customer"]]);
    expect(box.held()).toBeUndefined();
    expect(page.store.get().size).toBe(0);
    expect(page.state()).toEqual(STORED);
    expect(box.shown()).toBe(STORED[key]);
    expect(page.savedMarks.mark).not.toHaveBeenCalled();
  });

  it.each(BOXES)("$label: a box the operator did not change sends nothing and is never held, whatever it stores", async ({ key, tooLong }) => {
    // A stored value past the limit (older data) is never refused: the box was not touched.
    const page = partPage({ ...STORED, [key]: tooLong }); const box = page.box(key);
    box.focus(); box.blur();
    await settled();
    expect(box.held()).toBeUndefined();
    nothingSent(page);
  });
});

describe("a box that is not held is the guard's, as before the hold", () => {
  it.each(BOXES)("$label: typing while a reload lands keeps the keystrokes, since the box still registers its key with the guard, and the blur saves them once", async ({ key, fits }) => {
    const page = partPage(); const box = page.box(key);
    box.focus(); box.type(fits);
    const reading = page.load();
    await settled();
    await page.answerRead({ ...STORED, other: "o1" });
    await reading;
    expect(page.state()).toEqual({ ...STORED, [key]: fits, other: "o1" });
    box.blur();
    await settled();
    expect(page.save.mock.calls).toEqual([[{ [key]: fits }]]);
    expect(box.held()).toBeUndefined();
  });

  it.each(BOXES)("$label: after Restore with the cursor still in the box, typing goes to the part again and a reload beside it keeps the keystrokes", async ({ key, tooLong, fits }) => {
    const page = partPage(); const box = page.box(key);
    box.focus(); box.type(tooLong); box.blur();
    box.focus();
    box.restore();
    box.type(fits);
    expect(page.state()?.[key]).toBe(fits);
    const reading = page.load();
    await settled();
    await page.answerRead({ ...STORED, other: "o1" });
    await reading;
    expect(page.state()).toEqual({ ...STORED, [key]: fits, other: "o1" });
    box.blur();
    await settled();
    expect(page.save.mock.calls).toEqual([[{ [key]: fits }]]);
  });
});

describe("what else on the page reads these fields while a box is held", () => {
  it("the part the page holds, which the title and the delete question read, shows the stored number and name", () => {
    const page = partPage();
    for (const key of ["partNumber", "name"] as const) { const box = page.box(key); box.focus(); box.type(x(201)); box.blur(); }
    expect(page.state()).toEqual(STORED);
    const header = jsxTags(PAGE_FILE).filter((tag) => tag.name === "PageHeader");
    expect(header.map((tag) => tag.attr("title"))).toEqual(["partTitle(part)"]);
    // Nothing but the four boxes and the three Saved marks reads the shown text: the name is
    // written where it is declared and seven times more.
    expect(mentions(SECTION_FILE, "boxShows")).toBe(8);
  });

  it.each(INPUTS)("$label: its Saved mark is drawn through savedUnlessHeld, over the text the box shows", ({ key, label }) => {
    const marks = jsxTags(SECTION_FILE).filter((tag) => tag.name === "SavedMark" && tag.attr("show")?.includes(`boxShows("${key}")`));
    expect(marks.map((tag) => tag.attr("show"))).toEqual([`savedUnlessHeld(holds.held, "${key}", savedMarks.shows("${key}", boxShows("${key}")))`]);
    // The mark's own name is as it was before the hold.
    expect(marks[0].attr("label")).toBe(label);
  });

  it("no box reads Saved and Not saved together: a held box reads no Saved, over a value saved earlier in the visit or typed back to it", async () => {
    const page = partPage(); const name = page.box("name");
    name.focus(); name.type("Hub"); name.blur();
    await settled();
    page.patches()[0].resolve({ ok: true });
    await settled();
    const [mark] = jsxTags(SECTION_FILE).filter((tag) => tag.name === "SavedMark" && tag.attr("show")?.includes('"name"'));
    const shows = () => {
      const held = page.store.get(); const part = page.state()!;
      const boxShows = (key: PartIdentityText) => shownText(held, key, part[key]);
      return run<boolean>(mark.attr("show")!, { savedMarks: page.savedMarks, boxShows, savedUnlessHeld, holds: { held } });
    };
    expect(shows()).toBe(true);
    // Held over that saved value: the part still holds it, the box shows the long text. No Saved.
    name.focus(); name.type(x(201)); name.blur();
    expect(page.state()?.name).toBe("Hub");
    expect(shows()).toBe(false);
    // Still held, and typed to the text the section's record of landed saves would call Saved.
    name.focus(); name.type("Hub");
    expect(page.savedMarks.shows("name", name.shown())).toBe(true);
    expect(shows()).toBe(false);
    // Released by the blur (the text is the stored value): not held, and Saved again.
    name.blur();
    expect(shows()).toBe(true);
    name.focus(); name.type(x(201)); name.blur();
    expect(shows()).toBe(false);
    name.restore();
    expect(shows()).toBe(true);
  });
});

describe("the four boxes in the section's source", () => {
  it.each(BOXES)("$label: shows the held text over the part, types through the hold first, and commits by its key on blur (and on Enter, a single-line box)", ({ key }) => {
    const tag = boxTag(key);
    expect(tag.attr("value")).toBe(`boxShows("${key}")`);
    expect(oneLine(tag.attr("onChange"))).toBe(
      `(e) => { if (!typeHeld(holds.store, "${key}", e.target.value)) patchDraft({ ${key}: e.target.value }); }`);
    expect(tag.attr("onBlur")).toBe(`(e) => onBlurHeld(e, "${key}")`);
    expect(tag.attr("onKeyDown")).toBe(tag.name === "textarea" ? undefined : `(e) => onEnterHeld(e, "${key}")`);
    expect(tag.name).toBe(key === "description" ? "textarea" : "input");
    expect(tag.attr("readOnly")).toBe("!canEdit.allowed");
    // aria-invalid and aria-describedby, while held, through the one helper.
    expect(tag.text).toContain(`{...heldBoxAttributes(holds.held, "${key}")}`);
  });

  it("the section draws one HeldLine, by the box's key: registered under the box's own label, which is its accessible name too", () => {
    const tag = heldLineTag();
    expect(oneLine(tag.text)).toBe(
      "<HeldLine id={heldSentenceId(key)} label={PART_IDENTITY_TEXTS[key].label} "
      + "sentence={heldSentence(holds.held, key, PART_IDENTITY_TEXTS[key])} onRestore={() => restoreHeld(holds.store, key)} />");
    const source = parse(SECTION);
    const declared = all(source, ts.isVariableDeclaration).filter((d) => ts.isIdentifier(d.name) && d.name.text === "heldLine");
    expect(declared).toHaveLength(1);
    expect(oneLine(declared[0].initializer!.getText(source))).toMatch(/^\(key: PartIdentityText\) => \(\s*<HeldLine /);
  });

  it.each(BOXES)("$label: its mark, Restore and sentence are drawn after its <label>, never inside it", ({ key }) => {
    const source = parse(SECTION);
    const calls = all(source, ts.isCallExpression).filter((call) => call.expression.getText(source) === "heldLine" && call.arguments[0]?.getText(source) === `"${key}"`);
    expect(calls, `heldLine("${key}")`).toHaveLength(1);
    // `{heldLine(key)}` is a child of a <div>, and the element before it is the <label> that holds
    // the box: a Restore button inside that label would join the box's accessible name.
    const expression = calls[0].parent;
    expect(ts.isJsxExpression(expression)).toBe(true);
    const parent = expression.parent;
    expect(ts.isJsxElement(parent) && parent.openingElement.tagName.getText(source)).toBe("div");
    const children = (parent as ts.JsxElement).children.filter((child) => !ts.isJsxText(child));
    expect(children).toHaveLength(2);
    expect(ts.isJsxElement(children[0]) && children[0].openingElement.tagName.getText(source)).toBe("label");
    expect(children[0].getText(source)).toContain(`noteHeld("${key}")`);
    expect(children[0].getText(source)).not.toContain("heldLine");
    expect(children[1]).toBe(expression);
  });

  it.each(BOXES)("$label registers as $label, which is its accessible name, and its sentence is its box's", ({ key, label, sentence, tooLong }) => {
    const page = partPage(); const box = page.box(key);
    expect(box.sentence()).toBeNull();
    expect(box.registersAs()).toBe(label);
    box.focus(); box.type(tooLong); box.blur();
    expect(box.sentence()).toBe(sentence);
    // The sentence is the registered name and the limit: "its sentence's subject".
    expect(sentence.startsWith(`${label} must be at most `)).toBe(true);
    // The HeldLine is handed no other name, so the mark and Restore are named for the label, and
    // the label is the box's accessible name: an input's aria-label, the words of Description's label.
    expect(heldLineTag().attr("boxName")).toBeUndefined();
    const tag = boxTag(key);
    if (tag.name === "input") expect(tag.attr("aria-label")).toBe(label);
    else {
      expect(tag.attr("aria-label")).toBeUndefined();
      expect(readFileSync(join(SRC, SECTION), "utf8")).toMatch(/<label className="block text-sm">\s*Description\s*<textarea /);
    }
  });

  it("the section states no limit and no sentence of its own: each comes from the box whose limit the server's schema reads", () => {
    const text = readFileSync(join(SRC, SECTION), "utf8");
    expect(text).not.toMatch(/must be at most/);
    expect(text).toContain("box: (key) => PART_IDENTITY_TEXTS[key],");
    expect(PART_IDENTITY_TEXTS).toEqual({
      partNumber: { label: "Part number", max: 60, trim: true },
      name: { label: "Name", max: 200, trim: true },
      description: { label: "Description", max: 4000 },
      processName: { label: "Process name", max: 200, trim: true },
    });
    // The page's Name and Process name boxes are the schema's boxes, measured as the page sends
    // them: the schema's own are measured as typed (the Parts paste reads those).
    expect(PART_IDENTITY_TEXTS.partNumber).toBe(PART_NUMBER);
    expect(PART_IDENTITY_TEXTS.description).toBe(PART_DESCRIPTION);
    expect(PART_NAME).toEqual({ label: "Name", max: 200 });
    expect(PART_PROCESS_NAME).toEqual({ label: "Process name", max: 200 });
    const leaf = readFileSync(join(SRC, "lib/part-boxes.ts"), "utf8");
    expect(leaf).toContain("export const PART_PAGE_NAME: TextBox = { ...PART_NAME, trim: true };");
    expect(leaf).toContain("export const PART_PAGE_PROCESS_NAME: TextBox = { ...PART_PROCESS_NAME, trim: true };");
  });

  it("the hold is handed the section's own commits and its blank check, and Part number's commit is commitPartNumber", async () => {
    const source = parse(SECTION);
    const hold = all(source, ts.isVariableDeclaration).filter((d) => ts.isIdentifier(d.name) && d.name.text === "identityHold");
    expect(hold).toHaveLength(1);
    const text = oneLine(hold[0].initializer!.getText(source))!;
    expect(text).toContain("guard: editGuard,");
    expect(text).toContain("putBack: (key, stored) => patchDraft({ [key]: stored }),");
    expect(text).toContain("save: commitIdentityText,");
    expect(text).toContain('pageRefuses: (key, text) => key === "partNumber" && blankPartNumberRefusal(text) !== null,');
    // A part number that fits goes through commitPartNumber, the other three straight to save().
    const page = partPage();
    const number = page.box("partNumber");
    number.focus(); number.type("98765"); number.blur();
    await settled();
    expect(page.commitPartNumber.mock.calls).toEqual([["98765", "12345"]]);
    expect(page.save.mock.calls).toEqual([[{ partNumber: "98765" }]]);
    const name = page.box("name");
    name.focus(); name.type("Hub"); name.blur();
    expect(page.commitPartNumber).toHaveBeenCalledOnce();
  });
});

describe("a held box is unsaved work: the leave prompt's label and the tab badge", () => {
  /** The registration, applied by hand. Nothing in node runs a component's effects, so the one
   *  line of `useUnsavedSection`'s effect (mark while dirty, else clear) is retyped here and fed
   *  what the SECTION hands each box's HeldLine in this render: the name to register under, and
   *  whether it is held (a HeldLine is held exactly while it has a sentence, which is what
   *  `HeldMark` is handed: tests/held-mark.test.tsx). */
  const applyRegistrations = (page: Page) => {
    for (const { key } of BOXES) {
      const box = page.box(key);
      if (box.sentence() !== null) markUnsaved(`held-test-${key}`, box.registersAs());
      else clearUnsaved(`held-test-${key}`);
    }
  };
  afterEach(() => { for (const { key } of BOXES) clearUnsaved(`held-test-${key}`); });

  it.each(BOXES)("$label held, through the section's handlers, with its registration applied by hand: it is listed as $label, Identity & defaults badges, and both clear once restored", ({ key, label, tooLong }) => {
    const page = partPage(); const box = page.box(key);
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    expect(tabsWithUnsaved(partTabs(), unsavedLabels())).toEqual(new Set());

    box.focus(); box.type(tooLong); box.blur();
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([label]);
    expect(tabsWithUnsaved(partTabs(), unsavedLabels())).toEqual(new Set(["identity"]));

    // Typing in the held box, and a text that would fit, change nothing until the commit.
    box.focus(); box.type("ok");
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([label]);

    box.restore();
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    expect(tabsWithUnsaved(partTabs(), unsavedLabels())).toEqual(new Set());
  });

  it("typing, and a save in flight, register nothing: only a held box does (registrations applied by hand)", async () => {
    const page = partPage(); const name = page.box("name");
    name.focus(); name.type("Hub");
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
    name.blur();
    await settled();
    expect(page.patches()).toHaveLength(1);
    applyRegistrations(page);
    expect(unsavedLabels()).toEqual([]);
  });

  it("the tab leaf lists each box's registered name on the tab the page draws the section on, and nothing else of Identity's", () => {
    const source = readFileSync(join(SRC, PAGE), "utf8");
    const identity = source.slice(source.indexOf("identity: ("), source.indexOf("process: ("));
    expect(identity).toContain("<IdentitySection ");
    expect(jsxTags(SECTION_FILE).filter((tag) => tag.attr("onFocus")?.startsWith("noteHeld(")).map((tag) => tag.attr("onFocus"))).toEqual([
      'noteHeld("partNumber")', 'noteHeld("name")', 'noteHeld("description")', 'noteHeld("processName")',
    ]);
    const tabs = partTabs();
    expect(tabs.find((t) => t.key === "identity")?.sections).toEqual(BOXES.map((b) => b.label));
    // The labels the leaf types are the ones the boxes word their sentences with.
    expect(BOXES.map((b) => PART_IDENTITY_TEXTS[b.key].label)).toEqual(BOXES.map((b) => b.label));
  });

  it("the page builds the one overlay above its early return and hands it to the section; neither reads the unsaved registry", () => {
    const source = readFileSync(join(SRC, PAGE), "utf8");
    expect(source.indexOf("const holds = useHeldTexts();")).toBeGreaterThan(0);
    expect(source.indexOf("const holds = useHeldTexts();")).toBeLessThan(source.indexOf("if (!part) return"));
    expect(jsxTags(PAGE_FILE).filter((tag) => tag.name === "IdentitySection").map((tag) => tag.attr("holds"))).toEqual(["holds"]);
    expect(jsxTags(PAGE_FILE).filter((tag) => tag.name === "RecordTabs").map((tag) => tag.attr("tabs"))).toEqual(["partTabs()"]);
    // Nothing on the page or in this section archives paper or replaces rows over a held box:
    // each reads the unsaved registry nowhere, so no control takes a title from it. Parsed: a
    // comment is not a use.
    for (const file of [PAGE_FILE, SECTION_FILE]) {
      for (const name of ["useUnsavedPresent", "unsavedPresentInScope", "unsavedPresentExcluding", "askDiscard", "confirmDiscard", "useUnsavedSection", "SaveButton", "anyHeld"]) {
        expect(`${file} ${name}: ${mentions(file, name)}`).toBe(`${file} ${name}: 0`);
      }
    }
  });
});
