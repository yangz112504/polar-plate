import { describe, expect, it } from "vitest";
import { relativeTime } from "@/lib/relativeTime";

const NOW = new Date("2026-11-12T15:00:00Z");
/** ISO time `seconds` before NOW. */
const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1000).toISOString();

describe("relativeTime", () => {
  it.each([
    [0, "just now"],
    [59, "just now"],
    [60, "1 min ago"],
    [5 * 60 + 30, "5 min ago"],
    [59 * 60, "59 min ago"],
    [60 * 60, "1 hr ago"],
    [3 * 3600 + 1800, "3 hr ago"],
    [24 * 3600, "1 day ago"],
    [3 * 24 * 3600, "3 days ago"],
  ])("%i seconds ago reads %s", (seconds, expected) => {
    expect(relativeTime(ago(seconds), NOW)).toBe(expected);
  });

  it("says 'just now' for a time slightly in the future (client clock behind the server's)", () => {
    expect(relativeTime(new Date(NOW.getTime() + 30_000).toISOString(), NOW)).toBe("just now");
  });

  it("returns an empty string for an unreadable date instead of 'NaN min ago'", () => {
    expect(relativeTime("not a date", NOW)).toBe("");
  });
});
