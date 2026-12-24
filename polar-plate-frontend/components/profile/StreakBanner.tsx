import HappyBear from "@/components/HappyBear";
import type { StreakData } from "@/lib/parseStreak";

/**
 * "1 day" / "9 days".
 * @param n A number of days.
 */
function days(n: number): string {
  return n === 1 ? "1 day" : `${n} days`;
}

interface StreakBannerProps {
  streak: StreakData;
  /** Accessible name of the banner, e.g. "Your streak". */
  label: string;
  /** A short call to action in a gold pill; leave out for none. */
  nudge?: string | null;
}

/**
 * The brick streak banner (Step 8.1, mock-up B, SystemDesign.md #38): the happy bear with the current streak
 * on its belly, "🔥 N-day streak" big and "🏆 Best: M days" under it. The emojis are decoration, hidden from
 * screen readers. Only draws what it is given: used by the History page (StreakCard) and by profile pages.
 */
function StreakBanner({ streak: { current, longest }, label, nudge }: StreakBannerProps) {
  return (
    <section
      aria-label={label}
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

export default StreakBanner;
