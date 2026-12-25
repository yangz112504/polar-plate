import { describe, expect, it } from "vitest";
import { computeStreak } from "../../src/streaks/computeStreak";

// Step 8: the streak math, as a pure function. `days` are the user's rated days (YYYY-MM-DD,
// New York calendar days); `today` is the server's dayKey. No database, no clock.
const TODAY = "2026-11-12";

describe("computeStreak", () => {
  it("is 0/0 with no rated days", () => {
    expect(computeStreak([], TODAY)).toEqual({ current: 0, longest: 0, ratedToday: false });
  });

  it("counts today alone as a 1-day streak", () => {
    expect(computeStreak(["2026-11-12"], TODAY)).toEqual({ current: 1, longest: 1, ratedToday: true });
  });

  it("keeps a streak that ended yesterday alive (grace rule), but not rated today", () => {
    expect(computeStreak(["2026-11-11"], TODAY)).toEqual({ current: 1, longest: 1, ratedToday: false });
  });

  it("breaks the streak when the last rating was two days ago, but remembers the longest", () => {
    expect(computeStreak(["2026-11-10"], TODAY)).toEqual({ current: 0, longest: 1, ratedToday: false });
  });

  it("counts a run of consecutive days ending today", () => {
    expect(computeStreak(["2026-11-10", "2026-11-11", "2026-11-12"], TODAY)).toEqual({ current: 3, longest: 3, ratedToday: true });
  });

  it("counts a run ending yesterday under the grace rule", () => {
    expect(computeStreak(["2026-11-09", "2026-11-10", "2026-11-11"], TODAY)).toEqual({ current: 3, longest: 3, ratedToday: false });
  });

  it("restarts current after a gap while longest keeps the older, longer run", () => {
    const days = ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-11", "2026-11-12"];
    expect(computeStreak(days, TODAY)).toEqual({ current: 2, longest: 4, ratedToday: true });
  });

  it("does not care about order or duplicates", () => {
    const days = ["2026-11-12", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-10"];
    expect(computeStreak(days, TODAY)).toEqual({ current: 3, longest: 3, ratedToday: true });
  });

  it("ignores days after today (should never happen, but must not inflate the streak)", () => {
    expect(computeStreak(["2026-11-12", "2026-11-13"], TODAY)).toEqual({ current: 1, longest: 1, ratedToday: true });
  });

  it("crosses a month boundary", () => {
    expect(computeStreak(["2026-10-30", "2026-10-31", "2026-11-01"], "2026-11-01")).toEqual({ current: 3, longest: 3, ratedToday: true });
  });

  it("crosses a year boundary (Dec 31 -> Jan 1)", () => {
    expect(computeStreak(["2026-12-31", "2027-01-01"], "2027-01-01")).toEqual({ current: 2, longest: 2, ratedToday: true });
  });

  it("crosses a leap day", () => {
    expect(computeStreak(["2028-02-28", "2028-02-29", "2028-03-01"], "2028-03-01")).toEqual({ current: 3, longest: 3, ratedToday: true });
  });

  it("is not thrown off by daylight-saving changes (spring forward and fall back)", () => {
    // 2026-03-08 and 2026-11-01 are the US DST switch days; local days are 23 and 25 hours long.
    expect(computeStreak(["2026-03-07", "2026-03-08", "2026-03-09"], "2026-03-09").current).toBe(3);
    expect(computeStreak(["2026-10-31", "2026-11-01", "2026-11-02"], "2026-11-02").current).toBe(3);
  });
});
