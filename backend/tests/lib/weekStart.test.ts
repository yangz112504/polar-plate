import { describe, expect, it } from "vitest";
import { weekStart } from "../../src/lib/weekStart";

// Step 7: the stats week is the calendar week Monday-Sunday in Bowdoin's time zone (America/New_York).
// weekStart returns that week's Monday as 'YYYY-MM-DD'.
describe("weekStart (Monday of the New York calendar week)", () => {
  it.each([
    ["a Thursday gives that week's Monday", "2026-11-12T15:00:00Z", "2026-11-09"],
    ["midnight Monday (EST) is already the new week", "2026-11-09T05:00:00Z", "2026-11-09"],
    ["one minute before midnight Monday is still the old week", "2026-11-09T04:59:00Z", "2026-11-02"],
    ["11 pm Sunday ET is the old week even though UTC is already Monday", "2026-11-16T04:00:00Z", "2026-11-09"],
    ["a Sunday crossing a month boundary", "2026-03-01T17:00:00Z", "2026-02-23"],
    ["a Thursday crossing a year boundary", "2026-01-01T17:00:00Z", "2025-12-29"],
    ["spring forward Sunday evening (EDT)", "2026-03-09T00:00:00Z", "2026-03-02"],
    ["fall back Sunday 11:30 pm (EST)", "2026-11-02T04:30:00Z", "2026-10-26"],
  ])("%s", (_name, iso, expected) => {
    expect(weekStart(new Date(iso))).toBe(expected);
  });
});
