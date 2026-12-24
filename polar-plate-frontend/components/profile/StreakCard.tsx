"use client";

import StreakBanner from "@/components/profile/StreakBanner";
import { useStreak } from "@/lib/useStreak";

/**
 * Your own streak at the top of the History page, with a nudge when today isn't rated yet. Renders nothing
 * if the streak can't be loaded.
 * @param refreshKey Changes after a rating is deleted on the page, so the streak is fetched again.
 */
function StreakCard({ refreshKey }: { refreshKey: number }) {
  const streak = useStreak(refreshKey);
  if (!streak) return null;
  const nudge = streak.current === 0 ? "Rate a meal to start a streak" : streak.ratedToday ? null : "Rate today to keep it";
  return <StreakBanner streak={streak} label="Your streak" nudge={nudge} />;
}

export default StreakCard;
