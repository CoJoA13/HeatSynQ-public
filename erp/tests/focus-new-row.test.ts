// The cursor after an add (ruling 3, part B): src/lib/focus-new-row.ts.
import { describe, expect, it } from "vitest";
import { FIRST_BOX, firstBoxOf, newRowKey, rowFirstSelector } from "@/lib/focus-new-row";

describe("newRowKey", () => {
  it("names the one key the list did not hold before", () => {
    expect(newRowKey(["a", "b"], ["a", "c", "b"])).toBe("c");
  });
  it("names none when nothing was added", () => {
    expect(newRowKey(["a", "b"], ["b", "a"])).toBeNull();
  });
  it("names none when two rows arrived at once, rather than guess", () => {
    expect(newRowKey(["a"], ["a", "b", "c"])).toBeNull();
  });
});

describe("rowFirstSelector", () => {
  it("marks a row's first box by its key", () => {
    expect(rowFirstSelector("r1")).toBe('[data-row-first="r1"]');
  });
  it("escapes a quote or a backslash in the key", () => {
    expect(rowFirstSelector('a"b\\c')).toBe('[data-row-first="a\\"b\\\\c"]');
  });
});

describe("firstBoxOf", () => {
  it("asks the row for its first box, never a button", () => {
    const asked: string[] = []; const box = { id: "qty" };
    const row = { querySelector(selector: string) { asked.push(selector); return box; } };
    expect(firstBoxOf(row)).toBe(box);
    expect(asked).toEqual([FIRST_BOX]);
    expect(FIRST_BOX).not.toContain("button");
  });
  it("answers null for a row that is not drawn or holds no box", () => {
    expect(firstBoxOf(null)).toBeNull();
    expect(firstBoxOf({ querySelector: () => null })).toBeNull();
  });
});
