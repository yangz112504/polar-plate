"use client";

import { parseStreak, type StreakData } from "@/lib/parseStreak";
import { useApiData } from "@/lib/useApiData";

/**
 * Loads the logged-in user's streak from GET /api/users/me/streak, on mount and again whenever
 * `refreshKey` changes (after a rating is saved or deleted). Shared by the header bear and the History
 * card, so both read the streak the same way.
 * @param refreshKey Change it to fetch again.
 * @returns The streak, or null while loading, after a failed request or a malformed answer (callers
 *          then show nothing). A failure is logged to the console.
 */
export function useStreak(refreshKey: number): StreakData | null {
  return useApiData<StreakData>("/api/users/me/streak", { parse: parseStreak, refreshKey }).data;
}
