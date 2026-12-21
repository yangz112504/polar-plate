import { describe, expect, it } from "vitest";
import { parseStreak } from "@/lib/parseStreak";

// Step 8: shape check for GET /api/users/me/streak before the streak bear shows it.
describe("parseStreak", () => {
  it("returns a well-formed response as it is", () => {
    expect(parseStreak({ current: 3, longest: 9, ratedToday: true })).toEqual({ current: 3, longest: 9, ratedToday: true });
    expect(parseStreak({ current: 0, longest: 0, ratedToday: false })).toEqual({ current: 0, longest: 0, ratedToday: false });
  });

  it("drops extra fields", () => {
    expect(parseStreak({ current: 1, longest: 1, ratedToday: true, userId: "x" })).toEqual({ current: 1, longest: 1, ratedToday: true });
  });

  it.each([
    ["null", null],
    ["a string", "3"],
    ["a missing field", { current: 1, longest: 1 }],
    ["a negative count", { current: -1, longest: 1, ratedToday: false }],
    ["a fractional count", { current: 1.5, longest: 2, ratedToday: true }],
    ["a count sent as text", { current: "2", longest: 2, ratedToday: true }],
    ["ratedToday not a boolean", { current: 1, longest: 1, ratedToday: "yes" }],
    ["longest below current", { current: 4, longest: 2, ratedToday: true }],
  ])("returns null for %s", (_label, data) => {
    expect(parseStreak(data)).toBeNull();
  });
});
