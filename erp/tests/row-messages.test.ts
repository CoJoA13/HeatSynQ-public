import { describe, expect, it } from "vitest";
import { NO_ROW_MESSAGES, rowMessageText, startingRowAction, unlistedRowMessages, withRowMessage } from "@/lib/row-messages";

// The row-keyed message slot the quotes list's follow-up dates and a receipt batch's Void payment
// share (ruling R1: a row's refusal shows beside its row). Two rows hold a refusal each, a row the
// table no longer lists keeps its message by name, and the next row action drops the unlisted ones.
const A = { label: "Quote Q-1", text: "This quote is closed" };
const B = { label: "Quote Q-2", text: "Follow-up date must be a date" };

describe("row messages", () => {
  it("holds one message per row, and two rows at once", () => {
    const one = withRowMessage(NO_ROW_MESSAGES, "a", A);
    const two = withRowMessage(one, "b", B);
    expect(rowMessageText(two, "a")).toBe(A.text);
    expect(rowMessageText(two, "b")).toBe(B.text);
    expect(rowMessageText(two, "c")).toBeNull();
    expect(one).toEqual({ a: A });
  });

  it("removes a row's message without touching another's", () => {
    const two = withRowMessage(withRowMessage(NO_ROW_MESSAGES, "a", A), "b", B);
    expect(withRowMessage(two, "a", null)).toEqual({ b: B });
  });

  it("answers the same object when nothing changes", () => {
    const one = withRowMessage(NO_ROW_MESSAGES, "a", A);
    expect(withRowMessage(one, "a", { ...A })).toBe(one);
    expect(withRowMessage(one, "b", null)).toBe(one);
    expect(startingRowAction(one, "b", ["a", "b"])).toBe(one);
  });

  it("names the messages whose rows are not listed, one line each, and none when all are listed", () => {
    const two = withRowMessage(withRowMessage(NO_ROW_MESSAGES, "a", A), "b", B);
    expect(unlistedRowMessages(two, ["a", "b"])).toBeNull();
    expect(unlistedRowMessages(two, ["b"])).toBe("Quote Q-1: This quote is closed");
    expect(unlistedRowMessages(two, [])).toBe("Quote Q-1: This quote is closed\nQuote Q-2: Follow-up date must be a date");
  });

  it("a row's action starts without its own message and without any unlisted one, keeping the other rows'", () => {
    const three = withRowMessage(withRowMessage(withRowMessage(NO_ROW_MESSAGES, "a", A), "b", B), "gone", A);
    expect(startingRowAction(three, "a", ["a", "b"])).toEqual({ b: B });
    expect(startingRowAction(three, "c", ["a", "b", "c"])).toEqual({ a: A, b: B });
  });
});
