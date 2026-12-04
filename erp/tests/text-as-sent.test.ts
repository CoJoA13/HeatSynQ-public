// `textAsSent` (src/server/text-as-sent.ts): a request body's field exactly as it was sent, for a
// duplicate lookup that must still find a name stored before its create path began to trim (owner
// ruling 3 of 2026-11-27). It answers a string or null and never throws, whatever the body is.
import { describe, expect, it } from "vitest";
import { textAsSent } from "@/server/text-as-sent";

describe("textAsSent", () => {
  it("answers the field as sent when it is text, outer spaces and all", () => {
    expect(textAsSent({ username: " bob " }, "username")).toBe(" bob ");
    expect(textAsSent({ name: "" }, "name")).toBe("");
    expect(textAsSent({ name: "Clerk", other: 1 }, "name")).toBe("Clerk");
  });
  it.each([
    [null], [undefined], [5], ["text"], [[]], [[" bob "]], [{}], [{ username: 5 }], [{ username: null }], [{ username: [" bob "] }],
    [{ username: { toString: () => "bob" } }],
  ])("answers null for %j", (body) => {
    expect(textAsSent(body, "username")).toBeNull();
  });
  it("reads only a key the body itself holds", () => {
    expect(textAsSent({}, "toString")).toBeNull();
    expect(textAsSent(Object.create({ username: "bob" }), "username")).toBeNull();
    expect(textAsSent([" bob "], "0")).toBeNull();
  });
});
