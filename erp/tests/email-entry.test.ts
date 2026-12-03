// Owner ruling 17 of the 2026-11-26 screen review, rows T-89 and T-90: a typed email is refused on
// the page in a sentence, and the page refuses exactly what the server's schema refuses, because
// both read the one field `emailBox` builds (src/lib/email-entry.ts). The texts and figures below
// are spelled out, never read from the leaf.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { emailBox, emailRefusal, emailSentence } from "@/lib/email-entry";

const BOX = emailBox("Email", 200);
const SHAPE = "Email must be an email address, such as name@example.com.";
const LONG = "Email must be at most 200 characters.";
/** An address of exactly `n` characters. */
const address = (n: number) => `${"a".repeat(n - 5)}@b.co`;

describe("emailBox", () => {
  it("states the label and the limit, and nothing trims", () => {
    expect(BOX.label).toBe("Email");
    expect(BOX.max).toBe(200);
    expect(BOX.trim).toBeUndefined();
  });
  it("its field is the schema's own rule: blank, or an address of at most the limit", () => {
    // The rule the contact schema always stated, written out again here: the field must answer as
    // this one does for every text below.
    const stated = z.union([z.literal(""), z.string().email().max(200)]);
    for (const text of CORPUS) expect(BOX.field.safeParse(text).success, JSON.stringify(text)).toBe(stated.safeParse(text).success);
  });
});

const CORPUS = [
  "", " ", "   ", "a@b.co", " a@b.co", "a@b.co ", "a@b", "nope", "a@@b.co", "a b@c.co", "ä@b.co", "a@b.c", "name@example.com",
  "first.last+tag@sub.example.org", ".a@b.co", "a..b@c.co", address(200), address(201), "x".repeat(200), "x".repeat(250),
];

describe("emailRefusal", () => {
  it.each([
    ["", null],
    ["name@example.com", null],
    ["first.last+tag@sub.example.org", null],
    [address(200), null],
    [" ", SHAPE],
    ["nope", SHAPE],
    ["a@b", SHAPE],
    // Nothing is trimmed, as the schema trims nothing: a space either side is not an address.
    [" a@b.co", SHAPE],
    ["a@b.co ", SHAPE],
    [address(201), LONG],
    // Too long and not an address: the shape is the first thing the schema says of it.
    ["x".repeat(250), SHAPE],
  ])("%j", (text, sentence) => {
    expect(emailRefusal(text, BOX)).toBe(sentence);
  });

  it("refuses exactly what the field refuses, and nothing else", () => {
    for (const text of CORPUS) {
      expect(emailRefusal(text, BOX) === null, JSON.stringify(text)).toBe(BOX.field.safeParse(text).success);
    }
  });

  it("a row's place leads, as the text rule's does", () => {
    expect(emailRefusal("nope", BOX, "Pat Lee")).toBe(`Pat Lee: ${SHAPE}`);
    expect(emailRefusal(address(201), BOX, "Pat Lee")).toBe(`Pat Lee: ${LONG}`);
  });

  it("the sentence is built from the label", () => {
    expect(emailSentence("Email")).toBe(SHAPE);
    expect(emailRefusal("nope", emailBox("Reply-to", 80))).toBe("Reply-to must be an email address, such as name@example.com.");
    expect(emailRefusal(`${"a".repeat(76)}@b.co`, emailBox("Reply-to", 80))).toBe("Reply-to must be at most 80 characters.");
  });
});
