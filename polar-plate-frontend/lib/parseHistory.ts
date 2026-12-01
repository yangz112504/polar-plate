import { z } from "zod";

const entrySchema = z.object({
  mealId: z.string(),
  serviceDate: z.string(),
  hall: z.string(),
  mealType: z.string(),
  items: z.array(z.object({ category: z.string(), items: z.array(z.string()) })).nullable(),
  score: z.number(),
  ratedAt: z.string(),
  isFavorite: z.boolean(),
});

/** One row of the rating history, as sent by GET /api/users/me/history. */
export type HistoryEntry = z.infer<typeof entrySchema>;
/** One page of history plus the user's total number of ratings (for "Page X of Y"). */
export type HistoryPage = { entries: HistoryEntry[]; total: number };

/**
 * Checks the shape of GET /api/users/me/history before the page renders it, so a malformed response
 * shows an empty list instead of crashing. A malformed entry is dropped and the good ones are kept.
 * @param data The parsed JSON body (untrusted, any type).
 * @returns The valid entries and the total; `{ entries: [], total: 0 }` if the body has the wrong shape.
 */
export function parseHistory(data: unknown): HistoryPage {
  const empty: HistoryPage = { entries: [], total: 0 };
  if (typeof data !== "object" || data === null) return empty;
  const { entries, total } = data as { entries?: unknown; total?: unknown };
  if (!Array.isArray(entries) || typeof total !== "number" || !Number.isInteger(total) || total < 0) return empty;
  return {
    entries: entries.flatMap((e) => {
      const parsed = entrySchema.safeParse(e);
      return parsed.success ? [parsed.data] : [];
    }),
    total,
  };
}
