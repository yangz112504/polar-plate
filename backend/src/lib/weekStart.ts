import { dayKey } from "./dayKey";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Returns the Monday that starts the calendar week (Monday-Sunday) containing `now` in Bowdoin's
 * time zone, as 'YYYY-MM-DD'. Used as the first day of the "this week" dashboard stats.
 *
 * The time zone is handled once, by `dayKey` (New York calendar day). After that the date is
 * treated as a plain calendar date at UTC midnight, where every day is exactly 24 hours, so
 * stepping back a few days can't be thrown off by daylight-saving changes.
 * @param now The instant to evaluate (defaults to the current time).
 * @returns The week's Monday, e.g. '2026-11-09' for any instant in Mon 9 - Sun 15 Nov 2026 (New York).
 */
export function weekStart(now: Date = new Date()): string {
  const day = new Date(`${dayKey(now)}T00:00:00Z`);
  // getUTCDay: Sunday = 0 ... Saturday = 6. Days since Monday: Monday 0 ... Sunday 6.
  const sinceMonday = (day.getUTCDay() + 6) % 7;
  return new Date(day.getTime() - sinceMonday * DAY_MS).toISOString().slice(0, 10);
}
