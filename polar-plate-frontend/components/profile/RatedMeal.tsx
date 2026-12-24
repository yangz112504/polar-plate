import type { ReactNode } from "react";
import MealMenu from "@/components/profile/MealMenu";
import type { HistoryEntry } from "@/lib/parseHistory";

/**
 * Formats a meal day for display. The string is split by hand rather than passed to `new Date(string)`,
 * which would read it as UTC midnight and show the previous day in US time zones.
 * @param serviceDate The server's meal day, 'YYYY-MM-DD'.
 * @returns e.g. "Nov 12, 2026".
 */
export function formatDay(serviceDate: string): string {
  const [y, m, d] = serviceDate.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/**
 * Draws the filled star inside the round "Favorite" pin badge. It is announced as "Favorite" (role img),
 * so screen readers hear that the tile is a favorite even though the badge is purely visual.
 * @param className Size and color classes (the star uses `currentColor`).
 * @returns An SVG element.
 */
function StarIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} role="img" aria-label="Favorite">
      <polygon points="12,2 15,9 22,9.5 16.5,14 18.5,21 12,17 5.5,21 7.5,14 2,9.5 9,9" fill="currentColor" />
    </svg>
  );
}

interface RatedMealProps {
  entry: HistoryEntry;
  /** True to show the whole menu instead of just the main dishes. */
  expanded?: boolean;
  /** Controls next to the score, like the owner's 3-dot menu. */
  actions?: ReactNode;
  /** Extra content below the menu, like the delete question. */
  children?: ReactNode;
}

/**
 * One rated meal as a list item: hall, meal, day, score and the menu preview. A favorite is marked on the
 * tile itself: a brick outline and a round star "pin" badge on the corner (SystemDesign.md #34). Read-only by
 * itself; the History page passes in its actions, a friend's profile passes none.
 */
function RatedMeal({ entry, expanded = false, actions, children }: RatedMealProps) {
  return (
    <li
      className={`relative rounded-lg bg-cream-light p-4 md:p-5 ${
        entry.isFavorite ? "border-2 border-brick" : "border border-line"
      }`}
    >
      {entry.isFavorite && (
        // The "pin": a round brick badge sitting over the tile's top-left corner.
        <span className="absolute -left-3 -top-3 flex h-8 w-8 items-center justify-center rounded-full border-2 border-cream bg-brick">
          <StarIcon className="h-4 w-4 text-gold" />
        </span>
      )}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-heading text-lg font-semibold text-ink">{`${entry.hall} ${entry.mealType}`}</h3>
          <p className="text-sm text-ink-soft">{formatDay(entry.serviceDate)}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span aria-label={`Rated ${entry.score} out of 5`} className="font-semibold text-brick">
            ★ {entry.score}
          </span>
          {actions}
        </div>
      </div>
      <div className="mt-3"><MealMenu items={entry.items} expanded={expanded} /></div>
      {children}
    </li>
  );
}

export default RatedMeal;
