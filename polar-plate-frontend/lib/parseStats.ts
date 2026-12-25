import { z } from "zod";

const count = z.number().int().nonnegative();

/** One meal of today for one hall: average as a 2-decimal string ("4.50"), or null when nobody rated. */
const todaySchema = z.object({ hall: z.string(), meal: z.string(), average: z.string().nullable(), count });

/** A meal's saved menu, or null when none was saved. */
const menuSchema = z.array(z.object({ category: z.string(), items: z.array(z.string()) })).nullable();

/** A meal picked for a weekly stat. Always rated, so the average is never null. */
const pickSchema = z.object({ hall: z.string(), meal: z.string(), date: z.string(), average: z.string(), count, items: menuSchema });

/** One day of the "Ratings per day" chart: each hall's ratings count. */
const daySchema = z.object({ date: z.string(), counts: z.array(z.object({ hall: z.string(), count })) });

const statsSchema = z.object({
  date: z.string(),
  weekStart: z.string(),
  meals: z.array(z.string()),
  today: z.array(todaySchema),
  week: z.object({ mostRated: pickSchema.nullable(), lowest: pickSchema.nullable(), highest: pickSchema.nullable() }),
  perDay: z.array(daySchema),
});

/** GET /api/stats/dashboard, as the Campus stats tab uses it. */
export type DashboardStatsData = z.infer<typeof statsSchema>;
/** One weekly pick (most rated, highest or lowest). */
export type WeekPick = z.infer<typeof pickSchema>;
/** One day of the chart. */
export type DayCounts = z.infer<typeof daySchema>;

/**
 * Checks the shape of GET /api/stats/dashboard before the Campus stats tab renders it. Unlike the history
 * list, nothing is kept from a partly broken response: the stats only make sense as a whole.
 * @param data The parsed JSON body (untrusted, any type).
 * @returns The stats, or null if anything has the wrong shape (the tab then shows an error message).
 */
export function parseStats(data: unknown): DashboardStatsData | null {
  const parsed = statsSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}
