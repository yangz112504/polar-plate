"use client";

import { useEffect, useState } from "react";
import { authFetch } from "@/lib/authFetch";
import { parseStreak, type StreakData } from "@/lib/parseStreak";

/**
 * Loads the logged-in user's streak from GET /api/users/me/streak, on mount and again whenever
 * `refreshKey` changes (after a rating is saved or deleted). Shared by the header bear and the History
 * card, so both read the streak the same way.
 * @param refreshKey Change it to fetch again.
 * @returns The streak, or null while loading, after a failed request or a malformed answer (callers
 *          then show nothing). A failure is logged to the console.
 */
export function useStreak(refreshKey: number): StreakData | null {
  const [streak, setStreak] = useState<StreakData | null>(null);
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;

  useEffect(() => {
    // Set on cleanup so a late (older) response can't overwrite a newer one.
    let cancelled = false;
    async function fetchStreak() {
      try {
        const res = await authFetch(`${frontEndUrl}/api/users/me/streak`);
        if (!res.ok) throw new Error(`HTTP error! status ${res.status}`);
        const parsed = parseStreak(await res.json());
        if (!cancelled) setStreak(parsed);
      } catch (err) {
        console.error("Error fetching streak:", err instanceof Error ? err.message : err);
        if (!cancelled) setStreak(null);
      }
    }
    fetchStreak();
    return () => {
      cancelled = true;
    };
  }, [frontEndUrl, refreshKey]);

  return streak;
}
