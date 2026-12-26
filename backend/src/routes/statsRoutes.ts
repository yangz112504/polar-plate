import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { HALLS } from "../menus/menuService";
import { getSchedule } from "../menus/schedule";
import { weekStart } from "../lib/weekStart";
import { toMealCsv } from "../stats/mealCsv";
import type { StatsRepository, WeekPick } from "../stats/statsRepository";

/** Highest/lowest average need this many ratings, so one vote can't decide them (SystemDesign.md #36). */
const MIN_VOTES = 3;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The export's `week`: a real date that is a Monday (`z.iso.date` already refuses days like Feb 30). */
const exportQuery = z.object({
  week: z.iso.date().refine((day) => new Date(`${day}T00:00:00Z`).getUTCDay() === 1),
});

/**
 * Lists the 7 days of a week, Monday first. Calendar math on UTC midnight, so daylight-saving changes
 * can't shift a day (same trick as `weekStart`).
 * @param monday The week's Monday, 'YYYY-MM-DD'.
 * @returns Seven 'YYYY-MM-DD' strings, Monday to Sunday.
 */
function weekDays(monday: string): string[] {
  const start = new Date(`${monday}T00:00:00Z`).getTime();
  return Array.from({ length: 7 }, (_, i) => new Date(start + i * DAY_MS).toISOString().slice(0, 10));
}

/**
 * Formats an average for the browser: 2 decimals as a string ("4.50"), or null when nobody rated.
 * Unlike the older rating routes (which send 0), null can't be mistaken for a real score.
 * @param average The raw average, or null.
 * @returns The formatted average, or null.
 */
function formatAverage(average: number | null): string | null {
  return average === null ? null : average.toFixed(2);
}

/**
 * Turns a weekly pick into what the browser sees: no meal id, average as a 2-decimal string.
 * @param pick The repository's pick, or null.
 * @returns `{ hall, meal, date, average, count, items }`, or null.
 */
function toPublicPick(pick: WeekPick | null) {
  return (
    pick && { hall: pick.hall, meal: pick.mealType, date: pick.date, average: formatAverage(pick.average), count: pick.count, items: pick.items }
  );
}

/**
 * Builds the stats routes used by the dashboard's "Campus stats" tab.
 * GET /api/stats/dashboard (logged in only) returns:
 * - `date`, `meals`: today's New York day and its meals (from the schedule);
 * - `today`: every hall × meal for today, Thorne first, in schedule order, with average and vote count;
 * - `weekStart` and `week`: this Monday, and the week's most rated meal and lowest/highest average,
 *   each with its saved menu (`items`, or null);
 * - `perDay`: this week's 7 days, Monday first, with each hall's ratings count (0 for days still ahead).
 *
 * GET /api/stats/export?week=<Monday> (logged in only) sends that week's meals as a CSV file, with comments but
 * no names. 400 when `week` isn't a Monday or hasn't started yet.
 * @param deps.stats Stats repository.
 * @param deps.requireAuth Middleware that rejects requests without a valid token.
 * @param deps.now Clock (injected so tests can fix the day).
 * @returns An Express router.
 */
export function createStatsRoutes(deps: { stats: StatsRepository; requireAuth: RequestHandler; now: () => Date }): Router {
  const router = Router();

  router.get("/api/stats/dashboard", deps.requireAuth, async (_req, res) => {
    const now = deps.now();
    const { date, meals } = getSchedule(now);
    const monday = weekStart(now);
    const days = weekDays(monday);
    // The queries are independent, so run them at the same time.
    const [stored, week, counted] = await Promise.all([
      deps.stats.dayAverages(date),
      deps.stats.weekSummary(monday, date, MIN_VOTES),
      deps.stats.ratingsPerDay(monday, days[6]),
    ]);

    // Start from the schedule, not the stored rows, so a meal nobody rated (or that was never stored)
    // still gets a cell; the stored numbers are filled in where they exist.
    const today = HALLS.flatMap((hall) =>
      meals.map((meal) => {
        const found = stored.find((s) => s.hall === hall && s.mealType === meal);
        return { hall, meal, average: formatAverage(found?.average ?? null), count: found?.count ?? 0 };
      }),
    );

    // Same idea for the chart: every day and hall gets a bar, 0 where nobody rated.
    const perDay = days.map((day) => ({
      date: day,
      counts: HALLS.map((hall) => ({ hall, count: counted.find((c) => c.date === day && c.hall === hall)?.count ?? 0 })),
    }));

    res.json({
      date,
      weekStart: monday,
      meals,
      today,
      week: { mostRated: toPublicPick(week.mostRated), lowest: toPublicPick(week.lowest), highest: toPublicPick(week.highest) },
      perDay,
    });
  });

  router.get("/api/stats/export", deps.requireAuth, async (req, res) => {
    const query = exportQuery.safeParse(req.query);
    // 'YYYY-MM-DD' text sorts in date order, so > means "later".
    if (!query.success || query.data.week > weekStart(deps.now())) {
      res.status(400).json({ message: "Pick a week that has started, by its Monday" });
      return;
    }
    const { week } = query.data;
    const rows = await deps.stats.mealReport(week, weekDays(week)[6]);
    res.type("text/csv").attachment(`polar-plate-meals-${week}.csv`).send(toMealCsv(rows));
  });

  return router;
}
