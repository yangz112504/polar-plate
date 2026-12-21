import { z } from "zod";

const count = z.number().int().nonnegative();

/** GET /api/users/me/streak. A longest streak shorter than the current one would be a server bug. */
const streakSchema = z
  .object({ current: count, longest: count, ratedToday: z.boolean() })
  .refine((s) => s.longest >= s.current);

/** The caller's rating streak (Step 8). */
export type StreakData = z.infer<typeof streakSchema>;

/**
 * Checks the streak response before the streak bear shows it.
 * @param data The parsed JSON body (untrusted, any type).
 * @returns `{ current, longest, ratedToday }` (extra fields dropped), or null if anything has the wrong
 *          shape (the bear is then not shown).
 */
export function parseStreak(data: unknown): StreakData | null {
  const parsed = streakSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}
