"use client";

import HappyBear from "@/components/HappyBear";
import { useStreak } from "@/lib/useStreak";

/**
 * "1 day" / "9 days".
 * @param n A number of days.
 */
function days(n: number): string {
  return n === 1 ? "1 day" : `${n} days`;
}

/**
 * The brick streak banner at the top of the History page (Step 8.1, mock-up B, SystemDesign.md #38):
 * the happy bear with the current streak on its belly, "🔥 N-day streak" big, "🏆 Best: M days" under
 * it, and a gold pill nudging the user when today isn't rated yet. The emojis are decoration, hidden
 * from screen readers. Renders nothing if the streak can't be loaded.
 * @param refreshKey Changes after a rating is deleted on the page, so the streak is fetched again.
 */
function StreakCard({ refreshKey }: { refreshKey: number }) {
  const streak = useStreak(refreshKey);
  if (!streak) return null;
  const { current, longest, ratedToday } = streak;
  const nudge = current === 0 ? "Rate a meal to start a streak" : ratedToday ? null : "Rate today to keep it";

  return (
    <section
      aria-label="Your streak"
      className="flex items-center gap-4 rounded-xl border-2 border-ink bg-brick px-5 py-[18px] text-cream shadow-[5px_6px_0_#231F20]"
    >
      <HappyBear value={current} className="h-[92px] w-[84px] shrink-0" />
      <div className="min-w-0">
        <p className="font-heading text-[26px] font-extrabold leading-tight sm:text-[30px]">
          <span aria-hidden="true">🔥</span> <span>{current === 0 ? "No streak yet" : `${current}-day streak`}</span>
        </p>
        <p className="mt-1.5 text-base">
          <span aria-hidden="true">🏆</span> <span>{`Best: ${days(longest)}`}</span>
        </p>
        {nudge && (
          <p className="mt-2.5 inline-block rounded-full bg-gold px-2.5 py-0.5 text-xs font-bold text-ink">{nudge}</p>
        )}
      </div>
    </section>
  );
}

export default StreakCard;
