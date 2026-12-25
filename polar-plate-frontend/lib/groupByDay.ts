import type { HistoryEntry } from "@/lib/parseHistory";

/** The ratings of one meal day. */
export type DayGroup = { day: string; entries: HistoryEntry[] };

/**
 * Groups ratings by the day the meal was served. Days, and the meals within them, keep the order they
 * arrive in, so this only makes sense for ratings sorted by date.
 * @param entries Ratings, sorted by date (either way).
 * @returns One group per day, `day` as 'YYYY-MM-DD'.
 */
export function groupByDay(entries: HistoryEntry[]): DayGroup[] {
  const groups = new Map<string, HistoryEntry[]>(); // a Map remembers the order keys were added
  for (const entry of entries) {
    const group = groups.get(entry.serviceDate);
    if (group) group.push(entry);
    else groups.set(entry.serviceDate, [entry]);
  }
  return [...groups].map(([day, dayEntries]) => ({ day, entries: dayEntries }));
}
