import { sql } from "drizzle-orm";
import type { Db } from "../db/client";
import type { MenuCategory } from "../db/schema";

/** One meal picked for a weekly stat (most rated, lowest or highest average). */
export type WeekPick = {
  mealId: string;
  hall: string;
  mealType: string;
  /** The meal's day, 'YYYY-MM-DD'. */
  date: string;
  average: number;
  count: number;
  /** The meal's saved menu, or null when none was saved (the receipt then says so). */
  items: MenuCategory[] | null;
};

/** The three weekly stats; each is null when no meal qualifies. */
export type WeekSummary = { mostRated: WeekPick | null; lowest: WeekPick | null; highest: WeekPick | null };

/** Average and vote count of one stored meal on a given day. */
export type DayAverage = { hall: string; mealType: string; average: number | null; count: number };

/** How many ratings one hall's meals got on one day. */
export type DayCount = { date: string; hall: string; count: number };

/** Row shape of the weekly query: which stat it answers, plus the meal's numbers as Postgres sends them. */
type WeekRow = {
  kind: keyof WeekSummary;
  meal_id: string;
  hall: string;
  meal_type: string;
  date: string;
  // avg() of a numeric column comes back as a string (exact decimal); converted with Number().
  average: string;
  count: number;
  items: MenuCategory[] | null;
};

/**
 * Builds the stats data-access object: everyone's ratings boiled down for the dashboard.
 * Computed on every call with aggregate SQL, no cache (SystemDesign.md #36).
 * @param db Drizzle handle (injected).
 */
export function createStatsRepository(db: Db) {
  return {
    /**
     * Picks the week's most rated meal and its lowest and highest average, across both halls.
     * Runs ONE statement: a CTE (`per_meal`) averages and counts each rated meal in the range once,
     * then three small queries each take the top row in their own order.
     * Ties: most rated → higher average, then newer day; lowest/highest → more votes, then newer day.
     * Hall and meal name are a last tie-breaker only so the answer never flips between calls.
     * @param from First day of the range, 'YYYY-MM-DD' (inclusive), e.g. the week's Monday.
     * @param to Last day of the range, 'YYYY-MM-DD' (inclusive).
     * @param minVotes Fewest ratings a meal needs to count for lowest/highest (most rated needs 1).
     * @returns Each stat's meal, or null when no meal qualifies.
     */
    async weekSummary(from: string, to: string, minVotes: number): Promise<WeekSummary> {
      // 'YYYY-MM-DD' text sorts in date order, so `date DESC` means "newer day first".
      const rows = await db.execute<WeekRow>(sql`
        WITH per_meal AS (
          -- m.items is allowed next to GROUP BY m.id because id is the primary key (one menu per meal).
          SELECT m.id AS meal_id, m.hall, m.meal_type, m.service_date::text AS date, m.items,
                 avg(r.score) AS average, count(*)::int AS count
          FROM ratings r
          JOIN meals m ON m.id = r.meal_id
          WHERE m.service_date BETWEEN ${from}::date AND ${to}::date
          GROUP BY m.id
        )
        SELECT 'mostRated' AS kind, * FROM (
          SELECT * FROM per_meal ORDER BY count DESC, average DESC, date DESC, hall, meal_type LIMIT 1
        ) most
        UNION ALL
        SELECT 'lowest' AS kind, * FROM (
          SELECT * FROM per_meal WHERE count >= ${minVotes}
          ORDER BY average ASC, count DESC, date DESC, hall, meal_type LIMIT 1
        ) low
        UNION ALL
        SELECT 'highest' AS kind, * FROM (
          SELECT * FROM per_meal WHERE count >= ${minVotes}
          ORDER BY average DESC, count DESC, date DESC, hall, meal_type LIMIT 1
        ) high
      `);
      const summary: WeekSummary = { mostRated: null, lowest: null, highest: null };
      for (const r of rows) {
        summary[r.kind] = { mealId: r.meal_id, hall: r.hall, mealType: r.meal_type, date: r.date, average: Number(r.average), count: r.count, items: r.items };
      }
      return summary;
    },

    /**
     * Counts ratings per day and hall over a range, for the "Ratings per day" chart. A rating counts on
     * the day its meal was served (not the day it was given), like the weekly picks.
     * @param from First day, 'YYYY-MM-DD' (inclusive).
     * @param to Last day, 'YYYY-MM-DD' (inclusive).
     * @returns One entry per day and hall that has ratings, in no particular order; days and halls with
     *   no ratings are missing (the route fills in the zeros).
     */
    async ratingsPerDay(from: string, to: string): Promise<DayCount[]> {
      return [...(await db.execute<DayCount>(sql`
        SELECT m.service_date::text AS date, m.hall, count(*)::int AS count
        FROM ratings r
        JOIN meals m ON m.id = r.meal_id
        WHERE m.service_date BETWEEN ${from}::date AND ${to}::date
        GROUP BY m.service_date, m.hall
      `))];
    },

    /**
     * Lists the average and vote count of every meal stored for one day (both halls).
     * A meal row with no ratings is included with average null and count 0; meals that were never
     * stored are simply missing (the route fills those in from the day's schedule).
     * @param day The day, 'YYYY-MM-DD'.
     * @returns One entry per stored meal that day, in no particular order.
     */
    async dayAverages(day: string): Promise<DayAverage[]> {
      // LEFT JOIN keeps meals nobody rated; count(r.id) counts only real ratings (0 for those).
      const rows = await db.execute<{ hall: string; meal_type: string; average: string | null; count: number }>(sql`
        SELECT m.hall, m.meal_type, avg(r.score) AS average, count(r.id)::int AS count
        FROM meals m
        LEFT JOIN ratings r ON r.meal_id = m.id
        WHERE m.service_date = ${day}::date
        GROUP BY m.id
      `);
      return rows.map((r) => ({
        hall: r.hall,
        mealType: r.meal_type,
        average: r.average === null ? null : Number(r.average),
        count: r.count,
      }));
    },
  };
}
export type StatsRepository = ReturnType<typeof createStatsRepository>;
